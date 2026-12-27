"""Local attribution and forward-only position-cost scenarios at observed executions.

An entry contributes in proportion to the quantity still held at each sale.
That convention reconciles to cash flows. It does not imply a tax-lot election.
"""

from collections.abc import Sequence
from datetime import datetime
from fractions import Fraction as Q
from uuid import UUID

from pydantic import BaseModel

from app.schemas.coach import Execution
from app.services.debrief import value
from app.services.habits import Study
from app.services.replay import Facts, amount


class Purchase(BaseModel):
    decision: UUID
    at: datetime
    price: str
    spent: str
    before: str
    mark_before: str | None
    contribution: str | None


class PathReview(BaseModel):
    symbol: str
    decision: UUID
    at: datetime
    paid: str
    balance: str
    last_price: str
    net: str
    adds: str | None
    beyond_two: str | None
    peak: str
    first_shares: str
    first_unit_cost: str
    peak_shares: str
    peak_unit_cost: str
    stress: list[str]
    purchases: list[Purchase]


class LimitEffect(BaseModel):
    decision: UUID
    symbol: str
    at: datetime
    first_hit: int
    original: str
    modeled: str
    change: str
    budget: str
    before: str
    requested: str
    allowed: str


class LimitTrial(BaseModel):
    multiple: float
    affected: int
    better: int
    worse: int
    benefit: str
    penalty: str
    change: str
    without_best: str
    examples: list[LimitEffect]


class ThirdGroup(BaseModel):
    state: str
    cycles: int
    negative: int
    net: str
    worst: str
    symbol: str
    decision: UUID
    without_worst: str


def third_groups(series: list[tuple[str, list[Execution]]]) -> list[ThirdGroup]:
    """Group by the remaining position's mark at the third fill, before adding.
    Only the outcome column can see later executions. Keep flat marks separate.
    """
    buckets: dict[str, list[tuple[Q, str, UUID]]] = {"loss": [], "gain": [], "flat": []}
    for symbol, rows in series:
        if sum(r.side == "BUY" for r in rows) < 3:
            continue
        path = analyze(rows, symbol)
        mark = Q(path.purchases[2].mark_before or "0")
        state = "loss" if mark < 0 else "gain" if mark > 0 else "flat"
        buckets[state].append((Q(path.beyond_two or "0"), symbol, path.decision))
    result = []
    for state, group in buckets.items():
        if not group:
            continue
        total = sum((q for q, _, _ in group), Q())
        worst, name, did = min(group, key=lambda x: x[0])
        result.append(
            ThirdGroup(
                state=state,
                cycles=len(group),
                negative=sum(q < 0 for q, _, _ in group),
                net=value(total),
                worst=value(worst),
                symbol=name,
                decision=did,
                without_worst=value(total - worst),
            )
        )
    return result


class Breakdown(BaseModel):
    thirds: list[ThirdGroup]
    selected: list[PathReview]
    trials: list[LimitTrial]
    open_positions: list[PathReview]
    facts: Facts


def analyze(rows: Sequence[Execution], symbol: str) -> PathReview:
    # Linear time. Traverse sales in reverse to price the future cash realized
    # per share of each purchase under proportional liquidation.
    closed = Q(rows[-1].balance) == 0
    cash_per_share = Q()
    results: dict[int, Q] = {}
    if closed:
        for i in reversed(range(len(rows))):
            r = rows[i]
            if r.side == "BUY":
                results[i] = cash_per_share * Q(r.shares) - amount(r)
            else:
                cash_per_share = (amount(r) + cash_per_share * Q(r.balance)) / (
                    Q(r.balance) + Q(r.shares)
                )
    basis = peak = paid = received = Q()
    max_qty = max_qty_avg = Q()
    purchases = []
    for i, r in enumerate(rows):
        if r.side == "BUY":
            out = amount(r)
            prev = Q(r.balance) - Q(r.shares)
            purchases.append(
                Purchase(
                    decision=r.decision,
                    at=r.at,
                    price=r.price,
                    spent=value(out),
                    before=value(basis),
                    mark_before=value(prev * Q(r.price) - basis) if prev else None,
                    contribution=value(results[i]) if closed else None,
                )
            )
            basis += out
            paid += out
            peak = max(peak, basis)
            if Q(r.balance) > max_qty:
                max_qty = Q(r.balance)
                max_qty_avg = basis / max_qty
        else:
            basis *= Q(r.balance) / (Q(r.balance) + Q(r.shares))
            received += amount(r)
    if closed and sum(results.values(), Q()) != received - paid:
        raise ValueError("Cash attribution mismatch")
    legs = list(reversed(results.values()))
    return PathReview(
        symbol=symbol,
        decision=rows[-1].decision,
        at=rows[-1].at,
        paid=value(basis),
        balance=rows[-1].balance,
        last_price=rows[-1].price,
        net=value(received - paid + basis),
        peak=value(peak),
        first_shares=value(Q(rows[0].shares)),
        first_unit_cost=value(amount(rows[0]) / Q(rows[0].shares)),
        peak_shares=value(max_qty),
        peak_unit_cost=value(max_qty_avg),
        stress=[]
        if closed
        else [
            value(received - paid + Q(rows[-1].balance) * Q(rows[-1].price) * Q(100 - n, 100))
            for n in range(31)
        ],
        purchases=purchases,
        adds=value(sum(legs[1:], Q())) if closed else None,
        beyond_two=value(sum(legs[2:], Q())) if closed else None,
    )


def bounded(rows: Sequence[Execution], symbol: str, multiple: Q) -> LimitEffect | None:
    """The cap is fixed at the first fill. A partial exit releases average cost.
    Each sell uses the original fraction, including when a buy was clipped.
    """
    if multiple < 1 or Q(rows[-1].balance) or rows[0].side != "BUY":
        raise ValueError("Requires a complete long cycle and an initial cost multiple >= 1")
    limit = amount(rows[0]) * multiple
    cost = held = net = actual = Q()
    count = 0
    hit = None
    for r in rows:
        shares, amt = Q(r.shares), amount(r)
        if r.side == "BUY":
            count += 1
            keep = min(amt, max(Q(), limit - cost))
            if keep < amt and not hit:
                hit = (count, cost, amt, keep)
            net -= keep
            actual -= amt
            held += shares * (keep / amt if amt else 1)
            cost += keep
        else:
            total = shares + Q(r.balance)
            remain = Q(r.balance) / total
            actual += amt
            net += amt * held / total
            held *= remain
            cost *= remain
    if not hit:
        return None
    n, before, requested, allowed = hit
    return LimitEffect(
        decision=rows[-1].decision,
        symbol=symbol,
        at=rows[-1].at,
        first_hit=n,
        original=value(actual),
        modeled=value(net),
        change=value(net - actual),
        budget=value(limit),
        before=value(before),
        requested=value(requested),
        allowed=value(allowed),
    )


def trial(
    series: list[tuple[str, list[Execution]]], multiple: Q, selected: set[UUID]
) -> LimitTrial:
    effects = [e for symbol, rows in series if (e := bounded(rows, symbol, multiple))]
    effects.sort(key=lambda x: Q(x.change), reverse=True)
    changes = [Q(e.change) for e in effects]
    delta = sum(changes, Q())
    examples = [
        e
        for i, e in enumerate(effects)
        if i == 0 or i == len(effects) - 1 or e.decision in selected
    ]
    return LimitTrial(
        multiple=float(multiple),
        affected=len(changes),
        better=sum(x > 0 for x in changes),
        worse=sum(x < 0 for x in changes),
        benefit=value(sum((x for x in changes if x > 0), Q())),
        penalty=value(sum((x for x in changes if x < 0), Q())),
        change=value(delta),
        without_best=value(delta - max([Q(), *changes])),
        examples=examples,
    )


def describe(book: Study, did: UUID | None = None, symbol: str = "") -> Breakdown:
    signals: Facts = {}
    opened: list[PathReview] = []
    if did:
        seq = next(s for s in book.fills.values() if any(r.decision == did for r in s))
        end = max(i for i, r in enumerate(seq) if r.decision == did)
        # Even with hindsight selected, never silently attribute a subsequent sale to this fill.
        rows = seq[: end + 1]
        one = analyze(rows, symbol)
        chosen = [one]
        series = [(symbol, rows)] if not Q(one.balance) and len(one.purchases) > 1 else []
        if one.adds is not None and len(one.purchases) > 1:
            signals.update(first_result=one.purchases[0].contribution or "0", added_result=one.adds)
            if Q(one.net) < 0 and Q(one.adds) < 0:
                signals["add_loss_pct"] = value(100 * Q(one.adds) / Q(one.net))
            if len(one.purchases) > 2:
                signals.update(later_result=one.beyond_two or "0")
        if len(one.purchases) > 1:
            last = one.purchases[-1]
            signals["pre_add_mark"] = last.mark_before or "0"
            signals["underwater_count"] = str(
                sum(Q(x.mark_before or "0") < 0 for x in one.purchases[1:])
            )
        if Q(one.balance):
            opened = [one]
            # Total outcome if the remaining shares were sold at the last fill price, before new costs.
            signals["marked_cycle"] = one.stress[0]
            signals["down_five"] = one.stress[5]
    else:
        losses = sorted((r for r in book.trips if Q(r.net) < 0), key=lambda x: Q(x.net))[:5]
        chosen = [analyze(book.fills[r.id], r.symbol) for r in losses]
        series = [(r.symbol, book.fills[r.id]) for r in book.trips if r.buys >= 2]
        opened = [analyze(book.fills[k], name) for k, name in book.open_names.items()]
        if losses:
            tail = sum((Q(r.net) for r in losses), Q())
            total = Q(book.stats[0].net)
            signals.update(
                tail_n=str(len(losses)),
                tail_loss=value(tail),
                rest_net=value(total - tail),
                tail_with_adds=str(sum(r.buys > 1 for r in losses)),
                tail_adds=value(sum((Q(c.adds or "0") for c in chosen), Q())),
                tail_three=value(sum((Q(c.beyond_two or "0") for c in chosen), Q())),
            )
            if Q(signals["tail_adds"]) < 0:
                signals["tail_add_loss_pct"] = value(100 * Q(signals["tail_adds"]) / tail)
            if total < 0:
                signals["rest_loss_pct"] = value(100 * (total - tail) / total)
    selected = {c.decision for c in chosen}
    trials = [trial(series, m, selected) for m in (Q(1), Q(3, 2), Q(2), Q(3))] if series else []
    if trials:
        test = trials[2]
        if test.affected:
            signals.update(
                clip_n=str(test.affected),
                clip_help=str(test.better),
                clip_hurt=str(test.worse),
                clip_net=test.change,
                clip_benefit=test.benefit,
                clip_penalty=test.penalty,
            )
            if test.affected > 1 and Q(test.change) > 0:
                signals["clip_rest"] = test.without_best
                signals["retained_pct"] = value(100 * Q(test.without_best) / Q(test.change))
    return Breakdown(
        thirds=[] if did else third_groups(series),
        selected=chosen,
        trials=trials,
        open_positions=opened,
        facts=signals,
    )
