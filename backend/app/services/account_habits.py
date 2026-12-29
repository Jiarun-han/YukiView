"""Cross-symbol behaviour at the start of one position. No later outcomes or inferred intent."""

from decimal import Decimal
from statistics import median
from typing import Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy.orm import Session

from app.domain.csv_import import NY, digest
from app.models import Ledger
from app.models.positions import Revision
from app.services import behavior_paths as paths
from app.services import review_episodes as ep
from app.services import review_history as rh
from app.services import review_reasoning as rr

DESCRIPTIONS: dict[rh.Topic, str] = {
    "lower": "bought below the preceding buy vs other rounds with adds",
    "repeat_lower": "at least two lower adds vs exactly one",
    "later_lower": "lower add after opening day vs lower adds only on opening day",
    "reopen": "reopened same stock on exit day vs other entries",
    "quick": "closed under 15 minutes vs other intraday",
    "trim": "partial sale vs single exit",
    "overnight": "overnight vs intraday",
    "add": "added vs no add",
}


class HabitCase(BaseModel):
    symbol: str
    decision: UUID
    at: AwareDatetime
    change: float


class HabitSignal(BaseModel):
    comparison_id: str = ""
    paired_id: str = ""
    grouped_id: str = ""
    grouped: rh.Comparison | None = None
    grouped_matched: rh.MatchedCheck | None = None
    selected_side: Literal["matches", "others"] = "matches"
    matched: rh.MatchedCheck | None = None
    comparison: rh.Comparison
    step: int
    occurrences: int
    steps: list[int] = Field(default_factory=list)
    outside: rh.Comparison
    consistency: Literal["limited", "mixed", "lower", "higher"]
    earlier_gap: float | None = None
    recent_gap: float | None = None
    example_win: HabitCase | None = None
    example_loss: HabitCase | None = None
    size_change: float | None = None
    rebound_before: float | None = None
    rebound_after: float | None = None


class Recurrence(BaseModel):
    topic: rh.Topic
    count: int
    symbols: int


class AddPath(BaseModel):
    additions: int
    times_here: int
    outcomes: rh.Comparison


class AccountHabits(BaseModel):
    rule: str = "pre-entry-3"
    path: paths.PathEvidence | None = None
    profile_id: str = ""
    primary: HabitSignal | None = None
    gap: str | None = None
    interpretation: ep.OrderGrouping | None = None
    sensitivity: rh.Sensitivity | None = None
    lower_path: AddPath | None = None
    recurring: list[Recurrence]
    smaller_openings: int | None = None
    before: AwareDatetime
    orders: int
    closed: int
    symbols: int
    signals: list[HabitSignal]
    related_note_at: AwareDatetime | None = None


def triggers(chain: list[Revision], reopened: bool) -> dict[rh.Topic, list[int]]:
    first = chain[0].first_at
    assert first
    events: dict[rh.Topic, list[int]] = {}
    if reopened:
        events["reopen"] = [1]
    prior = chain[0].avg_price
    for step, leg in enumerate(chain[1:], 2):
        assert leg.first_at and leg.before_quantity and leg.after_quantity is not None
        later = leg.first_at.astimezone(NY).date() > first.astimezone(NY).date()
        if leg.after_quantity > leg.before_quantity:
            events.setdefault("add", []).append(step)
            if leg.avg_price < prior:
                lower = events.setdefault("lower", [])
                lower.append(step)
                if len(lower) > 1:
                    events.setdefault("repeat_lower", []).append(step)
                if later:
                    events.setdefault("later_lower", []).append(step)
            prior = leg.avg_price
        elif leg.after_quantity:
            events.setdefault("trim", []).append(step)
        elif leg.last_at:
            if leg.last_at.astimezone(NY).date() != first.astimezone(NY).date():
                events["overnight"] = [step]
            elif (leg.last_at - first).total_seconds() < 900:
                events["quick"] = [step]
    return events


def gap(rows: list[rh.Example], topic: rh.Topic) -> float | None:
    a, b = rh.split(rows, topic)
    if min(len(a), len(b)) < 3:
        return None
    return round(median(x.change for x in a) - median(x.change for x in b), 4)


def matched(
    rows: list[rh.Example], symbol: str, topic: rh.Topic, steps: list[int], chain: list[Revision]
) -> HabitSignal:
    cohort, peers = rh.split(rows, topic)
    other = rh.compare([x for x in rows if x.symbol != symbol], topic)
    comparison = rh.Comparison(topic=topic, matches=rh.group(cohort), others=rh.group(peers))
    split = len(rows) // 2
    latest, older = gap(rows[:split], topic), gap(rows[split:], topic)

    def example(positive: bool) -> HabitCase | None:
        for x in cohort:
            if x.change > 0 if positive else x.change < 0:
                return HabitCase(symbol=x.symbol, decision=x.decision, at=x.at, change=x.change)
        return None

    grouped = rh.Comparison(
        topic=topic,
        matches=rh.group([x for x in rows if rh.classify(x, topic, True) is True]),
        others=rh.group([x for x in rows if rh.classify(x, topic, True) is False]),
    )
    signal = HabitSignal(
        grouped=grouped,
        grouped_matched=rh.match(rows, topic, True),
        matched=rh.match(rows, topic),
        comparison=comparison,
        step=steps[-1],
        occurrences=len(steps),
        steps=steps,
        outside=other,
        consistency="limited",
        earlier_gap=older,
        recent_gap=latest,
        example_win=example(True),
        example_loss=example(False),
    )
    a, b = other.matches, other.others
    if (
        older is not None
        and latest is not None
        and min(a.count, b.count) >= 3
        and min(a.symbols, b.symbols) >= 2
        and a.typical_pct is not None
        and b.typical_pct is not None
    ):
        out_gap = a.typical_pct - b.typical_pct
        signal.consistency = (
            "lower"
            if max(older, latest, out_gap) < 0
            else "higher"
            if min(older, latest, out_gap) > 0
            else "mixed"
        )
    leg = chain[signal.step - 1]
    if leg.before_quantity and leg.after_quantity is not None:
        signal.size_change = round(float(100 * (leg.after_quantity / leg.before_quantity - 1)), 2)
        if leg.after_quantity > leg.before_quantity:
            avg = Decimal(0)
            for x in chain[: signal.step - 1]:
                assert x.before_quantity is not None and x.after_quantity
                if x.after_quantity > x.before_quantity:
                    avg = (
                        avg * x.before_quantity + x.avg_price * x.filled_quantity
                    ) / x.after_quantity
            after = (
                avg * leg.before_quantity + leg.avg_price * leg.filled_quantity
            ) / leg.after_quantity
            if avg > leg.avg_price:
                signal.rebound_before = round(float(100 * (avg / leg.avg_price - 1)), 2)
                signal.rebound_after = round(float(100 * (after / leg.avg_price - 1)), 2)
    return signal


def profile(idx: rh.Index, chain: list[Revision], symbol: str, reopened: bool) -> AccountHabits:
    # Freeze all comparisons before entry, even for an exit months later.
    cut = chain[0].first_at
    assert cut
    rows = idx.before(cut)
    # Establish the common behaviors independently of the trade under review.
    common = []
    for topic in rh.TOPICS:
        if topic in ("overnight", "add"):
            continue
        cohort, _ = rh.split(rows, topic)
        breadth = len({x.symbol for x in cohort})
        if len(cohort) >= 3 and breadth >= 2:
            common.append(Recurrence(topic=topic, count=len(cohort), symbols=breadth))
    common.sort(key=lambda x: (-x.count, -x.symbols))
    amount = chain[0].avg_price * chain[0].filled_quantity
    smaller = sum(1 for r in rows if r._opening is not None and r._opening < amount)
    events = triggers(chain, reopened)
    priorities: tuple[rh.Topic, ...] = (
        "repeat_lower",
        "later_lower",
        "lower",
        "reopen",
        "quick",
        "trim",
        "add",
        "overnight",
    )
    signals = [matched(rows, symbol, k, events[k], chain) for k in priorities if k in events]
    interpretation = ep.interpret(chain, reopened)
    version = digest(
        [
            "pre-entry-3",
            chain[0].portfolio_id,
            chain[0].ledger_id,
            cut,
            [(x.decision, x.at, x.tags, x.change, x.reentry_known) for x in rows],
        ]
    )
    account = AccountHabits(
        profile_id=version,
        path=paths.trace(rows, chain, reopened, version),
        interpretation=interpretation,
        sensitivity=rh.sensitivity(rows) if interpretation.raw_adds else None,
        lower_path=AddPath(
            additions=sum("add" in x.tags for x in rows),
            times_here=len(events["lower"]),
            outcomes=rh.compare(rows, "repeat_lower"),
        )
        if "lower" in events
        else None,
        recurring=common[:3],
        smaller_openings=smaller
        if len(rows) >= 5 and all(x._opening is not None for x in rows)
        else None,
        before=cut,
        orders=idx.count(cut),
        closed=len(rows),
        symbols=len({x.symbol for x in rows}),
        signals=signals,
    )
    leg = chain[-1]
    assert leg.after_quantity is not None and leg.before_quantity is not None
    sale = leg.after_quantity < leg.before_quantity
    candidates = [
        s for s in signals if (s.comparison.topic == "trim" if sale else len(chain) in s.steps)
    ]
    # A single exit is the control, never a fictional partial sale.
    if sale and not candidates:
        contrast = matched(rows, symbol, "trim", [len(chain)], chain)
        contrast.selected_side = "others"
        contrast.occurrences = 0
        contrast.steps = []
        candidates = [contrast]
    for sig in [*signals, *candidates]:
        base = [
            version,
            DESCRIPTIONS[sig.comparison.topic],
            sig.comparison.model_dump(),
            sig.grouped,
            sig.matched,
            sig.grouped_matched,
        ]
        sig.comparison_id = digest([base, "raw"])[:16]
        sig.paired_id = digest([base, "pairs"])[:16]
        sig.grouped_id = digest([base, "grouped"])[:16]

    def rank(x: HabitSignal) -> tuple[int, bool, bool, bool, int, str]:
        c = x.comparison
        return (
            int(c.topic == "add"),
            attribution(x, account) == "depends_on_grouping",
            x.consistency not in ("lower", "higher"),
            attribution(x, account) != "consistent_association",
            -min(c.matches.count, c.others.count),
            c.topic,
        )

    comparable = [
        s
        for s in candidates
        if s.comparison.matches.count >= 3
        and s.comparison.matches.symbols >= 2
        and s.comparison.others.count
    ]
    account.primary = min(comparable, key=rank) if comparable else None
    account.gap = (
        None if account.primary else "insufficient_comparison" if candidates else "no_trigger"
    )
    # Keep unrelated history in its original order, separate from the primary comparison.
    signals.sort(
        key=lambda x: (
            x not in candidates,
            rank(x) if x in candidates else (0, False, False, False, 0, ""),
        )
    )
    return account


def inspect(
    db: Session, ledger: Ledger, symbol: str, chain: list[Revision], reopened: bool
) -> AccountHabits:
    from app.services.memory import notes

    account = profile(rh.index(db, ledger), chain, symbol, reopened)
    if account.signals:
        key = chain[account.signals[0].step - 1]
        assert key.first_at
        # The text and even the presence of a note stay local. Later notes cannot confirm intent.
        related = next(
            (
                x
                for x in notes(db, ledger, symbol, key.first_at)
                if x.recorded_at < key.first_at
                and x.cycle_id in (None, key.cycle_id)
                and x.decision_id in (None, key.decision_id)
            ),
            None,
        )
        if related:
            account.related_note_at = related.recorded_at
    return account


def attribution(sig: HabitSignal, account: AccountHabits) -> str:
    """Describe what is robust in the comparisons, without assigning a motive."""
    topic = sig.comparison.topic
    info = account.interpretation
    if info:
        if (
            (topic == "repeat_lower" and info.grouped_lower < 2)
            or (topic in ("lower", "later_lower") and not info.grouped_lower)
            or (topic == "add" and not info.grouped_adds)
        ):
            return "depends_on_grouping"
    a = sig.comparison.matches
    if a.count < 3 or a.symbols < 2:
        return "isolated"
    if topic in ("quick", "overnight"):
        return "duration_observed_at_exit"
    if sig.consistency not in ("lower", "higher"):
        return "recurring_only"
    check = sig.matched
    if not check or not check.supported or check.median_gap_pp is None:
        return "insufficient_pairs"
    direction = 1 if sig.consistency == "higher" else -1
    if direction * check.median_gap_pp <= 0:
        return "pairing_changes_direction"
    if (
        sig.grouped
        and sig.grouped != sig.comparison
        and sig.grouped.matches.typical_pct is not None
        and sig.grouped.others.typical_pct is not None
        and direction * (sig.grouped.matches.typical_pct - sig.grouped.others.typical_pct) <= 0
    ):
        return "grouping_not_confirmed"
    if topic == "repeat_lower" and account.sensitivity:
        other = account.sensitivity.grouped_matched
        if (
            not other.supported
            or other.median_gap_pp is None
            or direction * other.median_gap_pp <= 0
        ):
            return "grouping_not_confirmed"
    return "consistent_association"


def selected(account: AccountHabits | None, step: int) -> dict[str, Any]:
    """Only comparable observations. The fingerprint and local examples never leave the device."""
    if not account:
        return {"missing": "no_history"}
    out: dict[str, Any] = {"pre_entry_rounds": account.closed}
    if account.path and account.path.step == step:
        out["path"] = paths.share(account.path)
    if step == 1 and account.smaller_openings is not None:
        out["smaller_first_outlays"] = account.smaller_openings
    if account.interpretation and account.interpretation.bundles:
        out["possible_splits"] = [[b.first, b.last] for b in account.interpretation.bundles]
    h = account.primary
    if not h:
        return {**out, "missing": account.gap}
    c = h.comparison
    out.update(
        id=h.comparison_id,
        step=step,
        topic=c.topic,
        groups=DESCRIPTIONS[c.topic],
        side=h.selected_side,
        evidence=attribution(h, account),
        n=[c.matches.count, c.others.count],
        stocks=[c.matches.symbols, c.others.symbols],
        gross_median_pct=[c.matches.typical_pct, c.others.typical_pct],
    )
    if h.matched and h.matched.supported:
        out["counter"] = {
            "id": h.paired_id,
            "method": "paired",
            "pairs": h.matched.pairs,
            "stocks": h.matched.symbols,
            "gap_pp": h.matched.median_gap_pp,
        }
    if h.grouped and (h.grouped != c or attribution(h, account) == "depends_on_grouping"):
        a, b = h.grouped.matches, h.grouped.others
        out["counter"] = {
            "id": h.grouped_id,
            "method": "grouped",
            "n": [a.count, b.count],
            "gross_median_pct": [a.typical_pct, b.typical_pct],
        }
    return out


def for_model(account: AccountHabits) -> dict[str, Any]:
    # Preserve every trigger including competing explanations on the same step.
    # Do not expose tickers, private plans or individual example rows.
    patterns: list[dict[str, Any]] = []
    for sig in account.signals:
        c = sig.comparison
        item = {
            "step": sig.step,
            "steps": sig.steps or [sig.step],
            "evidence": attribution(sig, account),
            "behavior": DESCRIPTIONS[c.topic],
            "occurrences": sig.occurrences,
            "paired": sig.matched.model_dump(exclude_none=True) if sig.matched else None,
            **rr.groups(c.model_dump()),
            "split_check": sig.consistency,
            "other_stocks": {
                "matching": sig.outside.matches.count,
                "control": sig.outside.others.count,
                "matching_median": rr.rate(sig.outside.matches.typical_pct),
                "control_median": rr.rate(sig.outside.others.typical_pct),
            },
            "share_change": rr.rate(sig.size_change),
        }
        if sig.rebound_before is not None:
            item["rise_to_gross_cost_before_after"] = [
                rr.rate(sig.rebound_before),
                rr.rate(sig.rebound_after),
            ]
        patterns.append(item)
    path = account.lower_path
    context: dict[str, Any] = {}
    if account.interpretation:
        context["interpretation"] = account.interpretation.model_dump()
    sensitivity = account.sensitivity
    if sensitivity:
        context["under_grouping"] = {
            "classification_changes": sensitivity.changed,
            "repeat_lower": rr.groups(sensitivity.grouped.model_dump()),
            "paired": sensitivity.grouped_matched.model_dump(exclude_none=True),
        }
    return {
        **context,
        **(
            {
                "lower_path": {
                    "all_rounds_with_adds": path.additions,
                    "lower_adds_this_round_so_far": path.times_here,
                    "at_least_two_vs_exactly_one_lower_add": rr.groups(path.outcomes.model_dump()),
                }
            }
            if path
            else {}
        ),
        "scope": "all stocks, only rounds closed before this position began; overlap, not causal",
        "closed": account.closed,
        "symbols": account.symbols,
        "frequent_before_entry": [x.model_dump() for x in account.recurring],
        "prior_opening_outlays_strictly_smaller": account.smaller_openings,
        "matches_here": patterns,
    }
