"""Freeze a read-only portfolio view. Only a completed, current job can be published."""

import json
import logging
import os
import subprocess
import time
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import Engine, select, text
from sqlalchemy.exc import OperationalError, SQLAlchemyError
from sqlalchemy.orm import Session
from sqlalchemy.schema import DropSchema

from app.domain.csv_import import NY
from app.models import Ledger, Portfolio
from app.models.imports import RawRow
from app.models.memory import Job
from app.schemas import pipeline as s
from app.services.history import scope
from app.services.quality import Evaluation
from app.services.valuation import performance

ROOT = Path(__file__).resolve().parents[3] / "warehouse"
PYTHON = ROOT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
type Data = dict[str, Any]


class Blocked(Exception):
    pass


def latest(db: Session, ledger: Ledger) -> Job | None:
    return db.scalar(
        select(Job)
        .filter_by(**scope(ledger), kind="pipeline", status="succeeded")
        .order_by(Job.finished_at.desc(), Job.created_at.desc(), Job.id.desc())
        .limit(1)
    )


def snapshot(db: Session, p: Portfolio, ledger: Ledger, now: datetime) -> Data:
    report = performance(db, p, ledger, now.astimezone(NY).date())
    if not report.items or report.unresolved_rows or report.totals.get("realized") is None:
        raise Blocked("unverified_ledger")
    view = Evaluation(db, p, ledger)
    positions = {v["symbol"]: v for v in view.positions()}
    rows = {
        r.id: r for r in db.scalars(select(RawRow).filter_by(**scope(ledger), disposition="added"))
    }
    cash = report.statement_realized is not None
    if not cash and any(r.normalized.get("statement_total_usd") is not None for r in rows.values()):
        raise Blocked("partial_amounts")
    fills = []
    obs = []
    for item in report.items:
        symbol = item.symbol
        book = view.books[symbol]
        pos = positions[symbol]
        if (
            not book.opening
            or pos["broker_quantity"] is None
            or pos["blocked"]
            or item.quality != "verified"
        ):
            raise Blocked("unverified_ledger")
        opening = book.opening
        obs.append(
            [
                str(p.id),
                p.mode,
                symbol,
                str(opening.quantity),
                str(opening.quantity * Decimal(item.cost.price)) if item.cost else "0",
                pos["broker_quantity"],
                item.statement_realized if cash else item.realized,
                item.realized,
                item.basis,
                1,
            ]
        )
        seq = 0
        for step in book.steps:
            if step.at <= opening.opening_at:
                continue
            f = step.fill
            if step.uncertain or f.executed_at is None or f.raw_row_id not in rows:
                raise Blocked("ambiguous_fill")
            seq += 1
            r = rows[f.raw_row_id]
            amount = r.normalized["statement_total_usd"] if cash else str(f.price_usd * f.quantity)
            fills.append(
                [
                    str(p.id),
                    str(f.id),
                    str(r.batch_id),
                    f.order_id,
                    symbol,
                    seq,
                    f.trade_date.isoformat(),
                    f.executed_at.isoformat(),
                    f.created_at.isoformat(),
                    f.side,
                    str(f.quantity),
                    str(f.price_usd),
                    str(amount),
                ]
            )
    if not fills:
        raise Blocked("no_trades")
    return dict(
        book=str(p.id),
        observations=obs,
        fills=fills,
        gross=report.totals["realized"],
        net=report.statement_realized if cash else report.totals["realized"],
        cash=cash,
    )


def load(engine: Engine, pid: UUID, lid: UUID, request: Data, now: datetime) -> Data:
    with Session(engine) as db, db.begin():
        db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"))
        p = db.get_one(Portfolio, pid)
        ledger = db.get_one(Ledger, lid)
        if p.archived_at or p.data_version != request["version"] or ledger.portfolio_id != p.id:
            raise Blocked("source_changed")
        snap = snapshot(db, p, ledger, now)
        prior = latest(db, ledger)
        prev = None
        if prior and not request["full"]:
            prev = {
                k: prior.payload["result"][k]
                for k in ("book", "schema", "signatures", "watermark", "checksum")
            }
        return dict(snap=snap, previous=prev, force=request.get("since"))


def discard(db: Session, candidate: UUID) -> None:
    """Only this attempt's server-generated staging name, never a returned or prior schema."""
    try:
        with db.begin_nested():
            db.execute(DropSchema("wh_" + candidate.hex, cascade=True, if_exists=True))
    except SQLAlchemyError as exc:
        # Keep the original job failure visible if cleanup itself is unavailable.
        logging.getLogger(__name__).warning("Candidate cleanup failed: %s", type(exc).__name__)


def compute(
    engine: Engine, pid: UUID, lid: UUID, request: Data, now: datetime, candidate: UUID
) -> Data:
    if not PYTHON.is_file():
        raise Blocked("analytics_missing")
    start = time.monotonic()
    for attempt in range(3):
        try:
            input_data = load(engine, pid, lid, request, now)
            break
        except OperationalError:
            if attempt == 2:
                raise
            time.sleep(0.5)
    elapsed = round((time.monotonic() - start) * 1000)
    env = {
        k: v
        for k, v in os.environ.items()
        if k.upper()
        in {
            "PATH",
            "TEMP",
            "TMP",
            "TMPDIR",
            "SYSTEMROOT",
            "WINDIR",
            "HOME",
            "USERPROFILE",
            "LOCALAPPDATA",
            "APPDATA",
            "COMSPEC",
            "PATHEXT",
            "LANG",
            "LC_ALL",
            "PGUSER",
            "PGPORT",
            "PGHOST",
            "PGDATABASE",
            "PGPASSWORD",
            "PGPASSFILE",
            "PGCLIENTENCODING",
        }
    }
    env.update(PYTHONUTF8="1", DBT_SEND_ANONYMOUS_USAGE_STATS="false")
    input_data["candidate_id"] = candidate.hex
    process = subprocess.run(
        [str(PYTHON), str(ROOT / "orchestration" / "build.py")],
        input=json.dumps(input_data),
        text=True,
        encoding="utf-8",
        capture_output=True,
        env=env,
        cwd=ROOT,
        timeout=200,
    )
    if process.returncode:
        raise Blocked("analytics_failed")
    value: Data = json.loads(process.stdout)
    if "failure" in value:
        raise Blocked(value["failure"])
    value["cash"] = input_data["snap"]["cash"]
    value["times"] = {"extract": elapsed, **value["times"]}
    s.Release.model_validate(value)
    return value


def runs(db: Session, ledger: Ledger, target: UUID | None = None) -> list[s.Build]:
    """History and polling only need metadata. Never load daily rows for every run."""
    query = select(
        Job.id,
        Job.status,
        Job.payload["version"].as_integer().label("version"),
        Job.payload["full"].as_boolean().label("full"),
        Job.payload["since"].as_string().label("since"),
        Job.error_code.label("error"),
        Job.created_at,
        Job.finished_at,
        Job.payload["ms"].as_integer().label("ms"),
        Job.payload["result"]["checksum"].as_string().label("checksum"),
    ).filter_by(**scope(ledger), kind="pipeline")
    if target is not None:
        query = query.where(Job.id == target)
    else:
        query = query.order_by(
            Job.status.in_(("running", "queued")).desc(), Job.created_at.desc(), Job.id.desc()
        ).limit(10)
    return [s.Build.model_validate(row) for row in db.execute(query).mappings()]


def enqueue(db: Session, p: Portfolio, ledger: Ledger, now: datetime, b: s.Launch) -> Job:
    if b.since and b.full:
        raise Blocked("conflicting_modes")
    if b.since and b.since > now.astimezone(NY).date():
        raise Blocked("future_date")
    jobs = select(Job.id).filter_by(**scope(ledger), kind="pipeline")
    full = b.full or (
        b.since is None and not db.scalar(jobs.where(Job.status == "succeeded").limit(1))
    )
    params = {
        "version": p.data_version,
        "full": full,
        "since": b.since.isoformat() if b.since else None,
    }
    # The caller locks the portfolio. Identical launches share work, but a different
    # cutoff, ledger revision or rebuild mode must never be silently accepted.
    active = db.scalar(
        select(Job)
        .filter_by(**scope(ledger), kind="pipeline")
        .where(Job.status.in_(("running", "queued")))
    )
    if active:
        if any(active.payload.get(k) != v for k, v in params.items()):
            raise Blocked("pipeline_in_progress")
        return active
    job = Job(
        **scope(ledger),
        kind="pipeline",
        dedup_key=str(uuid4()),
        payload=params,
        available_at=now,
        created_at=now,
    )
    db.add(job)
    db.flush()
    return job


def show(j: Job) -> s.Build:
    return s.Build(
        id=j.id,
        status=j.status,
        version=j.payload["version"],
        full=j.payload["full"],
        since=j.payload.get("since"),
        error=j.error_code,
        created_at=j.created_at,
        finished_at=j.finished_at,
        ms=j.payload.get("ms"),
        checksum=j.payload.get("result", {}).get("checksum"),
    )
