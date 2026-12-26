from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import CheckConstraint as Check
from sqlalchemy import Index, Numeric, text
from sqlalchemy import UniqueConstraint as Unique
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped as M
from sqlalchemy.orm import mapped_column as col

from . import Record, Versioned
from .imports import reference, scoped
from .positions import Scope


class Snapshot(Scope, Record):
    __tablename__ = "position_snapshot"
    symbol: M[str]
    as_of: M[datetime]
    basis: M[str]
    source: M[str]
    quantity: M[Decimal | None] = col(Numeric(36, 8))
    data_version: M[int]
    raw_row_id: M[UUID | None]
    __table_args__ = (
        *scoped(),
        reference("raw_row_id", "raw_row"),
        Check(
            "(source='broker' AND raw_row_id IS NOT NULL AND quantity IS NOT NULL AND quantity>=0) OR (source='reconstructed' AND raw_row_id IS NULL)",
            name="source",
        ),
        Index(
            "ux_broker",
            "ledger_id",
            "symbol",
            "as_of",
            "basis",
            unique=True,
            postgresql_where=text("source='broker'"),
        ),
        Index(
            "ux_calculated",
            "ledger_id",
            "symbol",
            "as_of",
            "basis",
            "data_version",
            unique=True,
            postgresql_where=text("source='reconstructed'"),
        ),
    )


class Checkpoint(Scope, Record):
    __tablename__ = "quality_check"
    symbol: M[str]
    as_of: M[datetime]
    data_version: M[int]
    reconstructed_id: M[UUID]
    broker_id: M[UUID | None]
    difference: M[Decimal | None] = col(Numeric(36, 8))
    quality_status: M[str]
    blocked: M[bool]
    reasons: M[list[str]] = col(JSONB)
    checked_at: M[datetime]
    rule_version: M[str]
    __table_args__ = (
        *scoped(),
        reference("reconstructed_id", "position_snapshot"),
        reference("broker_id", "position_snapshot"),
        Unique("ledger_id", "symbol", "as_of", "data_version"),
        Check(
            "quality_status='unverified' OR (quality_status='verified' AND NOT blocked AND difference IS NOT NULL AND difference=0) OR (quality_status='mismatch' AND blocked AND difference IS NOT NULL AND difference<>0)",
            name="status",
        ),
    )


class Issue(Scope, Versioned):
    __tablename__ = "quality_issue"
    symbol: M[str | None]
    as_of: M[datetime | None]
    issue_key: M[str]
    code: M[str]
    severity: M[str]
    batch_id: M[UUID | None]
    raw_row_id: M[UUID | None]
    opened_version: M[int]
    last_seen_version: M[int]
    acknowledged_at: M[datetime | None]
    closed_version: M[int | None]
    resolved_at: M[datetime | None]
    __table_args__ = (
        *scoped(),
        reference("batch_id", "import_batch"),
        reference("raw_row_id", "raw_row"),
        Index(
            "ux_active_issue",
            "ledger_id",
            "issue_key",
            unique=True,
            postgresql_where=text("resolved_at IS NULL"),
        ),
        Index("ix_issues", "ledger_id", "resolved_at", "created_at", "id"),
    )


class IssueCheck(Scope, Record):
    __tablename__ = "issue_check"
    issue_id: M[UUID]
    check_id: M[UUID]
    result: M[str]
    __table_args__ = (
        *scoped(),
        reference("issue_id", "quality_issue"),
        reference("check_id", "quality_check"),
        Unique("issue_id", "check_id"),
    )


class Release(Scope, Versioned):
    __tablename__ = "position_release"
    symbol: M[str]
    as_of: M[datetime]
    current_check_id: M[UUID]
    latest_verified_id: M[UUID | None]
    __table_args__ = (
        *scoped(),
        reference("current_check_id", "quality_check"),
        reference("latest_verified_id", "quality_check"),
        Unique("ledger_id", "symbol", "as_of"),
    )
