"""Replay a change in size at the user's own fills, never invent a future price."""

from collections.abc import Sequence
from decimal import Decimal as D
from fractions import Fraction as F
from uuid import UUID

from app.schemas.coach import Execution
from app.services.debrief import allocate, value
from app.services.habits import Study

Facts = dict[str, str]


def amount(f: Execution) -> F:
    return F(f.amount) if f.amount is not None else F(f.shares) * F(f.price)


def cap_buys(rows: Sequence[Execution], limit: int) -> tuple[F, F]:
    """Keep the first N buys. Sell the original fraction of the remaining holding.
    Scale sale proceeds (incl. costs) linearly. Only meaningful on closed positions.
    """
    held = spent = proceeds = F()
    count = 0
    for leg in rows:
        shares = F(leg.shares)
        if leg.side == "BUY":
            count += 1
            if count <= limit:
                spent += amount(leg)
                held += shares
        else:
            before = F(leg.balance) + shares
            proceeds += amount(leg) * held / before
            held *= 1 - shares / before
    if held or not spent:
        raise ValueError("A replay requires a closed round trip and positive purchases")
    return proceeds - spent, spent


def baseline(book: Study) -> Facts:
    return {"basis": book.mode, "excluded": str(book.excluded), "missing": str(book.missing)}


def portfolio(book: Study) -> Facts:
    g = {s.key: s for s in book.stats}
    a = g["all"]
    facts = baseline(book) | {
        "rounds": str(a.n),
        "wins": str(a.wins),
        "losses": str(a.losses),
        "closed": a.net,
        "open_realized": value(F(book.partial)),
        "gross": a.gross,
    }
    if a.gap is not None:
        facts["gap"] = a.gap
        facts["flipped"] = str(a.flipped)
    if a.win_mean and a.loss_mean and D(a.win_mean) > 0 and D(a.loss_mean) < 0:
        win, loss = D(a.win_mean), -D(a.loss_mean)
        facts.update(
            avg_win=a.win_mean,
            avg_loss=a.loss_mean,
            loss_multiple=f"{loss / win:.2f}",
            break_even_pct=f"{100 * loss / (win + loss):.1f}",
            decisive_win_pct=f"{100 * a.wins / (a.losses + a.wins):.1f}",
        )
    r, b = g["repeated_lower"], g["twice_lower"]
    if r.n and b.n and r.normalized and b.normalized:
        h = next(x for x in book.patterns if x.key == r.key)
        facts.update(
            lower_three_plus=str(r.n),
            lower_three_losses=str(r.losses),
            lower_three_per_1k=r.normalized,
            lower_two=str(b.n),
            lower_two_per_1k=b.normalized,
            shared_names=str(h.common_symbols),
            worse_names=str(h.worse_symbols),
            overlap_overnight=str(h.overlap["overnight_lower"]),
            lower_signal=h.signal,
        )
    # Include *every* closed cycle with a third fill, irrespective of how it ends
    # or when the price first goes lower. Avoid selecting on subsequent price moves.
    test = sorted(
        (t for t in book.trips if t.buys >= 3 and F(t.spent) > 0), key=lambda t: (t.exit, str(t.id))
    )
    if test:
        actual = sum((F(t.net) for t in test), F())
        spent = sum((F(t.spent) for t in test), F())
        pairs = [cap_buys(book.fills[t.id], 2) for t in test]
        savings = [pair[0] - F(t.net) for pair, t in zip(pairs, test, strict=True)]
        alt = sum((pair[0] for pair in pairs), F())
        budget = sum((pair[1] for pair in pairs), F())
        gain = alt - actual
        best = max(range(len(test)), key=savings.__getitem__)
        worst = min(range(len(test)), key=savings.__getitem__)
        facts.update(
            replayed=str(len(test)),
            improved=str(sum(s > 0 for s in savings)),
            hurt=str(sum(s < 0 for s in savings)),
            actual=value(actual),
            capped=value(alt),
            difference=value(gain),
            actual_per_1k=value(actual * 1000 / spent),
            capped_per_1k=value(alt * 1000 / budget),
            spend_reduction_pct=value(100 * (spent - budget) / spent),
            max_benefit=value(savings[best]),
            min_benefit=value(savings[worst]),
            example=str(book.fills[test[best].id][-1].decision),
            example_name=test[best].symbol,
            counter=str(book.fills[test[worst].id][-1].decision),
            counter_name=test[worst].symbol,
        )
        if len(test) >= 2:
            mid = len(test) // 2
            facts.update(
                early_change=value(sum(savings[:mid], F())),
                late_change=value(sum(savings[mid:], F())),
                without_best=value(gain - savings[best]),
            )
    return facts


def trade(book: Study, did: UUID, later: bool) -> Facts:
    rows = next(rows for rows in book.fills.values() if any(x.decision == did for x in rows))
    end = max(i for i, x in enumerate(rows) if x.decision == did)
    legs = rows[: end + 1]
    buys = [x for x in legs if x.side == "BUY"]
    sales = [x for x in legs if x.side == "SELL"]
    last = legs[-1]
    first = legs[0]
    cash = book.mode == "statement"
    realized, basis, _ = allocate(legs, cash)
    total = sum(realized.values(), F())
    facts = baseline(book) | {
        "scope": "hindsight" if later else "at_fill",
        "side": last.side,
        "cycle_realized": value(total),
        "buys": str(len(buys)),
        "state": "closed" if not F(last.balance) else "open",
        "peak_multiple": value(max(F(leg.balance) for leg in legs) / F(first.shares)),
        "lower": "yes" if any(F(leg.price) < F(first.price) for leg in buys) else "no",
    }
    if last.side == "SELL":
        facts["sale_realized"] = value(realized[did])
    # Strictly earlier, exclude simultaneous and overlapping tickets.
    prior = [t for t in book.trips if t.exit < first.at]
    tag = (
        "repeated_lower"
        if facts["lower"] == "yes" and len(buys) >= 3
        else "lower"
        if facts["lower"] == "yes"
        else "other_add"
        if len(buys) > 1
        else "single"
    )
    peers = [t for t in prior if tag in t.tags]
    if peers:
        facts.update(
            peer_group=tag,
            peers=str(len(peers)),
            peer_losses=str(sum(F(t.net) < 0 for t in peers)),
            peer_net=value(sum((F(t.net) for t in peers), F())),
        )
    if later and len(rows) > len(legs) and not F(rows[-1].balance):
        out, _, _ = allocate(rows, cash)
        facts.update(later_closed=value(sum(out.values(), F())))
    if not F(last.balance):
        if len(buys) > 1:
            alt, _ = cap_buys(legs, 1)
            facts.update(first_only=value(alt), first_change=value(alt - total))
            if len(buys) > 2:
                capped, _ = cap_buys(legs, 2)
                facts.update(first_two=value(capped), two_change=value(capped - total))
        elif cash:
            gross, _, _ = allocate(legs, False)
            facts.update(
                price_only=value(sum(gross.values(), F())),
                gap=value(sum(gross.values(), F()) - total),
            )
        facts.update(per_1k=value(total * 1000 / sum((amount(x) for x in buys), F())))
    elif (
        len(buys) > 1
        and sales
        and last.side == "SELL"
        and all(x.side == "BUY" for x in legs[: len(buys)])
        and F(last.balance) == F(first.shares)
        and first.decision != buys[1].decision
    ):
        extra = sum((amount(x) for x in buys[1:]), F())
        proceeds = sum((amount(x) for x in sales), F())
        facts.update(
            extra_cost=value(extra),
            exit_proceeds=value(proceeds),
            cash_change=value(proceeds - extra),
            basis_change=value(basis - amount(first)),
            extra_pct=value(100 * (proceeds - extra) / extra),
            initial_qty=first.shares,
            extra_qty=str(sum((D(x.shares) for x in buys[1:]), D(0))),
        )
        if len(sales) == 1 and F(buys[1].price) < F(first.price):
            pool = 0
            matched: list[tuple[F, F]] = []
            for past in prior:
                series = book.fills[past.id]
                first_sell = next(i for i, leg in enumerate(series) if leg.side == "SELL")
                if (
                    first_sell < 2
                    or series[0].decision == series[1].decision
                    or F(series[1].price) >= F(series[0].price)
                ):
                    continue
                pool += 1
                exit_fill = series[first_sell]
                if F(exit_fill.balance) == F(series[0].shares):
                    net = amount(exit_fill) - sum(
                        (amount(leg) for leg in series[1:first_sell]), F()
                    )
                    matched.append((net, F(past.net)))
            if matched:
                facts.update(
                    prior_lower_second=str(pool),
                    same_size=str(len(matched)),
                    extra_wins=str(sum(inc > 0 for inc, _ in matched)),
                    reversed_to_loss=str(sum(inc > 0 and final < 0 for inc, final in matched)),
                    extra_total=value(sum((inc for inc, _ in matched), F())),
                    final_total=value(sum((final for _, final in matched), F())),
                )
    elif F(last.balance):
        quantity = F(last.balance)
        facts.update(
            move_1pct=value(quantity * F(last.price) / 100),
            exposure=value(quantity * F(last.price)),
            cash_to_flat=value(basis - total),
            flat_per_share=value((basis - total) / quantity),
        )
        if last.side == "BUY" and len(buys) > 1:
            q = sum((F(x.shares) for x in legs if x.decision == did), F())
            if quantity > q:
                facts.update(
                    risk_increase_pct=value(100 * q / (quantity - q)),
                    extra_move_1pct=value(q * F(last.price) / 100),
                )
    return facts


def equal_budget(book: Study) -> Facts:
    """Hold each cycle's total purchases constant between replays.

    This hindsight decomposition uses all fills to compute the scale factor.
    It cannot be used as an executable trading rule.
    """
    actual = scaled = capped = F()
    n = below = below_better = other_better = 0
    for trip in book.trips:
        if trip.buys < 3 or F(trip.spent) <= 0:
            continue
        legs = book.fills[trip.id]
        cap, target = cap_buys(legs, 2)
        original = F(trip.net)
        same = original * target / F(trip.spent)
        third = [i for i, f in enumerate(legs) if f.side == "BUY"][2]
        price = F(legs[third].price)
        previous = legs[:third]
        # Value the unsold shares at the third fill. Includes earlier realized
        # proceeds, excludes hypothetical liquidation costs.
        before = F(previous[-1].balance) * price + sum(
            (amount(f) * (1 if f.side == "SELL" else -1) for f in previous), F()
        )
        n += 1
        if before < 0:
            below += 1
            below_better += cap > same
        else:
            other_better += cap > same
        actual += original
        scaled += same
        capped += cap
    if not n:
        return {}
    return {
        "same_spend": value(scaled),
        "size_effect": value(scaled - actual),
        "mix_effect": value(capped - scaled),
        "negative_at_third": str(below),
        "nonnegative_at_third": str(n - below),
        "better_below": str(below_better),
        "better_other": str(other_better),
    }
