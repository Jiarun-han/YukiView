from datetime import date, datetime
from uuid import UUID

from fastapi import Request
from sqlalchemy import Integer, func, select

from app import accelerator
from app.domain.csv_import import NY, digest
from app.errors import Problem
from app.models import Portfolio, Receipt
from app.models.memory import Item
from app.schemas import Failure, Response
from app.schemas import coach as s
from app.services import coach, coach_focus, filings, review_history
from app.services import review_dispatch as rd
from app.services.habits import study
from app.services.history import scope
from app.services.transactions import respond, write

from .insights import browser
from .review import access
from .routes import Db, Key
from .routes import router as router

ROOT = "/{portfolio_id}/coach"


def current_focus(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    day: date | None,
    topic: review_history.Topic | None = None,
) -> tuple[Portfolio, coach_focus.CoachView]:
    p, ledger = access(req, db, portfolio_id)
    now = req.app.state.clock()
    cut = coach.boundary(day, now) if day else now
    data = review_history.focus(db, ledger, cut)
    item = coach_focus.prepare(
        data,
        [p.id, ledger.id, p.data_version, day or cut.astimezone(NY).date()],
        bool(req.app.state.deepseek_key),
        topic,
    )
    path = req.url.path.removesuffix("/analyze") + "/analyze"
    previous = db.scalar(
        select(Receipt)
        .filter_by(owner_id=req.app.state.settings.owner_id, path=path, method="POST")
        .where(Receipt.response["data"]["signature"].astext == item.signature)
        .order_by(
            Receipt.response["data"]["sequence"].astext.cast(Integer).desc().nulls_last(),
            Receipt.created_at.desc(),
            Receipt.id.desc(),
        )
        .limit(1)
    )
    if previous:
        store = accelerator.for_db(db)
        report_key = (
            store.key(
                "coaching",
                [
                    p.owner_id,
                    p.id,
                    p.data_version,
                    item.signature,
                    previous.id,
                    previous.response["data"],
                ],
            )
            if store
            else ""
        )
        item.report = store.load(report_key, coach_focus.CoachAnswer) if store else None
        if not item.report:
            item.report = coach_focus.CoachAnswer.model_validate(previous.response["data"])
            if store:
                store.put(report_key, item.report.model_dump_json().encode(), 600)
    marker = rd.latest(db, p.owner_id, digest(["coach", item.signature]))
    last = item.report
    rd.present(
        item.dispatch,
        item.signature,
        now,
        last.attempt if last else None,
        last.issue if last else None,
        marker,
        complete=bool(last and not last.issue),
    )
    if marker and item.dispatch.attempt != (last.attempt if last else None):
        item.report = coach_focus.CoachAnswer(
            signature=item.signature,
            attempt=marker.response["attempt"],
            issue="uncertain",
            sequence=marker.response["sequence"],
        )
    return p, item


@router.get(ROOT + "/focus", operation_id="R65")
def recent_focus(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    day: date | None = None,
    topic: review_history.Topic | None = None,
) -> Response[coach_focus.CoachView]:
    p, item = current_focus(req, db, portfolio_id, day, topic)
    return respond(req, item, p)


@router.post(ROOT + "/focus/analyze", operation_id="R66", responses={429: {"model": Failure}})
def analyze_focus(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: coach_focus.RequestFocus
) -> Response[coach_focus.CoachAnswer]:
    browser(req)

    def act(now: datetime) -> Response[coach_focus.CoachAnswer]:
        if not db.scalar(select(func.pg_try_advisory_xact_lock(int(portfolio_id.hex[:15], 16)))):
            raise Problem(409, "in_progress")
        p, view = current_focus(req, db, portfolio_id, body.day, body.topic)
        if p.archived_at:
            raise Problem(409, "archived")
        if view.signature != body.signature:
            raise Problem(409, "brief_changed")
        if not view.eligible:
            raise Problem(409, "insufficient_evidence")
        if view.report and body.intent in ("generate", None, "read_saved"):
            if body.intent == "read_saved" and body.previous_attempt != view.report.attempt:
                raise Problem(409, "brief_changed")
            return respond(req, view.report, p)
        with accelerator.lock(accelerator.for_db(db), [p.owner_id, "coach", view.signature]):
            attempt = rd.reserve(
                db,
                p.owner_id,
                digest(["coach", view.signature]),
                now,
                view.signature,
                view.dispatch,
                body.intent,
                body.confirmation_id,
                body.previous_attempt,
            )
            return respond(req, coach_focus.analyze(view, req.app.state.deepseek_key, attempt), p)

    return write(req, db, key, body, 200, coach_focus.CoachAnswer, act, portfolio_id)


@router.get(ROOT, operation_id="R45")
def daily(req: Request, db: Db, portfolio_id: UUID, day: date | None = None) -> Response[s.Brief]:
    p, ledger = access(req, db, portfolio_id)
    now = req.app.state.clock()
    brief, _, _ = coach.report(
        db,
        p,
        ledger,
        day or now.astimezone(NY).date(),
        now,
        req.app.state.settings.ai_mode == "local",
    )
    return respond(req, brief, p)


@router.get(ROOT + "/cycles/{cid}", operation_id="R46")
def cycle(
    req: Request, db: Db, portfolio_id: UUID, cid: UUID, day: date
) -> Response[s.ReviewCycle]:
    p, ledger = access(req, db, portfolio_id)
    return respond(req, coach.detail(db, p, ledger, day, req.app.state.clock(), cid), p)


@router.post(ROOT + "/brief", operation_id="R47", status_code=202)
def compose(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: s.LaunchBrief
) -> Response[s.Coaching]:
    def act(now: datetime) -> Response[s.Coaching]:
        p, ledger = access(req, db, portfolio_id, True)
        if req.app.state.settings.ai_mode != "local":
            raise Problem(409, "provider_disabled")
        return respond(req, coach.public(coach.launch(db, p, ledger, body, now)), p)

    return write(req, db, key, body, 202, s.Coaching, act, portfolio_id)


@router.post(ROOT + "/follow", operation_id="R48")
def follow(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: s.Follow
) -> Response[s.Followed]:
    def act(now: datetime) -> Response[s.Followed]:
        p, ledger = access(req, db, portfolio_id, True)
        brief, a, _ = coach.report(db, p, ledger, body.day, now, False)
        if brief.fingerprint != body.fingerprint:
            raise Problem(409, "brief_changed")
        if body.kind == "habit":
            trip = next(
                (x for x in a.trips if any(f.decision == body.source for f in a.fills[x.id])), None
            )
            if not trip:
                raise Problem(404, "not_found")
            symbol = trip.symbol
            reason = f"{symbol} · {trip.entry.astimezone(NY).date()} · 核对当时的计划与执行记录"
        else:
            event = next(
                (e for e in brief.events if e.id == body.source and e.kind == body.kind), None
            )
            if not event:
                raise Problem(404, "not_found")
            symbol = event.symbol
            reason = event.label
        ids = dict(**scope(ledger), rule=body.kind, source_id=body.source)
        item = db.scalar(select(Item).filter_by(**ids))
        if not item:
            item = Item(**ids, symbol=symbol, event_at=now, reason=reason)
            db.add(item)
            db.flush()
        return respond(req, s.Followed(id=item.id, status=item.status), p)

    return write(req, db, key, body, 200, s.Followed, act, portfolio_id)


@router.post(ROOT + "/filings", operation_id="R49")
def filing_sync(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: s.FilingRequest
) -> Response[s.FilingResult]:
    def act(now: datetime) -> Response[s.FilingResult]:
        p, ledger = access(req, db, portfolio_id, True)
        a = study(db, p, ledger, now)
        if body.symbol not in a.positions:
            raise Problem(404, "not_held")
        return respond(req, filings.sync(db, ledger, body.symbol, body.cik.zfill(10), now), p)

    return write(req, db, key, body, 200, s.FilingResult, act, portfolio_id)
