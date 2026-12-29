"""Alternate units of analysis. A possible split is not evidence of intent."""

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal as D
from typing import Literal

from pydantic import BaseModel

from app.domain.csv_import import NY
from app.models.positions import Revision

# A transparent sensitivity check, not an automatic merge, trade signal or learned cut-off.
WINDOW_SECONDS = 300
MAX_DISTANCE = D("0.005")


@dataclass(frozen=True)
class Leg:
    first: int
    last: int
    start: datetime
    end: datetime
    price: D
    anchor: D
    before: D
    after: D

    @property
    def bought(self) -> bool:
        return self.after > self.before


def append_leg(out: list[Leg], x: Leg, group: bool) -> bool:
    if group and out and x.bought:
        prev = out[-1]
        if (
            prev.bought
            and prev.after == x.before
            and prev.end < x.start
            and prev.start.astimezone(NY).date() == x.start.astimezone(NY).date()
            and (x.start - prev.start).total_seconds() <= WINDOW_SECONDS
            and abs(x.price / prev.anchor - 1) <= MAX_DISTANCE
        ):
            price = (prev.price * (prev.after - prev.before) + x.price * (x.after - x.before)) / (
                x.after - prev.before
            )
            out[-1] = Leg(
                prev.first, x.last, prev.start, x.end, price, prev.anchor, prev.before, x.after
            )
            return True
    out.append(x)
    return False


def legs(chain: list[Revision], group: bool) -> list[Leg]:
    out: list[Leg] = []
    for n, r in enumerate(chain, 1):
        assert (
            r.first_at
            and r.last_at
            and r.before_quantity is not None
            and r.after_quantity is not None
        )
        x = Leg(
            n,
            n,
            r.first_at,
            r.last_at,
            r.avg_price,
            r.avg_price,
            r.before_quantity,
            r.after_quantity,
        )
        append_leg(out, x, group)
    return out


def lower_events(rows: list[Leg]) -> list[Leg]:
    buys = [x for x in rows if x.bought]
    return [b for a, b in zip(buys, buys[1:], strict=False) if b.price < a.price]


class Bundle(BaseModel):
    first: int
    last: int
    span_seconds: int
    price_spread_pct: float


class OrderGrouping(BaseModel):
    raw_lower: int
    grouped_lower: int
    raw_adds: int
    grouped_adds: int
    bundles: list[Bundle]
    window_seconds: int = WINDOW_SECONDS
    max_distance_pct: float = float(MAX_DISTANCE * 100)
    status: Literal["sensitive", "same_count", "no_cluster"]
    horizon: Literal["same_day_closed", "cross_day_closed", "same_day_open", "cross_day_open"]
    reentered: bool


def interpret(chain: list[Revision], reopened: bool) -> OrderGrouping:
    raw = legs(chain, False)
    grouped = legs(chain, True)
    bundles = [
        Bundle(
            first=x.first,
            last=x.last,
            span_seconds=int((raw[x.last - 1].start - x.start).total_seconds()),
            price_spread_pct=round(
                float(100 * max(abs(y.price / x.anchor - 1) for y in raw[x.first - 1 : x.last])), 4
            ),
        )
        for x in grouped
        if x.last > x.first
    ]
    n, m = len(lower_events(raw)), len(lower_events(grouped))
    crosses = raw[0].start.astimezone(NY).date() != raw[-1].end.astimezone(NY).date()
    return OrderGrouping(
        raw_lower=n,
        grouped_lower=m,
        raw_adds=sum(x.bought for x in raw) - 1,
        grouped_adds=sum(x.bought for x in grouped) - 1,
        bundles=bundles,
        status="sensitive" if n != m else "same_count" if bundles else "no_cluster",
        horizon=("cross_day_closed" if crosses else "same_day_closed")
        if not raw[-1].after
        else ("cross_day_open" if crosses else "same_day_open"),
        reentered=reopened,
    )


@dataclass(frozen=True)
class Baseline:
    entry: datetime
    notional: D
    has_add: bool
    lowers: int
    later: bool
    first_lower_day: bool | None
    first_lower_gap: float | None


def baseline(rows: list[Leg]) -> Baseline:
    buys = [x for x in rows if x.bought]
    lower = lower_events(rows)
    start = buys[0]
    day = start.start.astimezone(NY).date()
    first = lower[0] if lower else None
    return Baseline(
        start.start,
        start.price * (start.after - start.before),
        len(buys) > 1,
        len(lower),
        any(x.start.astimezone(NY).date() > day for x in lower),
        first.start.astimezone(NY).date() == day if first else None,
        float(100 * (first.price / buys[buys.index(first) - 1].price - 1)) if first else None,
    )
