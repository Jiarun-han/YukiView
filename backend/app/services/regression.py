"""One leased task per evaluation round, one model call per claim."""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import Problem
from app.models import Ledger
from app.models.bench import Case, Result, Suite
from app.models.memory import Job
from app.schemas.evaluations import Round
from app.services.benchmark import checked_cases, config_key, evaluate_one
from app.services.history import scope
from app.services.inference import MODEL, Data
from app.services.memory import own


def key_for(config: str, n: int) -> str:
    mode, _, version = config.split("/")
    return f"{mode}:{version}:{n}"


def round_info(db: Session, ledger: Ledger, suite: Suite) -> list[Round]:
    ids = scope(ledger)
    rows = db.execute(
        select(Result.config_key, Result.repetition, Result.created_at)
        .filter_by(**ids, suite_id=suite.id)
        .order_by(Result.created_at)
    )
    runs: dict[str, Round] = {}
    for config, n, at in rows:
        key = key_for(config, n)
        mode, _, version = config.split("/")
        title = (
            "Rule-based"
            if mode == "fixed"
            else MODEL
            if version == "instruct-2507-v1"
            else suite.manifest["model"]
        )
        if key not in runs:
            runs[key] = Round(
                key=key,
                mode=mode,
                model=title,
                repetition=n,
                status="partial",
                completed=0,
                created_at=at,
                error=None,
            )
        runs[key].completed += 1
        if runs[key].completed == 2 * len(suite.manifest["cases"]):
            runs[key].status = "succeeded"
    for j in db.scalars(
        select(Job)
        .filter_by(**ids, kind="regression")
        .where(Job.payload["suite"].astext == str(suite.id))
    ):
        key = j.payload["key"]
        runs[key] = Round(
            key=key,
            mode=j.payload["mode"],
            model=j.payload["model"],
            repetition=j.payload["repeat"],
            status=j.status,
            completed=runs[key].completed if key in runs else 0,
            created_at=j.created_at,
            error=j.error_code,
        )
    return sorted(runs.values(), key=lambda x: x.created_at, reverse=True)


def enqueue(db: Session, ledger: Ledger, suite: Suite, at: datetime, mode: str) -> Job:
    if mode != "local":
        raise Problem(409, "local_required")
    history = round_info(db, ledger, suite)
    if any(r.status in ("queued", "running") for r in history):
        raise Problem(409, "already_running")
    try:
        cases = checked_cases(db, ledger, suite)
    except ValueError as exc:
        raise Problem(409, "snapshot_changed") from exc
    repeat = max((r.repetition for r in history if r.mode == mode), default=0) + 1
    key = key_for(config_key(mode, "baseline"), repeat)
    j = Job(
        **scope(ledger),
        kind="regression",
        dedup_key=f"{suite.id}:{key}",
        created_at=at,
        available_at=at,
        payload={
            "suite": str(suite.id),
            "key": key,
            "cursor": 0,
            "size": len(cases) * 2,
            "repeat": repeat,
            "mode": mode,
            "model": MODEL if mode == "local" else "Rule-based",
            "manifest": suite.manifest_hash,
        },
    )
    db.add(j)
    db.flush()
    return j


@dataclass
class Work:
    case: Case
    identity: Data
    variant: str
    mode: str
    saved: bool

    def compute(self) -> Data:
        return {} if self.saved else evaluate_one(self.case, self.variant, self.mode)


def prepare(db: Session, ledger: Ledger, job: Job) -> Work:
    p = job.payload
    suite = own(db, ledger, Suite, UUID(p["suite"]))
    if suite.manifest_hash != p["manifest"] or (p["mode"] == "local" and p["model"] != MODEL):
        raise ValueError("config drift")
    cases = checked_cases(db, ledger, suite)
    idx = p["cursor"]
    case = cases[idx // 2]
    variant = "revised" if idx % 2 else "baseline"
    identity = dict(
        **scope(ledger),
        case_id=case.id,
        suite_id=suite.id,
        config_key=config_key(p["mode"], variant),
        repetition=p["repeat"],
    )
    saved = db.scalar(select(Result.id).filter_by(**identity)) is not None
    db.expunge(case)
    return Work(case, identity, variant, p["mode"], saved)


def finish(db: Session, job: Job, work: Work, answer: Data, end: datetime) -> bool:
    if not work.saved and not db.scalar(select(Result.id).filter_by(**work.identity)):
        db.add(Result(**work.identity, **answer))
    cursor = job.payload["cursor"] + 1
    job.payload = {**job.payload, "cursor": cursor}
    if cursor == job.payload["size"]:
        return True
    job.status = "queued"
    job.available_at = end
    job.lease_until = None
    job.lease_token = None
    job.attempts = 0
    job.version += 1
    return False
