from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, StringConstraints

from app.schemas import Input

Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=1000)]


class Verdict(Input):
    action: Literal["accept", "reject"]
    reason: Reason
    behavior: Literal["temporal", "reconciliation", "attribution"] | None = None


class Launch(Input):
    mode: Literal["local"] = "local"


class Grade(Input):
    outcome: Literal["pass", "fail", "undetermined"]
    reason: Reason
    previous: UUID | None = None


class Change(BaseModel):
    id: UUID
    key: str | None = None
    added: int = 0


class Ticket(BaseModel):
    view: str
    trade_at: str
    side: str
    input_hash: str
    id: UUID
    run_id: UUID
    status: str
    symbol: str
    order: str
    decision_id: UUID
    behavior: str
    source: str
    created_at: datetime
    suite_id: UUID | None
    via: str


class Collection(BaseModel):
    id: UUID
    name: str
    size: int
    frozen_at: datetime
    candidate_id: UUID | None
    active: bool
    rounds: int


class Dashboard(BaseModel):
    tickets: list[Ticket]
    suites: list[Collection]
    local_enabled: bool
    model: str
    runs: int


class TraceEvent(BaseModel):
    seq: int
    name: str
    result: dict[str, Any]
    arguments: dict[str, Any]
    version: str


class Comment(BaseModel):
    category: str
    comment: str | None
    at: datetime


class Incident(BaseModel):
    run_id: UUID
    created_at: datetime
    model: str
    view: str
    mode: str
    quality: str
    data_version: int
    decision_version: int
    reason: str | None
    reviewed_at: datetime | None
    error: str | None
    task: str
    cut_seq: int
    events: list[TraceEvent]
    answer: dict[str, str]
    comments: list[Comment]
    intact: bool
    rule_version: str


class Sample(BaseModel):
    id: UUID
    label: str
    behavior: str
    role: str
    split: str
    source: str
    version: int
    model_input: dict[str, Any]
    input_hash: str
    needs_review: bool


class Round(BaseModel):
    key: str
    mode: str
    model: str
    repetition: int
    status: str
    completed: int
    variants: list[str]
    expected: int
    created_at: datetime
    error: str | None


class Ruling(BaseModel):
    id: UUID
    outcome: str
    reason: str
    at: datetime


class Mark(BaseModel):
    id: UUID
    case_id: UUID
    variant: str
    automatic: str
    outcome: str
    reason: str
    tokens: int | None
    answer: dict[str, str]
    judgements: list[Ruling]


class Experiment(BaseModel):
    id: UUID
    digest: str
    rule: str
    delta: str | dict[str, str]
    variants: list[str]
    c_remove: str | None
    samples: list[Sample]
    rounds: list[Round]
    selected: str | None
    results: list[Mark]
