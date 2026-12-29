from datetime import date, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field

from . import BatchOut, Input, Page, PortfolioOut, Version


class Manual(Input):
    symbol: Annotated[str, Field(pattern=r"^[a-zA-Z][a-zA-Z0-9.-]{0,29}$")]
    quantity: Annotated[str, Field(pattern=r"^[0-9]{1,16}(?:\.[0-9]{1,8})?$")]
    base_data_version: Version


class Start(Manual):
    opening_at: AwareDatetime


class Compare(Manual):
    as_of: AwareDatetime
    basis: Literal["trade_date"]


class Ack(Input):
    version: Version


class Verified(BaseModel):
    as_of: datetime
    data_version: int
    checked_at: datetime
    quantity: str | None


class Position(BaseModel):
    symbol: str
    opening_quantity: str | None
    net_change: str | None
    reconstructed_quantity: str | None
    broker_quantity: str | None
    difference: str | None
    quality_status: str
    blocked: bool
    as_of: datetime
    reason: str | None
    issue_ids: list[UUID]
    latest_verified: Verified | None


class Activity(BaseModel):
    day: date
    buys: str
    sells: str
    fills: int


class Overview(BaseModel):
    portfolio: PortfolioOut
    positions: list[Position]
    quality_counts: dict[str, int]
    review_counts: None = None
    latest_import: BatchOut | None
    last_success_at: datetime | None
    source_as_of: datetime | None
    activity: list[Activity]


class Event(BaseModel):
    # List-only storage indicator. It says nothing about validity or the current revision.
    review_record: Literal["saved", "attempt", "none"] | None = None
    id: UUID
    version: int
    data_version: int
    symbol: str
    side: str
    order_id: str | None
    trade_date: date
    first_at: datetime | None
    last_at: datetime | None
    action: str
    before_quantity: str | None
    after_quantity: str | None
    filled_quantity: str
    avg_price: str
    sequence_uncertain: bool
    interleaved: bool
    cycle_id: UUID | None


class EventDetail(Event):
    fills: list[dict[str, Any]]
    versions: list[int]


class ProblemRow(BaseModel):
    id: UUID
    version: int
    symbol: str | None
    as_of: datetime | None
    code: str
    severity: str
    quality_status: str
    difference: str | None
    blocked: bool
    opened_at: datetime
    acknowledged_at: datetime | None
    resolved_at: datetime | None
    batch_id: UUID | None


class IssueList(Page[ProblemRow]):
    counts: dict[str, int]
    last_success_at: datetime | None
    last_attempt: BatchOut | None


class IssueDetail(ProblemRow):
    checks: list[dict[str, Any]]
    attempts: list[dict[str, Any]]
    source_rows: list[dict[str, Any]]
    impacted_metrics: list[str]
    remediation: str
    latest_verified: Verified | None


class Result(BaseModel):
    issue: ProblemRow
    position: Position | None
