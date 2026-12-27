from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints

from . import Input, Name, Version

Symbol = Annotated[
    str,
    StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[a-zA-Z][a-zA-Z.\-]{0,15}$"),
]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
View = Literal["then", "later"]


class Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    created_at: datetime


class NewNote(Input):
    symbol: Symbol
    kind: Literal["thesis", "recollection"]
    body: Text
    condition: Text | None = None
    review_at: AwareDatetime | None = None
    decision_id: UUID | None = None


class ChangeNote(Input):
    version: Version
    action: Literal["revise", "close"]
    body: Text | None = None
    condition: Text | None = None
    review_at: AwareDatetime | None = None


class Thesis(Out):
    note_key: UUID
    symbol: str
    kind: str
    body: str
    condition: str | None
    review_at: datetime | None
    decision_id: UUID | None
    cycle_id: UUID | None
    recorded_at: datetime
    closed_at: datetime | None
    version: int


class Notes(BaseModel):
    items: list[Thesis]


class NewDocument(Input):
    symbol: Symbol
    evidence_key: Name
    kind: Literal["earnings", "notice"]
    label: Name
    source_ref: Annotated[
        str,
        Field(
            pattern=r"^(https://[a-zA-Z0-9.-]+(/[a-zA-Z0-9_./%\-]*)?)$",
            max_length=350,
        ),
    ]
    published_at: str
    precision: Literal["second", "day"]
    body: Text
    supersedes_id: UUID | None = None


class Document(Out):
    symbol: str
    evidence_key: str
    kind: str
    label: str
    source_ref: str
    published_at: str
    precision: str
    ingested_at: datetime
    version: int
    body: str
    late: bool = False


class Packet(BaseModel):
    cutoff: datetime
    public_evidence: list[Document]
    later_evidence: list[Document]
    user_records: list[Thesis]
    snapshot_available: bool
    exclusions: list[str]


class Do(Input):
    version: Version
    action: Literal["complete", "ignore", "snooze"]
    reason: Text | None = None
    until: AwareDatetime | None = None


class Review(Out):
    version: int
    status: str
    symbol: str
    reason: str
    rule: str
    source_id: UUID
    event_at: datetime
    snoozed_until: datetime | None


class ReviewDetail(Review):
    actions: list[dict[str, Any]]
    related_decisions: list[UUID]
    evidence_refs: list[UUID]


class Card(BaseModel):
    symbol: str
    reasons: list[str]
    children: list[Review]


class Queue(BaseModel):
    items: list[Card]
    item_count: int
    card_count: int
    next_cursor: str | None = None


class Ask(Input):
    prompt: Literal["baseline", "no_examples", "ledger"] = "baseline"
    mode: Literal["fixed", "local", "cloud"] = "fixed"
    view: View = "then"
    parent_run_id: UUID | None = None


class ResponseNote(Input):
    category: Literal["time", "number", "attribution", "other"]
    citation_id: UUID | None = None
    comment: Text | None = None


class FeedbackOut(Out):
    run_id: UUID


class Started(BaseModel):
    id: UUID
    status: str


class Claim(BaseModel):
    text: str
    citation_ids: list[UUID]
    metric_key: str | None = None
    value: str | None = None


class ReviewPick(BaseModel):
    symbol: str
    decision: UUID
    exit: datetime
    net: str
    buys: int
    minutes: int


class RecentReview(BaseModel):
    run: UUID
    decision: UUID
    symbol: str
    trade_date: str
    side: str
    view: str
    mode: str
    status: str
    created_at: datetime


class ReviewIndex(BaseModel):
    recent: list[RecentReview] = Field(default_factory=list)
    statement: bool
    realized: dict[str, str]
    picks: list[ReviewPick]
    closed: int
    local_enabled: bool


class SaleResult(BaseModel):
    decision: UUID
    at: datetime
    proceeds: str
    realized: str


class OrderAnalysis(BaseModel):
    statement: bool
    cycle: UUID
    entry: datetime
    price: str
    last: datetime
    buys: int
    peak: str
    multiple: str
    lower: bool
    minutes: int
    buy_total: str
    sale_total: str
    basis: str
    cash: str
    realized: str | None
    gross: str | None
    gap: str | None
    rate: str | None
    cycle_realized: str
    closed: bool
    hindsight_net: str | None
    hindsight_exit: datetime | None
    previous_net: str | None
    previous_exit: datetime | None
    previous_id: UUID | None
    similar: str | None
    count: int
    losses: int
    similar_net: str | None
    median: str | None
    angles: dict[str, str]
    sales: list[SaleResult] | None = None
    lower_count: int | None = None
    previous_price: str | None = None
    earlier_realized: str | None = None
    cycle_gross: str | None = None
    cycle_gap: str | None = None


class AnalysisResult(BaseModel):
    analysis: OrderAnalysis | None
    local_enabled: bool


class ReviewText(BaseModel):
    analysis: OrderAnalysis | None = None
    focus: str | None = None
    reflection: str | None = None
    reading: str | None = None
    facts: list[Claim]
    user_records: list[Claim]
    unknowns: list[Claim]
    questions: list[Claim]


class Ref(BaseModel):
    id: UUID
    kind: str
    label: str
    source_ref: str
    available_at: str
    precision: str
    excerpt: str


class RunOut(Out):
    prompt_version: str
    decision_id: UUID
    decision_version: int
    portfolio_id: UUID
    parent_run_id: UUID | None
    mode: str
    view: str
    status: str
    model_version: str
    validation_status: str
    quality_status: str
    blocked: bool
    as_of: datetime
    data_version: int
    output: ReviewText | None
    citations: list[Ref]
    error_code: str | None
    finished_at: datetime | None
    latency_ms: int | None
    stale: bool
    trace: list[str]
    feedback_count: int
