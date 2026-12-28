"""Bounded comparisons from earlier, complete position cycles. No account replay."""

from collections import defaultdict
from datetime import datetime
from decimal import Decimal
from statistics import median
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from app.domain.csv_import import NY
from app.models import Ledger
from app.models.positions import Decision, Revision

Topic = Literal["lower", "reopen", "quick", "trim", "overnight", "add"]


class Trigger(BaseModel):
    decision: UUID
    at: AwareDatetime


class Example(BaseModel):
    triggers: dict[Topic, Trigger] = Field(default_factory=dict)
    reentry_known: bool = True
    decision: UUID
    symbol: str
    at: AwareDatetime
    change: float
    minutes: int
    tags: list[Topic]


class Group(BaseModel):
    count: int = 0
    losses: int = 0
    wins: int = 0
    typical_pct: float | None = None
    contrary_pct: float | None = None


class Comparison(BaseModel):
    topic: Topic
    matches: Group
    others: Group


class Focus(BaseModel):
    through: AwareDatetime
    orders: int
    examples: list[Example]
    groups: list[Comparison]
    latest: UUID | None
    symbol: str | None


def rounds(rows: list[tuple[str, Revision]], cut: datetime) -> list[Example]:
    """Only score complete, ordered rounds within the window, strictly before cut."""
    from app.services.order_window import valid

    chains: dict[UUID, list[Revision]] = defaultdict(list)
    last: dict[str, Revision] = {}
    reopened: set[UUID] = set()
    result = []
    known: set[UUID] = set()
    oldest = min((r.last_at for _, r in rows if r.last_at and r.last_at < cut), default=cut)
    window_start = oldest.astimezone(NY).date()
    for symbol, r in sorted(rows, key=lambda pair: pair[1].last_at or cut):
        if not r.last_at or r.last_at >= cut:
            continue
        prev = last.get(symbol)
        last[symbol] = r
        if not r.cycle_id:
            continue
        chain = chains[r.cycle_id]
        chain.append(r)
        if not valid(r) or not r.first_at:
            continue
        # For entries at the left edge we may be missing an earlier sale that day.
        if r.before_quantity == 0 and (
            r.first_at.astimezone(NY).date() > window_start
            or (
                prev
                and valid(prev)
                and prev.last_at
                and prev.last_at < r.first_at
                and prev.after_quantity == 0
            )
        ):
            known.add(r.cycle_id)
        if (
            r.before_quantity == 0
            and prev
            and valid(prev)
            and prev.after_quantity == 0
            and prev.last_at
            and prev.last_at < r.first_at
            and prev.last_at.astimezone(NY).date() == r.first_at.astimezone(NY).date()
        ):
            reopened.add(r.cycle_id)
        if r.after_quantity != 0:
            continue
        first = chain[0]
        if (
            len(chain) < 2
            or first.before_quantity != 0
            or not first.first_at
            or any(not valid(x) for x in chain)
            or any(
                not a.last_at
                or not b.first_at
                or a.last_at >= b.first_at
                or not a.after_quantity
                or a.after_quantity != b.before_quantity
                for a, b in zip(chain, chain[1:], strict=False)
            )
        ):
            continue
        invested = Decimal(0)
        proceeds = Decimal(0)
        prior = None
        triggers: dict[Topic, Trigger] = {}
        cheaper = False
        adds = trims = 0
        for leg in chain:
            assert leg.before_quantity is not None and leg.after_quantity is not None
            assert leg.first_at
            triggered = Trigger(decision=leg.decision_id, at=leg.first_at)
            if leg.after_quantity > leg.before_quantity:
                invested += leg.avg_price * leg.filled_quantity
                if leg.before_quantity > 0:
                    adds += 1
                    triggers.setdefault("add", triggered)
                if prior is not None and leg.avg_price < prior:
                    cheaper = True
                    triggers.setdefault("lower", triggered)
                prior = leg.avg_price
            else:
                proceeds += leg.avg_price * leg.filled_quantity
                if leg.after_quantity:
                    trims += 1
                    triggers.setdefault("trim", triggered)
        if not invested:
            continue
        minutes = int((r.last_at - first.first_at).total_seconds() // 60)
        tags: list[Topic] = []
        if cheaper:
            tags.append("lower")
        if adds:
            tags.append("add")
        if trims:
            tags.append("trim")
        if r.cycle_id in reopened:
            tags.append("reopen")
            triggers["reopen"] = Trigger(decision=first.decision_id, at=first.first_at)
        if r.last_at.astimezone(NY).date() != first.first_at.astimezone(NY).date():
            tags.append("overnight")
            triggers["overnight"] = Trigger(decision=r.decision_id, at=r.first_at)
        elif minutes < 15:
            tags.append("quick")
            triggers["quick"] = Trigger(decision=r.decision_id, at=r.first_at)
        result.append(
            Example(
                decision=r.decision_id,
                triggers=triggers,
                reentry_known=r.cycle_id in known,
                symbol=symbol,
                at=r.last_at,
                minutes=minutes,
                change=round(float(100 * (proceeds - invested) / invested), 4),
                tags=tags,
            )
        )
    return list(reversed(result))


def group(rows: list[Example]) -> Group:
    if not rows:
        return Group()
    values = [x.change for x in rows]
    mid = median(values)
    opposite = [x for x in values if x * mid < 0]
    return Group(
        count=len(values),
        losses=sum(v < 0 for v in values),
        wins=sum(v > 0 for v in values),
        typical_pct=round(mid, 4),
        contrary_pct=min(opposite, key=abs) if opposite else None,
    )


def compare(rows: list[Example], topic: Topic) -> Comparison:
    # A lower-price add needs an actual add as its control. A quick exit
    # should be compared to other intraday exits, not overnight holdings.
    eligible = [
        r
        for r in rows
        if (topic != "lower" or "add" in r.tags)
        and (topic != "quick" or "overnight" not in r.tags)
        and (topic != "reopen" or r.reentry_known)
    ]
    return Comparison(
        topic=topic,
        matches=group([r for r in eligible if topic in r.tags]),
        others=group([r for r in eligible if topic not in r.tags]),
    )


def focus(db: Session, ledger: Ledger, cut: datetime) -> Focus:
    newer = aliased(Revision)
    results = db.execute(
        select(Decision.symbol, Revision)
        .join(Decision, Decision.id == Revision.decision_id)
        .where(
            Revision.portfolio_id == ledger.portfolio_id,
            Revision.ledger_id == ledger.id,
            Revision.last_at < cut,
            ~select(newer.id)
            .where(
                newer.ledger_id == ledger.id,
                newer.decision_id == Revision.decision_id,
                newer.version > Revision.version,
            )
            .exists(),
        )
        .order_by(Revision.last_at.desc(), Revision.id.desc())
        .limit(120)
    ).all()
    rows = [(s, r) for s, r in results]
    examples = rounds(rows, cut)
    topics: list[Topic] = ["lower", "reopen", "quick", "trim", "overnight", "add"]
    groups = [compare(examples, k) for k in topics]
    groups.sort(
        key=lambda g: (not g.matches.count, -min(g.matches.count, g.others.count), -g.matches.count)
    )
    return Focus(
        through=cut,
        orders=len(rows),
        examples=examples,
        groups=groups,
        latest=rows[0][1].decision_id if rows else None,
        symbol=rows[0][0] if rows else None,
    )
