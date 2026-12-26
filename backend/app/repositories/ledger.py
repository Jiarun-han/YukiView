from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.csv_import import Row, digest
from app.errors import Problem
from app.models import Ledger, Portfolio
from app.models.imports import Batch, Fill, Opening, RawRow
from app.models.quality import Snapshot
from app.schemas import Page


def resolve(db: Session, owner: UUID, pid: UUID, *, lock: bool = False) -> tuple[Portfolio, Ledger]:
    p = db.scalar(
        select(Portfolio)
        .filter_by(id=pid, owner_id=owner)
        .execution_options(populate_existing=True)
        .with_for_update()
        if lock
        else select(Portfolio).filter_by(id=pid, owner_id=owner)
    )
    if not p:
        raise Problem(404, "not_found")
    query = select(Ledger).filter_by(portfolio_id=pid, owner_id=owner)
    ledger = db.scalar(query.with_for_update() if lock else query)
    if not ledger:
        raise Problem(404, "not_found")
    return p, ledger


def batch_for(db: Session, ledger: Ledger, bid: UUID, *, lock: bool = False) -> Batch:
    q = select(Batch).filter_by(portfolio_id=ledger.portfolio_id, ledger_id=ledger.id, id=bid)
    batch = db.scalar(q.with_for_update() if lock else q)
    if not batch:
        raise Problem(404, "not_found")
    return batch


def existing_rows(db: Session, ledger: Ledger, kind: str, rows: list[Row]) -> dict[str, Row]:
    if kind == "snapshots":
        matches = db.scalars(
            select(RawRow)
            .join(Snapshot, Snapshot.raw_row_id == RawRow.id)
            .where(
                Snapshot.source == "broker",
                Snapshot.ledger_id == ledger.id,
                Snapshot.portfolio_id == ledger.portfolio_id,
                RawRow.source_key.in_({r.key for r in rows if r.key}),
            )
        )
        return {
            r.source_key: Row(r.line_no, r.normalized, r.source_key, r.row_hash, r.id)
            for r in matches
            if r.source_key
        }
    keys = {r.key for r in rows if r.key}
    fact = Fill if kind == "fills" else Opening
    column = Fill.fill_id if kind == "fills" else Opening.symbol
    accepted = db.scalars(
        select(RawRow)
        .join(fact, fact.raw_row_id == RawRow.id)
        .where(
            fact.ledger_id == ledger.id, fact.portfolio_id == ledger.portfolio_id, column.in_(keys)
        )
    )
    return {
        r.source_key: Row(r.line_no, r.normalized, r.source_key, r.row_hash, r.id)
        for r in accepted
        if r.source_key
    }


def page[T](
    db: Session, query: Any, mapper: Any, limit: int, cursor: str | None, binding: object
) -> Page[T]:
    # Bind an offset to a stable ordered result set. A changed filter or revision invalidates it.
    stamp = digest(binding)
    offset = 0
    if cursor:
        prefix, _, index = cursor.partition(".")
        if prefix != stamp or not index.isascii() or not index.isdigit() or len(index) > 9:
            raise Problem(409, "stale_cursor")
        offset = int(index)
    results = db.execute(query.limit(limit + 1).offset(offset)).all()
    return Page(
        items=[mapper(*r) for r in results[:limit]],
        next_cursor=f"{stamp}.{offset + limit}" if len(results) > limit else None,
    )
