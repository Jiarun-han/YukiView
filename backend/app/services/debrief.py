"""Execution-level attribution and comparisons from the user's own verified ledger."""

from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal as D
from decimal import localcontext
from fractions import Fraction
from statistics import median
from uuid import UUID

from sqlalchemy.orm import Session

from app.domain.csv_import import NY
from app.models import Ledger, Portfolio
from app.models.positions import Decision, Revision
from app.schemas.coach import Execution
from app.schemas.review import OrderAnalysis, ReviewIndex, ReviewPick, SaleResult
from app.services.habits import Study, study
from app.services.valuation import dollars


def value(x: Fraction) -> str:
    return dollars(D(x.numerator) / D(x.denominator))


def allocate(
    legs: list[Execution], statement: bool
) -> tuple[dict[UUID, Fraction], Fraction, dict[UUID, Fraction]]:
    """Allocate moving-average cost to each sale. A purchase never realizes a loss."""
    basis = Fraction()
    realized: dict[UUID, Fraction] = defaultdict(Fraction)
    cash: dict[UUID, Fraction] = defaultdict(Fraction)
    for f in legs:
        quantity = Fraction(f.shares)
        amount = (
            Fraction(f.amount)
            if statement and f.amount is not None
            else quantity * Fraction(f.price)
        )
        cash[f.decision] += amount
        if f.side == "BUY":
            basis += amount
        else:
            released = basis * quantity / (quantity + Fraction(f.balance))
            realized[f.decision] += amount - released
            basis -= released
    return realized, basis, cash


def review_index(
    book: Study, local: bool, symbol: str | None = None, day: date | None = None
) -> ReviewIndex:
    amounts: dict[UUID, Fraction] = defaultdict(Fraction)
    statement = book.mode == "statement"
    for legs in book.fills.values():
        values, _, _ = allocate(legs, statement)
        for k, v in values.items():
            amounts[k] += v
    closed = [
        t
        for t in book.trips
        if (not symbol or t.symbol == symbol) and (not day or t.exit.astimezone(NY).date() == day)
    ]
    picks = [
        ReviewPick(
            symbol=t.symbol,
            decision=book.fills[t.id][-1].decision,
            exit=t.exit,
            net=t.net,
            buys=t.buys,
            minutes=t.minutes,
        )
        for t in closed[:3]
        if D(t.net) < 0
    ]
    return ReviewIndex(
        statement=statement,
        realized={str(k): value(v) for k, v in amounts.items()},
        picks=picks,
        closed=len(closed),
        local_enabled=local,
    )


def analyze(
    db: Session, p: Portfolio, ledger: Ledger, d: Decision, r: Revision, now: datetime, later: bool
) -> OrderAnalysis | None:
    if r.sequence_uncertain or r.interleaved or not r.last_at or r.last_at > now:
        return None
    with localcontext() as ctx:
        ctx.prec = 80
        book = study(db, p, ledger, now if later else r.last_at)
        return explain(book, d.id, d.symbol, r.filled_quantity, later)


def explain(book: Study, did: UUID, symbol: str, filled: D, later: bool) -> OrderAnalysis | None:
    hit = [(key, rows) for key, rows in book.fills.items() if any(f.decision == did for f in rows)]
    if len(hit) != 1:
        return None
    key, all_legs = hit[0]
    end = max(i for i, f in enumerate(all_legs) if f.decision == did)
    legs = all_legs[: end + 1]
    if sum((D(x.shares) for x in legs if x.decision == did), D(0)) != filled:
        return None
    start, last = legs[0], legs[-1]
    statement = book.mode == "statement"
    realized, basis, cash = allocate(legs, statement)
    gross, _, nominal = allocate(legs, False)
    sale = last.side == "SELL"
    pnl = realized[did] if sale else None
    released = cash[did] - realized[did] if sale else None
    price_result = gross[did] if sale else None
    gap = (
        price_result - pnl
        if sale and price_result is not None and pnl is not None
        else nominal[did] - cash[did]
    )
    if not sale:
        gap = -gap
    buys = [x for x in legs if x.side == "BUY"]
    lower_count = sum(D(x.price) < D(start.price) for x in buys)
    lower = lower_count > 0
    peak = max(D(x.balance) for x in legs)
    sold = sum((amt for k, amt in cash.items() if k in realized), Fraction())
    minutes = int((last.at - start.at).total_seconds() // 60)
    closed = D(last.balance) == 0
    final = next((x for x in book.trips if x.id == key), None) if later and not closed else None
    earlier = [t for t in book.trips if t.exit < start.at]
    prior = max((t for t in earlier if t.symbol == symbol), key=lambda t: t.exit, default=None)
    reopened = (
        prior is not None and prior.exit.astimezone(NY).date() == start.at.astimezone(NY).date()
    )
    overnight = last.at.astimezone(NY).date() != start.at.astimezone(NY).date()
    angles = {}
    cohort = None
    if reopened:
        cohort = "loss_reentry" if prior and D(prior.net) < 0 else "other_reentry"
        angles["reentry"] = "重新进场前，与上一轮相比出现了什么新信息？"
    if lower:
        cohort = "repeated_lower" if len(buys) >= 3 else "overnight_lower" if overnight else "lower"
        angles["lower"] = "低于首买价再次成交前，有没有记录加仓条件和持仓上限？"
    if closed and not overnight and minutes < 15:
        cohort = cohort or "quick_day"
        angles["quick"] = "开仓和退出间隔很短，触发退出的是哪条事先记录的条件？"
    if (
        statement
        and sale
        and pnl is not None
        and price_result is not None
        and gap > 0
        and (price_result > 0 >= pnl or abs(gap) * 4 >= abs(price_result))
    ):
        angles["cost"] = "原先预期的价格变化，能覆盖账单里的收付差额吗？"
    if not angles:
        if sale:
            angles["exit"] = "这次退出前有没有写下判断失效的条件？实际发生了什么？"
        else:
            angles["entry"] = "这笔买入后，什么情况会让最初的判断失效？"
    if not cohort and closed:
        cohort = "overnight" if overnight else "intraday"
    if not closed and cohort not in ("loss_reentry", "other_reentry"):
        cohort = None
    peers = [D(t.net) for t in earlier if cohort and cohort in t.tags]
    net_total = sum(realized.values(), Fraction())
    gross_total = sum(gross.values(), Fraction())
    sold_at = {x.decision: x.at for x in legs if x.side == "SELL"}
    return OrderAnalysis(
        sales=[
            SaleResult(decision=k, at=at, proceeds=value(cash[k]), realized=value(realized[k]))
            for k, at in sold_at.items()
        ],
        earlier_realized=value(net_total - (pnl or Fraction())),
        cycle_gross=value(gross_total),
        cycle_gap=value(gross_total - net_total) if statement else None,
        previous_price=book.fills[prior.id][-1].price if reopened and prior else None,
        lower_count=lower_count,
        statement=statement,
        cycle=key,
        entry=start.at,
        price=start.price,
        last=last.at,
        buys=len(buys),
        peak=format(peak, "f"),
        multiple=f"{peak / D(start.shares):.2f}",
        lower=lower,
        minutes=minutes,
        buy_total=value(sum(cash.values(), Fraction()) - sold),
        sale_total=value(sold),
        basis=value(basis),
        cash=value(cash[did]),
        realized=value(pnl) if pnl is not None else None,
        gross=value(price_result) if price_result is not None else None,
        gap=value(gap) if statement else None,
        rate=f"{float(pnl / released) * 100:.2f}" if pnl is not None and released else None,
        cycle_realized=value(net_total),
        closed=closed,
        hindsight_net=final.net if final else None,
        hindsight_exit=final.exit if final else None,
        previous_net=prior.net if reopened and prior else None,
        previous_exit=prior.exit if reopened and prior else None,
        previous_id=book.fills[prior.id][-1].decision if reopened and prior else None,
        similar=cohort,
        count=len(peers),
        losses=sum(v < 0 for v in peers),
        similar_net=dollars(sum(peers, D(0))) if peers else None,
        median=dollars(D(median(peers))) if peers else None,
        angles=angles,
    )
