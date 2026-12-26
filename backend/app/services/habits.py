"""Round trips are flat-to-flat, never inferred orders. Rebuild using today's reconciled ledger."""

from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal as D
from decimal import localcontext
from fractions import Fraction
from statistics import median
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.csv_import import NY
from app.models import Ledger, Portfolio
from app.models.imports import RawRow
from app.models.positions import Part, Revision
from app.schemas.coach import Execution, RoundTrip, Stats
from app.services.history import number, scope
from app.services.quality import Evaluation
from app.services.valuation import dollars


@dataclass
class Study:
    trips: list[RoundTrip]
    fills: dict[UUID, list[Execution]]
    stats: list[Stats]
    realized: D
    partial: D
    daily_realized: D
    days: Counter[date]
    excluded: int
    missing: int
    positions: dict[str, str]
    open_fills: int
    symbols: int
    mode: str


@dataclass
class Outcome:
    trip: RoundTrip
    net: D
    gross: D
    spent: D


def summarize(key: str, rows: list[Outcome], cash: bool) -> Stats:
    gains = [r.net for r in rows if r.net > 0]
    losses = [r.net for r in rows if r.net < 0]
    total = sum((r.net for r in rows), D(0))
    gross = sum((r.gross for r in rows), D(0))
    spent = sum((r.spent for r in rows), D(0))

    def avg(v: list[D]) -> str | None:
        return dollars(sum(v, D(0)) / len(v)) if v else None

    return Stats(
        key=key,
        n=len(rows),
        wins=len(gains),
        losses=len(losses),
        net=dollars(total),
        gross=dollars(gross),
        gap=dollars(gross - total) if cash else None,
        flipped=sum(1 for r in rows if r.gross > 0 and r.net <= 0) if cash else None,
        win_mean=avg(gains),
        loss_mean=avg(losses),
        median_minutes=float(median([r.trip.minutes for r in rows])) if rows else 0,
        turnover=dollars(spent),
        normalized=dollars(total * 1000 / spent) if spent else None,
        trimmed=dollars(total - sum(sorted(losses)[:3], D(0))) if len(losses) > 3 else None,
    )


GROUPS = [
    "lower",
    "single",
    "other_add",
    "not_lower",
    "intraday",
    "overnight",
    "reentry",
    "first",
    "short",
    "longer",
    "volume",
    "quiet",
    "cost",
    "tail",
    "overnight_lower",
    "overnight_other",
    "intraday_lower",
    "intraday_other",
]


def study(db: Session, p: Portfolio, ledger: Ledger, cut: datetime) -> Study:
    with localcontext() as ctx:
        ctx.prec = 80
        return _analyze(db, p, ledger, cut)


def _analyze(db: Session, p: Portfolio, ledger: Ledger, cut: datetime) -> Study:
    view = Evaluation(db, p, ledger)
    today = cut.astimezone(NY).date()
    ids = scope(ledger)
    amounts = {
        i: D(a)
        for i, a in db.execute(
            select(RawRow.id, RawRow.normalized["statement_total_usd"].astext)
            .filter_by(**ids, disposition="added")
            .where(RawRow.normalized["statement_total_usd"].astext.is_not(None))
        )
    }
    decisions = {
        fid: did
        for fid, did in db.execute(
            select(Part.fill_ref, Revision.decision_id)
            .join(Revision, Revision.id == Part.revision_id)
            .where(Part.ledger_id == ledger.id, Part.portfolio_id == p.id)
            .order_by(Revision.version)
        )
    }
    days = Counter(
        step.fill.trade_date
        for book in view.books.values()
        for step in book.steps
        if step.at <= cut
    )
    positions = {}
    completed = []
    all_legs = {}
    partial = realized = Fraction(0)
    excluded = missing = opened = 0
    symbols = 0
    cash = any(
        step.fill.raw_row_id in amounts
        for b in view.books.values()
        for step in b.steps
        if step.at <= cut
    )
    for symbol, book in view.books.items():
        steps = [s for s in book.steps if s.at <= cut]
        if not steps:
            continue
        symbols += 1
        latest = view.latest(symbol)
        if latest is None:
            continue
        quality = view.evaluate(symbol, latest)
        if quality["blocked"] or quality["quality_status"] != "verified" or not book.opening:
            excluded += len(steps)
            continue
        previous = None
        legs: list[Execution] = []
        valid = False
        running = Fraction(0)
        first_price = D(0)
        focus = None
        cost = Fraction(0)
        gross = net = bought = D(0)
        for step in steps:
            f = step.fill
            if step.at <= book.opening.opening_at:
                excluded += 1
                continue
            if step.before == 0:
                legs = []
                valid = True
                first_price = f.price_usd
                focus = None
                gross = net = bought = D(0)
                cost = running = Fraction(0)
            if cash and f.raw_row_id not in amounts:
                missing += 1
            if (
                not valid
                or step.uncertain
                or not f.executed_at
                or step.before is None
                or step.after is None
                or f.id not in decisions
                or (cash and f.raw_row_id not in amounts)
            ):
                if valid:
                    excluded += len(legs)
                excluded += 1
                legs = []
                valid = False
                previous = None
                continue
            buy = f.side == "BUY"
            sign = D(-1) if buy else D(1)
            nominal = f.quantity * f.price_usd
            actual = amounts[f.raw_row_id] if cash else nominal
            net += sign * actual
            gross += sign * nominal
            if buy:
                bought += actual
                cost += Fraction(actual)
                if f.price_usd < first_price and focus is None:
                    focus = f.id
            else:
                released = (
                    cost if not step.after else cost * Fraction(f.quantity) / Fraction(step.before)
                )
                running += Fraction(actual) - released
                cost -= released
                if f.trade_date == today:
                    realized += Fraction(actual) - released
            legs.append(
                Execution(
                    id=f.id,
                    decision=decisions[f.id],
                    at=f.executed_at,
                    side=f.side,
                    price=number(f.price_usd) or "0",
                    shares=number(f.quantity) or "0",
                    balance=number(step.after) or "0",
                    amount=dollars(actual) if cash else None,
                    gap=dollars(sign * (nominal - actual)) if cash else None,
                )
            )
            if step.after:
                continue
            start = legs[0]
            day = start.at.astimezone(NY).date()
            minutes = int((step.at - start.at).total_seconds() // 60)
            buy_count = sum(x.side == "BUY" for x in legs)
            adds = buy_count > 1
            tags = [
                "lower" if focus else "not_lower",
                "reentry" if previous == day else "first",
                "intraday" if day == f.trade_date else "overnight",
                "short" if minutes < 15 else "longer",
                "volume" if days[day] >= 10 else "quiet",
            ]
            tags.append(
                ("intraday" if day == f.trade_date else "overnight")
                + ("_lower" if focus else "_other")
            )
            if not focus:
                tags.append("other_add" if adds else "single")
            if cash and gross > 0 and net <= 0:
                tags.append("cost")
            t = RoundTrip(
                id=start.id,
                symbol=symbol,
                entry=start.at,
                exit=step.at,
                buys=buy_count,
                peak_multiple=f"{max(D(x.balance) for x in legs) / D(start.shares):.2f}",
                legs=len(legs),
                minutes=minutes,
                gross=dollars(gross),
                net=dollars(net),
                gap=dollars(gross - net) if cash else None,
                spent=dollars(bought),
                tags=tags,
                focus=focus or start.id,
            )
            completed.append(Outcome(t, net, gross, bought))
            all_legs[start.id] = legs
            previous = f.trade_date
            legs = []
            valid = False
        if valid and legs:
            positions[symbol] = legs[-1].balance
            partial += running
            opened += len(legs)
            all_legs[legs[0].id] = legs
    completed.sort(key=lambda r: r.net)
    for x in [r for r in completed if r.net < 0][:5]:
        x.trip.tags.append("tail")
    groups = [summarize("all", completed, cash)]
    for key in GROUPS:
        groups.append(summarize(key, [r for r in completed if key in r.trip.tags], cash))
    open_pnl = D(partial.numerator) / D(partial.denominator)
    return Study(
        [r.trip for r in completed],
        all_legs,
        groups,
        sum((x.net for x in completed), open_pnl),
        open_pnl,
        D(realized.numerator) / D(realized.denominator),
        days,
        excluded,
        missing,
        positions,
        opened,
        symbols,
        "statement" if cash else "gross",
    )
