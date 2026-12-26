from collections.abc import Iterator
from datetime import datetime
from hashlib import sha256
from typing import Annotated, cast
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Header, Query, Request, UploadFile
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.config import Settings
from app.errors import Problem
from app.models import Ledger, Portfolio
from app.models.imports import Batch, RawRow
from app.repositories.ledger import batch_for, page, resolve
from app.schemas import (
    BatchOut,
    ChangePortfolio,
    Confirmation,
    Confirmed,
    Detail,
    Failure,
    Kind,
    Mode,
    NewPortfolio,
    Page,
    PortfolioOut,
    Response,
    Result,
    RowOut,
)
from app.services import imports
from app.services.transactions import mutable, respond, write

router = APIRouter(
    prefix="/api/v1/portfolios",
    responses={s: {"model": Failure} for s in (400, 403, 404, 409, 413, 415, 422, 500, 503)},
)


def session(req: Request) -> Iterator[Session]:
    with Session(req.app.state.engine, expire_on_commit=False) as db, db.begin():
        if req.method == "GET":
            db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"))
        yield db


Db = Annotated[Session, Depends(session, scope="function")]
Key = Annotated[UUID, Header(alias="Idempotency-Key")]
Limit = Annotated[int, Query(ge=1, le=100)]
Cursor = Annotated[str | None, Query(max_length=100)]


def portfolio_out(p: Portfolio, ledger: Ledger) -> PortfolioOut:
    return PortfolioOut(
        id=p.id,
        name=p.name,
        mode=cast(Mode, p.mode),
        broker=ledger.broker,
        ledger_label=ledger.ledger_code,
        archived_at=p.archived_at,
        version=p.version,
        data_version=p.data_version,
    )


@router.get("", operation_id="R03")
def portfolios(
    req: Request,
    db: Db,
    mode: Mode | None = None,
    include_archived: bool = False,
    limit: Limit = 25,
    cursor: Cursor = None,
) -> Response[Page[PortfolioOut]]:
    owner = req.app.state.settings.owner_id
    where = [Portfolio.owner_id == owner]
    if mode:
        where.append(Portfolio.mode == mode)
    if not include_archived:
        where.append(Portfolio.archived_at.is_(None))
    q = select(Portfolio, Ledger).join(Ledger).where(*where).order_by(Portfolio.name, Portfolio.id)
    stamp = db.execute(
        select(func.count(), func.sum(Portfolio.version), func.sum(Portfolio.data_version)).where(
            Portfolio.owner_id == owner
        )
    ).one()
    data: Page[PortfolioOut] = page(
        db, q, portfolio_out, limit, cursor, [owner, mode, include_archived, tuple(stamp)]
    )
    return respond(req, data)


@router.post("", status_code=201, operation_id="R04")
def create(req: Request, db: Db, key: Key, body: NewPortfolio) -> Response[PortfolioOut]:
    owner = req.app.state.settings.owner_id

    def action(now: datetime) -> Response[PortfolioOut]:
        p = Portfolio(
            name=body.name, mode=body.mode, owner_id=owner, created_at=now, updated_at=now
        )
        db.add(p)
        db.flush()
        ledger = Ledger(
            portfolio_id=p.id,
            owner_id=owner,
            broker=body.broker.casefold(),
            ledger_code=body.ledger_code,
            created_at=now,
        )
        db.add(ledger)
        db.flush()
        return respond(req, portfolio_out(p, ledger), p)

    return write(req, db, key, body.model_dump(), 201, PortfolioOut, action)


@router.patch("/{portfolio_id}", operation_id="R05")
def change(
    req: Request, db: Db, key: Key, portfolio_id: UUID, body: ChangePortfolio
) -> Response[PortfolioOut]:
    def action(now: datetime) -> Response[PortfolioOut]:
        p, lgr = mutable(db, req.app.state.settings.owner_id, portfolio_id)
        if body.version != p.version:
            raise Problem(409, "version_conflict")
        if body.name:
            p.name = body.name
        if body.archive:
            p.archived_at = now
        p.version += 1
        p.updated_at = now
        return respond(req, portfolio_out(p, lgr), p)

    return write(req, db, key, body.model_dump(), 200, PortfolioOut, action, portfolio_id)


@router.post("/{portfolio_id}/imports/preview", status_code=201, operation_id="R07")
def preview(
    req: Request,
    db: Db,
    key: Key,
    portfolio_id: UUID,
    file: Annotated[UploadFile, File()],
    kind: Annotated[Kind, Form()],
    format: Annotated[str, Form(max_length=80)],
    source_timezone: Annotated[str, Form(max_length=100)],
    scope_confirmed: Annotated[bool, Form()],
) -> Response[BatchOut]:
    settings: Settings = req.app.state.settings
    content = file.file.read(settings.max_bytes + 1)
    if len(content) > settings.max_bytes:
        raise Problem(413, "file_too_large", "file")
    payload = [kind, format, source_timezone, scope_confirmed, sha256(content).hexdigest()]

    def action(now: datetime) -> Response[BatchOut]:
        p, lgr = mutable(db, settings.owner_id, portfolio_id)
        b = imports.preview(
            db, p, lgr, settings, now, content, kind, format, source_timezone, scope_confirmed
        )
        return respond(req, BatchOut.model_validate(b), p)

    return write(req, db, key, payload, 201, BatchOut, action, portfolio_id)


def row_out(r: RawRow) -> RowOut:
    return RowOut(
        line=r.line_no,
        result=cast(Result, r.disposition),
        reason=r.reason_code,
        source_key=r.source_key,
        normalized=r.normalized,
    )


@router.get("/{portfolio_id}/imports/{id}", operation_id="R08")
def detail(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    id: UUID,
    result: Result | None = None,
    limit: Limit = 25,
    cursor: Cursor = None,
) -> Response[Detail]:
    p, lgr = resolve(db, req.app.state.settings.owner_id, portfolio_id)
    b = batch_for(db, lgr, id)
    q = (
        select(RawRow)
        .filter_by(portfolio_id=p.id, ledger_id=lgr.id, batch_id=id)
        .order_by(RawRow.line_no, RawRow.id)
    )
    if result:
        q = q.where(RawRow.disposition == result)
    rows: Page[RowOut] = page(
        db, q, row_out, limit, cursor, [p.id, p.data_version, id, b.version, result]
    )
    return respond(
        req,
        Detail(batch=BatchOut.model_validate(b), items=rows.items, next_cursor=rows.next_cursor),
        p,
    )


@router.post("/{portfolio_id}/imports/{id}/confirm", operation_id="R09")
def confirm(
    req: Request, db: Db, key: Key, portfolio_id: UUID, id: UUID, body: Confirmation
) -> Response[Confirmed]:
    def action(now: datetime) -> Response[Confirmed]:
        p, lgr = mutable(db, req.app.state.settings.owner_id, portfolio_id)
        b = batch_for(db, lgr, id, lock=True)
        result = imports.confirm(db, p, lgr, b, body, now)
        return respond(req, result, p, result.data_version)

    return write(req, db, key, body.model_dump(), 200, Confirmed, action, portfolio_id)


@router.get("/{portfolio_id}/imports", operation_id="R19")
def history(
    req: Request,
    db: Db,
    portfolio_id: UUID,
    kind: Kind | None = None,
    limit: Limit = 25,
    cursor: Cursor = None,
) -> Response[Page[BatchOut]]:
    p, lgr = resolve(db, req.app.state.settings.owner_id, portfolio_id)
    where = [Batch.portfolio_id == p.id, Batch.ledger_id == lgr.id]
    if kind:
        where.append(Batch.kind == kind)
    q = select(Batch).where(*where).order_by(Batch.created_at.desc(), Batch.id)
    stamp = db.execute(select(func.count(), func.sum(Batch.version)).where(*where)).one()
    rows: Page[BatchOut] = page(
        db, q, BatchOut.model_validate, limit, cursor, [p.id, p.data_version, kind, tuple(stamp)]
    )
    return respond(req, rows, p)
