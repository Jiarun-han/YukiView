from datetime import datetime
from uuid import UUID

from fastapi import Request

from app.domain.csv_import import NY
from app.errors import Problem
from app.schemas import Response
from app.schemas import valuation as s
from app.services import valuation as v
from app.services.transactions import respond, write

from .review import access
from .routes import Db, Key
from .routes import router as router

ROOT = "/{portfolio_id}/performance"


@router.get(ROOT, operation_id="R41")
def performance(req: Request, db: Db, portfolio_id: UUID) -> Response[s.Performance]:
    p, ledger = access(req, db, portfolio_id)
    return respond(
        req, v.performance(db, p, ledger, req.app.state.clock().astimezone(NY).date()), p
    )


@router.post(ROOT + "/marks", operation_id="R42")
def record_price(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: s.Manual
) -> Response[s.MarkOut]:
    def act(now: datetime) -> Response[s.MarkOut]:
        p, ledger = access(req, db, portfolio_id, True)
        return respond(
            req, v.save(db, p, ledger, body, body.kind, body.price, body.as_of, "manual", now), p
        )

    return write(req, db, key, body, 200, s.MarkOut, act, portfolio_id)


@router.post(ROOT + "/refresh", operation_id="R43")
def refresh_quote(
    req: Request, db: Db, portfolio_id: UUID, key: Key, body: s.Update
) -> Response[s.MarkOut]:
    def act(now: datetime) -> Response[s.MarkOut]:
        p, ledger = access(req, db, portfolio_id)
        if p.archived_at:
            raise Problem(409, "archived")
        v.known(db, p, ledger, body.symbol)
        price, day = v.fetch(body.symbol)
        p, ledger = access(req, db, portfolio_id, True)
        db.refresh(p)
        if p.archived_at:
            raise Problem(409, "archived")
        return respond(
            req, v.save(db, p, ledger, body, "quote", price, day, "alpha_vantage", now), p
        )

    return write(req, db, key, body, 200, s.MarkOut, act, portfolio_id)


@router.get(ROOT + "/marks", operation_id="R44")
def history_marks(
    req: Request, db: Db, portfolio_id: UUID, symbol: s.Ticker
) -> Response[s.MarkHistory]:
    p, ledger = access(req, db, portfolio_id)
    v.known(db, p, ledger, symbol)
    return respond(req, s.MarkHistory(items=[v.output(m) for m in v.marks(db, ledger, symbol)]), p)
