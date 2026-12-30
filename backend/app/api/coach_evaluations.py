"""TraceDance for DeepSeek coaching. Local checks, opt-in paired generations."""

from datetime import datetime
from typing import Literal, cast
from uuid import UUID

from fastapi import Request
from pydantic import BaseModel, Field
from sqlalchemy import select

from app import accelerator
from app.domain.csv_import import NY, digest
from app.errors import Problem
from app.models import Ledger, Receipt
from app.models.bench import CoachCase, CoachTrace, CoachVote
from app.models.positions import Decision
from app.schemas import Failure, Input, Response
from app.services import coach_regression as lane
from app.services import deepseek as ds
from app.services.coach_scoring import RUBRIC, Probe, Screening, Vote, direction, topic
from app.services.history import scope
from app.services.memory import own
from app.services.transactions import respond, write

from .insights import Commentary, FocusView, Generation, browser, prepare
from .review import access
from .routes import Db, Key
from .routes import router as router

ROOT = "/{portfolio_id}/evaluations/deepseek"


class ScreeningRow(BaseModel):
    id: UUID
    when: datetime
    version: str
    prompt_hash: str | None
    origin: str
    focus: FocusView
    data_version: int
    answer: ds.Interpretation | None
    grade: Screening
    round_id: UUID | None
    vote: Vote | None
    direction: Probe


class Exercise(BaseModel):
    fingerprint: str
    scene: str
    lang: ds.Lang
    fields: dict[str, str]
    source_id: UUID | None
    cause: str | None
    case_id: UUID | None
    seal: str | None
    frozen: datetime | None
    entries: list[ScreeningRow]


class CoachBoard(BaseModel):
    exercises: list[Exercise]
    model: str
    rubric: str
    audit: str
    configured: bool
    pending: int


class Scan(Input):
    pass


class ReplayCoach(Input):
    case_id: UUID
    seal: str = Field(min_length=64, max_length=64)
    consent: Literal[True]


class RateCoach(Input):
    trace_id: UUID
    judgement: Vote


class CoachChange(BaseModel):
    round_id: UUID | None = None
    restored: int = 0
    unmatched: int = 0


def legacy(db: Db, ledger: Ledger, known: set[UUID]) -> list[Receipt]:
    path = f"/api/v1/portfolios/{ledger.portfolio_id}/insights/generate"
    return [
        h
        for h in db.scalars(
            select(Receipt)
            .filter_by(owner_id=ledger.owner_id, path=path, method="POST")
            .where(Receipt.response["data"]["trace_id"].astext.is_(None))
            .order_by(Receipt.created_at)
        )
        if UUID(h.response["meta"]["request_id"]) not in known
    ]


@router.get(ROOT, operation_id="R57")
def board(req: Request, db: Db, portfolio_id: UUID) -> Response[CoachBoard]:
    p, ledger = access(req, db, portfolio_id)
    ids = scope(ledger)
    cases = {c.fingerprint: c for c in db.scalars(select(CoachCase).filter_by(**ids))}
    votes = {
        v.trace_id: cast(Vote, v.judgement)
        for v in db.scalars(
            select(CoachVote).filter_by(**ids).order_by(CoachVote.created_at, CoachVote.id)
        )
    }
    groups: dict[str, Exercise] = {}
    known = set()
    for row in db.scalars(
        select(CoachTrace)
        .filter_by(**ids)
        .order_by(CoachTrace.created_at.desc(), CoachTrace.origin, CoachTrace.id)
    ):
        known.add(row.id)
        fp = row.fingerprint
        if fp not in groups:
            c = cases.get(fp)
            groups[fp] = Exercise(
                fingerprint=fp,
                scene=topic(row.public_input),
                lang=row.focus["lang"],
                fields=row.public_input,
                source_id=c.source_id if c else None,
                cause=c.manifest.get("cause") if c else None,
                case_id=c.id if c else None,
                seal=c.manifest_hash if c else None,
                frozen=c.created_at if c else None,
                entries=[],
            )
        groups[fp].entries.append(
            ScreeningRow(
                id=row.id,
                when=row.created_at,
                origin=row.origin,
                version=row.version,
                prompt_hash=row.prompt_hash,
                focus=FocusView.model_validate(row.focus),
                data_version=row.data_version,
                answer=ds.Interpretation.model_validate(row.answer) if row.answer else None,
                grade=Screening.model_validate(row.grade),
                round_id=row.round_id,
                vote=votes.get(row.id),
                direction=direction(row.public_input, row.answer["experiment"])
                if row.answer
                else "unknown",
            )
        )
    return respond(
        req,
        CoachBoard(
            exercises=list(groups.values()),
            model=ds.MODEL,
            rubric=RUBRIC,
            audit="direction-1",
            configured=bool(req.app.state.deepseek_key),
            pending=len(legacy(db, ledger, known)),
        ),
        p,
    )


def recover(receipt: Receipt, a: Commentary, orders: list[UUID]) -> FocusView | None:
    # Old receipts retain the focus hash, not the original request body.
    def match(focus: FocusView) -> bool:
        return receipt.request_hash == digest(
            Generation(focus=focus, signature=a.signature, consent=True)
        )

    for day in {receipt.created_at.astimezone(NY).date(), receipt.created_at.date()}:
        x = FocusView(day=day, lang=a.lang)
        if match(x):
            return x
    for order in orders:
        for mode in ("later", "then"):
            x = FocusView(decision=order, view=mode, lang=a.lang)
            if match(x):
                return x
    return None


@router.post(ROOT + "/scan", operation_id="R58")
def restore(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: Scan
) -> Response[CoachChange]:
    browser(req)

    def act(now: datetime) -> Response[CoachChange]:
        p, ledger = access(req, db, portfolio_id, True)
        known = set(db.scalars(select(CoachTrace.id).filter_by(**scope(ledger))))
        old = legacy(db, ledger, known)
        orders = list(
            db.scalars(
                select(Decision.id)
                .filter_by(**scope(ledger))
                .order_by(Decision.trade_date.desc(), Decision.id)
                .limit(10000)
            )
        )
        count = 0
        for h in old:
            if h.response["meta"]["data_version"] != p.data_version:
                continue
            a = Commentary.model_validate(h.response["data"])
            x = recover(h, a, orders)
            if not x:
                continue
            try:
                _, item = prepare(req, db, p.id, x)
            except Problem:
                continue
            # Refuse changes in ledger facts or unsupported prompt generations. This
            # reconstructs approved indicators, not a byte-for-byte historical prompt.
            focus = x.model_dump(mode="json")
            versions = (
                "execution-review-2",
                "execution-review-3",
                "execution-review-4",
                ds.VERSION,
            )
            ver = next(
                (
                    v
                    for v in versions
                    if a.signature
                    == digest(
                        [
                            v,
                            ds.MODEL,
                            p.id,
                            p.data_version,
                            focus,
                            (item.facts | item.breakdown.facts if v == ds.VERSION else item.facts),
                        ]
                    )
                ),
                None,
            )
            if not ver or not set(a.result.evidence) <= item.preview.keys():
                continue
            lane.record(
                db,
                ledger,
                trace=UUID(h.response["meta"]["request_id"]),
                now=a.created,
                version=ver,
                focus=focus,
                data_version=p.data_version,
                signature=a.signature,
                inputs=item.preview if ver == ds.VERSION else ds.outbound(item.facts),
                answer=a.result,
                restored_at=now,
            )
            count += 1
        return respond(req, CoachChange(restored=count, unmatched=len(old) - count), p)

    return write(req, db, key, body, 200, CoachChange, act, portfolio_id)


@router.post(ROOT + "/play", operation_id="R59", responses={429: {"model": Failure}})
def run_pair(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: ReplayCoach
) -> Response[CoachChange]:
    browser(req)

    def act(now: datetime) -> Response[CoachChange]:
        p, ledger = access(req, db, portfolio_id)
        if p.archived_at:
            raise Problem(409, "archived")
        case = own(db, ledger, CoachCase, body.case_id)
        source = own(db, ledger, CoachTrace, case.source_id)
        with accelerator.lock(accelerator.for_db(db), [p.owner_id, "evaluation", case.id]):
            round_id = lane.play(
                db, ledger, case, source, body.seal, now, req.app.state.deepseek_key, key
            )
        return respond(req, CoachChange(round_id=round_id), p)

    return write(req, db, key, body, 200, CoachChange, act, portfolio_id)


@router.post(ROOT + "/feedback", operation_id="R60")
def vote(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: RateCoach
) -> Response[CoachChange]:
    browser(req)

    def act(now: datetime) -> Response[CoachChange]:
        p, ledger = access(req, db, portfolio_id, True)
        trace = own(db, ledger, CoachTrace, body.trace_id)
        if not trace.answer:
            raise Problem(409, "insufficient_evidence")
        lane.feedback(db, ledger, trace, body.judgement, now)
        return respond(req, CoachChange(), p)

    return write(req, db, key, body, 200, CoachChange, act, portfolio_id)
