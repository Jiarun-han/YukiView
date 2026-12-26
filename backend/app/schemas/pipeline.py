from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas import Input


class Launch(Input):
    full: bool = False
    since: date | None = None


class Build(BaseModel):
    id: UUID
    status: str
    version: int
    full: bool
    since: date | None
    error: str | None
    created_at: datetime
    finished_at: datetime | None
    ms: int | None
    checksum: str | None


class Release(BaseModel):
    total: int
    tests: int
    models: list[str]
    times: dict[str, int]
    cash: bool
    months: list[tuple[str, date, str, int, str]] = Field(default_factory=list)
    monthly_sql: str = ""
    gross: str
    net: str
    checksum: str
    days: list[tuple[date, int, int, str, str, str, str]]
    positions: list[tuple[str, int, str, str, str, str, str]]
    activity: list[tuple[str, date, int, str, str]]
    arrivals: int
    dirty: int
    rebuilt: int
    earliest: date | None
    watermark: tuple[datetime, str]


class Pipeline(BaseModel):
    runs: list[Build]
    published: Build | None
    report: Release | None
    enabled: bool
    request_count: int
    p95: int | None
    errors: int
    queued: int
    failed: int
    quote_day: date | None
