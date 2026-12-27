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
from app.services.assistant import PROMPT_C_REMOVE
from app.services.benchmark import (
    AB,
    ABC,
    ABC_VERSION,
    checked_cases,
    config_key,
    evaluate_one,
    variants_for,
)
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
        variants = ABC if version == ABC_VERSION else AB
        title = (
            "Rule-based"
            if mode == "fixed"
            else MODEL
            if version in ("instruct-2507-v1", ABC_VERSION)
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
                variants=list(variants),
                expected=len(variants) * len(suite.manifest["cases"]),
                created_at=at,
                error=None,
            )
        runs[key].completed += 1
        if runs[key].completed == runs[key].expected:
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
            variants=j.payload.get("variants", list(AB)),
            expected=j.payload["size"],
            completed=runs[key].completed if key in runs else 0,
            created_at=j.created_at,
            error=j.error_code,
        )
    return sorted(runs.values(), key=lambda x: (x.created_at, x.repetition), reverse=True)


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
    variants = variants_for(cases)
    key = key_for(config_key(mode, "baseline", variants), repeat)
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
            "size": len(cases) * len(variants),
            "variants": list(variants),
            "c_remove": PROMPT_C_REMOVE if variants == ABC else None,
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
    # Pre-C jobs have no variant plan. Never upgrade an in-flight A/B round.
    variants = tuple(p.get("variants", AB))
    if (
        variants not in (AB, ABC)
        or (variants == ABC and variants_for(cases) != ABC)
        or p.get("c_remove") != (PROMPT_C_REMOVE if variants == ABC else None)
        or p["key"] != key_for(config_key(p["mode"], "baseline", variants), p["repeat"])
        or p["size"] != len(cases) * len(variants)
        or not 0 <= idx < p["size"]
    ):
        raise ValueError("Invalid frozen variant plan")
    case_index, variant_index = divmod(idx, len(variants))
    case = cases[case_index]
    variant = variants[variant_index]
    identity = dict(
        **scope(ledger),
        case_id=case.id,
        suite_id=suite.id,
        config_key=config_key(p["mode"], variant, variants),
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
