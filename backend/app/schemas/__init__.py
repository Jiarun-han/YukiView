from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Mode = Literal["live", "paper"]
Kind = Literal["openings", "fills", "snapshots"]
Result = Literal["added", "skipped", "quarantined"]
Name = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=80, pattern=r"^[^\x00-\x1f]+$"
    ),
]
Version = Annotated[int, Field(strict=True, ge=1)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NewPortfolio(Input):
    name: Name
    mode: Mode
    broker: Name
    ledger_code: Annotated[
        str, StringConstraints(strip_whitespace=True, pattern=r"^[a-zA-Z0-9._-]{1,80}$")
    ]


class ChangePortfolio(Input):
    version: Version
    name: Name | None = None
    archive: bool | None = Field(default=None, strict=True)

    @model_validator(mode="after")
    def changes(self) -> "ChangePortfolio":
        if (
            self.archive is False
            or self.model_fields_set == {"version"}
            or any(getattr(self, k) is None for k in self.model_fields_set)
        ):
            raise ValueError("Provide name or archive")
        return self


class Confirmation(Input):
    version: Version
    base_data_version: Version


class PortfolioOut(BaseModel):
    id: UUID
    name: str
    mode: Mode
    broker: str
    ledger_label: str
    archived_at: datetime | None
    version: int
    data_version: int


class Counts(BaseModel):
    added: int
    skipped: int
    quarantined: int


class BatchOut(Counts):
    format: str = "canonical_v1"
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    kind: Kind
    status: Literal["previewed", "confirmed"]
    version: int
    base_data_version: int
    created_at: datetime
    expires_at: datetime
    confirmed_at: datetime | None
    row_count: int
    result_data_version: int | None


class Confirmed(Counts):
    batch_id: UUID
    data_version: int
    affected_symbols: list[str]


class RowOut(BaseModel):
    line: int
    source_key: str | None
    result: Result
    reason: str | None
    normalized: dict[str, str]


class Page[T](BaseModel):
    items: list[T]
    next_cursor: str | None


class Detail(Page[RowOut]):
    batch: BatchOut


class Meta(BaseModel):
    request_id: UUID
    portfolio_id: UUID | None = None
    data_version: int | None = None
    as_of: datetime | None = None
    quality_status: str | None = None
    blocked: bool | None = None


class Response[T](BaseModel):
    data: T
    meta: Meta


class ErrorField(BaseModel):
    path: str
    reason: str


class Error(BaseModel):
    code: str
    message: str
    fields: list[ErrorField]
    request_id: UUID
    retryable: bool


class Failure(BaseModel):
    error: Error
