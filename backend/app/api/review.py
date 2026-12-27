from datetime import date, datetime, time
from uuid import UUID, uuid4

from fastapi import Request
from pydantic import AwareDatetime
from sqlalchemy import func, select

from app.domain.csv_import import NY
from app.errors import Problem
from app.models import Ledger, Portfolio
from app.models.agent import Feedback, Run, Tool
from app.models.memory import Action, Evidence, Item, Job, Note
from app.models.positions import Cycle, Decision
from app.repositories.ledger import page, resolve
from app.schemas import Page, Response
from app.schemas import review as s
from app.services import debrief
from app.services.assistant import freeze, nominate
from app.services.habits import study
from app.services.history import scope
from app.services.memory import attach, doc, notes, order, own, packet, save_note, schedule, stamp
from app.services.transactions import mutable, respond, write

from .routes import Cursor, Db, Key, Limit
from .routes import router as router


def access(req: Request, db: Db, pid: UUID, edit: bool = False) -> tuple[Portfolio, Ledger]:
    return (mutable if edit else resolve)(db, req.app.state.settings.owner_id, pid)


@router.get("/{portfolio_id}/theses", operation_id="R20")
def theses(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    symbol: s.Symbol | None = None,
    cycle_id: UUID | None = None,
    as_of: AwareDatetime | None = None,
    history: bool = False,
) -> Response[s.Notes]:
    p, ledger = access(req, db, portfolio_id)
    return respond(
        req,
        s.Notes(
            items=[
                s.Thesis.model_validate(n)
                for n in notes(
                    db, ledger, symbol, as_of or req.app.state.clock(), history, cycle_id
                )
            ]
        ),
        p,
    )


def store_note(db: Db, ledger: Ledger, n: Note) -> s.Thesis:
    if n.kind == "thesis" and not n.condition:
        raise Problem(422, "condition_required")
    if n.kind == "recollection" and n.review_at:
        raise Problem(422, "invalid_review_date")
    save_note(db, ledger, n)
    return s.Thesis.model_validate(n)


@router.post("/{portfolio_id}/theses", operation_id="R21", status_code=201)
def new_note(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: s.NewNote
) -> Response[s.Thesis]:
    def act(now: datetime) -> Response[s.Thesis]:
        p, ledger = access(req, db, portfolio_id, True)
        cycle = None
        if body.decision_id:
            d, r = order(db, ledger, body.decision_id)
            if d.symbol != body.symbol:
                raise Problem(422, "wrong_symbol")
            cycle = r.cycle_id
        else:
            cycle = db.scalar(
                select(Cycle.id)
                .filter_by(**scope(ledger), symbol=body.symbol)
                .order_by(Cycle.created_at.desc())
            )
        n = Note(**scope(ledger), **body.model_dump(), cycle_id=cycle, recorded_at=now, version=1)
        return respond(req, store_note(db, ledger, n), p)

    return write(req, db, key, body, 201, s.Thesis, act, portfolio_id)


@router.post("/{portfolio_id}/theses/{id}/versions", operation_id="R22", status_code=201)
def revise(
    req: Request, db: Db, portfolio_id: UUID, id: UUID, key: Key, body: s.ChangeNote
) -> Response[s.Thesis]:
    def act(now: datetime) -> Response[s.Thesis]:
        p, ledger = access(req, db, portfolio_id, True)
        old = own(db, ledger, Note, id)
        if (
            old.version != body.version
            or old.closed_at
            or db.scalar(
                select(Note.id)
                .filter_by(**scope(ledger), note_key=old.note_key)
                .where(Note.version > old.version)
            )
        ):
            raise Problem(409, "version_conflict")
        close = body.action == "close"
        if not close and not body.model_fields_set.intersection({"body", "review_at", "condition"}):
            raise Problem(422, "missing_change")
        for item in db.scalars(
            select(Item)
            .filter_by(**scope(ledger), rule="thesis", source_id=id)
            .where(Item.status.in_(["pending", "snoozed"]))
        ):
            item.status = "superseded"
            item.snoozed_until = None
            item.version += 1
        n = Note(
            **scope(ledger),
            note_key=old.note_key,
            symbol=old.symbol,
            kind=old.kind,
            body=body.body or old.body,
            condition=body.condition or old.condition,
            review_at=body.review_at if "review_at" in body.model_fields_set else old.review_at,
            decision_id=old.decision_id,
            cycle_id=old.cycle_id,
            closed_at=now if close else None,
            recorded_at=now,
            version=old.version + 1,
        )
        return respond(req, store_note(db, ledger, n), p)

    return write(req, db, key, body, 201, s.Thesis, act, portfolio_id)


@router.post("/{portfolio_id}/evidence", operation_id="R23", status_code=201)
def add_doc(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: s.NewDocument
) -> Response[s.Document]:
    def act(now: datetime) -> Response[s.Document]:
        p, ledger = access(req, db, portfolio_id, True)
        prev = db.scalar(
            select(Evidence)
            .filter_by(**scope(ledger), symbol=body.symbol, evidence_key=body.evidence_key)
            .order_by(Evidence.version.desc())
        )
        if body.supersedes_id != (prev.id if prev else None) or (prev and prev.kind != body.kind):
            raise Problem(409, "version_conflict")
        try:
            at = (
                datetime.combine(date.fromisoformat(body.published_at), time.min, NY)
                if body.precision == "day"
                else datetime.fromisoformat(body.published_at)
            )
            if not at.tzinfo or at.microsecond:
                raise ValueError()
        except ValueError as exc:
            raise Problem(422, "invalid_time") from exc
        e = Evidence(
            **scope(ledger),
            **body.model_dump(exclude={"published_at"}),
            published_at=at,
            ingested_at=now,
            version=prev.version + 1 if prev else 1,
        )
        attach(db, ledger, e)
        return respond(req, doc(e), p)

    return write(req, db, key, body, 201, s.Document, act, portfolio_id)


@router.get("/{portfolio_id}/decisions/{id}/evidence", operation_id="R24")
def materials(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    id: UUID,
    view: s.View = "then",
    decision_version: int | None = None,
) -> Response[s.Packet]:
    p, ledger = access(req, db, portfolio_id)
    d, r = order(db, ledger, id, decision_version)
    return respond(req, packet(db, ledger, d, r, view, req.app.state.clock()), p)


@router.get("/{portfolio_id}/reviews", operation_id="R25")
def reviews(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    status: str = "pending",
    symbol: s.Symbol | None = None,
    limit: Limit = 25,
    cursor: Cursor = None,
) -> Response[s.Queue]:
    p, ledger = access(req, db, portfolio_id)
    q = select(Item).filter_by(**scope(ledger), status=status)
    if symbol:
        q = q.filter_by(symbol=symbol)
    groups = list(
        db.execute(
            q.with_only_columns(Item.symbol, func.count(), func.max(Item.event_at))
            .group_by(Item.symbol)
            .order_by(func.max(Item.event_at).desc(), Item.symbol)
        )
    )
    names = [a for a, _, _ in groups]
    cards = []
    if cursor and cursor not in names:
        raise Problem(422, "invalid_cursor")
    start = names.index(cursor) if cursor else 0
    for a in names[start : start + limit]:
        children = [
            s.Review.model_validate(v)
            for v in db.scalars(q.filter_by(symbol=a).order_by(Item.event_at.desc(), Item.id))
        ]
        cards.append(s.Card(symbol=a, reasons=[c.reason for c in children], children=children))
    return respond(
        req,
        s.Queue(
            items=cards,
            item_count=sum(n for _, n, _ in groups),
            card_count=len(groups),
            next_cursor=names[start + limit] if len(groups) > start + limit else None,
        ),
        p,
    )


@router.post("/{portfolio_id}/reviews/{id}/actions", operation_id="R26")
def action(
    req: Request, db: Db, portfolio_id: UUID, id: UUID, key: Key, body: s.Do
) -> Response[s.Review]:
    def act(now: datetime) -> Response[s.Review]:
        p, ledger = access(req, db, portfolio_id, True)
        i = own(db, ledger, Item, id)
        if i.status != "pending" or i.version != body.version:
            raise Problem(409, "version_conflict")
        if body.action == "ignore" and not body.reason:
            raise Problem(422, "reason_required")
        if body.action == "snooze":
            if not body.until or body.until <= now:
                raise Problem(422, "invalid_time")
            schedule(db, ledger, "wake", i.id, body.until, i.version)
        elif body.until:
            raise Problem(422, "invalid_time")
        i.status = {"complete": "completed", "ignore": "ignored", "snooze": "snoozed"}[body.action]
        i.version += 1
        i.snoozed_until = body.until
        db.add(Action(**scope(ledger), item_id=id, created_at=now, **body.model_dump()))
        return respond(req, s.Review.model_validate(i), p)

    return write(req, db, key, body, 200, s.Review, act, portfolio_id)


@router.get("/{portfolio_id}/reviews/{id}", operation_id="R27")
def review(req: Request, db: Db, portfolio_id: UUID, id: UUID) -> Response[s.ReviewDetail]:
    p, ledger = access(req, db, portfolio_id)
    i = own(db, ledger, Item, id)
    events = [
        dict(action=a.action, reason=a.reason, at=a.created_at, until=a.until)
        for a in db.scalars(
            select(Action).filter_by(**scope(ledger), item_id=id).order_by(Action.version)
        )
    ]
    ids = list(
        db.scalars(
            select(Decision.id)
            .filter_by(**scope(ledger), symbol=i.symbol)
            .order_by(Decision.trade_date.desc())
            .limit(30)
        )
    )
    return respond(
        req,
        s.ReviewDetail(
            **s.Review.model_validate(i).model_dump(),
            actions=events,
            related_decisions=[i.source_id] if i.rule == "habit" else ids,
            evidence_refs=[i.source_id] if i.rule in ("earnings", "notice") else [],
        ),
        p,
    )


@router.get("/{portfolio_id}/evidence/{id}", operation_id="R28")
def document(req: Request, db: Db, portfolio_id: UUID, id: UUID) -> Response[s.Document]:
    p, ledger = access(req, db, portfolio_id)
    return respond(req, doc(own(db, ledger, Evidence, id)), p)


@router.get("/{portfolio_id}/review-index", operation_id="R52")
def review_index(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    symbol: s.Symbol | None = None,
    day: date | None = None,
) -> Response[s.ReviewIndex]:
    p, ledger = access(req, db, portfolio_id)
    book = study(db, p, ledger, req.app.state.clock())
    index = debrief.review_index(book, req.app.state.settings.ai_mode == "local", symbol, day)
    # List the latest attempt for each order without loading stored model prompts.
    query = (
        select(
            Run.id.label("run"),
            Run.decision_id.label("decision"),
            Decision.symbol,
            Decision.trade_date,
            Decision.side,
            Run.view,
            Run.mode,
            Job.status,
            Run.created_at,
            func.row_number()
            .over(partition_by=Run.decision_id, order_by=(Run.created_at.desc(), Run.id.desc()))
            .label("rank"),
        )
        .select_from(Run)
        .join(Decision, Decision.id == Run.decision_id)
        .join(Job, Job.id == Run.job_id)
        .where(
            Run.portfolio_id == p.id,
            Run.ledger_id == ledger.id,
            Decision.portfolio_id == p.id,
            Decision.ledger_id == ledger.id,
            Job.portfolio_id == p.id,
            Job.ledger_id == ledger.id,
        )
    )
    if symbol:
        query = query.where(Decision.symbol == symbol)
    if day:
        query = query.where(Decision.trade_date == day)
    latest = query.subquery()
    recent = (
        select(latest)
        .where(latest.c.rank == 1)
        .order_by(latest.c.created_at.desc(), latest.c.run.desc())
        .limit(6)
    )
    index.recent = [
        s.RecentReview.model_validate({**row, "trade_date": row["trade_date"].isoformat()})
        for row in db.execute(recent).mappings()
    ]
    return respond(req, index, p)


@router.get("/{portfolio_id}/decisions/{id}/analysis", operation_id="R53")
def order_analysis(
    req: Request, db: Db, portfolio_id: UUID, id: UUID, view: s.View = "then"
) -> Response[s.AnalysisResult]:
    p, ledger = access(req, db, portfolio_id)
    d, r = order(db, ledger, id)
    study_result = debrief.analyze(db, p, ledger, d, r, req.app.state.clock(), view == "later")
    return respond(
        req,
        s.AnalysisResult(
            analysis=study_result, local_enabled=req.app.state.settings.ai_mode == "local"
        ),
        p,
    )


@router.post("/{portfolio_id}/decisions/{id}/review-runs", operation_id="R29", status_code=202)
def ask(
    req: Request, db: Db, portfolio_id: UUID, id: UUID, body: s.Ask, key: Key
) -> Response[s.Started]:
    def act(now: datetime) -> Response[s.Started]:
        p, ledger = access(req, db, portfolio_id, True)
        if body.mode not in ("fixed", req.app.state.settings.ai_mode):
            raise Problem(409, "provider_disabled")
        d, r = order(db, ledger, id)
        if body.parent_run_id and own(db, ledger, Run, body.parent_run_id).decision_id != id:
            raise Problem(404, "not_found")
        rid = uuid4()
        j = schedule(db, ledger, "review", rid, now)
        freeze(db, p, ledger, d, r, body, now, j, rid)
        return respond(req, s.Started(id=rid, status="queued"), p)

    return write(req, db, key, body, 202, s.Started, act, portfolio_id)


def public(db: Db, ledger: Ledger, p: Portfolio, r: Run) -> s.RunOut:
    j = own(db, ledger, Job, r.job_id)
    ok = r.validation_status == "passed" and j.status == "succeeded"
    stale = r.data_version != p.data_version or r.input_snapshot["stamp"] != stamp(
        db, ledger, own(db, ledger, Decision, r.decision_id).symbol
    )
    return s.RunOut(
        **{
            k: getattr(r, k)
            for k in s.RunOut.model_fields
            if hasattr(r, k) and k not in ("output", "citations")
        },
        output=s.ReviewText.model_validate(r.output) if ok else None,
        citations=[s.Ref.model_validate(c) for c in r.citations] if ok else [],
        status=j.status,
        stale=stale,
        trace=list(
            db.scalars(
                select(Tool.tool_name).filter_by(**scope(ledger), run_id=r.id).order_by(Tool.seq)
            )
        ),
        feedback_count=db.scalar(
            select(func.count()).select_from(Feedback).filter_by(**scope(ledger), run_id=r.id)
        )
        or 0,
    )


@router.get("/{portfolio_id}/review-runs/{id}", operation_id="R30")
def get_run(req: Request, db: Db, portfolio_id: UUID, id: UUID) -> Response[s.RunOut]:
    p, ledger = access(req, db, portfolio_id)
    return respond(req, public(db, ledger, p, own(db, ledger, Run, id)), p)


@router.post("/{portfolio_id}/review-runs/{id}/feedback", operation_id="R31", status_code=201)
def feedback(
    req: Request, db: Db, portfolio_id: UUID, id: UUID, body: s.ResponseNote, key: Key
) -> Response[s.FeedbackOut]:
    def act(now: datetime) -> Response[s.FeedbackOut]:
        p, ledger = access(req, db, portfolio_id, True)
        r = own(db, ledger, Run, id)
        if not r.raw_response:
            raise Problem(409, "no_answer")
        if body.citation_id and not any(str(body.citation_id) == i["id"] for i in r.citations):
            raise Problem(422, "bad_reference")
        f = Feedback(**scope(ledger), run_id=id, created_at=now, **body.model_dump())
        db.add(f)
        db.flush()
        nominate(db, r, body.category, f.id)
        return respond(req, s.FeedbackOut.model_validate(f), p)

    return write(req, db, key, body, 201, s.FeedbackOut, act, portfolio_id)


@router.get("/{portfolio_id}/decisions/{id}/review-runs", operation_id="R32")
def past(
    req: Request, db: Db, portfolio_id: UUID, id: UUID, cursor: Cursor = None, limit: Limit = 20
) -> Response[Page[s.RunOut]]:
    p, ledger = access(req, db, portfolio_id)
    own(db, ledger, Decision, id)
    q = (
        select(Run)
        .filter_by(**scope(ledger), decision_id=id)
        .order_by(Run.created_at.desc(), Run.id.desc())
    )

    def show(x: Run) -> s.RunOut:
        return public(db, ledger, p, x)

    result: Page[s.RunOut] = page(db, q, show, limit, cursor, [portfolio_id, id, "runs"])
    return respond(req, result, p)
