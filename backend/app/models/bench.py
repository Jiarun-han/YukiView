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
