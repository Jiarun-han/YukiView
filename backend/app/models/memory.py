from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import Index
from sqlalchemy import UniqueConstraint as U
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped as M
from sqlalchemy.orm import mapped_column as col

from . import Record, Versioned
from .imports import reference, scoped
from .positions import Scope


class Evidence(Scope, Record):
    __tablename__ = "evidence_version"
    symbol: M[str]
    kind: M[str]
    evidence_key: M[str]
    label: M[str]
    body: M[str]
    source_ref: M[str]
    precision: M[str]
    published_at: M[datetime]
    ingested_at: M[datetime]
    supersedes_id: M[UUID | None]
    version: M[int]
    __table_args__ = (
        *scoped(),
        reference("supersedes_id", "evidence_version"),
        U("portfolio_id", "symbol", "evidence_key", "version"),
        Index("ix_publication", "symbol", "published_at", "ingested_at"),
    )


class Link(Scope, Record):
    __tablename__ = "portfolio_evidence"
    evidence_id: M[UUID]
    __table_args__ = (
        *scoped(),
        reference("evidence_id", "evidence_version"),
        U("portfolio_id", "evidence_id"),
    )


class Note(Scope, Record):
    __tablename__ = "thesis_version"
    note_key: M[UUID] = col(default=uuid4)
    symbol: M[str]
    kind: M[str]
    body: M[str]
    condition: M[str | None]
    recorded_at: M[datetime]
    review_at: M[datetime | None]
    decision_id: M[UUID | None]
    cycle_id: M[UUID | None]
    closed_at: M[datetime | None]
    version: M[int]
    __table_args__ = (
        *scoped(),
        reference("decision_id", "decision_event"),
        reference("cycle_id", "holding_cycle"),
        U("portfolio_id", "note_key", "version"),
    )


class Item(Scope, Versioned):
    __tablename__ = "review_item"
    symbol: M[str]
    rule: M[str]
    source_id: M[UUID]
    event_at: M[datetime]
    reason: M[str]
    status: M[str] = col(default="pending")
    snoozed_until: M[datetime | None]
    __table_args__ = (
        *scoped(),
        U("portfolio_id", "rule", "source_id"),
        Index("ix_item_queue", "portfolio_id", "status", "event_at", "id"),
    )


class Action(Scope, Record):
    __tablename__ = "review_action"
    item_id: M[UUID]
    action: M[str]
    reason: M[str | None]
    until: M[datetime | None]
    version: M[int]
    __table_args__ = (*scoped(), reference("item_id", "review_item"), U("item_id", "version"))


class Job(Scope, Versioned):
    __tablename__ = "job"
    kind: M[str]
    dedup_key: M[str]
    status: M[str] = col(default="queued")
    payload: M[dict[str, Any]] = col(JSONB)
    available_at: M[datetime]
    attempts: M[int] = col(default=0)
    lease_until: M[datetime | None]
    lease_token: M[UUID | None]
    error_code: M[str | None]
    finished_at: M[datetime | None]
    __table_args__ = (
        *scoped(),
        U("portfolio_id", "kind", "dedup_key"),
        Index("ix_dequeue", "status", "available_at", "id"),
        Index("ix_lease", "status", "lease_until"),
    )
