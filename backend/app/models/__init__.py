from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKeyConstraint,
    Index,
    MetaData,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(table_name)s_%(column_0_name)s",
            "pk": "pk_%(table_name)s",
            "uq": "uq_%(table_name)s_%(column_0_N_name)s",
            "fk": "fk_%(table_name)s_%(column_0_N_name)s_%(referred_table_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
        }
    )
    type_annotation_map = {datetime: DateTime(timezone=True)}


class Record(Base):
    __abstract__ = True
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Versioned(Record):
    __abstract__ = True
    version: Mapped[int] = mapped_column(default=1)
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class Portfolio(Versioned):
    __tablename__ = "portfolio"
    owner_id: Mapped[UUID]
    name: Mapped[str]
    mode: Mapped[str]
    currency: Mapped[str] = mapped_column(default="USD")
    archived_at: Mapped[datetime | None]
    data_version: Mapped[int] = mapped_column(default=1)
    __table_args__ = (
        UniqueConstraint("owner_id", "id"),
        CheckConstraint("mode IN ('live','paper') AND currency='USD'", name="mode_currency"),
        CheckConstraint("version>=1 AND data_version>=1", name="versions"),
        Index("ix_portfolio_list", "owner_id", "archived_at", "name", "id"),
    )


class Ledger(Record):
    __tablename__ = "ledger"
    portfolio_id: Mapped[UUID] = mapped_column(unique=True)
    owner_id: Mapped[UUID]
    broker: Mapped[str]
    ledger_code: Mapped[str]
    __table_args__ = (
        ForeignKeyConstraint(["owner_id", "portfolio_id"], ["portfolio.owner_id", "portfolio.id"]),
        UniqueConstraint("portfolio_id", "id"),
        UniqueConstraint("owner_id", "broker", "ledger_code", name="uq_ledger_binding"),
    )


class Receipt(Record):
    __tablename__ = "idempotency_receipt"
    owner_id: Mapped[UUID]
    method: Mapped[str]
    path: Mapped[str]
    operation_key: Mapped[UUID]
    request_hash: Mapped[str]
    status_code: Mapped[int]
    response: Mapped[dict[str, Any]] = mapped_column(JSONB)
    expires_at: Mapped[datetime] = mapped_column(index=True)
    __table_args__ = (UniqueConstraint("owner_id", "method", "path", "operation_key"),)
