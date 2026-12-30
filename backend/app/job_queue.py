"""Celery delivery via Redis. PostgreSQL owns eligibility, leases and terminal results.

The durable job table doubles as an outbox. Only committed, due IDs enter Redis.
No user prompt, API key, broker row or model reply belongs in a task message.
"""

import logging
from datetime import UTC, datetime
from threading import Event, Thread
from time import monotonic
from typing import Any
from urllib.parse import quote
from uuid import UUID, uuid4

from celery import Celery  # type: ignore[import-untyped]
from celery.worker.worker import WorkController  # type: ignore[import-untyped]
from redis.exceptions import RedisError
from sqlalchemy import Engine, select

from app.accelerator import HOST, Store
from app.config import Settings
from app.models.memory import Job
from app.worker import eligible, tick

log = logging.getLogger(__name__)
TASK = "yukiview.execute"
GRACE = 15


class Delivery:
    def __init__(self, engine: Engine, cfg: Settings, store: Store) -> None:
        self.engine = engine
        self.cfg = cfg
        self.store = store
        self.ready = Event()
        self.next_probe = 0.0
        self.pending: dict[tuple[UUID, int], float] = {}
        self.thread: Thread | None = None
        self.controller: Any = None
        self.app = Celery(
            "yukiview",
            broker=f"redis://:{quote(store.secret, safe='')}@{HOST}:{store.port}/1",
            set_as_current=False,
        )
        self.app.conf.update(
            task_serializer="json",
            accept_content=["json"],
            task_ignore_result=True,
            task_default_queue="jobs",
            worker_prefetch_multiplier=1,
            worker_enable_remote_control=False,
            worker_send_task_events=False,
            task_acks_late=True,
            task_publish_retry=False,
            broker_connection_retry_on_startup=True,
            broker_connection_max_retries=2,
            broker_transport_options={
                "visibility_timeout": 360,
                "global_keyprefix": store.prefix,
                "socket_connect_timeout": 1,
                "socket_timeout": 2,
                "max_retries": 0,
            },
        )

        def execute(job_id: str | None = None) -> None:
            try:
                if job_id is not None:
                    jid = UUID(job_id)
                    # A regression advances one durable cursor per tick. Drain the next
                    # ready steps in this delivery rather than waiting one TTL per case.
                    deadline = monotonic() + 5
                    for _ in range(64):
                        if not tick(self.engine, self.cfg, target=jid) or monotonic() >= deadline:
                            break
                        with self.engine.connect() as conn:
                            if not conn.scalar(
                                select(Job.id).where(
                                    Job.id == jid,
                                    Job.kind == "regression",
                                    Job.status == "queued",
                                    Job.available_at <= datetime.now(UTC),
                                )
                            ):
                                break
                # Set by the consumer after delivery, never by the sender.
                self.store.client.set(self.store.prefix + "consumer", "active", ex=30)
            except Exception as exc:
                log.error("Background task failed: %s", type(exc).__name__)

        self.app.task(name=TASK, shared=False, ignore_result=True, lazy=False)(execute)

    def consume(self) -> None:
        try:
            self.app.set_current()
            self.controller = WorkController(
                app=self.app,
                hostname="local-" + uuid4().hex,
                concurrency=1,
                pool="solo",
                without_heartbeat=True,
                without_gossip=True,
                without_mingle=True,
                ready_callback=lambda _: self.ready.set(),
                use_eventloop=False,
            )
            self.controller.start()
        except Exception as exc:
            log.warning("Consumer unavailable: %s", type(exc).__name__)
        finally:
            self.ready.clear()

    def start(self) -> None:
        if not self.thread or not self.thread.is_alive():
            self.ready.clear()
            self.thread = Thread(target=self.consume, name="YukiView-Celery", daemon=True)
            self.thread.start()

    def publish(self) -> int:
        # Never publish an uncommitted row or a scheduled reminder ahead of time.
        with self.engine.connect() as conn:
            ids = list(
                conn.execute(
                    select(Job.id, Job.version)
                    .where(eligible(datetime.now(UTC), self.cfg.owner_id))
                    .order_by(Job.available_at, Job.id)
                    .limit(16)
                )
            )
        started = monotonic()
        self.pending = {(jid, v): self.pending.get((jid, v), started) for jid, v in ids}
        count = 0
        for jid, version in ids:
            if started - self.pending[jid, version] >= GRACE:
                tick(self.engine, self.cfg, target=jid)
                self.pending.pop((jid, version), None)
                continue
            name = self.store.key("delivery", [jid, version])
            token = uuid4().hex
            owned = self.store.acquire(name, token, GRACE)
            if owned is None:
                raise ConnectionError("Broker unavailable")
            if not owned:
                continue
            try:
                self.app.send_task(
                    TASK, args=[str(jid)], task_id=token, ignore_result=True, retry=False
                )
                count += 1
            except Exception:
                self.store.release(name, token)
                raise
        return count

    def close(self) -> None:
        if self.controller and self.ready.is_set():
            self.controller.stop()
        if self.thread:
            self.thread.join(4)
        self.app.close()


def run(engine: Engine, cfg: Settings, store: Store, stop: Event) -> None:
    worker = Delivery(engine, cfg, store)
    try:
        while not stop.is_set():
            try:
                online = store.alive()
                if online:
                    worker.start()
                if online and worker.ready.wait(1):
                    worker.publish()
                    if monotonic() >= worker.next_probe:
                        worker.next_probe = monotonic() + 10
                        worker.app.send_task(
                            TASK, args=[], ignore_result=True, retry=False, expires=20
                        )
                    stop.wait(0.65)
                    continue
            except (RedisError, OSError):
                pass
            except Exception as exc:
                log.warning("Delivery unavailable: %s", type(exc).__name__)
            try:
                if not tick(engine, cfg):
                    stop.wait(1)
            except Exception as exc:
                log.error("Worker error: %s", type(exc).__name__)
                stop.wait(2)
    finally:
        worker.close()
