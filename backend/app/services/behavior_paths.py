"""Within-position decisions, matched on the state at execution, before using any outcome."""

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal as D
from typing import TYPE_CHECKING, Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel

from app.domain.csv_import import NY, digest
from app.models.positions import Revision
from app.services import review_episodes as ep

if TYPE_CHECKING:
    from app.services.review_history import Example

Action = Literal[
    "entry", "reopen", "possible_split", "add_lower", "add_other", "trim", "restore", "exit"
]


@dataclass(frozen=True)
class Event:
    decision: UUID
    at: datetime
    step: int
    context: tuple[str, ...]
    action: Action
    sensitive: bool
    # Weighted price of later sales vs this fill, only when no more buys intervene.
    later: float | None = None


class PathCase(BaseModel):
    decision: UUID
    symbol: str
    at: AwareDatetime
    change_pct: float


class LossContrast(BaseModel):
    # Compare realized outcomes only among similar executed choices.
    other: int
    other_stocks: int
    other_losses: int
    state: Literal["sensitive", "limited", "higher", "lower", "equal"]


class PathSummary(BaseModel):
    contrast: LossContrast | None = None
    step: int
    action: Action
    context: list[str]
    sensitive: bool
    opposite_n: int = 0
    opposite_same: int = 0
    situations: int
    same: int
    stocks: int
    repeat: bool
    losses: int
    measured: int
    below: int
    above: int
    supporting: PathCase | None = None
    against: PathCase | None = None


class LinkedActions(BaseModel):
    # Of the comparable sales directly preceded by the same add in the same context.
    eligible: int
    count: int
    losses: int
    stocks: int
    recurrent: bool


class PathEvidence(PathSummary):
    linked: LinkedActions | None = None
    key: str
    prior: PathSummary | None = None


def _later(legs: list[ep.Leg]) -> dict[int, float]:
    # Only completed positions enter this path. Never inspect a suffix of the selected trade.
    sales: dict[int, float] = {}
    cash, units = D(0), D(0)
    for leg in reversed(legs):
        if units and leg.after == units:
            sales[leg.first] = round(float(100 * (cash / units / leg.price - 1)), 4)
        if leg.bought:
            break
        cash += leg.price * (leg.before - leg.after)
        units += leg.before - leg.after
    return sales


def events(chain: list[Revision], reopened: bool, *, closed: bool = False) -> tuple[Event, ...]:
    legs = ep.legs(chain, False)
    later = _later(legs) if closed and legs[-1].after == 0 else {}
    first = legs[0]
    day = first.start.astimezone(NY).date()
    result = []
    mean = last_buy = first.price
    bundles: list[ep.Leg] = []
    raw_lower = group_lower = 0
    sold = False
    buy_prices: list[D] = []
    for leg, rev in zip(legs, chain, strict=True):
        step = leg.first
        action: Action
        state: tuple[str, ...]
        sensitive = raw_lower != group_lower
        if step == 1:
            state = ("entry",)
            action = "reopen" if reopened else "entry"
        else:
            state = (
                "add" if leg.bought else "sale",
                "day" if leg.start.astimezone(NY).date() == day else "later_day",
                "after_lower" if group_lower else "no_lower",
                "after_sale" if sold else "no_sale",
                "expanded" if leg.before > first.after else "not_expanded",
            )
            if leg.bought:
                action = "add_lower" if leg.price < last_buy else "add_other"
            else:
                state += (
                    "below_cost"
                    if leg.price < mean
                    else "above_cost"
                    if leg.price > mean
                    else "at_cost",
                    "below_buy"
                    if leg.price < last_buy
                    else "above_buy"
                    if leg.price > last_buy
                    else "at_buy",
                )
                action = (
                    "exit"
                    if leg.after == 0
                    else "restore"
                    if leg.before > first.after and leg.after == first.after
                    else "trim"
                )
        if leg.bought:
            mean = (mean * leg.before + leg.price * (leg.after - leg.before)) / leg.after
            raw_lower += int(leg.price < last_buy)
            last_buy = leg.price
            # Reuse the same volume-weighted split rule, without looking at later orders.
            if ep.append_leg(bundles, leg, True):
                action = "possible_split"
                sensitive = True
                if len(buy_prices) > 1:
                    group_lower -= int(buy_prices[-1] < buy_prices[-2])
                buy_prices.pop()
            if buy_prices:
                group_lower += int(bundles[-1].price < buy_prices[-1])
            buy_prices.append(bundles[-1].price)
        else:
            sold = True
            bundles.append(leg)
        result.append(
            Event(rev.decision_id, leg.start, step, state, action, sensitive, later.get(step))
        )
    return tuple(result)


def _opposite(point: Event) -> tuple[str, ...] | None:
    # Compare sales above both cost and the last buy with sales below both.
    # A mixed/flat reference is neither. Pick the first qualifying sale on either side.
    opposite: tuple[str, ...] | None = None
    for side, other in (("above", "below"), ("below", "above")):
        if point.context[-2:] == (side + "_cost", side + "_buy"):
            opposite = (*point.context[:-2], other + "_cost", other + "_buy")
    return opposite


def _linked(rows: list["Example"], add: Event, sale: Event) -> LinkedActions:
    # Same denominator rules as summarize. Do not join marginal frequencies or cherry-pick
    # a later sale because its outcome matched. A round gets at most one vote.
    opposite = _opposite(sale)
    eligible = 0
    hits = []
    for row in rows:
        for i, e in enumerate(row._events):
            if e.context not in (sale.context, opposite):
                continue
            if i and e.context == sale.context:
                prev = row._events[i - 1]
                if (prev.context, prev.action) == (add.context, add.action):
                    eligible += 1
                    if e.action == sale.action:
                        hits.append(row)
            break
    stocks = len({r.symbol for r in hits})
    return LinkedActions(
        eligible=eligible,
        count=len(hits),
        losses=sum(r.change < 0 for r in hits),
        stocks=stocks,
        recurrent=len(hits) >= 3 and stocks >= 2,
    )


def summarize(rows: list["Example"], point: Event) -> PathSummary:
    # First comparable occasion in each earlier round, regardless of what the trader chose.
    same: list[tuple[Example, Event]] = []
    peers: list[Example] = []
    situations = 0
    opposite_n = opposite_same = 0
    opposite = _opposite(point)
    for row in rows:
        if point.context == ("entry",) and not row.reentry_known:
            continue
        found = next((x for x in row._events if x.context in (point.context, opposite)), None)
        if not found:
            continue
        if found.context == opposite:
            opposite_n += 1
            opposite_same += int(found.action == point.action)
            continue
        situations += 1
        if found.action == point.action:
            same.append((row, found))
        elif found.action != "possible_split":
            # A possible child fill is not an independent alternative risk decision.
            peers.append(row)
    stocks = len({r.symbol for r, _ in same})
    outcomes = [e.later for _, e in same if e.later is not None]

    def case(up: bool) -> PathCase | None:
        for record, event in same:
            if event.later is not None and (event.later > 0 if up else event.later < 0):
                return PathCase(
                    decision=event.decision,
                    symbol=record.symbol,
                    at=event.at,
                    change_pct=event.later,
                )
        return None

    losses = sum(r.change < 0 for r, _ in same)
    other_losses = sum(r.change < 0 for r in peers)
    other_stocks = len({r.symbol for r in peers})
    difference = losses * len(peers) - other_losses * len(same)
    contrast = LossContrast(
        other=len(peers),
        other_stocks=other_stocks,
        other_losses=other_losses,
        state="sensitive"
        if point.sensitive or point.action == "possible_split"
        else "limited"
        if min(len(same), len(peers)) < 3 or min(stocks, other_stocks) < 2
        else "higher"
        if difference > 0
        else "lower"
        if difference < 0
        else "equal",
    )
    return PathSummary(
        step=point.step,
        contrast=contrast,
        action=point.action,
        context=list(point.context),
        sensitive=point.sensitive,
        opposite_same=opposite_same,
        opposite_n=opposite_n,
        situations=situations,
        same=len(same),
        stocks=stocks,
        repeat=len(same) >= 3 and stocks >= 2,
        losses=losses,
        measured=len(outcomes),
        below=sum(x < 0 for x in outcomes),
        above=sum(x > 0 for x in outcomes),
        supporting=case(True),
        against=case(False),
    )


def trace(rows: list["Example"], chain: list[Revision], reopened: bool, scope: str) -> PathEvidence:
    steps = events(chain, reopened)
    last = steps[-1]
    prior = None
    linked = None
    if last.context[0] == "sale":
        # The last add still preceding this sale is a distinct question from the exit.
        add = next((e for e in reversed(steps[:-1]) if e.context[0] == "add"), None)
        sale = next((e for e in reversed(steps[:-1]) if e.context[0] == "sale"), None)
        if add and (not sale or sale.step < add.step):
            prior = summarize(rows, add)
            if add.action != "possible_split":
                linked = _linked(rows, add, last)
    selected = summarize(rows, last)
    return PathEvidence(
        **selected.model_dump(),
        prior=prior,
        linked=linked,
        key=digest(["path-2", scope, selected, prior, linked])[:16],
    )


def share(x: PathEvidence) -> dict[str, Any]:
    # Local examples are not model input. A zero denominator is not a zero success rate.
    def stats(r: PathSummary) -> dict[str, Any]:
        z: dict[str, Any] = {
            "step": r.step,
            "action": r.action,
            "same": r.same,
            "situations": r.situations,
            "stocks": r.stocks,
            "round_losses": r.losses,
            "repeat": r.repeat,
        }
        if r.opposite_n:
            z["same_flipped_cost_buy"] = [r.opposite_same, r.opposite_n]
        if r.measured:
            z["later_sales_vs_fill_no_rebuy"] = {
                "n": r.measured,
                "below": r.below,
                "above": r.above,
            }
        if r.sensitive:
            z["split_sensitive"] = True
        return z

    obj = {**stats(x), "context": x.context}
    if x.prior:
        obj["prior_add"] = stats(x.prior)
    return obj
