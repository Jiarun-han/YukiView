from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, StringConstraints

from app.schemas import Input

Ticker = Annotated[str, StringConstraints(pattern=r"^[A-Z][A-Z0-9.\-]{0,29}$")]
Kind = Literal["opening_cost", "quote"]


class Update(Input):
    symbol: Ticker
    previous: UUID | None = None


class Manual(Update):
    kind: Kind
    price: Annotated[str, StringConstraints(pattern=r"^[0-9]{1,16}(?:\.[0-9]{1,8})?$")]
    as_of: date | None = None


class MarkOut(BaseModel):
    id: UUID
    symbol: str
    kind: str
    source: str
    as_of: date
    price: str
    revision: int


class MarkHistory(BaseModel):
    items: list[MarkOut]


class Holding(BaseModel):
    symbol: str
    quality: str
    quantity: str | None
    opening_quantity: str | None
    opening_day: date | None
    latest_day: date
    cost: MarkOut | None
    quote: MarkOut | None
    stale: bool
    problems: list[str]
    market_value: str | None = None
    average: str | None = None
    basis: str | None = None
    realized: str | None = None
    statement_realized: str | None = None
    unrealized: str | None = None
    total: str | None = None


class Performance(BaseModel):
    statement_realized: str | None = None
    unresolved_rows: int
    today: date
    quote_enabled: bool
    items: list[Holding]
    totals: dict[str, str | None]
