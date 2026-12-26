from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Index
from sqlalchemy import UniqueConstraint as U
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped as M
from sqlalchemy.orm import mapped_column as col

from . import Record
from .imports import reference, scoped
from .positions import Scope


class Run(Scope, Record):
    __tablename__ = "agent_run"
    job_id: M[UUID] = col(unique=True)
    decision_id: M[UUID]
    decision_version: M[int]
    revision_id: M[UUID]
    parent_run_id: M[UUID | None]
    mode: M[str]
    view: M[str]
    model_version: M[str]
    prompt_version: M[str]
    as_of: M[datetime]
    data_version: M[int]
    quality_status: M[str]
    blocked: M[bool]
    input_snapshot: M[dict[str, Any]] = col(JSONB)
    raw_response: M[dict[str, Any] | None] = col(JSONB)
    output: M[dict[str, Any] | None] = col(JSONB)
    citations: M[list[dict[str, Any]]] = col(JSONB, default=list)
    validation_status: M[str] = col(default="pending")
    error_code: M[str | None]
    finished_at: M[datetime | None]
    latency_ms: M[int | None]
    usage: M[dict[str, Any] | None] = col(JSONB)
    __table_args__ = (
        *scoped(),
        reference("job_id", "job"),
        reference("decision_id", "decision_event"),
        reference("revision_id", "decision_revision"),
        reference("parent_run_id", "agent_run"),
        Index("ix_past_runs", "portfolio_id", "decision_id", "created_at", "id"),
    )


class Tool(Scope, Record):
    __tablename__ = "tool_event"
    run_id: M[UUID]
    seq: M[int]
    tool_name: M[str]
    tool_version: M[str]
    arguments: M[dict[str, Any]] = col(JSONB)
    result: M[dict[str, Any]] = col(JSONB)
    started_at: M[datetime]
    finished_at: M[datetime]
    __table_args__ = (*scoped(), reference("run_id", "agent_run"), U("run_id", "seq"))


class Feedback(Scope, Record):
    __tablename__ = "feedback"
    run_id: M[UUID]
    category: M[str]
    citation_id: M[UUID | None]
    comment: M[str | None]
    __table_args__ = (*scoped(), reference("run_id", "agent_run"))
