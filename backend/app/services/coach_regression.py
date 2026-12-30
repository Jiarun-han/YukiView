"""Local TraceDance lane for opt-in coach outputs. Never replay raw agent tools."""

import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.domain.csv_import import digest
from app.errors import Problem
from app.models import Ledger
from app.models.bench import CoachCase, CoachTrace, CoachVote
from app.services import deepseek as ds
from app.services import quota
from app.services.coach_scoring import RUBRIC, Screening, Vote, direction, grade, topic
from app.services.history import scope
from app.services.replay import Facts

ENUMS = {
    "basis": {"gross", "statement"},
    "lower": {"yes", "no"},
    "state": {"open", "closed"},
    "scope": {"at_fill", "hindsight"},
    "side": {"BUY", "SELL"},
    "lower_signal": {"limited", "mixed", "recurring", "concentrated"},
    "peer_group": {"repeated_lower", "lower", "other_add", "single"},
    "best_explains_majority": {"yes", "no"},
}


def safe(f: Facts) -> bool:
    for k, v in f.items():
        if not isinstance(v, str):
            return False
        if k in ENUMS:
            if v not in ENUMS[k]:
                return False
        elif k in ds.DIRECTION:
            if v not in ("negative", "zero", "positive"):
                return False
        elif k not in ds.SAFE or not re.fullmatch(r"-?[0-9]{1,24}(?:\.[0-9]{1,12})?", v):
            return False
    return bool(f)


def fingerprint(f: Facts, lang: ds.Lang) -> str:
    return digest([RUBRIC, ds.MODEL, lang, f])


def manifest(row: CoachTrace, cause: str) -> dict[str, Any]:
    return dict(
        rubric=RUBRIC,
        model=ds.MODEL,
        thinking=False,
        topic=topic(row.public_input),
        source=str(row.id),
        cause=cause,
        signature=row.signature,
        lang=row.focus["lang"],
        inputs=row.public_input,
        source_hash=digest(row.answer),
    )


def freeze(db: Session, ledger: Ledger, row: CoachTrace, cause: str, now: datetime) -> None:
    if row.round_id or row.grade["rubric"] != RUBRIC:
        raise Problem(409, "brief_changed")
    spec = manifest(row, cause)
    db.execute(
        insert(CoachCase)
        .values(
            **scope(ledger),
            source_id=row.id,
            fingerprint=row.fingerprint,
            created_at=now,
            manifest=spec,
            manifest_hash=digest(spec),
        )
        .on_conflict_do_nothing(index_elements=["ledger_id", "fingerprint"])
    )


def record(
    db: Session,
    ledger: Ledger,
    *,
    trace: UUID,
    now: datetime,
    version: str,
    focus: dict[str, Any],
    data_version: int,
    signature: str,
    inputs: Facts,
    answer: ds.Interpretation,
    restored_at: datetime | None = None,
) -> CoachTrace:
    restored = restored_at is not None
    captured = restored_at or now
    lang = focus["lang"]
    screening = grade(inputs, answer)
    row = CoachTrace(
        **scope(ledger),
        id=trace,
        created_at=now,
        fingerprint=fingerprint(inputs, lang),
        version=version,
        prompt_hash=None if restored else digest(ds.prompt(inputs, lang, version)),
        origin="restored" if restored else "live",
        focus=focus,
        public_input=inputs,
        signature=signature,
        data_version=data_version,
        answer=answer.model_dump(),
        grade=screening.model_dump(),
        round_id=None,
    )
    db.add(row)
    db.flush()
    if direction(inputs, answer.experiment) == "reversed":
        freeze(db, ledger, row, "reversed", captured)
    elif screening.status != "ready":
        freeze(db, ledger, row, screening.reason or screening.status, captured)
    return row


def feedback(db: Session, ledger: Ledger, row: CoachTrace, judgement: Vote, now: datetime) -> None:
    db.add(CoachVote(**scope(ledger), trace_id=row.id, judgement=judgement, created_at=now))
    if not row.round_id and judgement in ("incorrect", "vague", "irrelevant"):
        freeze(db, ledger, row, judgement, now)


def play(
    db: Session,
    ledger: Ledger,
    case: CoachCase,
    source: CoachTrace,
    expected: str,
    now: datetime,
    key: str,
    operation: UUID,
) -> UUID:
    # Only the sealed, minimal public indicators can enter the adapter. No new ledger query.
    if not {"inputs", "cause", "lang"} <= case.manifest.keys():
        raise Problem(409, "brief_changed")
    f = case.manifest["inputs"]
    lang = case.manifest["lang"]
    if (
        expected != case.manifest_hash
        or expected != digest(case.manifest)
        or case.source_id != source.id
        or source.round_id
        or lang not in ("zh", "en")
        or case.manifest != manifest(source, case.manifest["cause"])
        or case.fingerprint != fingerprint(f, lang)
        or not safe(f)
    ):
        raise Problem(409, "brief_changed")
    if not key:
        raise Problem(409, "deepseek_missing")
    if not db.scalar(select(func.pg_try_advisory_xact_lock(int(expected[:15], 16)))):
        raise Problem(409, "in_progress")
    quota.reserve(db, ledger.owner_id, now, "pair:" + str(ledger.id), operation, 2)
    group = uuid4()

    def attempt(version: str) -> tuple[ds.Interpretation | None, Screening]:
        try:
            a = ds.replay_frozen(key, f, lang, version)
        except Problem as ex:
            return None, Screening(status="error", checks={}, reason=ex.code)
        return a, grade(f, a)

    versions = (ds.VERSION, ds.CANDIDATE)
    # A and B have independent requests. Keep both outcomes even if the provider rejects one.
    with ThreadPoolExecutor(max_workers=2) as pool:
        for label, ver, (answer, result) in zip(
            ("A", "B"), versions, pool.map(attempt, versions), strict=True
        ):
            db.add(
                CoachTrace(
                    **scope(ledger),
                    created_at=now,
                    fingerprint=case.fingerprint,
                    version=ver,
                    prompt_hash=digest(ds.prompt(f, lang, ver)),
                    origin=label,
                    focus=source.focus,
                    public_input=f,
                    signature=source.signature,
                    data_version=source.data_version,
                    answer=answer.model_dump() if answer else None,
                    grade=result.model_dump(),
                    round_id=group,
                )
            )
    db.flush()
    return group
