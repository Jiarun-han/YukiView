from datetime import date
from decimal import Decimal

from sqlalchemy import CheckConstraint, Index, Numeric
from sqlalchemy.orm import Mapped, mapped_column

from . import Record
from .imports import scoped
from .positions import Scope


class ValuationInput(Scope, Record):
    """Append-only ledger marks. No effect on the trade or evidence timeline."""

    __tablename__ = "valuation_input"
    symbol: Mapped[str]
    kind: Mapped[str]
    source: Mapped[str]
    as_of: Mapped[date]
    price: Mapped[Decimal] = mapped_column(Numeric(24, 8))
    revision: Mapped[int]
    __table_args__ = (
        *scoped(),
        CheckConstraint(
            "price > 0 AND revision > 0 AND kind IN ('quote','opening_cost')", name="valid_mark"
        ),
        Index(
            "ux_valuation_revision", "ledger_id", "symbol", "kind", "as_of", "revision", unique=True
        ),
    )
