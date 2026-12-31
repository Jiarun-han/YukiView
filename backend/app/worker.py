"""Durable PostgreSQL jobs. Never keep a transaction open for inference."""

import logging
import signal
import subprocess
from datetime import UTC, datetime, timedelta
from threading import Event
from time import monotonic
from uuid import UUID, uuid4

from sqlalchemy import ColumnElement, Engine, and_, or_, select
from sqlalchemy.orm import Session

from app.config import Settings
from app.db import build_engine
from app.models import Ledger, Portfolio
from app.models.agent import Run
from app.models.memory import Job
from app.services import coach, pipeline, regression
from app.services.assistant import fixed, nominate, selection_schema, validate
from app.services.inference import Data, complete
from app.services.memory import due, own


def eligible(now: datetime, owner: UUID | None = None) -> ColumnElement[bool]:
    due = or_(
        and_(Job.status == "queued", Job.available_at <= now),
        and_(Job.status == "running", Job.lease_until <= now),
    )
    if owner is None:
        return due
    return and_(due, Job.portfolio_id.in_(select(Portfolio.id).filter_by(owner_id=owner)))


def claim(
    db: Session, now: datetime, target: UUID | None = None, owner: UUID | None = None
) -> tuple[UUID, UUID] | None:
    query = select(Job).where(eligible(now, owner))
    if target is not None:
        query = query.where(Job.id == target)
    job = db.scalar(
        query.order_by(Job.available_at, Job.id).with_for_update(skip_locked=True).limit(1)
    )
    if not job:
        return None
    job.status = "running"
    job.lease_until = now + timedelta(seconds=270 if job.kind == "pipeline" else 90)
    job.lease_token = uuid4()
    job.attempts += 1
    job.version += 1
    return job.id, job.lease_token


def tick(
    engine: Engine, settings: Settings, at: datetime | None = None, *, target: UUID | None = None
) -> bool:
    now = at or datetime.now(UTC)
    with Session(engine) as db, db.begin():
        task = claim(db, now, target, settings.owner_id)
        if not task:
            return False
        jid, token = task
        j = db.get_one(Job, jid)
        ledger = db.get_one(Ledger, j.ledger_id)
        initial = db.get_one(Portfolio, j.portfolio_id)
        error = "archived" if initial.archived_at else "lease_exhausted" if j.attempts > 2 else None
        is_review = j.kind == "review"
        warehouse = (initial.id, ledger.id, j.payload) if j.kind == "pipeline" else None
        coaching = j.payload if j.kind == "coach" else None
        if coaching and settings.ai_mode != "local" and not error:
            error = "provider_disabled"
        unit = None
        if j.kind == "regression" and not error:
            if j.payload["mode"] == "local" and settings.ai_mode != "local":
                error = "provider_disabled"
            else:
                try:
                    unit = regression.prepare(db, ledger, j)
                except (ValueError, KeyError, IndexError):
                    error = "snapshot_changed"
        if is_review:
            run = own(db, ledger, Run, UUID(j.payload["source"]))
            snap = run.input_snapshot
            mode = run.mode
            if mode == "local" and settings.ai_mode != "local":
                error = "provider_disabled"
    start = monotonic()
    raw: Data | None = None
    output: Data | None = None
    refs: list[Data] = []
    usage: Data = {}
    if unit:
        try:
            answer = unit.compute()
        except Exception:
            error = "evaluation_failed"
    report: Data = {}
    candidate: UUID | None = None
    if warehouse and not error:
        candidate = uuid4()
        try:
            report = pipeline.compute(engine, *warehouse, now, candidate)
        except pipeline.Blocked as exc:
            error = str(exc)
        except (TimeoutError, subprocess.TimeoutExpired):
            error = "timeout"
        except Exception as exc:
            error = "analytics_" + type(exc).__name__
    coach_result: Data = {}
    if coaching and not error:
        try:
            coach_result = coach.infer(coaching)
        except TimeoutError:
            error = "timeout"
        except ValueError:
            error = "unsupported_coach_answer"
        except Exception:
            error = "model_unavailable"
    if is_review and not error:
        try:
            if mode == "local":
                raw, usage = complete(snap["model_input"], selection_schema(snap["model_input"]))
            else:
                raw = fixed(snap["model_input"])
            error, output, refs = validate(snap, raw)
        except TimeoutError:
            error = "timeout"
        except Exception:
            error = "model_unavailable"
    with Session(engine) as db, db.begin():
        p = db.scalar(
            select(Portfolio)
            .join(Job, Job.portfolio_id == Portfolio.id)
            .where(Job.id == jid)
            .with_for_update(of=Portfolio)
        )
        assert p
        cur = db.scalar(
            select(Job).filter_by(id=jid, status="running", lease_token=token).with_for_update()
        )
        end = at or datetime.now(UTC)
        if not cur or not cur.lease_until or cur.lease_until <= end:
            if candidate:
                pipeline.discard(db, candidate)
            return True
        ledger = db.get_one(Ledger, cur.ledger_id)
        if p.archived_at:
            error = "archived"
        elif warehouse:
            if p.data_version != cur.payload["version"]:
                error = "source_changed"
            cur.payload = {
                **cur.payload,
                "ms": round((monotonic() - start) * 1000),
                "result": report if not error else {},
            }
        elif coaching:
            cur.payload = {
                **cur.payload,
                **coach_result,
                "elapsed_ms": int((monotonic() - start) * 1000),
            }
        elif unit and not error:
            if not regression.finish(db, cur, unit, answer, end):
                return True
        elif is_review:
            r = own(db, ledger, Run, UUID(cur.payload["source"]))
            r.raw_response = raw
            r.output = output
            r.citations = refs
            r.error_code = error
            r.finished_at = end
            r.latency_ms = int((monotonic() - start) * 1000)
            r.usage = usage
            r.validation_status = (
                "passed" if not error else ("rejected" if raw is not None else "not_run")
            )
            if error:
                nominate(db, r, error)
        elif not error:
            due(db, ledger, cur, end)
        if error and candidate:
            pipeline.discard(db, candidate)
        cur.status = "failed" if error else "succeeded"
        if warehouse:
            logging.getLogger("uvicorn.error").info(
                "pipeline request=%s job=%s status=%s ms=%s",
                cur.payload.get("request_id"),
                cur.id,
                cur.status,
                cur.payload.get("ms"),
            )
        cur.error_code = error
        cur.finished_at = end
        cur.lease_until = None
        cur.lease_token = None
        cur.version += 1
    return True


def loop(engine: Engine, settings: Settings, stop: Event) -> None:
    from app.accelerator import configured

    store = configured(settings)
    if store:
        from app.job_queue import run

        run(engine, settings, store, stop)
        return
    while not stop.is_set():
        try:
            if not tick(engine, settings):
                stop.wait(1)
        except Exception as exc:
            logging.error("Worker error: %s", type(exc).__name__)
            stop.wait(2)


if __name__ == "__main__":
    cfg = Settings()
    stopping = Event()
    signal.signal(signal.SIGTERM, lambda *_: stopping.set())
    signal.signal(signal.SIGINT, lambda *_: stopping.set())
    database = build_engine(cfg)
    try:
        loop(database, cfg, stopping)
    finally:
        database.dispose()
