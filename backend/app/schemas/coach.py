from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints

from app.schemas import Input
from app.schemas.valuation import Ticker


class Execution(BaseModel):
    id: UUID
    decision: UUID
    at: datetime
    side: str
    price: str
    shares: str
    balance: str
    amount: str | None
    gap: str | None


class RoundTrip(BaseModel):
    id: UUID
    symbol: str
    entry: datetime
    exit: datetime
    buys: int
    peak_multiple: str
    legs: int
    minutes: int
    gross: str
    net: str
    gap: str | None
    spent: str
    tags: list[str]
    focus: UUID


class Stats(BaseModel):
    key: str
    n: int
    wins: int
    losses: int
    net: str
    gross: str
    gap: str | None
    flipped: int | None
    win_mean: str | None
    loss_mean: str | None
    median_minutes: float
    turnover: str
    normalized: str | None
    trimmed: str | None


class Event(BaseModel):
    id: UUID
    symbol: str
    kind: str
    source: str
    label: str
    body: str
    published: str
    observed: datetime
    version: int
    precision: str


class ToolCall(BaseModel):
    name: str
    version: str
    ms: float


class Coaching(BaseModel):
    calls: list[ToolCall]
    id: UUID
    status: str
    error: str | None
    created_at: datetime
    model: str
    focus: str
    question: str
    contrast: str
    check: str
    elapsed_ms: int
    tokens: int | None
    fingerprint: str
    replay: bool


PatternSignal = Literal["recurring", "concentrated", "limited", "mixed"]


class Pattern(BaseModel):
    key: str
    peer: str
    signal: PatternSignal
    losing_days: int
    symbols: int
    losing_symbols: int
    months: int
    losing_months: int
    median: str
    common_symbols: int
    worse_symbols: int
    worst_symbol: str | None
    without_symbol: str | None
    early: str | None
    late: str | None
    overlap: dict[str, int]


class Brief(BaseModel):
    patterns: list[Pattern]
    day: date
    latest: date | None
    days: list[date]
    mode: str
    total_fills: int
    excluded: int
    missing: int
    realized: str
    partial: str
    open_fills: int
    daily_fills: int
    daily_realized: str
    symbols: int
    groups: list[Stats]
    trips: list[RoundTrip]
    events: list[Event]
    open_symbols: list[str]
    notes: list[str]
    fingerprint: str
    local_enabled: bool
    sec_enabled: bool
    runs: list[Coaching]
    tools: list[str]
    version: int


class ReviewCycle(BaseModel):
    trip: RoundTrip
    fills: list[Execution]
    task_id: UUID | None
    status: str | None
    notes: list[str]
    evidence: list[str]


class LaunchBrief(Input):
    day: date
    fingerprint: str
    replay_id: UUID | None = None


class Follow(Input):
    source: UUID
    kind: Literal["habit", "price", "notice", "earnings"]
    fingerprint: str
    day: date


class Followed(BaseModel):
    id: UUID
    status: str


class FilingRequest(Input):
    symbol: Ticker
    cik: Annotated[str, StringConstraints(pattern=r"^[0-9]{1,10}$")]


class FilingResult(BaseModel):
    added: int
    status: str
    retry_at: datetime | None


class Choice(Input):
    focus: Literal[
        "overnight_lower",
        "repeated_lower",
        "quick_day",
        "loss_reentry",
        "lower",
        "reentry",
        "intraday",
        "cost",
        "short",
        "volume",
        "tail",
    ]
    question: str = Field(min_length=8, max_length=100)
    compare_by: Literal["peak", "buys", "minutes"]
    check: Literal["same_symbol", "time_split", "without_worst", "cost"] = "time_split"
