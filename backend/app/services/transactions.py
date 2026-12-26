from collections.abc import Callable
from datetime import datetime, timedelta
from uuid import UUID

from fastapi import Request
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.domain.csv_import import digest
from app.errors import Problem
from app.models import Ledger, Portfolio, Receipt
from app.repositories.ledger import resolve
from app.schemas import Meta, Response


def respond[T: BaseModel](
    req: Request, data: T, p: Portfolio | None = None, version: int | None = None
) -> Response[T]:
    return Response(
        data=data,
        meta=Meta(
            request_id=req.state.rid,
            portfolio_id=p.id if p else None,
            data_version=version if version is not None else (p.data_version if p else None),
        ),
    )


def write[T: BaseModel](
    req: Request,
    db: Session,
    key: UUID,
    payload: object,
    status: int,
    model: type[T],
    action: Callable[[datetime], Response[T]],
    pid: UUID | None = None,
) -> Response[T]:
    """The request owns the transaction. Replays bypass version checks, never ownership checks."""
    owner = req.app.state.settings.owner_id
    if pid:
        resolve(db, owner, pid)
    now: datetime = req.app.state.clock()
    scope = dict(owner_id=owner, method=req.method, path=req.url.path, operation_key=key)
    lock = int(digest(scope)[:15], 16)
    if not db.scalar(select(func.pg_try_advisory_xact_lock(lock))):
        raise Problem(409, "in_progress")
    fingerprint = digest(payload)
    previous = db.scalar(select(Receipt).filter_by(**scope))
    if previous:
        if previous.request_hash != fingerprint:
            raise Problem(409, "key_reused")
        return Response(
            data=model.model_validate(previous.response["data"]),
            meta=Meta.model_validate({**previous.response["meta"], "request_id": req.state.rid}),
        )
    response = action(now)
    db.add(
        Receipt(
            **scope,
            request_hash=fingerprint,
            status_code=status,
            response=response.model_dump(mode="json"),
            expires_at=now + timedelta(days=1),
            created_at=now,
        )
    )
    db.flush()
    return response


def mutable(db: Session, owner: UUID, pid: UUID) -> tuple[Portfolio, Ledger]:
    p, ledger = resolve(db, owner, pid, lock=True)
    if p.archived_at:
        raise Problem(409, "archived")
    return p, ledger
