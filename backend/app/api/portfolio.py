from datetime import date, datetime
from typing import Annotated, Any
from uuid import UUID

from fastapi import Query, Request
from pydantic import AwareDatetime
from sqlalchemy import case, func, or_, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from app.domain.csv_import import HEADERS, NY
from app.errors import Problem
from app.models import Ledger, Portfolio, Receipt
from app.models.imports import Batch, Fill, RawRow
from app.models.positions import Decision, Part, Revision, TradeBrief
from app.models.quality import Checkpoint, Issue, IssueCheck, Snapshot
from app.repositories.ledger import page, resolve
from app.schemas import BatchOut, Confirmation, Page, Response
from app.schemas.portfolio import (
    Ack,
    Compare,
    Event,
    EventDetail,
    IssueDetail,
    IssueList,
    Overview,
    Position,
    ProblemRow,
    Result,
    Start,
    Verified,
)
from app.services import imports
from app.services.history import number, scope
from app.services.quality import Evaluation
from app.services.transactions import mutable, respond, write

from .routes import Cursor, Db, Key, Limit, portfolio_out
from .routes import router as router


def batch_info(db: Session, ledger: Ledger) -> tuple[BatchOut | None, datetime | None]:
    q = select(Batch).filter_by(**scope(ledger))
    b = db.scalar(q.order_by(Batch.created_at.desc(), Batch.id.desc()))
    ts = db.scalar(
        select(func.max(Batch.confirmed_at)).where(
            Batch.ledger_id == ledger.id, Batch.portfolio_id == ledger.portfolio_id
        )
    )
    return (BatchOut.model_validate(b) if b else None, ts)


def status_meta[T](r: Response[T], rows: list[Position]) -> Response[T]:
    r.meta.as_of = max((v.as_of for v in rows), default=None)
    r.meta.blocked = any(v.blocked for v in rows)
    statuses = {v.quality_status for v in rows}
    r.meta.quality_status = next(
        (x for x in ["mismatch", "unverified", "verified"] if x in statuses), None
    )
    return r


@router.get("/{portfolio_id}/summary", operation_id="R06")
def summary(
    req: Request, db: Db, portfolio_id: UUID, as_of: AwareDatetime | None = None
) -> Response[Overview]:
    p, lgr = resolve(db, req.app.state.settings.owner_id, portfolio_id)
    view = Evaluation(db, p, lgr)
    positions = [Position.model_validate(row) for row in view.positions(as_of)]
    latest, last = batch_info(db, lgr)
    cash = Fill.quantity * Fill.price_usd
    q = select(
        Fill.trade_date,
        func.sum(case((Fill.side == "BUY", cash), else_=0)),
        func.sum(case((Fill.side == "SELL", cash), else_=0)),
        func.count(),
    ).filter_by(**scope(lgr))
    if as_of:
        q = q.where(
            or_(
                Fill.executed_at <= as_of,
                (Fill.executed_at.is_(None)) & (Fill.trade_date < as_of.astimezone(NY).date()),
            )
        )
    activity = [
        dict(day=day, buys=number(buy), sells=number(sell), fills=count)
        for day, buy, sell, count in db.execute(
            q.group_by(Fill.trade_date).order_by(Fill.trade_date)
        )
    ]
    data = Overview.model_validate(
        dict(
            portfolio=portfolio_out(p, lgr),
            positions=positions,
            latest_import=latest,
            last_success_at=last,
            source_as_of=max((r.as_of for r in positions), default=None),
            activity=activity,
            quality_counts={"open": len(view.open), "blocked": sum(x.blocked for x in positions)},
        )
    )
    return status_meta(respond(req, data, p), positions)


@router.get("/{portfolio_id}/positions", operation_id="R10")
def positions(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    as_of: AwareDatetime | None = None,
    symbol: str | None = None,
    limit: Limit = 25,
    cursor: Cursor = None,
) -> Response[Page[Position]]:
    p, lgr = resolve(db, req.app.state.settings.owner_id, portfolio_id)
    from app.domain.csv_import import digest

    result = [
        Position.model_validate(x)
        for x in Evaluation(db, p, lgr).positions(as_of, symbol.upper() if symbol else None)
    ]
    stamp = digest([p.id, p.data_version, as_of, symbol])
    offset = 0
    if cursor:
        prefix, _, index = cursor.partition(".")
        if prefix != stamp or not index.isascii() or not index.isdigit() or len(index) > 9:
            raise Problem(409, "stale_cursor")
        offset = int(index)
    data = Page[Position](
        items=result[offset : offset + limit],
        next_cursor=f"{stamp}.{offset + limit}" if len(result) > offset + limit else None,
    )
    return status_meta(respond(req, data, p), data.items)


def event(d: Decision, r: Revision) -> Event:
    before, after = r.before_quantity, r.after_quantity
    action = "unknown"
    if (
        not r.interleaved
        and not r.sequence_uncertain
        and before is not None
        and after is not None
        and min(before, after) >= 0
    ):
        action = (
            "open"
            if before == 0
            else "close"
            if after == 0
            else "increase"
            if after > before
            else "reduce"
        )
    return Event(
        id=d.id,
        version=r.version,
        data_version=r.data_version,
        order_id=d.order_id,
        symbol=d.symbol,
        side=d.side,
        trade_date=d.trade_date,
        action=action,
        first_at=r.first_at,
        last_at=r.last_at,
        before_quantity=number(before),
        after_quantity=number(after),
        filled_quantity=number(r.filled_quantity) or "0",
        avg_price=number(r.avg_price) or "0",
        cycle_id=r.cycle_id,
        interleaved=r.interleaved,
        sequence_uncertain=r.sequence_uncertain,
    )


@router.get("/{portfolio_id}/decisions", operation_id="R11")
def decisions(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    symbol: str | None = None,
    cycle_id: UUID | None = None,
    start: Annotated[date | None, Query(alias="from")] = None,
    to: date | None = None,
    limit: Limit = 25,
    cursor: Cursor = None,
) -> Response[Page[Event]]:
    p, lgr = resolve(db, req.app.state.settings.owner_id, portfolio_id)
    if start and to and start >= to:
        raise Problem(422, "invalid_range")
    newest = (
        select(Revision.id)
        .filter_by(**scope(lgr))
        .ext(distinct_on(Revision.decision_id))
        .order_by(Revision.decision_id, Revision.version.desc())
    )
    q = (
        select(Decision, Revision)
        .join(Revision, Revision.decision_id == Decision.id)
        .where(Decision.portfolio_id == p.id, Decision.ledger_id == lgr.id, Revision.id.in_(newest))
    )
    if symbol:
        q = q.where(Decision.symbol == symbol.upper())
    if cycle_id:
        q = q.where(Revision.cycle_id == cycle_id)
    if start:
        q = q.where(Decision.trade_date >= start)
    if to:
        q = q.where(Decision.trade_date < to)
    q = q.order_by(Decision.trade_date.desc(), Revision.first_at.desc().nulls_last(), Decision.id)
    data: Page[Event] = page(
        db, q, event, limit, cursor, [p.id, p.data_version, symbol, cycle_id, start, to]
    )
    # Only the visible page. Do not fetch replies, reconstruct history, or run review checks.
    if data.items:
        reports = TradeBrief.reports
        records = {
            decision_id: saved
            for decision_id, saved in db.execute(
                select(
                    TradeBrief.decision_id,
                    func.bool_or(
                        or_(
                            func.length(reports["saved"].astext) > 0,
                            reports["zh"].astext.is_not(None),
                            reports["en"].astext.is_not(None),
                        )
                    ),
                )
                .filter_by(**scope(lgr))
                .where(
                    TradeBrief.decision_id.in_([item.id for item in data.items]),
                    reports != {},
                )
                .group_by(TradeBrief.decision_id)
            )
        }
        for item in data.items:
            if item.id not in records:
                item.review_record = "none"
            else:
                item.review_record = "saved" if records[item.id] else "attempt"
    return respond(req, data, p)


@router.get("/{portfolio_id}/decisions/{id}", operation_id="R12")
def decision(
    req: Request, db: Db, portfolio_id: UUID, id: UUID, version: int | None = None
) -> Response[EventDetail]:
    p, lgr = resolve(db, req.app.state.settings.owner_id, portfolio_id)
    d = db.scalar(select(Decision).filter_by(**scope(lgr), id=id))
    versions = db.scalars(
        select(Revision).filter_by(**scope(lgr), decision_id=id).order_by(Revision.version.desc())
    ).all()
    r = next((v for v in versions if version is None or v.version == version), None)
    if not d or not r:
        raise Problem(404, "not_found")
    fills = [
        dict(
            fill_id=f.fill_id,
            side=f.side,
            quantity=number(f.quantity),
            price_usd=number(f.price_usd),
            executed_at=f.executed_at,
            trade_date=f.trade_date,
            precision=f.precision,
            line=row.line_no,
            batch_id=row.batch_id,
        )
        for f, row in db.execute(
            select(Fill, RawRow)
            .join(Part, Part.fill_ref == Fill.id)
            .join(RawRow, RawRow.id == Fill.raw_row_id)
            .where(Part.revision_id == r.id, Part.ledger_id == lgr.id)
            .order_by(Fill.executed_at, Fill.execution_seq, Fill.id)
        )
    ]
    return respond(
        req,
        EventDetail(
            **event(d, r).model_dump(), fills=fills, versions=[rev.version for rev in versions]
        ),
        p,
        r.data_version,
    )


def find_issue(db: Session, lgr: Ledger, id: UUID, version: int | None = None) -> Issue:
    q = select(Issue).filter_by(**scope(lgr), id=id)
    i = db.scalar(q.with_for_update() if version is not None else q)
    if not i:
        raise Problem(404, "not_found")
    if version is not None and (i.version != version or i.resolved_at):
        raise Problem(409, "version_conflict")
    return i


def issue_row(i: Issue, c: Checkpoint | None) -> ProblemRow:
    return ProblemRow(
        id=i.id,
        version=i.version,
        symbol=i.symbol,
        as_of=i.as_of,
        code=i.code,
        severity=i.severity,
        quality_status=c.quality_status if c else "unverified",
        difference=number(c.difference) if c else None,
        blocked=i.resolved_at is None,
        opened_at=i.created_at,
        acknowledged_at=i.acknowledged_at,
        resolved_at=i.resolved_at,
        batch_id=i.batch_id,
    )


def issue_checks(db: Session, i: Issue) -> list[Checkpoint]:
    return list(
        db.scalars(
            select(Checkpoint)
            .join(IssueCheck, IssueCheck.check_id == Checkpoint.id)
            .where(IssueCheck.issue_id == i.id, IssueCheck.ledger_id == i.ledger_id)
            .order_by(Checkpoint.data_version.desc(), Checkpoint.as_of.desc())
        )
    )


def current_issue(db: Session, i: Issue) -> ProblemRow:
    checks = issue_checks(db, i)
    return issue_row(i, checks[0] if checks else None)


@router.get("/{portfolio_id}/quality", operation_id="R13")
def quality(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    symbol: str | None = None,
    status: str | None = None,
    open_only: bool = True,
    limit: Limit = 25,
    cursor: Cursor = None,
) -> Response[IssueList]:
    p, lgr = resolve(db, req.app.state.settings.owner_id, portfolio_id)
    last, last_at = batch_info(db, lgr)
    newest = (
        select(IssueCheck.check_id)
        .join(Checkpoint, Checkpoint.id == IssueCheck.check_id)
        .where(IssueCheck.issue_id == Issue.id)
        .order_by(Checkpoint.data_version.desc(), Checkpoint.as_of.desc())
        .limit(1)
        .correlate(Issue)
        .scalar_subquery()
    )
    q = (
        select(Issue, Checkpoint)
        .outerjoin(Checkpoint, Checkpoint.id == newest)
        .where(Issue.portfolio_id == p.id, Issue.ledger_id == lgr.id)
    )
    if symbol:
        q = q.where(Issue.symbol == symbol.upper())
    if open_only:
        q = q.where(Issue.resolved_at.is_(None))
    if status:
        q = q.where(func.coalesce(Checkpoint.quality_status, "unverified") == status)
    sub = q.subquery()
    count, versions, resolved = db.execute(
        select(func.count(), func.sum(sub.c.version), func.count(sub.c.resolved_at)).select_from(
            sub
        )
    ).one()
    data: Page[ProblemRow] = page(
        db,
        q.order_by(Issue.resolved_at.asc().nulls_first(), Issue.created_at.desc(), Issue.id),
        issue_row,
        limit,
        cursor,
        [p.id, p.data_version, symbol, status, open_only, versions],
    )
    return respond(
        req,
        IssueList(
            **data.model_dump(),
            counts={"open": count - resolved, "resolved": resolved, "total": count},
            last_success_at=last_at,
            last_attempt=last,
        ),
        p,
    )


@router.get("/{portfolio_id}/quality/{id}", operation_id="R14")
def detail(req: Request, db: Db, portfolio_id: UUID, id: UUID) -> Response[IssueDetail]:
    p, lgr = resolve(db, req.app.state.settings.owner_id, portfolio_id)
    i = find_issue(db, lgr, id)
    checks = issue_checks(db, i)
    evidence = []
    for c in checks:
        reconstructed = db.get(Snapshot, c.reconstructed_id)
        broker = db.get(Snapshot, c.broker_id) if c.broker_id else None
        evidence.append(
            dict(
                checked_at=c.checked_at,
                as_of=c.as_of,
                data_version=c.data_version,
                quality_status=c.quality_status,
                blocked=c.blocked,
                reasons=c.reasons,
                difference=number(c.difference),
                reconstructed_quantity=number(reconstructed.quantity) if reconstructed else None,
                broker_quantity=number(broker.quantity) if broker else None,
            )
        )
    # Repeated rechecks at an unchanged version reuse its checkpoint, but each attempt is audited.
    attempts = [
        dict(at=r.created_at, resolved=bool(r.response["data"]["issue"]["resolved_at"]))
        for r in db.scalars(
            select(Receipt)
            .where(
                Receipt.owner_id == p.owner_id,
                Receipt.path == f"/api/v1/portfolios/{p.id}/quality/{i.id}/recheck",
            )
            .order_by(Receipt.created_at.desc())
        )
    ]
    q = (
        select(RawRow, Batch.kind)
        .join(Batch, Batch.id == RawRow.batch_id)
        .where(Batch.ledger_id == lgr.id, Batch.portfolio_id == p.id, Batch.status == "confirmed")
    )
    if i.raw_row_id:
        q = q.where(RawRow.id == i.raw_row_id)
    else:
        q = q.where(RawRow.normalized["symbol"].astext == i.symbol, RawRow.disposition == "added")
    rows = [
        dict(line=r.line_no, batch_id=r.batch_id, kind=kind, normalized=r.normalized)
        for r, kind in db.execute(
            q.order_by(Batch.result_data_version.desc(), RawRow.line_no).limit(100)
        )
    ]
    advice = (
        "Check the original broker file. Conflicting or unidentified rows remain isolated."
        if i.raw_row_id
        else (
            "Enter the starting balance before the first trade, then recheck."
            if i.code == "missing_opening"
            else "Compare executions with your broker statement. Import any missing fills, then recheck."
        )
    )
    latest = db.execute(
        select(Checkpoint, Snapshot)
        .join(Snapshot, Snapshot.id == Checkpoint.reconstructed_id)
        .where(
            Checkpoint.ledger_id == lgr.id,
            Checkpoint.symbol == i.symbol,
            Checkpoint.as_of <= i.as_of if i.as_of else Checkpoint.as_of.is_not(None),
            Checkpoint.quality_status == "verified",
        )
        .order_by(Checkpoint.as_of.desc(), Checkpoint.data_version.desc())
    ).first()
    verified = (
        dict(
            as_of=latest[0].as_of,
            data_version=latest[0].data_version,
            quantity=number(latest[1].quantity),
            checked_at=latest[0].checked_at,
        )
        if latest
        else None
    )
    return respond(
        req,
        IssueDetail(
            **current_issue(db, i).model_dump(),
            checks=evidence,
            attempts=attempts,
            source_rows=rows,
            latest_verified=Verified.model_validate(verified) if verified else None,
            impacted_metrics=["Share balance", "Position verification"],
            remediation=advice,
        ),
        p,
    )


@router.post("/{portfolio_id}/quality/{id}/acknowledge", operation_id="R15")
def acknowledge(
    req: Request, db: Db, key: Key, portfolio_id: UUID, id: UUID, body: Ack
) -> Response[ProblemRow]:
    def action(now: datetime) -> Response[ProblemRow]:
        p, lgr = mutable(db, req.app.state.settings.owner_id, portfolio_id)
        i = find_issue(db, lgr, id, body.version)
        i.acknowledged_at = i.updated_at = now
        i.version += 1
        db.flush()
        return respond(req, current_issue(db, i), p)

    return write(req, db, key, body.model_dump(), 200, ProblemRow, action, portfolio_id)


@router.post("/{portfolio_id}/quality/{id}/recheck", operation_id="R16")
def recheck(
    req: Request, db: Db, key: Key, portfolio_id: UUID, id: UUID, body: Confirmation
) -> Response[Result]:
    def action(now: datetime) -> Response[Result]:
        p, lgr = mutable(db, req.app.state.settings.owner_id, portfolio_id)
        i = find_issue(db, lgr, id, body.version)
        if p.data_version != body.base_data_version:
            raise Problem(409, "stale_preview")
        view = Evaluation(db, p, lgr)
        if i.symbol and i.as_of and not view.evaluate(i.symbol, i.as_of, True)["blocked"]:
            p.data_version += 1
            view.record(i.symbol, i.as_of, now, None, True)
            view = Evaluation(db, p, lgr)
        else:
            i.updated_at = now
            i.version += 1
            db.flush()
        at = i.as_of or (view.latest(i.symbol) if i.symbol else None)
        pos = Position.model_validate(view.evaluate(i.symbol, at)) if i.symbol and at else None
        return status_meta(
            respond(req, Result(issue=current_issue(db, i), position=pos), p), [pos] if pos else []
        )

    return write(req, db, key, body.model_dump(), 200, Result, action, portfolio_id)


def manual(
    req: Request, db: Session, p: Portfolio, lgr: Ledger, body: Start | Compare, now: datetime
) -> Position:
    if p.data_version != body.base_data_version:
        raise Problem(409, "stale_preview")
    kind = "openings" if isinstance(body, Start) else "snapshots"
    at = body.opening_at if isinstance(body, Start) else body.as_of
    if at.microsecond:
        raise Problem(422, "second_precision_required")
    fields: dict[str, Any] = dict(
        ledger_id=lgr.ledger_code,
        mode=p.mode,
        opening_at=at.isoformat(),
        as_of=at.isoformat(),
        basis="trade_date",
        quantity=body.quantity,
        symbol=body.symbol,
    )
    columns = HEADERS[kind].split()
    content = (",".join(columns) + "\n" + ",".join(fields[k] for k in columns)).encode()
    b = imports.preview(
        db,
        p,
        lgr,
        req.app.state.settings,
        now,
        content,
        kind,
        "canonical_v1",
        "America/New_York",
        True,
    )
    imports.confirm(
        db, p, lgr, b, Confirmation(version=b.version, base_data_version=p.data_version), now
    )
    view = Evaluation(db, p, lgr)
    symbol = body.symbol.upper()
    return Position.model_validate(view.evaluate(symbol, view.latest(symbol) or at))


@router.post("/{portfolio_id}/openings", operation_id="R17", status_code=201)
def opening(req: Request, db: Db, key: Key, portfolio_id: UUID, body: Start) -> Response[Position]:
    def action(now: datetime) -> Response[Position]:
        p, lgr = mutable(db, req.app.state.settings.owner_id, portfolio_id)
        pos = manual(req, db, p, lgr, body, now)
        return status_meta(respond(req, pos, p), [pos])

    return write(req, db, key, body.model_dump(), 201, Position, action, portfolio_id)


@router.post("/{portfolio_id}/snapshots", operation_id="R18", status_code=201)
def snapshot(
    req: Request, db: Db, key: Key, portfolio_id: UUID, body: Compare
) -> Response[Position]:
    def action(now: datetime) -> Response[Position]:
        p, lgr = mutable(db, req.app.state.settings.owner_id, portfolio_id)
        pos = manual(req, db, p, lgr, body, now)
        return status_meta(respond(req, pos, p), [pos])

    return write(req, db, key, body.model_dump(), 201, Position, action, portfolio_id)
