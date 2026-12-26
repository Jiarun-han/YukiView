from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    Constraint,
    ForeignKeyConstraint,
    Index,
    Numeric,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from . import Record, Versioned


def scoped() -> tuple[Constraint, ...]:
    return (
        ForeignKeyConstraint(["portfolio_id", "ledger_id"], ["ledger.portfolio_id", "ledger.id"]),
        UniqueConstraint("portfolio_id", "ledger_id", "id"),
    )


def reference(field: str, parent: str) -> ForeignKeyConstraint:
    return ForeignKeyConstraint(
        ["portfolio_id", "ledger_id", field],
        [f"{parent}.portfolio_id", f"{parent}.ledger_id", f"{parent}.id"],
    )


class Batch(Versioned):
    __tablename__ = "import_batch"
    portfolio_id: Mapped[UUID]
    ledger_id: Mapped[UUID]
    kind: Mapped[str]
    format: Mapped[str]
    source_timezone: Mapped[str]
    scope_confirmed: Mapped[bool]
    status: Mapped[str] = mapped_column(default="previewed")
    file_sha256: Mapped[str]
    preview_digest: Mapped[str]
    parser_version: Mapped[str]
    base_data_version: Mapped[int]
    expires_at: Mapped[datetime]
    confirmed_at: Mapped[datetime | None]
    result_data_version: Mapped[int | None]
    row_count: Mapped[int]
    added: Mapped[int]
    skipped: Mapped[int]
    quarantined: Mapped[int]
    affected_symbols: Mapped[list[str]] = mapped_column(JSONB)
    __table_args__ = (
        *scoped(),
        CheckConstraint(
            "kind IN ('fills','openings','snapshots') AND scope_confirmed", name="kind"
        ),
        CheckConstraint(
            "version>=1 AND base_data_version>=1 AND row_count>0 AND added>=0 AND skipped>=0 AND quarantined>=0 AND added+skipped+quarantined=row_count",
            name="counts",
        ),
        CheckConstraint(
            "(status='previewed' AND confirmed_at IS NULL AND result_data_version IS NULL) OR (status='confirmed' AND confirmed_at IS NOT NULL AND result_data_version IS NOT NULL)",
            name="state",
        ),
        Index("ix_batches_by_ledger", "ledger_id", "created_at", "id"),
    )


class RawRow(Record):
    __tablename__ = "raw_row"
    portfolio_id: Mapped[UUID]
    ledger_id: Mapped[UUID]
    batch_id: Mapped[UUID]
    line_no: Mapped[int]
    row_hash: Mapped[str]
    source_key: Mapped[str | None]
    normalized: Mapped[dict[str, Any]] = mapped_column(JSONB)
    disposition: Mapped[str]
    reason_code: Mapped[str | None]
    matched_row_id: Mapped[UUID | None]
    __table_args__ = (
        *scoped(),
        reference("batch_id", "import_batch"),
        reference("matched_row_id", "raw_row"),
        UniqueConstraint("batch_id", "line_no"),
        CheckConstraint(
            "line_no>=2 AND disposition IN ('added','skipped','quarantined')", name="outcome"
        ),
        Index("ix_quarantine_history", "ledger_id", "disposition", "row_hash"),
    )


class Fact(Record):
    __abstract__ = True
    portfolio_id: Mapped[UUID]
    ledger_id: Mapped[UUID]
    raw_row_id: Mapped[UUID] = mapped_column(unique=True)
    data_version: Mapped[int]
    symbol: Mapped[str]
    quantity: Mapped[Decimal] = mapped_column(Numeric(24, 8))


class Opening(Fact):
    __tablename__ = "opening_position"
    opening_at: Mapped[datetime]
    __table_args__ = (
        *scoped(),
        reference("raw_row_id", "raw_row"),
        UniqueConstraint("ledger_id", "symbol"),
        CheckConstraint("quantity>=0 AND data_version>=1", name="quantity"),
    )


class Fill(Fact):
    __tablename__ = "fill"
    fill_id: Mapped[str]
    order_id: Mapped[str | None]
    side: Mapped[str]
    price_usd: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    trade_date: Mapped[date]
    executed_at: Mapped[datetime | None]
    precision: Mapped[str]
    execution_seq: Mapped[int | None]
    __table_args__ = (
        *scoped(),
        reference("raw_row_id", "raw_row"),
        UniqueConstraint("ledger_id", "fill_id"),
        CheckConstraint(
            "quantity>0 AND price_usd>0 AND data_version>=1 AND side IN ('BUY','SELL')",
            name="trade",
        ),
        CheckConstraint(
            "(precision='day' AND executed_at IS NULL) OR (precision='second' AND executed_at IS NOT NULL)",
            name="precision",
        ),
        Index("ix_fills_by_symbol", "ledger_id", "symbol", "trade_date", "executed_at", "id"),
    )
