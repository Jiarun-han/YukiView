"""Execution evidence for a single decision. Derive measurements, never an opinion."""

import re
from decimal import Decimal as D
from fractions import Fraction
from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel

from app.domain.csv_import import NY
from app.models.positions import Revision
from app.services import decision_checks
from app.services.valuation import dollars


class PurchaseBlock(BaseModel):
    """Neighboring purchases on one New York date, without presuming a single motive."""

    first: int
    last: int
    first_to_last_seconds: int
    gain_share: str | None = None
    loss_share: str | None = None
    weight_at_sale: str | None = None


class DecisionFrame(BaseModel):
    selected: int
    before_vs_entry: str
    after_vs_entry: str
    retained_of_pre_sale: str | None = None
    position_after: Literal["flat", "open"]
    possible_next_moves: list[str]
    # At most one leader per gross side, plus the latest purchase block.
    compare: list[PurchaseBlock]
    latest_buy: int
    leading_side: Literal["gain", "loss"] | None = None


class Step(BaseModel):
    ordinal: int
    kind: Literal["start", "add", "trim", "close"]
    at: AwareDatetime
    quantity: str
    fill: str
    gap_seconds: int | None = None
    new_session: bool = False
    vs_previous: str | None = None
    vs_last_buy: str | None = None
    vs_entry: str
    exposure_after: str
    sold_weight: str | None = None
    gross_pnl: str | None = None
    sale_gross: str | None = None
    share_of_side: str | None = None
    side: Literal["gain", "loss", "flat"] | None = None
    frame: DecisionFrame | None = None


def delta(new: D, old: D) -> str:
    return f"{100 * (new / old - 1):+.2f}%"


def percent(value: Fraction) -> str:
    return f"{D(value.numerator) * 100 / D(value.denominator):.2f}%"


def timeline(chain: list[Revision]) -> list[Step]:
    """The chain ends at the selected fill. Allocate prior trims proportionally to open buys."""
    if not chain or chain[0].before_quantity != 0:
        return []
    steps: list[Step] = []
    previous: Revision | None = None
    last_buy: D | None = None
    open_buys: dict[int, Fraction] = {}
    effects: dict[int, Fraction] = {}
    portions: dict[int, Fraction] = {}
    for i, leg in enumerate(chain):
        assert leg.before_quantity is not None and leg.after_quantity is not None and leg.first_at
        adding = leg.after_quantity > leg.before_quantity
        step = Step(
            ordinal=i + 1,
            kind=("start" if not leg.before_quantity else "add")
            if adding
            else ("trim" if leg.after_quantity else "close"),
            at=leg.first_at,
            quantity=str(leg.filled_quantity),
            fill=str(leg.avg_price),
            exposure_after=f"{100 * leg.after_quantity / chain[0].filled_quantity:.2f}%",
            vs_entry=delta(leg.avg_price, chain[0].avg_price),
            vs_last_buy=delta(leg.avg_price, last_buy) if last_buy else None,
        )
        if previous and previous.last_at:
            step.gap_seconds = int((leg.first_at - previous.last_at).total_seconds())
            step.new_session = (
                leg.first_at.astimezone(NY).date() != previous.last_at.astimezone(NY).date()
            )
            step.vs_previous = delta(leg.avg_price, previous.avg_price)
        steps.append(step)
        previous = leg
        if adding:
            open_buys[i] = Fraction(leg.filled_quantity)
            last_buy = leg.avg_price
            continue
        fraction = Fraction(leg.filled_quantity) / Fraction(leg.before_quantity)
        for j, remain in open_buys.items():
            portion = remain * fraction
            open_buys[j] -= portion
            if i == len(chain) - 1:
                portions[j] = portion
                steps[j].sold_weight = percent(portion / Fraction(leg.filled_quantity))
                effects[j] = portion * Fraction(leg.avg_price - chain[j].avg_price)
    gains = sum((n for n in effects.values() if n > 0), Fraction())
    losses = sum((-n for n in effects.values() if n < 0), Fraction())
    if effects:
        # Round the actual total once. Individually rounded contributions may
        # differ by cents and must never be treated as statement fees.
        total = gains - losses
        steps[-1].sale_gross = dollars(D(total.numerator) / D(total.denominator))
    for j, value in effects.items():
        steps[j].gross_pnl = dollars(D(value.numerator) / D(value.denominator))
        steps[j].side = "gain" if value > 0 else "loss" if value < 0 else "flat"
        if value:
            steps[j].share_of_side = percent(abs(value) / (gains if value > 0 else losses))
    steps[-1].frame = decision_frame(steps, chain, effects, portions, gains, losses)
    return steps


def decision_frame(
    steps: list[Step],
    chain: list[Revision],
    effects: dict[int, Fraction],
    portions: dict[int, Fraction],
    gains: Fraction,
    losses: Fraction,
) -> DecisionFrame:
    """Summarise the largest gain/loss contributors and the latest exposure change.
    A sale or a New York date boundary ends a group. No time threshold implies intent.
    """
    sale = chain[-1]
    assert sale.before_quantity is not None and sale.after_quantity is not None
    groups: list[list[int]] = []
    for i, step in enumerate(steps):
        if step.kind not in {"start", "add"}:
            continue
        if (
            not groups
            or groups[-1][-1] != i - 1
            or steps[i - 1].at.astimezone(NY).date() != step.at.astimezone(NY).date()
        ):
            groups.append([])
        groups[-1].append(i)
    ranked: list[tuple[Fraction, Fraction, PurchaseBlock]] = []
    for group in groups:
        first, last = steps[group[0]], steps[group[-1]]
        positive = sum((effects[i] for i in group if i in effects and effects[i] > 0), Fraction())
        negative = sum((-effects[i] for i in group if i in effects and effects[i] < 0), Fraction())
        weight = sum((portions[i] for i in group if i in portions), Fraction())
        block = PurchaseBlock(
            first=first.ordinal,
            last=last.ordinal,
            first_to_last_seconds=int((last.at - first.at).total_seconds()),
            gain_share=percent(positive / gains) if positive else None,
            loss_share=percent(negative / losses) if negative else None,
            weight_at_sale=percent(weight / Fraction(sale.filled_quantity)) if weight else None,
        )
        ranked.append((positive, negative, block))
    selected = []
    for col in (1, 0) if losses >= gains else (0, 1):
        best = max(ranked, key=lambda x: x[1] if col else x[0])
        if best[col] and best[2] not in selected:
            selected.append(best[2])
    if ranked[-1][2] not in selected:
        selected.append(ranked[-1][2])
    flat = sale.after_quantity == 0
    return DecisionFrame(
        selected=len(steps),
        before_vs_entry=steps[-2].exposure_after if len(steps) > 1 else "0.00%",
        after_vs_entry=steps[-1].exposure_after,
        retained_of_pre_sale=percent(Fraction(sale.after_quantity) / Fraction(sale.before_quantity))
        if effects
        else None,
        position_after="flat" if flat else "open",
        possible_next_moves=["stay_flat", "reenter"]
        if flat
        else ["hold_remaining", "reduce", "exit", "add"],
        compare=selected,
        latest_buy=ranked[-1][2].last,
        leading_side="gain" if gains > losses else "loss" if losses > gains else None,
    )


def for_model(steps: list[Step], matched: list[int] | None = None) -> dict[str, Any]:
    # The current decision, last actions, first entry and dominant contributors always survive the cap.
    key_steps = {s.ordinal for s in steps[:1] + steps[-5:]}
    for side in ("gain", "loss"):
        ordered = sorted(
            (s for s in steps if s.side == side),
            key=lambda s: abs(D(s.gross_pnl or 0)),
            reverse=True,
        )
        key_steps.update(s.ordinal for s in ordered[:2])
    key_steps.update(matched or [])
    if steps and steps[-1].frame:
        for block in steps[-1].frame.compare:
            for index in (block.first, block.last):
                key_steps.add(index)
    if len(steps) <= 12:
        key_steps = {s.ordinal for s in steps}
    entries = []
    for s in steps:
        if s.ordinal not in key_steps:
            continue
        item = s.model_dump(
            exclude={
                "frame",
                "at",
                "quantity",
                "fill",
                "gross_pnl",
                "sale_gross",
                "side",
                "share_of_side",
            },
            exclude_none=True,
        )
        if s.side:
            item["contribution"] = s.side
            if s.share_of_side:
                item[s.side + "_share"] = s.share_of_side
        entries.append(item)
    return {
        "selected_step": len(steps),
        "steps": entries,
        "omitted": len(steps) - len(entries),
        "units": "Rates already use %. Gap in seconds since the previous order completed, exposure after vs opening size. Adjacent orders may be parts of one plan.",
        "allocation": "Only the selected sale. Allocate by remaining weight after earlier trims. Gain and loss shares have separate gross denominators. Attribution does not establish cause or intent.",
    }


def rate(value: float | int | str | None) -> str | None:
    if value is None:
        return None
    return f"{D(str(value).rstrip('%')):+f}%"


def groups(data: dict[str, Any]) -> dict[str, Any]:
    for group in ("matches", "others"):
        for key in ("typical_pct", "contrary_pct"):
            data[group][key] = rate(data[group].get(key))
    data["comparable"] = bool(data["matches"]["count"] and data["others"]["count"])
    return data


class Finding(BaseModel):
    field: str
    code: str
    language: Literal["zh", "en", "both"] = "both"
    observed: str | None = None
    verified: str | None = None


class TestCondition(BaseModel):
    """Provider-declared reference for its proposed next observable price signal."""

    event: Literal["none", "earnings", "disclosure", "other"] = "none"
    after_reset: bool = False
    reference: Literal["entry", "last_buy", "prior_close", "average", "non_price"]
    relation: Literal["above", "below", "none"]
    move: Literal["stay_flat", "reenter", "hold_remaining", "reduce", "exit", "add"] | None = None


PERCENT = re.compile(r"(?<![\d.])([+\-−]?\d+(?:\.\d+)?)\s*[%％]")


def metric(value: object) -> D | None:
    if value is None:
        return None
    try:
        n = D(str(value).strip().rstrip("%％").replace("−", "-"))
        return n if n.is_finite() else None
    except ArithmeticError:
        return None


def agrees(number: str, known: D) -> bool:
    """Compare in percentage points, to the precision the writer actually printed."""
    n = metric(number)
    if n is None:
        return False
    places = min(8, len(number.partition(".")[2]))
    return abs(n - known) <= D("0.5") / (D(10) ** places) and (
        not n or not known or (n > 0) == (known > 0)
    )


def medians(group: dict[str, Any]) -> list[D]:
    return [
        v
        for k in ("matches", "others")
        if group.get(k, {}).get("count")
        if (v := metric(group[k].get("typical_pct"))) is not None
    ]


def reference_states(payload: dict[str, Any]) -> dict[str, str]:
    seq = payload.get("order_sequence", {}).get("steps", [])
    info = payload.get("verified_trade_facts", {})
    out = {
        "prior_close": payload.get("market_facts", {}).get("execution_vs_prior_close", "unknown"),
        "average": info.get("fill_relative_to_average_cost", "unknown"),
    }
    if payload.get("decision") == "start":
        out.pop("average")
    if seq and payload.get("decision") != "start":
        for name, key in [("entry", "vs_entry"), ("last_buy", "vs_last_buy")]:
            val = metric(seq[-1].get(key))
            if val is not None:
                out[name] = "above" if val > 0 else "below" if val < 0 else "flat"
    elif payload.get("decision") in {"trim", "close"}:
        # Legacy payload. The immediately preceding leg must really be a buy.
        previous = payload.get("prior_actions_oldest_first", [])
        if previous and previous[-1].get("action") in ("entry", "add"):
            val = metric(previous[-1].get("price_change_from_this_fill_to_next"))
            if val is not None:
                out["last_buy"] = "above" if val > 0 else "below" if val < 0 else "flat"
    return out


def rates(value: Any) -> set[D]:
    """Percentage points explicitly supplied in a verified payload, including older untagged medians."""
    result: set[D] = set()
    if isinstance(value, dict):
        for key, child in value.items():
            if (
                key
                in {
                    "typical_pct",
                    "contrary_pct",
                    "price_spread_pct",
                    "weight_pct",
                    "limit_pct",
                    "max_distance_pct",
                }
                and (n := metric(child)) is not None
            ):
                result.add(n)
            else:
                result.update(rates(child))
    elif isinstance(value, list):
        for child in value:
            result.update(rates(child))
    elif isinstance(value, str):
        result.update(n for m in PERCENT.finditer(value) if (n := metric(m[1])) is not None)
    return result


def matches_rate(value: str, numbers: set[D]) -> bool:
    # Unsigned figures are often preceded by a direction in prose ("down two percent").
    if value.startswith(("+", "-", "−")):
        return any(agrees(value, n) for n in numbers)
    return any(agrees(value, abs(n)) for n in numbers)


def assess(
    zh: dict[str, str],
    en: dict[str, str],
    payload: dict[str, Any],
    condition: TestCondition | None = None,
    focus: int | None = None,
) -> list[Finding]:
    """Collect problems by section. Never rewrite, invent or approve missing model content."""
    findings: list[Finding] = []
    language: Literal["zh", "en", "both"] = "both"

    def note(
        field: str, code: str, observed: str | None = None, verified: str | None = None
    ) -> None:
        for item in findings:
            if (item.field, item.code, item.observed, item.verified) == (
                field,
                code,
                observed,
                verified,
            ):
                if item.language != language:
                    item.language = "both"
                return
        findings.append(
            Finding(field=field, code=code, observed=observed, verified=verified, language=language)
        )

    history = payload.get("personal_history", {})
    account = history.get("account")
    closed = history.get("closed", {})
    usable = medians(history.get("same_stock_recent", history).get("closed", {}))
    if account:
        if account.get("lower_path"):
            usable.extend(medians(account["lower_path"]["at_least_two_vs_exactly_one_lower_add"]))
        if account.get("under_grouping"):
            usable.extend(medians(account["under_grouping"]["repeat_lower"]))
        for comparison in account["matches_here"]:
            usable.extend(medians(comparison))
            for name in ("matching_median", "control_median"):
                v = metric(comparison.get("other_stocks", {}).get(name))
                if v is not None:
                    usable.append(v)
    supplied = rates(payload)
    prior_benchmark = payload.get("market_facts", {}).get("stock_vs_market_prior_session")
    calendar = next(
        (
            s.get("public_excerpt", "")
            for s in payload.get("sources", [])
            if s["type"] == "calendar"
        ),
        "",
    )
    later_release = bool(re.search(r"Scheduled results in [1-9]\d* calendar days", calendar))
    states = reference_states(payload)
    seq = payload.get("order_sequence", {}).get("steps", [])
    opening = payload.get("market_facts", {}).get("open_vs_prior_close")
    # Only current, independently checkable events should change the plan.
    extra = any(decision_checks.compound(a.get("reconsider", "")) for a in (zh, en))
    if condition:
        direction = states.get(condition.reference, "unknown")
        if condition.reference == "non_price":
            if condition.relation != "none":
                note("reconsider", "unverified_trigger")
        elif direction == "unknown" or condition.relation == "none":
            note("reconsider", "unverified_trigger")
        elif extra and condition.event == "none" and not condition.after_reset:
            note("reconsider", "compound_missing", condition.reference, direction)
        elif (
            direction == condition.relation
            and not extra
            and condition.event == "none"
            and not condition.after_reset
        ):
            note("reconsider", "condition_met", condition.reference, direction)
        frame = payload.get("decision_frame")
        if frame and condition.move and condition.move not in frame["possible_next_moves"]:
            note("reconsider", "invalid_move", condition.move, frame["position_after"])
    for chinese, answer in ((True, zh), (False, en)):
        language = "zh" if chinese else "en"
        decision_checks.context_checks(answer, payload, focus, note)
        # When the model chooses a different intervention, require an
        # explicit comparison to the economically dominant group, in both languages.
        focus_frame = payload.get("decision_frame", {})
        side = focus_frame.get("leading_side")
        if focus and side and answer.get("mistake") and focus_frame.get("compare"):
            leader = focus_frame["compare"][0]
            key = side + "_share"
            rate = metric(leader.get(key))
            if rate and not leader["first"] <= focus <= leader["last"]:
                figures = PERCENT.finditer(answer["mistake"])
                if not any(matches_rate(m[1], {rate}) for m in figures):
                    note("mistake", "driver_omitted", side, leader[key])

    # Market numbers are percentages, never bare ratios. The median requires a separate denominator.
    for field in dict.fromkeys([*zh, *en]):
        for chinese, text in [(True, zh.get(field, "")), (False, en.get(field, ""))]:
            language = "zh" if chinese else "en"
            if not text:
                continue
            checked_medians: set[int] = set()
            if re.search(r"中位|median", text, re.I) and (
                field == "habit" or re.search("回报|收益|gross return", text, re.I)
            ):
                for match in PERCENT.finditer(text):
                    fragment = text[max(0, match.start() - 32) : match.start()]
                    if not re.search(r"中位|median", fragment, re.I):
                        continue
                    if re.search(r"(?:亏损率|胜率|win rate|差值|difference)", fragment, re.I):
                        continue
                    n = match[1]
                    checked_medians.add(match.start())
                    if not any(agrees(n, v) for v in usable):
                        expected = " / ".join(f"{v:+f}%" for v in usable)
                        note(field, "median", n + "%", expected or None)
            for match in PERCENT.finditer(text):
                if match.start() not in checked_medians and not matches_rate(match[1], supplied):
                    note(field, "percentage", match[1] + "%")
            if (
                field == "habit"
                and closed
                and not (closed["matches"]["count"] and closed["others"]["count"])
            ):
                if re.search(
                    r"(?:削弱|强化|证明了|证实了|支持本次|weaken(?:s|ed)? the case|strengthens the case|confirms? that)",
                    text,
                    re.I,
                ) and not re.search(
                    r"(?:不能|无法|不足以|没有|cannot|does not|not enough to)\s*(?:证明了|削弱|强化|支持|weaken|strengthen|confirm)",
                    text,
                    re.I,
                ):
                    note(field, "no_control")
            # Scope statements by clause so a prior-session comparison does not imply a contemporaneous one.
            for clause in re.split(r"[。；，！;!?]|\.\s", text):
                if re.search(
                    r"无法(?!预知)|不代表|未提供|不能|没有数据|不可|不清楚|未知|unknown|no evidence|unavailable|cannot|not enough|no data|unclear",
                    clause,
                    re.I,
                ):
                    continue
                if (
                    later_release
                    and not re.search(
                        r"等到|直至|一直|持有到|持有至|跨过财报才|through (?:the )?release|until|through earnings|公告后|公布后|不意味着|并非",
                        clause,
                        re.I,
                    )
                    and re.search(
                        r"(?:继续持有|等待|留仓|留下部分仓位)(?:的代价|意味着|就|必然|需要|一定会|将|等于|是){1,4}(?:承担|承受|面临|跨越|跨过|跨).{0,12}?(?:财报|业绩公告)|(?:waiting|holding (?:on|longer)|keeping a (?:stake|position)) (?:necessarily |would |means |forces? )+(?:take|taking|bearing|hold|holding|exposure|facing|carry|carrying).{0,32}earnings",
                        clause,
                        re.I,
                    )
                ):
                    note(field, "event_risk")
                if payload.get("decision") == "trim" and re.search(
                    r"(?:卖掉|卖出|出掉|撤销)(?:了)?(?:的就是|的正是|那笔|刚才|刚刚|上次|此前).{0,13}(?:加仓|补仓|追加)|(?:sold|closed) (?:only |exactly )?(?:the )?(?:specific |same )?(?:lot|shares) (?:just |last |previously )?(?:added|bought)",
                    clause,
                    re.I,
                ):
                    note(field, "allocation")
                if (
                    not payload.get("decision_path")
                    and not prior_benchmark
                    and re.search(
                        r"(?:上个交易日|前一交易日|昨日).{0,14}(?:强于|弱于|跑输|跑赢)大盘|(?:previous|prior) session.{0,28}(?:outperformed|underperformed) (?:the )?(?:market|benchmark)",
                        clause,
                        re.I,
                    )
                ):
                    note(field, "benchmark")
                if (
                    payload.get("timing", {}).get("at_fill_benchmark", "unavailable")
                    == "unavailable"
                    and re.search(
                        r"(?:并非|不是|排除|而非)(?:市场|指数|大盘)(?:拖累|导致|影响)|(?:not |rather than )(?:a )?(?:broad[- ]market|market[- ]wide) (?:move|drag|selloff|decline)",
                        clause,
                        re.I,
                    )
                    and not re.search(
                        r"上个交易日|前一交易日|昨日|previous session|prior session", clause, re.I
                    )
                ):
                    note(field, "intraday")
                op = re.search(
                    r"(高开|低开|平开|(?:strong|higher|lower|weak|flat) open\b|open(?:ed|ing) (?:higher|lower|flat)|gap(?:ped)? (?:up|down))",
                    clause,
                    re.I,
                )
                if op and not re.search(r"若|如果|下次|假如|\bif\b|\bunless\b", clause, re.I):
                    side = (
                        "above"
                        if re.search(r"高开|strong|higher|up", op[1], re.I)
                        else "flat"
                        if re.search(r"平开|flat", op[1], re.I)
                        else "below"
                    )
                    if side != opening and not payload.get("decision_path"):
                        note(field, "opening", side, opening)
                if re.search(
                    r"(?:本次|这次|当时|当前|此次|成交时|盘中|当日|今日)(?:的)?(?:成交价?|股价|个股|表现)?(?:已|仍|然|明显|显著|都|就|还|比|远|更|在|了|持续|处于|的|是|曾|盘中|市场|相对){0,6}(?:跑输|跑赢|弱于|强于|落后于|领先于)(?:同期)?(?:大盘|指数|市场|基准)|(?:this fill|the fill|at (?:the )?execution|at (?:the )?fill|intraday)[^.;]{0,40}(?:weaker|stronger|outperform|underperform)[^.;]{0,15}(?:market|SPY|benchmark)",
                    clause,
                    re.I,
                ):
                    if (
                        payload.get("timing", {}).get("at_fill_benchmark", "unavailable")
                        == "unavailable"
                    ):
                        note(field, "intraday")
                if re.search(
                    r"没有独立依据|缺少独立于|(?:没有|缺乏|无)(?:独立|充分)?(?:理由|依据)的(?:追加|加仓)|没有(?:可验证的|明确的)?新信息支持|lacked (?:an? )?(?:independent )?rationale|no independent basis|no verifiable new information",
                    clause,
                    re.I,
                ):
                    note(field, "intent")
            if field not in ("lesson", "alternative", "reconsider"):
                continue
            if re.search(
                r"先跌破|再次跌破后|回落后|跌回.+再|after (?:a )?(?:pullback|fall|drop)|already|已经|无需再|不必再|不需要|不能把",
                text,
                re.I,
            ):
                continue
            # A lesson for a separate, future position does not use this fill's state.
            if field == "lesson" and re.search(
                r"下次|下回|下一轮|next time|next trade", text, re.I
            ):
                continue
            if field == "alternative" and decision_checks.earlier_choice(
                text, payload.get("order_sequence", {}).get("selected_step", 0)
            ):
                continue
            if field == "reconsider" and (
                extra or (condition and (condition.after_reset or condition.event != "none"))
            ):
                continue
            refs = [
                (
                    "last_buy",
                    r"(?:追加|加仓|补仓|上次买入|最近买入)价|(?:the )?(?:last buy|add|most recent purchase) price",
                ),
                ("entry", r"(?:首笔买入|建仓|首次买入)价|(?:first buy|entry) price"),
                ("prior_close", r"前收(?:盘价)?|(?:prior|previous) close"),
                ("average", r"均价|平均成本|成本线|average cost"),
            ]
            for name, pattern in refs:
                if (
                    states.get(name) == "above"
                    and re.search(
                        r"(?:站上|收复|回到|突破|reclaim(?:ed|s)?|back above|rose above)\s*(?:the )?(?:"
                        + pattern
                        + r")",
                        text,
                        re.I,
                    )
                ) or (
                    states.get(name) == "below"
                    and re.search(
                        r"(?:跌破|跌至|跌到|drops? below|fell below)\s*(?:the )?(?:"
                        + pattern
                        + r")",
                        text,
                        re.I,
                    )
                ):
                    note(field, "condition_met", name, states[name])
            if re.search(
                r"(?:在|当)(?:持股|仓位|股数)回到.{1,12}(?:时|后)(?:撤销|减回|退回|卖回)|undo it when the position returns",
                text,
                re.I,
            ):
                note(field, "circular")
    language = "both"
    if focus is not None and seq:
        selected = next((x for x in seq if x["ordinal"] == focus), None)
        if not selected:
            note("mistake", "unknown_step")
    return findings
