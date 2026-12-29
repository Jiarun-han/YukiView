"""Windowed, local-only evidence for any selected order. No portfolio rebuild or provider."""

import re
from datetime import datetime
from decimal import Decimal as D
from fractions import Fraction
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from app.domain.csv_import import NY
from app.models import Ledger
from app.models.imports import Fill, RawRow
from app.models.positions import Decision, Part, Revision
from app.services import account_habits
from app.services import review_history as rh
from app.services import review_reasoning as rr
from app.services.valuation import dollars


class OrderWindow(BaseModel):
    blocked_reason: str | None = None
    prior_note_steps: list[int] = Field(default_factory=list)
    account: account_habits.AccountHabits | None = None
    sequence: list[rr.Step] = Field(default_factory=list)
    comparison: rh.Comparison | None = None
    prior_closed: int = 0
    prior_count: int = 0
    comparable: int = 0
    additions_seen: int = 0
    lower_adds: int = 0
    reentries: int = 0
    entries_seen: int = 0
    exits_seen: int = 0
    rapid_exits: int = 0
    matches: int = 0
    pattern: str = "first"
    previous_match: UUID | None = None
    previous_match_at: datetime | None = None
    previous: UUID | None = None
    prior_price: str | None = None
    entry_price: str | None = None
    recent_buy: str | None = None
    earlier_buy: str | None = None
    additions: int = 0
    held_minutes: int | None = None
    elapsed_minutes: int | None = None
    realized: str | None = None
    cost: str | None = None
    gross_basis: str | None = None
    fill_result_pct: str | None = None
    statement: bool = False
    opening_shares: str | None = None
    first_loss_share: int | None = None
    restored: bool = False
    complete: bool = False
    quantity_before: str | None = None
    quantity_after: str | None = None
    sold_or_bought: str = ""


def action(x: Revision) -> str:
    if x.before_quantity == 0:
        return "start"
    if x.after_quantity == 0:
        return "close"
    assert x.before_quantity is not None and x.after_quantity is not None
    return "add" if x.after_quantity > x.before_quantity else "trim"


def pattern(x: Revision, prev: Revision | None) -> str:
    kind = action(x)
    if not prev or not x.first_at or not prev.last_at:
        return kind
    same_day = x.first_at.astimezone(NY).date() == prev.last_at.astimezone(NY).date()
    if kind == "start":
        return "reentry" if same_day and action(prev) == "close" else kind
    if not x.cycle_id or x.cycle_id != prev.cycle_id or x.before_quantity != prev.after_quantity:
        return kind
    if kind == "add":
        if action(prev) == "trim" and x.after_quantity == prev.before_quantity:
            return "restore"
        if action(prev) == "trim":
            return "add"
        return (
            "add_lower"
            if x.avg_price < prev.avg_price
            else "add_higher"
            if x.avg_price > prev.avg_price
            else "add_flat"
        )
    if kind == "trim":
        if action(prev) == "add" and x.after_quantity == prev.before_quantity:
            return "undo"
        return (
            "trim_lower"
            if x.avg_price < prev.avg_price
            else "trim_higher"
            if x.avg_price > prev.avg_price
            else kind
        )
    if action(prev) == "add":
        return "exit_after_lower" if x.avg_price < prev.avg_price else "exit_after_add"
    if action(prev) == "trim":
        return "staged_exit"
    if same_day and (x.first_at - prev.last_at).total_seconds() < 900:
        return "quick_exit"
    return "same_day_exit" if same_day else "overnight_exit"


def valid(x: Revision) -> bool:
    return bool(
        not x.interleaved
        and not x.sequence_uncertain
        and x.first_at
        and x.last_at
        and x.first_at <= x.last_at
        and x.avg_price > 0
        and x.before_quantity is not None
        and x.after_quantity is not None
        and min(x.before_quantity, x.after_quantity) >= 0
        and x.filled_quantity > 0
        and abs(x.after_quantity - x.before_quantity) == x.filled_quantity
    )


def chain_issue(chain: list[Revision]) -> str | None:
    # The 101st predecessor is a sentinel, never part of a reconstructed position.
    if len(chain) > 101:
        return "history_limit"
    for i, x in enumerate(chain):
        if not x.first_at or not x.last_at or x.first_at > x.last_at or x.avg_price <= 0:
            return "invalid_time" if x.avg_price > 0 else "quantity_gap"
        previous = chain[i - 1].last_at if i else None
        if x.interleaved or x.sequence_uncertain or (previous and previous >= x.first_at):
            return "overlap"
        if x.before_quantity is None:
            return "unknown_opening"
        if not valid(x) or (
            i and (not x.before_quantity or chain[i - 1].after_quantity != x.before_quantity)
        ):
            return "quantity_gap"
    return None if chain and chain[0].before_quantity == 0 else "unknown_opening"


def inspect(db: Session, ledger: Ledger, d: Decision, r: Revision) -> OrderWindow:
    out = OrderWindow()
    if not valid(r) or not r.first_at:
        out.blocked_reason = chain_issue([r])
        return out
    from app.services.memory import notes

    def planned(steps: list[Revision]) -> list[int]:
        assert r.first_at
        versions = notes(db, ledger, d.symbol, r.first_at, history=True)
        result = []
        for i, step in enumerate(steps, 1):
            seen = set()
            for item in versions:
                if not step.first_at or item.recorded_at >= step.first_at or item.note_key in seen:
                    continue
                seen.add(item.note_key)
                if (
                    item.kind == "thesis"
                    and not item.closed_at
                    and item.cycle_id in (None, r.cycle_id)
                    and item.decision_id in (None, step.decision_id)
                ):
                    result.append(i)
                    break
        return result

    out.quantity_before = str(r.before_quantity)
    out.quantity_after = str(r.after_quantity)
    out.sold_or_bought = str(r.filled_quantity)
    newer = aliased(Revision)
    base = (
        select(Revision)
        .join(Decision, Decision.id == Revision.decision_id)
        .where(
            Revision.portfolio_id == ledger.portfolio_id,
            Revision.ledger_id == ledger.id,
            Decision.symbol == d.symbol,
            Revision.decision_id != d.id,
            ~select(newer.id)
            .where(
                newer.ledger_id == ledger.id,
                newer.decision_id == Revision.decision_id,
                newer.version > Revision.version,
            )
            .exists(),
        )
        .order_by(Revision.last_at.desc(), Revision.id.desc())
    )
    if r.cycle_id:
        suspect = db.scalar(
            base.where(
                Revision.cycle_id == r.cycle_id,
                (Revision.first_at.is_(None))
                | (
                    (Revision.first_at <= r.first_at)
                    & ((Revision.last_at.is_(None)) | (Revision.last_at >= r.first_at))
                ),
            ).limit(1)
        )
        if suspect:
            out.blocked_reason = (
                "overlap" if suspect.first_at and suspect.last_at else "invalid_time"
            )
            return out
    base = base.where(Revision.last_at < r.first_at)
    # One extra neighbor establishes the context of the oldest sample.
    window = list(db.scalars(base.limit(25)))
    prior = window[0] if window and valid(window[0]) else None
    out.pattern = pattern(r, prior)
    if prior and prior.last_at:
        out.previous = prior.decision_id
        out.prior_price = str(prior.avg_price)
        out.elapsed_minutes = int((r.first_at - prior.last_at).total_seconds() // 60)
    out.prior_count = min(24, len(window))
    for x, prev in zip(window, window[1:], strict=False):
        if (
            not valid(x)
            or not valid(prev)
            or not prev.last_at
            or not x.first_at
            or prev.last_at >= x.first_at
        ):
            continue
        if (
            action(x) == "add"
            and prev.cycle_id == x.cycle_id
            and prev.after_quantity == x.before_quantity
        ):
            if action(prev) in ("start", "add"):
                out.additions_seen += 1
                out.lower_adds += int(x.avg_price < prev.avg_price)
        elif action(x) == "start" and action(prev) == "close":
            out.entries_seen += 1
            out.reentries += int(pattern(x, prev) == "reentry")
        elif action(x) == "close" and action(prev) == "start" and x.cycle_id == prev.cycle_id:
            out.exits_seen += 1
            out.rapid_exits += int(pattern(x, prev) == "quick_exit")
        if action(x) != action(r):
            continue
        out.comparable += 1
        if pattern(x, prev) == out.pattern:
            out.matches += 1
            if not out.previous_match:
                out.previous_match = x.decision_id
                out.previous_match_at = x.first_at
    completed = rh.rounds(
        [(d.symbol, x) for x in window[:24] if x.cycle_id != r.cycle_id], r.first_at
    )
    out.prior_closed = len(completed)

    def contrast() -> rh.Comparison:
        topic: rh.Topic
        if out.pattern in {"start", "reentry"}:
            topic = "reopen"
        elif out.pattern in {"undo", "staged_exit"} or action(r) == "trim":
            topic = "trim"
        elif (
            out.pattern == "add_lower"
            or out.additions
            and out.earlier_buy
            and out.recent_buy
            and D(out.recent_buy) < D(out.earlier_buy)
        ):
            topic = "lower"
        elif action(r) == "add" or out.additions:
            topic = "add"
        elif out.pattern == "overnight_exit":
            topic = "overnight"
        else:
            topic = "quick"
        return rh.compare(completed, topic)

    out.comparison = contrast()
    if not r.cycle_id:
        # A confirmed flat opening needs no earlier basis. Never infer one for a sale.
        out.complete = bool(r.before_quantity == 0)
        if not out.complete:
            out.blocked_reason = "unknown_opening"
        if out.complete:
            out.prior_note_steps = planned([r])
            out.sequence = rr.timeline([r])
            out.account = account_habits.inspect(
                db, ledger, d.symbol, [r], out.pattern == "reentry"
            )
        return out
    cycle = [x for x in window if x.cycle_id == r.cycle_id]
    if len(window) == 25 and r.before_quantity and (not cycle or cycle[-1].before_quantity != 0):
        cycle = list(db.scalars(base.where(Revision.cycle_id == r.cycle_id).limit(101)))
    chain = [*reversed(cycle), r]
    out.blocked_reason = chain_issue(chain)
    if out.blocked_reason:
        return out
    out.prior_note_steps = planned(chain)
    out.sequence = rr.timeline(chain)
    first = chain[0]
    assert first.first_at
    out.complete = True
    last_exit = next((x for x in window if x.last_at and x.last_at < first.first_at), None)
    if last_exit is None and len(window) == 25:
        last_exit = db.scalar(base.where(Revision.last_at < first.first_at).limit(1))
    reopened = bool(last_exit and valid(last_exit) and pattern(first, last_exit) == "reentry")
    out.account = account_habits.inspect(db, ledger, d.symbol, chain, reopened)
    out.held_minutes = int((r.first_at - first.first_at).total_seconds() // 60)
    out.entry_price = str(first.avg_price)
    out.opening_shares = str(first.filled_quantity)
    buys = [x for x in chain if action(x) in ("start", "add")]
    out.additions = len(buys) - 1
    out.recent_buy = str(buys[-1].avg_price)
    if len(buys) > 1:
        out.earlier_buy = str(buys[-2].avg_price)
    out.comparison = contrast()
    out.restored = out.pattern == "undo"
    if action(r) == "close" and len(buys) == len(chain) - 1 and len(buys) > 1:
        losses = [(x.avg_price - r.avg_price) * x.filled_quantity for x in buys]
        if min(losses) >= 0 and sum(losses) > 0:
            out.first_loss_share = round(100 * losses[0] / sum(losses))
    if not cycle:
        return out
    # Allocate only the selected round's statement costs at the moving average.
    rows = db.execute(
        select(Part.revision_id, Fill.quantity, RawRow.normalized["statement_total_usd"].astext)
        .join(Fill, Part.fill_ref == Fill.id)
        .join(RawRow, Fill.raw_row_id == RawRow.id)
        .where(
            Part.ledger_id == ledger.id,
            Fill.ledger_id == ledger.id,
            RawRow.ledger_id == ledger.id,
            Part.revision_id.in_([x.id for x in chain]),
            RawRow.disposition == "added",
        )
    ).all()
    if any(v is not None for _, _, v in rows) and any(v is None for _, _, v in rows):
        return out
    statement = bool(rows) and all(v is not None for _, _, v in rows)
    amounts: dict[UUID, D] = {}
    quantities: dict[UUID, D] = {}
    for rid, q, v in rows:
        quantities[rid] = quantities.get(rid, D(0)) + q
        if v is not None:
            amounts[rid] = amounts.get(rid, D(0)) + abs(D(v))
    if rows and any(quantities.get(x.id) != x.filled_quantity for x in chain):
        out.blocked_reason = "quantity_gap"
        out.complete = False
        return out
    out.statement = statement
    cost = Fraction()
    gross = Fraction()
    for x in chain:
        total = Fraction(amounts[x.id] if statement else x.avg_price * x.filled_quantity)
        if x.id == r.id and x.before_quantity:
            out.cost = dollars(D(cost.numerator) / D(cost.denominator) / x.before_quantity)
            out.gross_basis = str(D(gross.numerator) / D(gross.denominator) / x.before_quantity)
        if action(x) in ("start", "add"):
            cost += total
            gross += Fraction(x.avg_price * x.filled_quantity)
        elif x.before_quantity:
            released = cost * Fraction(x.filled_quantity) / Fraction(x.before_quantity)
            cost -= released
            gross -= gross * Fraction(x.filled_quantity) / Fraction(x.before_quantity)
            if x.id == r.id:
                pnl = total - released
                out.realized = dollars(D(pnl.numerator) / D(pnl.denominator))
                if released > 0:
                    out.fill_result_pct = f"{float(100 * pnl / released):+.2f}%"
    return out


def cautions(window: OrderWindow, zh: dict[str, str], en: dict[str, str]) -> list[str]:
    """Only raise concerns. Never invent or silently substitute a model response."""
    result = []
    text = "\n".join([*zh.values(), *en.values()])
    # A warning about a claim is not the claim. Avoid flagging explicit negations.
    text = re.sub(
        r"(?:不能|无法|并非|而非|没有依据|没有证据|不可|不应|不是|并不|不宜|并无|不要|避免|别再|防止|不再|不算|不属于|不代表)[^。！？；，,.!?\n]{0,20}(?:追高|低价加仓|低位补仓|恐慌性抛售|害怕踏空|不该清仓|清仓不合理|必须留底仓|取消全清)",
        "",
        text,
    )
    text = re.sub(
        r"\b(?:not|cannot|no evidence of|didn't|avoid|never)\s+(?:a |an )?(?:panic sell\w*|chas(?:e|ing) (?:a |the )?(?:price|rally)|averaging down|a mistake)",
        "",
        text,
        flags=re.I,
    )
    if window.recent_buy and window.earlier_buy:
        direction = D(window.recent_buy) - D(window.earlier_buy)
        if (
            direction < 0
            and re.search(
                r"追高|在.{0,8}(?:大涨|上涨)后.{0,4}加仓|add(?:ed|ing)? after a (?:sharp |single-day )*(?:rise|rally)|chasing (?:a |the )?(?:price|rally)",
                text,
                re.I,
            )
        ) or (direction > 0 and re.search(r"低位补仓|低价加仓|averag(?:ing|ed) down", text, re.I)):
            result.append("add_direction")
    if (
        window.quantity_after
        and D(window.quantity_after) == 0
        and re.search(
            r"清仓不合理|不该清仓|取消全清|不应全卖|(?:应该|必须|一定要|理应|应当|本应)(?:保留|留)(?:一部分)?(?:原始|初始|原有)?底仓|full (?:exit|close|liquidation).{0,16}(?:mistake|wrong|unjustified)|should (?:have )?kept (?:some |the |a |your |part of |initial |original |core )*(?:position|stake|shares|holding|exposure|lot)\b",
            text,
            re.I,
        )
    ):
        result.append("unknown_risk_budget")
    if re.search(
        r"恐慌性抛售|害怕踏空|不得不减|panic sell|motivated by|forced a reversal", text, re.I
    ):
        result.append("motive")
    return result
