"""Local credentials and versioned analysis for the local workspace."""

from datetime import date, datetime
from typing import Literal
from uuid import UUID

from fastapi import Request
from pydantic import BaseModel, SecretStr
from sqlalchemy import func, select

from app import accelerator
from app.domain.csv_import import digest
from app.errors import Problem
from app.models import Portfolio, Receipt
from app.schemas import Failure, Input, Response
from app.services import coach, coach_regression, debrief, deepseek, quota, replay, vault
from app.services.exposure import Breakdown, describe
from app.services.habits import study
from app.services.memory import order
from app.services.reading import Reading, audit
from app.services.transactions import respond, write

from .review import access
from .routes import Db, Key
from .routes import router as router

ROOT = "/{portfolio_id}/insights"


class SessionCredential(Input):
    key: SecretStr | None


class ProviderStatus(BaseModel):
    configured: bool
    persistent: bool
    model: str = deepseek.MODEL


class FocusView(Input):
    day: date | None = None
    decision: UUID | None = None
    view: Literal["then", "later"] = "then"
    lang: deepseek.Lang = "zh"


class Generation(Input):
    focus: FocusView
    signature: str
    consent: Literal[True]


class Commentary(BaseModel):
    reading: Reading | None = None
    trace_id: UUID | None = None
    result: deepseek.Interpretation
    created: datetime
    signature: str
    lang: deepseek.Lang


class Insight(ProviderStatus):
    breakdown: Breakdown
    facts: dict[str, str]
    comparison: dict[str, str]
    preview: dict[str, str]
    signature: str
    saved: Commentary | None = None


def browser(req: Request) -> None:
    if (
        req.headers.get("origin") not in req.app.state.settings.origins
        or req.headers.get("content-type", "").split(";")[0] != "application/json"
    ):
        raise Problem(403, "invalid_origin")


def prepare(req: Request, db: Db, pid: UUID, x: FocusView) -> tuple[Portfolio, Insight]:
    p, ledger = access(req, db, pid)
    now = req.app.state.clock()
    if (x.decision is None) == (x.day is None):
        raise Problem(422, "invalid_input")
    if x.decision:
        d, r = order(db, ledger, x.decision)
        if not r.last_at or r.last_at > now or r.sequence_uncertain or r.interleaved:
            raise Problem(409, "insufficient_evidence")
        book = study(db, p, ledger, now if x.view == "later" else r.last_at)
        if not debrief.explain(book, d.id, d.symbol, r.filled_quantity, x.view == "later"):
            raise Problem(409, "insufficient_evidence")
        facts = replay.trade(book, x.decision, x.view == "later")
        breakdown = describe(book, x.decision, d.symbol)
    else:
        assert x.day
        book = study(db, p, ledger, coach.boundary(x.day, now))
        facts = replay.portfolio(book)
        breakdown = describe(book)
    # Keep the original ledger fields separate from the versioned diagnosis.
    evidence = {**facts, **breakdown.facts}
    signature = digest(
        [
            deepseek.VERSION,
            deepseek.MODEL,
            p.id,
            p.data_version,
            x.model_dump(mode="json"),
            evidence,
        ]
    )
    return p, Insight(
        facts=facts,
        breakdown=breakdown,
        comparison=replay.equal_budget(book) if x.day else {},
        preview=deepseek.outbound(evidence),
        signature=signature,
        configured=bool(req.app.state.deepseek_key),
        persistent=vault.location(req.app.state.settings) is not None,
    )


@router.get(ROOT, operation_id="R54")
def insights(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    lang: deepseek.Lang = "zh",
    day: date | None = None,
    decision: UUID | None = None,
    view: Literal["then", "later"] = "then",
) -> Response[Insight]:
    p, item = prepare(
        req, db, portfolio_id, FocusView(day=day, decision=decision, view=view, lang=lang)
    )
    previous = db.scalar(
        select(Receipt)
        .filter_by(
            owner_id=req.app.state.settings.owner_id, path=req.url.path + "/generate", method="POST"
        )
        .where(Receipt.response["data"]["signature"].astext == item.signature)
        .order_by(Receipt.created_at.desc())
        .limit(1)
    )
    if previous:
        item.saved = Commentary.model_validate(previous.response["data"])
        item.saved.reading = audit(item.preview, item.saved.result)
        item.saved.trace_id = UUID(previous.response["meta"]["request_id"])
    return respond(req, item, p)


@router.post(ROOT + "/generate", operation_id="R55", responses={429: {"model": Failure}})
def generate(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: Generation
) -> Response[Commentary]:
    browser(req)

    def act(now: datetime) -> Response[Commentary]:
        p, item = prepare(req, db, portfolio_id, body.focus)
        if p.archived_at:
            raise Problem(409, "archived")
        if item.signature != body.signature:
            raise Problem(409, "brief_changed")
        if item.facts.get("rounds") == "0":
            raise Problem(409, "insufficient_evidence")
        if not db.scalar(select(func.pg_try_advisory_xact_lock(int(item.signature[:15], 16)))):
            raise Problem(409, "in_progress")
        _, ledger = access(req, db, portfolio_id)
        with accelerator.lock(accelerator.for_db(db), [p.owner_id, "insight", item.signature]):
            if not req.app.state.deepseek_key:
                raise Problem(409, "deepseek_missing")
            quota.reserve(db, p.owner_id, now, req.url.path, key)
            result = deepseek.interpret(
                req.app.state.deepseek_key, {**item.facts, **item.breakdown.facts}, body.focus.lang
            )
        coach_regression.record(
            db,
            ledger,
            trace=req.state.rid,
            now=now,
            version=deepseek.VERSION,
            focus=body.focus.model_dump(mode="json"),
            data_version=p.data_version,
            signature=item.signature,
            inputs=item.preview,
            answer=result,
        )
        return respond(
            req,
            Commentary(
                trace_id=req.state.rid,
                result=result,
                reading=audit(item.preview, result),
                created=now,
                lang=body.focus.lang,
                signature=item.signature,
            ),
            p,
        )

    return write(req, db, key, body, 200, Commentary, act, portfolio_id)


@router.post(ROOT + "/session", operation_id="R56")
def configure(
    req: Request, db: Db, portfolio_id: UUID, body: SessionCredential
) -> Response[ProviderStatus]:
    browser(req)
    p, _ = access(req, db, portfolio_id)
    # Never use the receipt writer here. No key material belongs in the database.
    key = body.key.get_secret_value().strip() if body.key is not None else ""
    if body.key is not None and not (
        key.startswith("sk-")
        and len(key) in range(16, 257)
        and key.isascii()
        and key.isprintable()
        and " " not in key
    ):
        raise Problem(422, "deepseek_key")
    vault.save(req.app.state.settings, key)
    req.app.state.deepseek_key = key
    return respond(
        req,
        ProviderStatus(
            configured=bool(key), persistent=vault.location(req.app.state.settings) is not None
        ),
        p,
    )
