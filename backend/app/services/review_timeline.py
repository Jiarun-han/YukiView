"""Point-in-time context, built without a provider call. No note bodies in model inputs."""

import re
from datetime import date, datetime
from decimal import Decimal as D
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.domain.csv_import import NY
from app.services import public_context as pc
from app.services.order_window import OrderWindow

Choice = Literal[
    "split",
    "new_risk",
    "rebalance",
    "reduce_risk",
    "take_profit",
    "exit_plan",
    "close_loss",
    "new_position",
    "unknown",
]
Sector = Literal[
    "XLK",
    "XLV",
    "XLF",
    "XLY",
    "XLP",
    "XLI",
    "XLB",
    "XLE",
    "XLU",
    "XLRE",
    "XLC",
    "SMH",
    "SOXX",
    "XBI",
    "KRE",
]


class Recollection(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    step: int = Field(ge=1)
    intent: Choice = "unknown"
    weight_pct: float | None = Field(default=None, ge=0, le=10000)
    limit_pct: float | None = Field(default=None, gt=0, le=10000)


class ReviewSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    style: Literal["unknown", "intraday", "swing", "long_term"] = "unknown"
    sector: Sector | None = None
    entries: list[Recollection] = Field(default_factory=list, max_length=100)


class Moment(BaseModel):
    step: int
    role: str
    vs_mean_before: str | None = None
    mean_direction: Literal["up", "flat", "down"] | None = None
    stock_age_days: int | None = None
    evidence_state: dict[str, str] = Field(default_factory=dict)
    prior_day: date | None = None
    stock: str | None = None
    market: str | None = None
    sector: str | None = None
    vs_previous_close: str | None = None
    open_gap: str | None = None
    sources: list[int] = Field(default_factory=list)
    public_days: dict[str, int] = Field(default_factory=dict)
    earnings_in: int | None = None
    note_before: bool = False
    opening_relative: str
    relative_change: str | None = None
    rebound_before: str | None = None
    rebound_after: str | None = None
    stated: Recollection | None = None
    budget: Literal["unknown", "exceeded", "within"] = "unknown"


class Trace(BaseModel):
    steps: list[Moment]
    settings: ReviewSettings
    partial: bool
    needs_bars: bool
    unavailable: list[str]


def validate(settings: ReviewSettings, window: OrderWindow) -> bool:
    if len({x.step for x in settings.entries}) != len(settings.entries):
        return False
    for x in settings.entries:
        if x.step > len(window.sequence):
            return False
        kind = window.sequence[x.step - 1].kind
        if (
            x.intent
            not in {
                "start": {"new_position", "unknown", "rebalance"},
                "add": {"new_risk", "split", "rebalance", "unknown"},
                "trim": {"reduce_risk", "take_profit", "rebalance", "exit_plan", "unknown"},
                "close": {"close_loss", "take_profit", "exit_plan", "rebalance", "unknown"},
            }[kind]
        ):
            return False
        if kind == "close" and x.weight_pct not in (0, None):
            return False
    return True


def bar(
    source: pc.Source | None, at: datetime, selected: date
) -> tuple[date | None, str | None, D | None, str | None]:
    """Take a previous completed bar, never the trading day's later close.
    Legacy snapshots can contain a previous-close pair but no earlier return.
    """
    if not source or not source.verified or not source.comparable:
        return None, None, None, None
    day = at.astimezone(NY).date()
    prev = None
    gap = None
    for x in sorted(source.sessions, key=lambda x: x.day):
        if x.day < day:
            prev = x
        if x.day == day and x.open_at and x.open_at < at and x.open_at.astimezone(NY).date() == day:
            gap = x.opening_gap
    if (
        day == selected
        and source.opening_at
        and source.opening_at < at
        and source.opening_at.astimezone(NY).date() == day
    ):
        gap = source.opening_gap
    if prev and 0 < (day - prev.day).days <= 6:
        return prev.day, prev.move, prev.close, gap
    if source.sessions:
        return None, None, None, gap
    pub = source.published.astimezone(NY).date()
    # Do not reuse the "Execution vs prior close" part for other orders.
    move = re.search(r"Prior session ([+-]?\d+(?:\.\d+)?%)", source.extract)
    pair = re.search(r"(\d+(?:\.\d+)?) → (\d+(?:\.\d+)?) USD$", source.title)
    comparable = bool(
        source.provider == "Yahoo Finance"
        and pair
        and "Execution vs prior close" in source.extract
        and "omitted" not in source.extract
    )
    if pub == day and comparable and pair:
        # Only the previous close in a validated, consecutive price pair predates the trade.
        return None, None, D(pair[1]), gap
    if not (source.published < at and 0 < (day - pub).days <= 6 and day == selected):
        return None, None, None, gap
    return pub, move[1] if move else None, D(pair[2]) if pair and comparable else None, gap


def pct(x: D) -> str:
    return f"{x * 100:+.2f}%"


def status(src: pc.Source, sources: list[pc.Source], at: datetime) -> str:
    day = at.astimezone(NY).date()

    def visible(item: pc.Source) -> bool:
        return item.published.timestamp() < at.timestamp() and (
            item.precision != "date" or item.published.astimezone(NY).date() < day
        )

    if (
        not src.verified
        or src.provider.startswith("Google News")
        or src.extract.startswith("Unverified")
    ):
        return "unverified"
    if not src.comparable:
        return "conflict"
    if src.kind in ("market", "benchmark"):
        if not src.sessions and not visible(src):
            return "not_yet_public"
        prior, move, close, _ = bar(src, at, day)
        if not prior or not (move or close):
            return "stale"
        for other in sources:
            if other is src or other.kind != src.kind or not other.verified or not other.comparable:
                continue
            d, ret, price, _ = bar(other, at, day)
            if d == prior and (
                (ret and move and move != ret) or (price and close and price != close)
            ):
                return "conflict"
        return "usable"
    if not visible(src):
        return "not_yet_public"
    if (day - src.published.astimezone(NY).date()).days > (10 if src.kind == "news" else 185):
        return "stale"
    if src.kind == "calendar" and (not src.event or src.event < day):
        return "stale"
    if src.kind == "earnings":
        if not src.extract.strip() or src.extract == src.title:
            return "unverified"
        # Do not silently reconcile incompatible filings or unlabelled revisions.
        for other in sources:
            if other is src or other.kind != src.kind or not visible(other) or not other.verified:
                continue
            same = (
                src.period == other.period
                if src.period and other.period
                else src.title == other.title or src.published == other.published
            )
            if same and (src.basis != other.basis or src.extract.strip() != other.extract.strip()):
                return "conflict"
    return "usable"


def build(w: OrderWindow, pack: pc.Evidence | None, settings: ReviewSettings) -> Trace | None:
    if not w.sequence or not w.complete:
        return None
    target = w.sequence[-1].at.astimezone(NY).date()
    sources = pack.sources if pack else []
    sector = (
        pack.sector if pack and pack.sector_symbol == settings.sector and settings.sector else None
    )
    tags = {x.step: x for x in settings.entries}
    account = w.account
    interpretation = account.interpretation if account else None
    bundles = interpretation.bundles if interpretation else []
    rows = []
    before = D(0)
    cost = D(0)
    last_buy = None
    for step in w.sequence:
        day = step.at.astimezone(NY).date()
        trade = D(step.fill)
        count = D(step.quantity)
        purchase = step.kind in ("start", "add")
        after = before + count if purchase else before - count
        old_cost = cost
        if purchase:
            cost = (before * cost + count * trade) / after
        role: str
        if step.kind == "start":
            role = "reentry" if interpretation and interpretation.reentered else "entry"
        elif purchase:
            if any(g.first < step.ordinal <= g.last for g in bundles):
                role = "possible_split"
            elif last_buy is not None and trade < last_buy:
                role = "lower_add"
            elif last_buy is not None and trade > last_buy:
                role = "higher_add"
            else:
                role = "size_add"
        elif step.kind == "close":
            role = "exit_loss" if trade < cost else "exit_gain" if trade > cost else "exit_flat"
        elif (
            step.ordinal >= 3
            and w.sequence[step.ordinal - 2].kind == "add"
            and count == D(w.sequence[step.ordinal - 2].quantity)
        ):
            role = "restore_size"
        else:
            role = "reduce"
        if purchase:
            last_buy = trade
        states = {str(i): status(src, sources, step.at) for i, src in enumerate(sources, 1)}
        valid_sources = [x for i, x in enumerate(sources, 1) if states[str(i)] == "usable"]
        market = next((x for x in valid_sources if x.kind == "market"), None)
        benchmark = next(
            (
                x
                for x in valid_sources
                if x.kind == "benchmark" and market and x.basis == market.basis
            ),
            None,
        )
        prev, move, close, opening = bar(market, step.at, target)
        bench_day, broad, _, _ = bar(benchmark, step.at, target)
        sector_day, peer, _, _ = bar(sector, step.at, target)
        row = Moment(
            step=step.ordinal,
            role=role,
            evidence_state=states,
            stock_age_days=(day - prev).days if prev else None,
            vs_mean_before=pct(trade / old_cost - 1) if old_cost else None,
            mean_direction=("up" if trade > old_cost else "down" if trade < old_cost else "flat")
            if old_cost and purchase
            else None,
            prior_day=prev,
            stock=move,
            market=broad if bench_day == prev and prev else None,
            sector=peer
            if sector_day == prev and prev and sector and market and sector.basis == market.basis
            else None,
            vs_previous_close=pct(trade / close - 1)
            if close and abs(trade / close - 1) <= D("0.4")
            else None,
            open_gap=opening,
            opening_relative=step.exposure_after,
            relative_change=pct(after / before - 1) if before else None,
            note_before=step.ordinal in w.prior_note_steps,
            stated=tags.get(step.ordinal),
        )
        if row.stated and row.stated.weight_pct is not None and row.stated.limit_pct is not None:
            row.budget = "exceeded" if row.stated.weight_pct > row.stated.limit_pct else "within"
        if step.kind == "add" and trade < old_cost:
            row.rebound_before = pct(old_cost / trade - 1)
            row.rebound_after = pct(cost / trade - 1)
        for i, src in enumerate(sources, 1):
            if src.kind in ("market", "benchmark") or states[str(i)] != "usable":
                continue
            row.sources.append(i)
            row.public_days[str(i)] = (day - src.published.astimezone(NY).date()).days
            if src.kind == "calendar" and src.event and src.event >= day:
                row.earnings_in = (src.event - day).days
        rows.append(row)
        before = after
    first_day = w.sequence[0].at.astimezone(NY).date()
    needs = bool(
        any(
            x.provider == "Yahoo Finance"
            and x.kind in ("benchmark", "market")
            and not any(bar.day < first_day for bar in x.sessions)
            for x in sources
        )
        or (
            settings.sector
            and (not sector or not any(bar.day < first_day for bar in sector.sessions))
        )
    )
    missing = ["intraday_benchmark"]
    if not sector or any(not x.sector for x in rows):
        missing.append("sector")
    if any(not x.stock or not x.market for x in rows):
        missing.append("some_sessions")
    if any(not x.open_gap for x in rows):
        missing.append("open")
    if not any(x.kind == "earnings" and i in rows[-1].sources for i, x in enumerate(sources, 1)):
        missing.append("earnings")
    if rows[-1].earnings_in is None:
        missing.append("calendar")
    if not any(x.kind == "news" and i in rows[-1].sources for i, x in enumerate(sources, 1)):
        missing.append("verified_news")
    return Trace(
        steps=rows, settings=settings, partial=bool(missing), needs_bars=needs, unavailable=missing
    )


def for_model(trace: Trace, order: dict[str, Any]) -> dict[str, Any]:
    # Preserve the ordinal linkage even in long positions. Do not send dates, note contents,
    # account identifiers, absolute size, prices or unapproved free-form motives.
    selected = {x["ordinal"] for x in order["steps"]}
    moments = []
    for row in trace.steps:
        if row.step not in selected:
            continue
        point = row.model_dump(
            exclude_none=True,
            exclude={
                "evidence_state",
                "mean_direction",
                "stock_age_days",
                "vs_mean_before",
                "prior_day",
                "note_before",
                "stated",
                "opening_relative",
                "sources",
            },
        )
        if row.stated:
            point["recollection"] = row.stated.model_dump(exclude={"step"}, exclude_none=True)
        moments.append(point)
    return {
        "by_step": moments,
        "missing": trace.unavailable,
        "reported_style": trace.settings.style,
        "sector_proxy": trace.settings.sector,
        "omitted_steps": len(trace.steps) - len(moments),
    }
