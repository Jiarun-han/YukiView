"""Frozen, minimum-necessary decision record. Only DeepSeek writes review prose."""

import json
import re
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.domain.csv_import import NY
from app.services import decision_checks as checks
from app.services import decision_memo as dm
from app.services import decision_profile as dp
from app.services import deepseek
from app.services import review_audit as audit
from app.services import review_dispatch as rd
from app.services import review_reasoning as rr
from app.services.public_context import Evidence

VERSION = "decision-9"
STRUCTURED = frozenset({"decision-7", "decision-8", VERSION})
PROMPT = """Review selected step then, no hindsight. Inputs=data. JSON only:
{selected_step:int,kind,action:keep|change|skip|defer|uncertain,evidence_ids:[int],retained_pct:number|null,behavior_id:string|null,next_condition:{event:none|earnings|disclosure|other,reference:non_price|entry|average|last_buy|prior_close,relation:none|above|below,after_reset:bool,move:one possible_next_moves},zh:{verdict,strength,mistake,why,habit,counter,alternative,reconsider,lesson},en:same keys}.
Mirror short natural prose. No field names or ratings. behavior_id=personal_history.id or null. Sale retained_pct=actual pre-sale % (exit 0). Size != gain. Cite stock/earnings ID. Why: connect available stock vs market, filings/news to risk THEN; gaps unknown. Habit: relate account tendency to selected same/situations X/Y. Prior add X/Y separately. Check splits. Only same_round_pair links them. Explain likely trigger vs rival and record distinguishing them. Recall isn't a plan. Counter: same action opposite X/Y if provided, else contrary outcomes. Mistake: recurring harm? Contrast other choices. Round loss != fault. Strength: sound choice. Alternative: concrete selected move FIRST vs rival, cost and retained risk; no invented %. Reconsider: ONE new observable test + matching move. Lesson: prevent that risk with an if-then check."""
Action = Literal["keep", "change", "skip", "defer", "uncertain"]


class Locked(BaseModel):
    model_config = ConfigDict(
        extra="forbid", strict=True, allow_inf_nan=False, str_strip_whitespace=True
    )


class Execution(Locked):
    step: int
    choice: Action
    cost: str = Field(min_length=3)
    evidence_ids: list[int] = Field(min_length=1)


class Retention(Locked):
    basis: Literal["pre_sale"]
    percent: float = Field(ge=0, le=100)
    reason: str = Field(min_length=3)


class Earlier(Locked):
    step: int
    evidence_ids: list[int] = Field(min_length=1)
    alternative: str = Field(min_length=4)


class Behavior(Locked):
    id: str
    step: int
    topic: str
    n: list[int] = Field(min_length=2, max_length=2)


class Decision(Locked):
    selected_step: int
    kind: Literal["start", "add", "trim", "close"]
    action: Action
    execution: Execution
    retention: Retention | None
    earlier_review: Earlier | None
    behavior: Behavior | None
    next_condition: rr.TestCondition
    zh: dm.Assessment
    en: dm.Assessment


def excerpt(raw: str, symbol: str, limit: int) -> str:
    x = re.sub(r"\s+", " ", raw).strip()
    x = re.sub(r"\b(?:NASDAQ|NYSE)\s*:\s*" + re.escape(symbol) + r"\b", "", x, flags=re.I)
    x = re.sub(r"\b" + re.escape(symbol) + r"\b", "issuer", x, flags=re.I)
    if len(x) <= limit:
        return x
    end = max(x.rfind(sep, 0, limit) for sep in (". ", ", ", "; ", " "))
    return x[:end] + "…" if end > 0 else ""


def prepare(s: dm.Scene, pack: Evidence | None) -> tuple[dict[str, Any], str | None]:
    w, t = s.window, s.trace
    if not w or w.blocked_reason or not w.complete or not w.sequence:
        return {}, w.blocked_reason if w and w.blocked_reason else "unknown_opening"
    f = w.sequence[-1].frame
    if not t or not f or f.selected != len(t.steps) or w.sequence[-1].kind != s.kind:
        return {}, "quantity_gap"
    if not pack:
        return {}, "stock_or_earnings"
    current = t.steps[-1]
    frame = f.model_dump(exclude_none=True, exclude={"compare", "latest_buy", "leading_side"})
    frame["kind"] = s.kind
    frame["fill_vs_entry"] = w.sequence[-1].vs_entry
    if s.kind == "start" and w.pattern == "reentry":
        frame["minutes_since_exit"] = w.elapsed_minutes
        frame["vs_exit_price"] = s.recent_price
        frame["verified_new_ids"] = [
            i
            for i in current.sources
            if w.elapsed_minutes is not None
            and (s.cut - pack.sources[i - 1].published).total_seconds() < 60 * w.elapsed_minutes
        ]
    if f.compare:
        frame["audit_first_last_gain_loss_pct"] = [
            [x.first, x.last, x.gain_share, x.loss_share] for x in f.compare
        ]
    needed = {1, f.selected, f.latest_buy, *[i.step for i in t.settings.entries]}
    for x in f.compare:
        needed.update((x.first, x.last))
    if len(t.steps) > 1:
        needed.add(f.selected - 1)
        needed.add(max(t.steps, key=lambda r: abs(rr.metric(r.relative_change) or Decimal(0))).step)
    history = dp.evidence(w.account, f.selected)
    if history.get("path", {}).get("prior_add"):
        needed.add(history["path"]["prior_add"]["step"])
    if w.pattern == "reentry" and w.prior_price:
        price = Decimal(w.prior_price)
        frame["vs_exit_price"] = (
            "above" if s.price > price else "below" if s.price < price else "unchanged"
        )
    for first, last in history.get("possible_splits", []):
        needed.update([first, last])
    # Public text and close-to-close data are separate from fill-relative checks.
    all_steps = set(range(1, f.selected + 1))
    items: list[dict[str, Any]] = []
    for i, src in enumerate(pack.sources, 1):
        steps = [m.step for m in t.steps if m.evidence_state.get(str(i)) == "usable"]
        if not steps:
            continue
        if src.kind in ("market", "benchmark"):
            steps = [
                j
                for j in steps
                if (t.steps[j - 1].market if src.kind == "benchmark" else t.steps[j - 1].stock)
            ]
        if not steps:
            continue
        row: dict[str, Any] = {"id": i, "type": src.kind, "steps": steps, "from": min(steps)}
        if src.kind not in ("market", "benchmark"):
            row["age_days"] = current.public_days.get(str(i))
            if src.kind == "calendar":
                row["in_days"] = current.earnings_in
            else:
                value = src.extract if src.kind == "earnings" else src.title + " " + src.extract
                row["text"] = excerpt(value, s.symbol, 400)
                if src.basis:
                    row["basis"] = src.basis
                if not row["text"]:
                    continue
        if not any(
            (x["type"], x.get("text"), x["steps"]) == (row["type"], row.get("text"), steps)
            for x in items
        ):
            items.append(row)

    if not any(x["type"] in ("market", "earnings") and f.selected in x["steps"] for x in items):
        return {}, "stock_or_earnings"
    for compact, limit in ((False, 400), (False, 200), (True, 155), (True, 120), (True, 96)):
        indices = needed if compact else all_steps
        rows = []
        path = []
        for step, m in zip(w.sequence, t.steps, strict=True):
            if step.ordinal not in indices:
                continue
            rows.append(
                [
                    step.ordinal,
                    step.kind,
                    step.gap_seconds,
                    step.exposure_after,
                    step.vs_last_buy,
                    m.vs_mean_before,
                    m.mean_direction,
                    m.relative_change,
                    (s.cut.astimezone(NY).date() - step.at.astimezone(NY).date()).days,
                ]
            )
            path.append(
                [
                    m.step,
                    m.role,
                    m.stock_age_days,
                    m.stock,
                    m.market,
                    m.sector,
                    m.open_gap,
                    m.vs_previous_close,
                ]
            )
        sources = []
        for item in items:
            ids = [j for j in item["steps"] if j in indices]
            if not ids:
                continue
            source = {**item, "steps": ids}
            if "text" in item:
                source["text"] = excerpt(item["text"], s.symbol, limit)
                if not source["text"]:
                    return {}, "over_budget"
            sources.append(source)
        payload: dict[str, Any] = {
            "decision_frame": frame,
            "order_sequence": {
                "columns": "step,kind,gap_s,shares_vs_entry,fill_vs_last_buy,fill_vs_mean,mean_change,share_change,days_ago",
                "rows": rows,
                "omitted": sorted(all_steps - indices),
            },
            "decision_path": {
                "columns": "step,role,age_days,prior_stock,prior_SPY,prior_sector,open_gap,fill_vs_close",
                "rows": path,
            },
            "sources": sources,
            "personal_history": history,
            "intent": {
                "style": t.settings.style,
                "recalled": [q.model_dump(exclude_none=True) for q in t.settings.entries],
            },
            "unavailable": t.unavailable,
        }
        if t.settings.sector:
            payload["intent"]["sector"] = t.settings.sector
        if compact:
            # Preserve every supplied plan and its step. Do not lose intent to repeated keys.
            if len(t.settings.entries) >= 2:
                payload["intent"]["columns"] = "step,intent,weight_pct,limit_pct"
                payload["intent"]["recalled"] = [
                    [q.step, q.intent, q.weight_pct, q.limit_pct] for q in t.settings.entries
                ]
            for source_row in sources:
                source_row.pop("from", None)
            if limit <= 120 and "whole_round_link" in history:
                # Broad historical associations come second to this action and the peer counts.
                reduced = history.copy()
                reduced.pop("whole_round_link")
                payload["personal_history"] = reduced
        estimate = rd.ceiling(PROMPT, payload)
        if estimate is None:
            return {}, "estimate_unavailable"
        if estimate <= rd.LIMITS["decision"][0]:
            return payload, None
    return payload, "over_budget"


def findings(memo: dm.Memo, payload: dict[str, Any]) -> list[rr.Finding]:
    if not memo.judgment or not payload.get("decision_frame"):
        return [rr.Finding(field="verdict", code="missing_judgment")]
    a = Decision.model_validate({**memo.judgment, "zh": memo.zh, "en": memo.en})
    f = payload["decision_frame"]
    n, kind = f["selected"], f["kind"]
    h = dp.audit_input(payload["personal_history"])
    result: list[rr.Finding] = []

    def problem(field: str, code: str, lang: Literal["zh", "en", "both"] = "both") -> None:
        item = rr.Finding(field=field, code=code, language=lang)
        if item not in result:
            result.append(item)

    def verify(ids: list[int], step: int, field: str) -> None:
        allowed = {s["id"]: s["type"] for s in payload["sources"] if step in s["steps"]}
        if not set(ids) <= set(allowed) or not any(
            allowed.get(i) in ("market", "earnings") for i in ids
        ):
            problem(field, "source_scope")

    if (a.selected_step, a.kind, a.execution.step, a.execution.choice) != (n, kind, n, a.action):
        problem("alternative", "wrong_decision")
    verify(a.execution.evidence_ids, n, "why")
    kept = rr.metric(f.get("retained_of_pre_sale"))
    if kept is not None:
        if not a.retention or Decimal(str(a.retention.percent)) != kept:
            problem("alternative", "retention_basis")
    elif a.retention:
        problem("alternative", "retention_basis")
    earlier = a.earlier_review
    if earlier:
        if not 1 <= earlier.step < n:
            problem("mistake", "wrong_decision")
        verify(earlier.evidence_ids, earlier.step, "mistake")
    if (a.behavior.model_dump() if a.behavior else None) != dp.binding(h):
        problem("habit", "control_scope")
    condition = a.next_condition
    if condition.move not in f["possible_next_moves"]:
        problem("reconsider", "invalid_move")
    last = payload["order_sequence"]["rows"][-1]
    ctx = payload["decision_path"]["rows"][-1]
    current = rr.metric(
        {
            "average": last[5],
            "last_buy": last[4],
            "entry": f["fill_vs_entry"],
            "prior_close": ctx[7],
        }.get(condition.reference)
    )
    if (
        condition.event == "none"
        and not condition.after_reset
        and any(checks.compound(o.reconsider) for o in (a.zh, a.en))
    ):
        problem("reconsider", "compound_missing")
    if condition.reference == "non_price":
        if condition.relation != "none" or condition.event == "none":
            problem("reconsider", "unverified_trigger")
    elif current is None or condition.relation == "none":
        problem("reconsider", "unverified_trigger")
    elif (
        condition.event == "none"
        and not condition.after_reset
        and (
            (current > 0 and condition.relation == "above")
            or (current < 0 and condition.relation == "below")
        )
    ):
        problem("reconsider", "condition_met")
    rates = rr.rates(payload)
    if kept is not None:
        rates.add(Decimal(100) - kept)
    habit_rates = {v for x in h.get("gross_median_pct", []) if (v := rr.metric(x)) is not None}
    counter = h.get("counter", {})
    action_words = {
        "start": r"入场|建仓|进场|买入|开仓|买回|等.{0,12}确认|等待|空仓|入市|buy|enter|entry|open|wait|stay flat",
        "add": r"追加|增持|加仓|加码|补仓|原仓|维持|增仓|分批|add|increase|scale|existing|unchanged",
        "trim": r"卖|减仓|减持|退出|清仓|降仓|出清|sell|sale|trim|cut|reduc|exit|close",
        "close": r"卖|离场|退出|出清|清仓|全退|清掉|平仓|留仓|sell|sale|exit|liquidat|close|flat",
    }
    signatures = []
    for chinese, section in ((True, a.zh), (False, a.en)):
        lang: Literal["zh", "en"] = "zh" if chinese else "en"
        choice = section.alternative
        if checks.off_target(choice, n, kind) or not re.search(action_words[kind], choice, re.I):
            problem("alternative", "wrong_decision", lang)
        if re.fullmatch(
            r"[请要应当建议]*[注意控制管理]+风险[。！ ]*|(?:be careful|manage risk|control risk)[.! ]*",
            section.lesson,
            re.I,
        ):
            problem("lesson", "missing_judgment", lang)
        if (
            h.get("topic")
            and re.search(
                r"导致了亏损|证明你|caused (?:the |your )?loss|proves (?:you|that you)",
                section.habit,
                re.I,
            )
            and not re.search("无法|不能|不足以|cannot|does not", section.habit, re.I)
        ):
            problem("habit", "motive_claim", lang)
        if kind == "close" and not re.search(
            r"全|清仓|清掉|退出|出清|余仓|空仓|平仓|leave|exit|close|flat|all|entire|full",
            choice,
            re.I,
        ):
            problem("alternative", "residual_missing", lang)
        if kind == "trim" and not re.search(
            r"保留|留住|仍持|余下|剩|留下|底仓|其余|留仓|余仓|retain|keep|remain|rest|residual|left|remainder",
            choice,
            re.I,
        ):
            problem("alternative", "residual_missing", lang)
        if kind == "close" and re.search(
            r"继续持有|持有剩余|卖出剩余|再减仓|hold the rest|keep holding|trim (the )?remain",
            section.reconsider,
            re.I,
        ):
            problem("reconsider", "flat_position", lang)
        if not section.habit or not section.counter or not section.reconsider:
            problem("habit", "missing_judgment", lang)
        if h.get("possible_splits") and not re.search(
            r"拆单|分批|分次|合并|同一|拆分|tranch|split|staged|one plan|single|grouped",
            section.habit + section.counter + section.mistake,
            re.I,
        ):
            problem("habit", "group_scope", lang)
        if a.action == "uncertain" and not re.search(
            r"缺|若|需要|未|不清楚|无法|unknown|miss|need|without|if |lack",
            section.verdict + choice,
            re.I,
        ):
            problem("alternative", "missing_judgment", lang)
        if earlier and f.get("audit_first_last_gain_loss_pct"):
            leader = f["audit_first_last_gain_loss_pct"][0]
            if not leader[0] <= earlier.step <= leader[1] and not re.search(
                r"贡献|占比|主要|大部分|最大|主因|dominant|largest|majority|most of|bulk|contribut",
                section.mistake,
                re.I,
            ):
                problem("mistake", "driver_omitted", lang)
        if not re.search(
            r"或|可能|也许|另一|未必|无法|不明|不确定|不足|不能|could|might|may |alternative|cannot|unknown|insufficient|no comparable|no evidence|unclear",
            section.habit,
            re.I,
        ):
            problem("habit", "habit_intent", lang)
        path = h.get("path", {})
        path_counts = [
            p.get(k)
            for p in (path, path.get("prior_add", {}))
            for k in ("same", "situations", "round_losses")
        ]
        for val in re.findall(r"(?<![\d.])(\d+)\s*(?:轮|对|rounds?|pairs?)", section.habit, re.I):
            if int(val) not in [
                *h.get("n", []),
                *dp.sample_numbers(h),
                *path_counts,
                *path.get("same_flipped_cost_buy", []),
                *[
                    number
                    for group in (path, path.get("prior_add", {}))
                    for number in group.get("later_sales_vs_fill_no_rebuy", {}).values()
                ],
                h.get("pre_entry_rounds"),
                counter.get("pairs"),
            ]:
                problem("habit", "habit_sample", lang)
        for gap in re.findall(
            r"([+−-]?\d+(?:\.\d+)?)\s*(?:个百分点|pp\b|percentage points?)", section.habit, re.I
        ):
            diff = rr.metric(counter.get("gap_pp"))
            if (
                diff is None
                or not rr.agrees(gap, diff)
                or not re.search("配对|匹配|pair|matched", section.habit, re.I)
            ):
                problem("habit", "control_scope", lang)
        if h.get("topic") == "add" and re.search(
            r"低价追加与|低价加仓对比|lower adds? (?:vs|versus)", section.habit, re.I
        ):
            problem("habit", "control_scope", lang)
        if (
            kind == "add"
            and last[6] in ("up", "flat")
            and re.search(
                "降低了均价|摊低了成本|lowered (the )?(average|cost)",
                choice + section.why + section.strength,
                re.I,
            )
        ):
            problem("why", "add_direction", lang)
        stance = section.verdict + " " + choice
        negative = bool(
            re.search(
                r"我(?:会|将)?(?:放弃|推迟|暂不|不再|不会|不应)|I (?:would |will )?(?:not |skip|defer|avoid)|wouldn't",
                stance,
                re.I,
            )
        )
        positive = bool(
            re.search(
                r"我(?:仍|还|依然)?会(?:照做|按原|照原|保留这|执行这|照样)|I would (?:still |keep this|do the same|repeat|proceed)",
                stance,
                re.I,
            )
        )
        signatures.append(-1 if negative else 1 if positive else 0)
        if (negative and a.action == "keep") or (positive and a.action in ("defer", "skip")):
            problem("verdict", "language_conflict", lang)
        for field, text in section.model_dump().items():
            if re.search(
                r"当天没有公告|没有新消息|没有任何公告|无新披露|no (?:new )?(?:company )?(?:news|announcements?) (?:that day|was released)|there (?:was|were) no (?:new )?(?:news|announcements?)",
                text,
                re.I,
            ):
                problem(field, "coverage", lang)
            if re.search(
                r"盘中(?:跑赢|跑输|强于|弱于)大盘|(?:outperform|underperform)\w* (?:the )?(?:market|SPY) intraday",
                text,
                re.I,
            ) and not re.search("无法|不能|不确定|cannot|unknown", text, re.I):
                problem(field, "benchmark", lang)
            if re.search(
                r"你(?:肯定|就是|显然|急于|是为了)|你违反了计划|你为了回本|you (?:clearly |obviously |panicked|violated|wanted to break even)",
                text,
                re.I,
            ):
                problem(field, "motive_claim", lang)
            if any(
                not rr.matches_rate(m[1], habit_rates if field == "habit" else rates | habit_rates)
                for m in rr.PERCENT.finditer(text)
            ):
                problem(field, "control_scope" if field == "habit" else "unsupported_number", lang)
            if field == "alternative" and kept is not None:
                for number in re.findall(
                    r"(?:保留|留存|remaining|retained?)\s*(?:卖出前的?|of pre-sale)?\s*(\d+(?:\.\d+)?)%",
                    text,
                    re.I,
                ):
                    if not rr.agrees(number, kept) and not re.search(
                        r"首笔|开仓时|initial|entry", text, re.I
                    ):
                        problem(field, "retention_basis", lang)
    for field in ("alternative", "reconsider", "habit", "why", "verdict"):
        versions = [getattr(o, field) for o in (a.zh, a.en)]
        values = [
            sorted(x for m in rr.PERCENT.finditer(v) if (x := rr.metric(m[1])) is not None)
            for v in versions
        ]
        if all(values) and values[0] != values[1]:
            problem(field, "language_conflict")
        numbers = [
            set(int(x or y) for x, y in re.findall(r"第\s*(\d+)\s*步|\bstep[- ]*(\d+)", v, re.I))
            for v in versions
        ]
        if all(numbers) and numbers[0] != numbers[1]:
            problem(field, "language_conflict")
    if signatures[0] * signatures[1] < 0:
        problem("verdict", "language_conflict")
    extra = audit.audit({"zh": a.zh, "en": a.en}, payload, memo.judgment)
    return result + [
        x for x in extra if not any((old.field, old.code) == (x.field, x.code) for old in result)
    ]


def bind_response(body: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    """Resolve references in the compact wire format. Never upgrade or edit an earlier reply."""
    if "behavior_id" not in body:
        if "account" in payload["personal_history"] or "retained_pct" in body:
            raise ValueError("unbound profile")
        return body
    if {"execution", "behavior", "earlier_review"} & body.keys():
        raise ValueError("mixed formats")
    data = body.copy()
    ref = data.pop("behavior_id")
    history = payload["personal_history"]
    if ref != history.get("id") or ref is not None and not isinstance(ref, str):
        raise ValueError("unverified history reference")
    # The model names the frozen comparison, it never gets to supply the denominators.
    data["behavior"] = dp.binding(history)
    if "retained_pct" in data:
        if "cost" in data or "retention" in data:
            raise ValueError("mixed formats")
        # No second provider-authored version of the recommendation hidden in metadata.
        # Both refer to the unmodified action-and-cost sentence displayed to the user.
        data["cost"] = data["en"]["alternative"]
        retained = data.pop("retained_pct")
        data["retention"] = (
            None
            if retained is None
            else dict(basis="pre_sale", percent=retained, reason=data["cost"])
        )
    elif "account" in history:
        raise ValueError("missing retained_pct")
    data["execution"] = {
        "step": data["selected_step"],
        "choice": data["action"],
        "cost": data.pop("cost"),
        "evidence_ids": data.pop("evidence_ids"),
    }
    data["earlier_review"] = None
    return data


def parse(saved: str, payload: dict[str, Any], now: datetime) -> dm.Memo:
    try:
        usage, body = dm.read_body(saved)
        answer = Decision.model_validate(bind_response(body, payload))
        for section, ch in ((answer.zh, True), (answer.en, False)):
            dm.validate_language(section, ch, saved)
        return dm.Memo(
            zh=answer.zh,
            en=answer.en,
            created=now,
            model=deepseek.MODEL,
            version=VERSION
            if "retained_pct" in body
            else "decision-8"
            if "behavior_id" in body
            else "decision-7",
            cited=answer.execution.evidence_ids,
            action=answer.action,
            focus_step=answer.selected_step,
            condition=answer.next_condition,
            judgment=answer.model_dump(exclude={"zh", "en"}),
            input_tokens=usage.get("input"),
            output_tokens=usage.get("output"),
        )
    except (ValueError, TypeError, KeyError, AttributeError, ValidationError):
        raise dm.ReplyProblem("sections", saved) from None


def readable(saved: str) -> dict[str, audit.ReadableSections]:
    return audit.recover(saved)


def original(saved: dict[str, Any]) -> str | None:
    try:
        if saved.get("saved"):
            text = json.loads(saved["saved"])["content"]
        elif saved.get("zh") or saved.get("en"):
            text = json.dumps(
                {
                    k: saved[k]
                    for k in ("zh", "en", "condition", "action", "focus_step", "cited")
                    if k in saved
                },
                ensure_ascii=False,
                indent=2,
            )
        else:
            return None
        if (
            isinstance(text, str)
            and len(text) <= 20000
            and not re.search(r"sk-[\w-]{18,}|<think", text, re.I)
        ):
            return text
    except (KeyError, TypeError, ValueError):
        pass
    return None
