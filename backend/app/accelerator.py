"""Shared accelerators. Redis never grants permission to trade, read a ledger, or call a model."""

import logging
import os
import secrets
import zlib
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path
from threading import RLock
from typing import cast
from weakref import WeakKeyDictionary

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from pydantic import BaseModel
from redis import Redis
from redis.backoff import NoBackoff
from redis.exceptions import RedisError
from redis.retry import Retry
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.config import Settings
from app.domain.csv_import import digest
from app.errors import Problem

# Redis service is private to the local workspace. No arbitrary connection URLs.
HOST = "127.0.0.1"
LIMIT = 6
WINDOW = 60
MAX_VALUE = 12_500_000
RELEASE = """
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
"""
TAKE = """
local now = redis.call('TIME')
local ms = now[1]*1000 + math.floor(now[2]/1000)
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',ms-tonumber(ARGV[1]))
if redis.call('ZCARD',KEYS[1])+tonumber(ARGV[3]) > tonumber(ARGV[2]) then return 0 end
for i=1,tonumber(ARGV[3]) do redis.call('ZADD',KEYS[1],ms,ARGV[4]..':'..i) end
redis.call('PEXPIRE',KEYS[1],ARGV[1])
return 1
"""


class Store:
    def __init__(self, port: int, secret: str, space: str) -> None:
        self.prefix = "yv:v1:" + space + ":"
        self.port = port
        self.secret = secret
        self.client = Redis(
            host=HOST,
            port=port,
            password=secret,
            db=0,
            protocol=2,
            socket_timeout=0.45,
            socket_connect_timeout=0.25,
            retry=Retry(NoBackoff(), 0),
            max_connections=24,
        )
        self.cipher = AESGCM(
            HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=self.prefix.encode()).derive(
                secret.encode()
            )
        )

    def key(self, namespace: str, identity: object) -> str:
        return self.prefix + namespace + ":" + digest(identity)

    def alive(self) -> bool:
        try:
            return bool(self.client.ping())
        except (RedisError, OSError):
            return False

    def get(self, key: str) -> bytes | None:
        try:
            data = self.client.get(key)
            if not isinstance(data, bytes) or len(data) < 28:
                return None
            raw = self.cipher.decrypt(data[:12], data[12:], key.encode())
            return zlib.decompress(raw)
        except (RedisError, InvalidTag, zlib.error, ValueError, OSError):
            return None

    def put(self, key: str, value: bytes, ttl: int) -> None:
        if len(value) > MAX_VALUE:
            return
        try:
            iv = secrets.token_bytes(12)
            payload = iv + self.cipher.encrypt(iv, zlib.compress(value, 1), key.encode())
            self.client.set(key, payload, ex=ttl)
        except (RedisError, OSError):
            pass

    def load[T: BaseModel](self, key: str, model: type[T]) -> T | None:
        raw = self.get(key)
        if raw:
            try:
                return model.model_validate_json(raw)
            except ValueError:
                pass
        return None

    def acquire(self, key: str, token: str, seconds: int) -> bool | None:
        try:
            return bool(self.client.set(key, token, ex=seconds, nx=True))
        except (RedisError, OSError):
            return None

    def release(self, key: str, token: str) -> None:
        try:
            self.client.eval(RELEASE, 1, key, token)
        except (RedisError, OSError):
            pass

    def admit(self, owner: object, units: int) -> None:
        if not 1 <= units <= LIMIT:
            raise ValueError("Invalid request count")
        try:
            ok = self.client.eval(
                TAKE, 1, self.key("rate", owner), WINDOW * 1000, LIMIT, units, secrets.token_hex(16)
            )
            if not ok:
                raise Problem(429, "ai_rate_limit")
        except (RedisError, OSError):
            # The durable quota check still applies, even across a Redis restart.
            pass


@lru_cache(maxsize=32)
def _store(port: int, secret: str, space: str) -> Store:
    return Store(port, secret, space)


@lru_cache(maxsize=16)
def _secret(path: str) -> str:
    return Path(path).read_text(encoding="utf-8").strip()


def configured(cfg: Settings) -> Store | None:
    path = os.getenv("YUKIVIEW_REDIS_PASSWORD_FILE")
    if not path:
        return None
    try:
        secret = _secret(path)
        port = int(os.getenv("YUKIVIEW_REDIS_PORT", "16379"))
        if len(secret) < 32 or not 1 <= port <= 65535:
            raise ValueError
        return _store(port, secret, digest([cfg.database, cfg.db_schema, cfg.owner_id])[:24])
    except (ValueError, OSError):
        logging.getLogger(__name__).warning("Redis disabled: check local port and password file")
        return None


_stores: WeakKeyDictionary[Engine, Store | None] = WeakKeyDictionary()
_guard = RLock()


def attach(engine: Engine, cfg: Settings) -> None:
    with _guard:
        _stores[engine] = configured(cfg)


def for_db(db: Session) -> Store | None:
    with _guard:
        return _stores.get(cast(Engine, db.get_bind()))


def runtime(cfg: Settings) -> dict[str, str]:
    store = configured(cfg)
    if store:
        try:
            active = store.client.get(store.prefix + "consumer")
            return {"redis": "ready", "queue": "celery" if active else "unconfirmed"}
        except (RedisError, OSError):
            pass
    return {
        "redis": "offline" if os.getenv("YUKIVIEW_REDIS_PASSWORD_FILE") else "disabled",
        "queue": "postgresql",
    }


def public_bytes(
    kind: str,
    identity: object,
    ttl: int,
    fetch: Callable[[], bytes],
    *,
    valid: Callable[[bytes], bool] | None = None,
) -> bytes:
    if not os.getenv("YUKIVIEW_REDIS_PASSWORD_FILE"):
        return fetch()
    store = configured(Settings())
    if not store:
        return fetch()
    key = store.key("source-" + kind, identity)
    raw = store.get(key)
    if raw is not None:
        return raw
    raw = fetch()
    if raw and (valid is None or valid(raw)):
        store.put(key, raw, ttl)
    return raw


@contextmanager
def lock(store: Store | None, scope: object) -> Iterator[None]:
    if not store:
        yield
        return
    name = store.key("lock", scope)
    token = secrets.token_hex(16)
    owned = store.acquire(name, token, 120)
    if owned is False:
        raise Problem(409, "in_progress")
    try:
        yield
    finally:
        if owned:
            store.release(name, token)
