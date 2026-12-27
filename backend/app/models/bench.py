from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import UniqueConstraint as U
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped as M
from sqlalchemy.orm import mapped_column as col

from . import Record
from .imports import reference, scoped
from .positions import Scope


class Candidate(Scope, Record):
    __tablename__ = "eval_candidate"
    run_id: M[UUID]
    feedback_id: M[UUID | None]
    behavior: M[str]
    cut_seq: M[int]
    rule_version: M[str]
    status: M[str] = col(default="pending")
    reason: M[str | None]
    reviewer_id: M[UUID | None]
    reviewed_at: M[datetime | None]
    __table_args__ = (
        *scoped(),
        reference("run_id", "agent_run"),
        reference("feedback_id", "feedback"),
        U("run_id", "behavior", "cut_seq", "rule_version"),
    )


class Case(Scope, Record):
    __tablename__ = "eval_case"
    candidate_id: M[UUID | None]
    source: M[str]
    behavior: M[str]
    pair_key: M[UUID]
    split: M[str]
    case_role: M[str]
    version: M[int]
    model_input: M[dict[str, Any]] = col(JSONB)
    input_hash: M[str]
    rubric: M[dict[str, Any]] = col(JSONB)
    frozen_at: M[datetime]
    __table_args__ = (
        *scoped(),
        reference("candidate_id", "eval_candidate"),
        U("portfolio_id", "pair_key", "case_role", "behavior", "version"),
    )


class Suite(Scope, Record):
    __tablename__ = "eval_suite"
    name: M[str]
    version: M[int]
    manifest: M[dict[str, Any]] = col(JSONB)
    manifest_hash: M[str]
    frozen_at: M[datetime]
    __table_args__ = (*scoped(), U("portfolio_id", "name", "version"))


class Result(Scope, Record):
    __tablename__ = "eval_result"
    suite_id: M[UUID]
    case_id: M[UUID]
    config_key: M[str]
    repetition: M[int]
    outcome: M[str]
    reason: M[str]
    response: M[dict[str, Any]] = col(JSONB)
    usage: M[dict[str, Any]] = col(JSONB)
    __table_args__ = (
        *scoped(),
        reference("suite_id", "eval_suite"),
        reference("case_id", "eval_case"),
        U("suite_id", "case_id", "config_key", "repetition"),
    )


class Judgement(Scope, Record):
    __tablename__ = "eval_judgement"
    result_id: M[UUID]
    reviewer_id: M[UUID]
    outcome: M[str]
    reason: M[str]
    __table_args__ = (*scoped(), reference("result_id", "eval_result"))


class CoachTrace(Scope, Record):
    """One local model output. An empty round denotes a real review, never a replay."""

    __tablename__ = "eval_coach_trace"
    fingerprint: M[str]
    version: M[str]
    prompt_hash: M[str | None]
    origin: M[str]
    focus: M[dict[str, Any]] = col(JSONB)
    public_input: M[dict[str, str]] = col(JSONB)
    signature: M[str]
    data_version: M[int]
    answer: M[dict[str, Any] | None] = col(JSONB)
    grade: M[dict[str, Any]] = col(JSONB)
    round_id: M[UUID | None]
    __table_args__ = (
        *scoped(),
        U("ledger_id", "round_id", "origin"),
    )


class CoachCase(Scope, Record):
    """Immutable regression input shared by reviews with identical visible evidence."""

    __tablename__ = "eval_coach_case"
    fingerprint: M[str]
    source_id: M[UUID]
    manifest: M[dict[str, Any]] = col(JSONB)
    manifest_hash: M[str]
    __table_args__ = (
        *scoped(),
        reference("source_id", "eval_coach_trace"),
        U("ledger_id", "fingerprint"),
    )


class CoachVote(Scope, Record):
    __tablename__ = "eval_coach_vote"
    trace_id: M[UUID]
    judgement: M[str]
    __table_args__ = (*scoped(), reference("trace_id", "eval_coach_trace"))
