"""USD long positions. Keep gross book P&L separate from cash flows and tax lots."""

import http.client
import json
import os
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal, localcontext
from urllib.parse import urlencode
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.csv_import import NY, amount
from app.errors import Problem
from app.models import Ledger, Portfolio
from app.models.imports import Fill, RawRow
from app.models.valuation import ValuationInput as Mark
from app.schemas import valuation as s
from app.services.history import Book, number, scope
from app.services.quality import Evaluation


def dollars(n: Decimal) -> str:
    rounded = n.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return format(rounded if rounded else abs(rounded), "f")


def replay(
    book: Book, opening_unit: Decimal, amounts: dict[UUID, Decimal] | None = None
) -> tuple[Decimal, Decimal, Decimal]:
    """Quantities and cost since the opening snapshot. Sell from the previous pool."""
    assert book.opening
    qty = book.opening.quantity
    basis = qty * opening_unit
    realized = Decimal(0)
    for step in book.steps:
        if step.at <= book.opening.opening_at:
            continue
        if step.uncertain or step.fill.executed_at is None:
            raise ValueError("ambiguous_sequence")
        f = step.fill
        gross = f.quantity * f.price_usd if amounts is None else amounts[f.raw_row_id]
        if f.side == "BUY":
            basis += gross
            qty += f.quantity
        else:
            if f.quantity > qty:
                raise ValueError("negative_position")
            released = basis if f.quantity == qty else basis * f.quantity / qty
            basis -= released
            realized += gross - released
            qty -= f.quantity
    return qty, basis, realized


def output(m: Mark) -> s.MarkOut:
    return s.MarkOut(
        id=m.id,
        symbol=m.symbol,
        kind=m.kind,
        price=number(m.price) or "0",
        as_of=m.as_of,
        source=m.source,
        revision=m.revision,
    )


def marks(
    db: Session, ledger: Ledger, symbol: str | None = None, kind: str | None = None
) -> list[Mark]:
    stmt = select(Mark).filter_by(**scope(ledger))
    if symbol:
        stmt = stmt.where(Mark.symbol == symbol)
    if kind:
        stmt = stmt.where(Mark.kind == kind)
    return list(
        db.scalars(stmt.order_by(Mark.as_of.desc(), Mark.revision.desc(), Mark.symbol, Mark.kind))
    )


def performance(db: Session, p: Portfolio, ledger: Ledger, today: date) -> s.Performance:
    view = Evaluation(db, p, ledger)
    unresolved = sum(1 for issue in view.open if issue.raw_row_id)
    inputs: dict[tuple[str, str], s.MarkOut] = {}
    for m in marks(db, ledger):
        inputs.setdefault((m.symbol, m.kind), output(m))
    amounts = {
        row_id: Decimal(total)
        for row_id, total in db.execute(
            select(RawRow.id, RawRow.normalized["statement_total_usd"].astext)
            .join(Fill, Fill.raw_row_id == RawRow.id)
            .where(
                RawRow.portfolio_id == p.id,
                RawRow.ledger_id == ledger.id,
                Fill.ledger_id == ledger.id,
                RawRow.normalized["statement_total_usd"].astext.is_not(None),
            )
        )
    }
    cash_results: list[Decimal] = []
    exact: dict[str, list[Decimal]] = {
        k: [] for k in ("market_value", "basis", "realized", "unrealized", "total")
    }
    items = []
    totals: dict[str, str | None] = {}
    with localcontext() as ctx:
        ctx.prec = 80
        for pos in view.positions():
            symbol = pos["symbol"]
            book = view.books.get(symbol, Book(None, []))
            cost = inputs.get((symbol, "opening_cost"))
            quote = inputs.get((symbol, "quote"))
            day = pos["as_of"].astimezone(NY).date()
            row = s.Holding(
                symbol=symbol,
                quality=pos["quality_status"],
                quantity=pos["reconstructed_quantity"],
                opening_quantity=pos["opening_quantity"],
                opening_day=book.opening.opening_at.astimezone(NY).date() if book.opening else None,
                latest_day=day,
                cost=cost,
                quote=quote,
                stale=bool(quote and (today - quote.as_of).days > 4),
                problems=[],
            )
            items.append(row)
            if (
                not book.opening
                or pos["blocked"]
                or row.quality != "verified"
                or row.quantity is None
            ):
                row.problems.append(pos["reason"] or "unverified")
                continue
            if day > today:
                row.problems.append("future_position")
                continue
            qty = Decimal(row.quantity)
            value = None
            if not qty:
                value = Decimal(0)
            elif not quote:
                row.problems.append("missing_quote")
            elif quote.as_of < day or quote.as_of > today:
                row.problems.append("quote_out_of_range")
            else:
                value = qty * Decimal(quote.price)
            if value is not None:
                row.market_value = dollars(value)
                exact["market_value"].append(value)
            if book.opening.quantity and not cost:
                row.problems.append("missing_opening_cost")
                continue
            try:
                q, basis, realized = replay(book, Decimal(cost.price) if cost else Decimal(0))
            except ValueError as exc:
                row.problems.append(str(exc))
                continue
            if q != qty:
                row.problems.append("replay_mismatch")
                continue
            row.basis = dollars(basis)
            if qty:
                row.average = number(
                    (basis / qty).quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP)
                )
            row.realized = dollars(realized)
            exact["realized"].append(realized)
            exact["basis"].append(basis)
            # Do not assume the opening cost also includes historical cash charges.
            if (
                amounts
                and not book.opening.quantity
                and all(
                    step.fill.raw_row_id in amounts
                    for step in book.steps
                    if step.at > book.opening.opening_at
                )
            ):
                _, _, cash = replay(book, Decimal(0), amounts)
                row.statement_realized = dollars(cash)
                cash_results.append(cash)
            if value is not None:
                row.unrealized = dollars(value - basis)
                row.total = dollars(realized + value - basis)
                exact["total"].append(realized + value - basis)
                exact["unrealized"].append(value - basis)
        for key, values in exact.items():
            totals[key] = (
                dollars(sum(values, Decimal(0)))
                if not unresolved and items and len(values) == len(items)
                else None
            )
        statement_total = (
            dollars(sum(cash_results, Decimal(0)))
            if not unresolved and items and len(cash_results) == len(items)
            else None
        )
    return s.Performance(
        statement_realized=statement_total,
        unresolved_rows=unresolved,
        items=items,
        totals=totals,
        quote_enabled=bool(os.getenv("ALPHAVANTAGE_API_KEY")),
        today=today,
    )


def known(db: Session, p: Portfolio, ledger: Ledger, symbol: str) -> Book:
    book = Evaluation(db, p, ledger).books.get(symbol)
    if not book:
        raise Problem(404, "unknown_holding")
    return book


def save(
    db: Session,
    p: Portfolio,
    ledger: Ledger,
    body: s.Update,
    kind: s.Kind,
    price: str,
    day: date | None,
    source: str,
    now: datetime,
) -> s.MarkOut:
    book = known(db, p, ledger, body.symbol)
    if kind == "opening_cost":
        if not book.opening or not book.opening.quantity or day is not None:
            raise Problem(422, "invalid_cost")
        day = book.opening.opening_at.astimezone(NY).date()
    if day is None or day > now.astimezone(NY).date():
        raise Problem(422, "invalid_quote_day")
    try:
        n = Decimal(amount(price, "price"))
    except ValueError as exc:
        raise Problem(422, "invalid_price") from exc
    history = marks(db, ledger, body.symbol, kind)
    current = history[0] if history else None
    if (current.id if current else None) != body.previous:
        raise Problem(409, "mark_changed")
    if current and current.as_of > day:
        raise Problem(409, "older_quote")
    if current and current.as_of == day and current.price == n and current.source == source:
        return output(current)
    mark = Mark(
        **scope(ledger),
        symbol=body.symbol,
        kind=kind,
        as_of=day,
        price=n,
        source=source,
        revision=current.revision + 1 if current and current.as_of == day else 1,
        created_at=now,
    )
    db.add(mark)
    db.flush()
    return output(mark)


def fetch(symbol: str) -> tuple[str, date]:
    """Explicit opt-in. No redirects, free-form URLs, portfolio IDs or ledger fields."""
    key = os.getenv("ALPHAVANTAGE_API_KEY")
    if not key:
        raise Problem(409, "quote_disabled")
    from app.accelerator import public_bytes

    def load() -> bytes:
        price, day = _download_quote(symbol, key)
        return json.dumps([price, day.isoformat()]).encode()

    # Keep the query string (which contains the API key) out of Redis.
    price, day = json.loads(public_bytes("quote", ["GLOBAL_QUOTE", symbol], 60, load))
    return str(price), date.fromisoformat(day)


def _download_quote(symbol: str, key: str) -> tuple[str, date]:
    conn = http.client.HTTPSConnection("www.alphavantage.co", timeout=6)
    try:
        conn.request(
            "GET",
            "/query?" + urlencode({"function": "GLOBAL_QUOTE", "symbol": symbol, "apikey": key}),
        )
        res = conn.getresponse()
        if res.status != 200:
            raise ValueError
        raw = json.loads(res.read(65536))
        if "Information" in raw or "Note" in raw:
            raise Problem(503, "quota_or_key")
        quote = raw["Global Quote"]
        if quote["01. symbol"] != symbol:
            raise ValueError
        return amount(quote["05. price"], "price"), date.fromisoformat(
            quote["07. latest trading day"]
        )
    except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError) as exc:
        raise Problem(503, "quote_unavailable") from exc
    finally:
        conn.close()
