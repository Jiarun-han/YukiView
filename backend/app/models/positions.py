from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import CheckConstraint as Check
from sqlalchemy import Index, Numeric
from sqlalchemy import UniqueConstraint as Unique
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped as M
from sqlalchemy.orm import mapped_column as col

from . import Record
from .imports import reference, scoped


class Scope:
    portfolio_id: M[UUID]
    ledger_id: M[UUID]


class Cycle(Scope, Record):
    __tablename__ = "holding_cycle"
    symbol: M[str]
    opening_ref: M[UUID | None] = col(unique=True)
    start_fill_ref: M[UUID | None] = col(unique=True)
    __table_args__ = (
        *scoped(),
        reference("opening_ref", "opening_position"),
        reference("start_fill_ref", "fill"),
        Check("num_nonnulls(opening_ref,start_fill_ref)=1", name="anchor"),
    )


class Decision(Scope, Record):
    __tablename__ = "decision_event"
    symbol: M[str]
    trade_date: M[date]
    side: M[str]
    grouping_key: M[str]
    order_id: M[str | None]
    __table_args__ = (
        *scoped(),
        Unique("ledger_id", "symbol", "trade_date", "side", "grouping_key"),
        Index("ix_trade_order", "ledger_id", "symbol", "trade_date", "id"),
    )


class Revision(Scope, Record):
    __tablename__ = "decision_revision"
    decision_id: M[UUID]
    version: M[int]
    data_version: M[int]
    cycle_id: M[UUID | None]
    first_at: M[datetime | None]
    last_at: M[datetime | None]
    before_quantity: M[Decimal | None] = col(Numeric(36, 8))
    after_quantity: M[Decimal | None] = col(Numeric(36, 8))
    filled_quantity: M[Decimal] = col(Numeric(36, 8))
    avg_price: M[Decimal] = col(Numeric(24, 8))
    sequence_uncertain: M[bool]
    interleaved: M[bool]
    signature: M[str]
    __table_args__ = (
        *scoped(),
        reference("decision_id", "decision_event"),
        reference("cycle_id", "holding_cycle"),
        Unique("decision_id", "version"),
        Unique("decision_id", "data_version"),
    )


class Part(Scope, Record):
    __tablename__ = "decision_fill"
    revision_id: M[UUID]
    fill_ref: M[UUID]
    __table_args__ = (
        *scoped(),
        reference("revision_id", "decision_revision"),
        reference("fill_ref", "fill"),
        Unique("revision_id", "fill_ref"),
    )


class TradeBrief(Scope, Record):
    """One immutable public context per decision fingerprint. Language reviews are cached here."""

    __tablename__ = "trade_brief"
    decision_id: M[UUID]
    fingerprint: M[str]
    context: M[dict[str, Any]] = col(JSONB)
    reports: M[dict[str, Any]] = col(JSONB)
    __table_args__ = (
        *scoped(),
        reference("decision_id", "decision_event"),
        Unique("ledger_id", "decision_id", "fingerprint"),
    )
