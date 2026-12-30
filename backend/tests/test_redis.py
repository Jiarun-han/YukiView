"""Only disposable owners, synthetic jobs and offline adapters. Never flush a Redis database."""

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier, Event
from time import monotonic, sleep
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.accelerator import Store, configured, for_db, lock, runtime
from app.errors import Problem
from app.models import Ledger
from app.models.memory import Evidence, Item, Job
from app.services import memory, public_context, quota, review_history
from app.services.history import scope
from app.worker import tick


@pytest.fixture
def shared(api):
    if not os.getenv("YUKIVIEW_REDIS_PASSWORD_FILE"):
        pytest.skip("Set the isolated Redis password file to run live broker checks")
    store = configured(api.app.state.settings)
    assert store and store.alive()
    with Session(api.engine) as db:
        assert for_db(db) is store
    return store


def enqueue(api, when):
    pid = UUID(api.create(uuid4().hex[:8]))
    with Session(api.engine) as db, db.begin():
        ledger = db.scalar(select(Ledger).filter_by(portfolio_id=pid))
        item = Evidence(
            **scope(ledger),
            symbol="UNIT",
            kind="earnings",
            evidence_key=uuid4().hex,
            label="quarterly update",
            body="local test only",
            source_ref="local",
            precision="day",
            published_at=when,
            ingested_at=when,
            version=1,
        )
        memory.attach(db, ledger, item)
        job = db.scalar(select(Job).filter_by(portfolio_id=pid))
        return job.id, item.id


def state(api, jid, eid):
    with Session(api.engine) as db:
        j = db.get_one(Job, jid)
        return j.status, j.attempts, len(list(db.scalars(select(Item).filter_by(source_id=eid))))


def wait_for(predicate, timeout=10):
    until = monotonic() + timeout
    while monotonic() < until:
        if predicate():
            return
        sleep(0.05)
    assert predicate()


def test_broker_delivery_and_duplicate_is_safe(api, shared, monkeypatch):
    from app import job_queue

    cfg = api.app.state.settings
    now = datetime.now(UTC)
    a = enqueue(api, now - timedelta(seconds=5))
    b = enqueue(api, now + timedelta(days=2))
    w = job_queue.Delivery(api.engine, cfg, shared)
    delivered = []

    def record(*args, target=None):
        delivered.append(target)
        return tick(*args, target=target)

    monkeypatch.setattr(job_queue, "tick", record)
    try:
        # Publish while no consumer is running. No SQL fallback in this check.
        assert w.publish() == 1
        assert w.publish() == 0
        assert state(api, *a) == ("queued", 0, 0)
        w.start()
        assert w.ready.wait(8)
        wait_for(lambda: state(api, *a) == ("succeeded", 1, 1))
        assert delivered == [a[0]]
        for jid, _ in [a, b]:
            w.app.send_task(job_queue.TASK, args=[str(jid)], ignore_result=True, retry=False)
        wait_for(lambda: len(delivered) == 3)
        assert state(api, *a) == ("succeeded", 1, 1)
        assert state(api, *b) == ("queued", 0, 0)
        assert runtime(cfg) == {"redis": "ready", "queue": "celery"}
    finally:
        w.close()
    assert not w.thread.is_alive()


def test_fallback_consumes_without_redis_and_expired_lease_only_once(api, monkeypatch):
    from app import job_queue

    cfg = api.app.state.settings
    dead = Store(1, uuid4().hex, uuid4().hex)
    assert not dead.alive()
    assert dead.get("absent") is None
    with lock(dead, "offline"):
        dead.put("ignored", b"data", 60)
    now = datetime.now(UTC)
    a = enqueue(api, now - timedelta(seconds=1))
    with Session(api.engine) as db, db.begin():
        j = db.get_one(Job, a[0])
        j.status = "running"
        j.lease_until = now - timedelta(seconds=1)
        j.lease_token = uuid4()
        j.attempts = 1
    stop = Event()

    def once(*args, **kwargs):
        stop.set()
        return tick(*args, **kwargs)

    monkeypatch.setattr(job_queue, "tick", once)
    job_queue.run(api.engine, cfg, dead, stop)
    assert state(api, *a) == ("succeeded", 2, 1)
    assert not tick(api.engine, cfg, target=a[0])


def test_lost_delivery_uses_outbox(api, shared, monkeypatch):
    from app import job_queue

    a = enqueue(api, datetime.now(UTC) - timedelta(seconds=1))
    worker = job_queue.Delivery(api.engine, api.app.state.settings, shared)
    monkeypatch.setattr(worker.app, "send_task", lambda *a, **kw: None)
    try:
        assert worker.publish() == 1
        worker.pending[next(iter(worker.pending))] -= job_queue.GRACE + 1
        assert worker.publish() == 0
        assert state(api, *a) == ("succeeded", 1, 1)
    finally:
        worker.close()


def test_encrypted_namespaces_expiry_and_token_lock(shared):
    name = shared.key("unit", uuid4())
    other = shared.key("unit", uuid4())
    shared.put(name, b"private evidence", 1)
    assert shared.get(name) == b"private evidence"
    encrypted = shared.client.get(name)
    assert b"private" not in encrypted
    shared.client.set(other, encrypted, ex=2)
    assert shared.get(other) is None
    shared.client.set(other, b"corrupt" * 10, ex=2)
    assert shared.get(other) is None
    assert shared.acquire(other + ":claim", "old", 10)
    shared.client.set(other + ":claim", "new", ex=5)
    shared.release(other + ":claim", "old")
    assert shared.client.get(other + ":claim") == b"new"
    with lock(shared, name):
        with pytest.raises(Problem, match="in_progress"):
            with lock(shared, name):
                pytest.fail("double dispatch")
    with lock(shared, name):
        pass
    wait_for(lambda: shared.get(name) is None, 3)


def test_redis_rate_window_counts_both_candidates_and_partitions_owners(shared):
    owner = uuid4()
    for _ in range(3):
        shared.admit(owner, 2)
    with pytest.raises(Problem, match="ai_rate_limit"):
        shared.admit(owner, 1)
    assert 0 < shared.client.ttl(shared.key("rate", owner)) <= 60
    shared.admit(uuid4(), 1)


def test_quota_is_atomic_and_survives_redis_loss(api):
    owner = api.app.state.settings.owner_id
    barrier = Barrier(8)

    def take(_):
        with Session(api.engine) as db:
            barrier.wait(timeout=10)
            try:
                quota.reserve(db, owner, api.now, "offline", uuid4())
            except Problem as ex:
                return ex.status
            return 200

    with ThreadPoolExecutor(8) as pool:
        assert sorted(pool.map(take, range(8))) == [200] * 6 + [429] * 2
    with Session(api.engine) as db:
        store = for_db(db)
        if store:
            store.client.delete(store.key("rate", owner))
        with pytest.raises(Problem, match="ai_rate_limit"):
            quota.reserve(db, owner, api.now, "new", uuid4())
        op = uuid4()
        then = api.now + timedelta(seconds=61)
        quota.reserve(db, owner, then, "pair", op, 2)
        with pytest.raises(Problem, match="ai_attempt_recorded"):
            quota.reserve(db, owner, then, "pair", op, 2)


def test_source_ttl_and_scope(api, shared, monkeypatch):
    import app.accelerator as storage

    called = []
    monkeypatch.setattr(storage, "configured", lambda cfg: shared)

    def read(url, cap):
        called.append(url)
        if url.endswith("/fail"):
            raise ValueError("provider")
        if url.endswith("/bad"):
            return b"html error"
        if "yahoo.com" in url:
            return b'{"chart":{"result":[{}]}}'
        if "news.google.com" in url:
            return b"<rss><channel/></rss>"
        return b'{"ok":true}'

    monkeypatch.setattr(public_context, "_download", read)
    for host, kind, ttl in [
        ("query1.finance.yahoo.com", "market", 300),
        ("data.sec.gov", "filing", 21600),
        ("news.google.com", "news", 900),
    ]:
        url = "https://" + host + "/" + uuid4().hex
        for _ in range(2):
            assert public_context.fetch(url, 50)
        assert called.count(url) == 1
        assert ttl - 5 <= shared.client.ttl(shared.key("source-" + kind, [url, 50])) <= ttl
        assert public_context.fetch(url, 60)
        assert called.count(url) == 2
        for _ in range(2):
            with pytest.raises(ValueError):
                public_context.fetch(url + "/fail", 50)
        assert called.count(url + "/fail") == 2
        for _ in range(2):
            assert public_context.fetch(url + "/bad", 50) == b"html error"
        assert called.count(url + "/bad") == 2


def test_quote_is_short_lived_and_still_requires_configuration(shared, monkeypatch):
    import app.accelerator as storage
    from app.services import valuation

    monkeypatch.setattr(storage, "configured", lambda cfg: shared)
    value = "12.34", datetime.now(UTC).date()
    reads = []

    def download(symbol, key):
        reads.append(symbol)
        return value

    monkeypatch.setenv("ALPHAVANTAGE_API_KEY", uuid4().hex)
    monkeypatch.setattr(valuation, "_download_quote", download)
    assert valuation.fetch("UNIT") == valuation.fetch("UNIT") == value
    assert reads == ["UNIT"]
    assert 0 < shared.client.ttl(shared.key("source-quote", ["GLOBAL_QUOTE", "UNIT"])) <= 60
    monkeypatch.delenv("ALPHAVANTAGE_API_KEY")
    with pytest.raises(Problem, match="quote_disabled"):
        valuation.fetch("UNIT")


def test_profile_cache_is_shared_and_bound_to_ledger(api, shared, monkeypatch):
    pid = api.create()
    path = "/" + pid + "/coach/focus"
    first = api.send("GET", path)
    assert first["profile"]["orders"] == 0
    with review_history._lock:
        review_history._index.clear()

    def fail(_):
        raise AssertionError("cache miss")

    monkeypatch.setattr(review_history, "sensitivity", fail)
    second = api.send("GET", path)
    assert first == second
    monkeypatch.undo()
    next_pid = api.create("OTHER")
    api.send("GET", "/" + next_pid + "/coach/focus")
    assert len(list(shared.client.scan_iter(shared.prefix + "profile:*"))) == 2
    assert len(list(shared.client.scan_iter(shared.prefix + "focus:*"))) == 2
