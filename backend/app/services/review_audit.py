"""Independent, read-only checks on the actual wording, even if metadata failed to parse."""

import re
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel

from app.services import decision_checks as checks
from app.services import decision_memo as dm
from app.services import decision_profile as dp
from app.services import review_reasoning as rr


class ReadableSections(BaseModel):
    # Rendering permission is independent of permission to treat text as a validated memo.
    verdict: str = ""
    strength: str = ""
    mistake: str = ""
    why: str = ""
    habit: str = ""
    counter: str = ""
    alternative: str = ""
    reconsider: str = ""
    lesson: str = ""


def recover(saved: str) -> dict[str, ReadableSections]:
    try:
        _, body = dm.read_body(saved)
    except (ValueError, TypeError, AttributeError, KeyError, dm.ReplyProblem):
        return {}
    result = {}
    for lang in ("zh", "en"):
        raw = body.get(lang)
        if not isinstance(raw, dict):
            continue
        fields = {}
        for name in ReadableSections.model_fields:
            value = raw.get(name)
            if not isinstance(value, str) or not value.strip():
                continue
            try:
                fields[name] = dm.Assessment.clean(value)
            except ValueError:
                continue
        if fields:
            result[lang] = ReadableSections(**fields)
    return result


def _stated_size(text: str) -> list[str]:
    return re.findall(
        r"(?:保留|留(?:下|仓)|留有|减至|减到|仓位降至|持有|卖出|keep|retain|hold|sell|trim to|cut to)"
        r"\s*(?:约|大约|至少|仅|about|around|roughly|only|approximately)?\s*(\d+(?:\.\d+)?)\s*[%％]",
        text,
        re.I,
    )


def _ratio(text: str) -> tuple[int, int] | None:
    pair = re.search(r"(?<![\d.])(\d+)\s*(?:/|／|of|out of)\s*(\d+)(?!\d|\.\d)", text, re.I)
    if pair:
        return int(pair[1]), int(pair[2])
    cn = re.search(
        r"(\d+)\s*(?:次|轮|笔).{0,14}?(?:有|其中|中|同样)\D{0,8}(\d+)\s*(?:次|轮|笔)", text
    )
    return (int(cn[2]), int(cn[1])) if cn else None


def audit(parts: dict[str, Any], payload: dict[str, Any], body: dict[str, Any]) -> list[rr.Finding]:
    """Never infer missing structured output or replace the provider's advice."""
    results: list[rr.Finding] = []
    f = payload.get("decision_frame") or {}
    h = dp.audit_input(payload.get("personal_history") or {})
    path = h.get("path") or {}
    bars = (payload.get("decision_path") or {}).get("rows") or []
    n = f.get("selected")
    if not n or not bars or len(bars[-1]) < 8:
        return [rr.Finding(field="verdict", code="missing_judgment")]
    current = bars[-1]
    kept = rr.metric(f.get("retained_of_pre_sale"))
    lang: Literal["zh", "en", "both"] = "both"

    def note(field: str, code: str, observed: Any = None, verified: Any = None) -> None:
        item = rr.Finding(
            field=field,
            code=code,
            language=lang,
            observed=None if observed is None else str(observed),
            verified=None if verified is None else str(verified),
        )
        if item not in results:
            results.append(item)

    history = body.get("behavior")
    if h.get("id") and (
        not isinstance(history, dict)
        or any(history.get(k) != h.get(k) for k in ("topic", "step", "n", "id"))
    ):
        note("habit", "control_scope")
    kept_data = body.get("retention")
    if kept is not None and (
        not isinstance(kept_data, dict)
        or kept_data.get("basis") != "pre_sale"
        or rr.metric(kept_data.get("percent")) != kept
    ):
        note("alternative", "retention_basis")
    paired = h.get("counter") or {}
    meta = body.get("execution") or body
    # Inspect the structured fields too. The same number can describe entirely different things.
    reason = str((kept_data or {}).get("reason", "")) if isinstance(kept_data, dict) else ""
    costs = str(meta.get("cost", "")) + " " + reason if isinstance(meta, dict) else ""
    initial_size = rr.metric(f.get("before_vs_entry"))
    if initial_size and kept is not None:
        for m in re.finditer(
            r"(\d+(?:\.\d+)?)%\s*(?:pre-sale )?(?:profit|gain|收益|盈利)", costs, re.I
        ):
            if rr.agrees(m[1], initial_size) and rr.metric(f.get("fill_vs_entry")) != initial_size:
                note("alternative", "size_as_gain")
        for m in re.finditer(
            r"(?:sells?|sold|卖出)\s*(\d+(?:\.\d+)?)%\s*(?:of (?:the )?(?:entry|initial)|首笔)",
            costs,
            re.I,
        ):
            if initial_size != 100 and rr.agrees(m[1], Decimal(100) - kept):
                note("alternative", "sale_base")
    condition = body.get("next_condition") or {}
    move = condition.get("move") if isinstance(condition, dict) else None
    if isinstance(condition, dict) and condition.get("reference") == "none":
        note("reconsider", "unverified_trigger")
    alt_shares = (
        {kept, Decimal(100) - kept, Decimal(0), Decimal(100)} if kept is not None else set()
    )
    for locale, fields in parts.items():
        lang = "zh" if locale == "zh" else "en"
        words = fields.model_dump()
        for field in ReadableSections.model_fields:
            text = words.get(field, "")
            if not text:
                note(field, "empty_field")
                continue
            if field == "strength" and (
                len(text.strip()) < 4
                or re.fullmatch(
                    r"\s*(good|bad|none|moderate|low|medium|high|weak|strong|一般|中等|偏高|良好)(?:[.。]?|[：:].*)\s*",
                    text,
                    re.I,
                )
            ):
                note(field, "rating_only")
            if re.search(
                r"(?:忽略|无视|忘了|出于恐慌|因恐慌|报复性|急于回本|ignor(?:ed|ing)|panic[- ]sold|forgot|overlooked)",
                text,
                re.I,
            ) and not re.search(
                r"可能|未必|无法确认|不足以证明|不应|不能|是否|或许|could|might|may |perhaps|cannot tell|does not justify",
                text,
                re.I,
            ):
                note(field, "motive_claim")
            if re.search(r"(?:板块|行业|sector|industry)", text, re.I) and not re.search(
                r"缺失|未知|无法|未核实|没有.{0,4}数据|unavailable|missing|unknown|no (?:aligned )?sector data|cannot",
                text,
                re.I,
            ):
                if current[5] is None or "sector" in payload.get("unavailable", []):
                    stock = current[3]
                    if any(
                        rr.agrees(m[1], v)
                        for m in rr.PERCENT.finditer(text)
                        if (v := rr.metric(stock)) is not None
                    ):
                        note(field, "stock_not_sector", stock, n)
                    else:
                        note(field, "sector_unknown", verified=n)
                else:
                    for m in re.finditer(
                        r"(?:板块|行业|sector|industry)\D{0,9}?([+−\-]?\d+(?:\.\d+)?)%", text, re.I
                    ):
                        if not rr.matches_rate(m[1], rr.rates(current[5])):
                            note(field, "step_market", m[1], n)
            if field in {"verdict", "alternative", "lesson", "reconsider"}:
                for size in _stated_size(text):
                    if not any(x is not None and rr.agrees(size, x) for x in alt_shares):
                        note(field, "invented_size", size + "%", f.get("retained_of_pre_sale"))
            if field == "alternative" and re.search(
                r"^(?:若坚持|如果坚持|sticking with|if you insist)", text, re.I
            ):
                note(field, "rival_only")
            if (
                field == "reconsider"
                and re.search(r"重新评估|再评估|再判断|重新考虑|reassess|re-?evaluate", text, re.I)
                and not re.search(
                    r"减仓|减少|清仓|卖出|不买|(?:入场|买入|加仓|建仓)(?!价|时|成本)|维持|保留|离场|持有|不动|继续等|取消|暂停|退出|放弃|撤回|reduce|exit|buy(?! price)|hold|stay flat|sell|trim|add |wait|skip|cancel|enter",
                    text,
                    re.I,
                )
            ):
                note(field, "no_next_action")
            if re.search(r"\b(?:[a-z]+_){1,}[a-z_]+\b|path\.|repeat\s*=", text, re.I):
                note(field, "internal_label")
            if locale == "zh" and (
                not re.search("[一-鿿]", text)
                or re.search(
                    r"(?<![A-Za-z])(?:reduce|hold|exit|reenter|add)(?![A-Za-z])", text, re.I
                )
            ):
                note(field, "mixed_language")
            if re.search(
                r"按(?:原)?计划(?:减|卖|买|加|清|持|执行)|原本就打算|you (?:had )?planned to|as (?:you )?planned",
                text,
                re.I,
            ) and not re.search(
                r"可能|是否|若|假如|如果|无法|未必|补记|回忆|could|if |may |might|recall|cannot",
                text,
                re.I,
            ):
                note(field, "plan_assumed")
            if re.search(
                r"(?:清仓|平仓).{0,14}(?:说明|证明|可见).{0,8}波动|closed rounds?.{0,18}(?:means?|shows?|proves?).{0,12}volatil",
                text,
                re.I,
            ):
                note(field, "frequency_as_volatility")
            if (
                (
                    paired
                    and h.get("topic") == "trim"
                    or "partial sale vs single exit" in h.get("whole_round_link", "")
                )
                and re.search(
                    r"(?:配对|匹配|paired|pp\b).{0,40}(?:继续持有|vs\.? holding|versus holding)",
                    text,
                    re.I,
                )
                and not re.search(r"不能|无法|并非|cannot|not (?:a |the )?compar", text, re.I)
            ):
                note(field, "holding_control")
        if checks.off_target(fields.alternative, n, str(f.get("kind"))):
            note("alternative", "wrong_decision")
        if (
            move == "hold_remaining"
            and re.search(
                r"减仓|继续减|卖出|清仓|(?<![A-Za-z])(?:reduce|exit|trim|sell)(?![A-Za-z])",
                fields.reconsider,
                re.I,
            )
            and not re.search(
                r"不再减|不卖|不减|do not|avoid|instead of|rather than", fields.reconsider, re.I
            )
        ):
            note("reconsider", "move_conflict")
        habit = fields.habit
        combined = habit + " " + fields.counter
        prior = path.get("prior_add") or {}
        link = h.get("same_round_pair") or {}
        if (
            prior
            and not link.get("recurrent")
            and re.search(
                r"稳定模式|一贯.{0,16}(?:平仓|卖出|减仓)|经常.{0,12}后.{0,4}(?:清仓|减仓|卖出)|stable pattern|habitually.{0,24}(?:exit|sell)",
                habit,
                re.I,
            )
            and not re.search(
                r"尚不能|无法|不能|未形成|不足|not a stable|cannot|no stable", habit, re.I
            )
        ):
            note("habit", "unlinked")
        if prior.get("later_sales_vs_fill_no_rebuy") and re.search(
            r"更高价回补|回购价|回补价|rebought|buyback price", habit, re.I
        ):
            note("habit", "later_sale_base")
        if path.get("same_flipped_cost_buy") and re.search(
            r"反向买入|反向操作|opposite (?:trade|buy|action)", habit, re.I
        ):
            note("habit", "opposite_action")
        if (
            prior.get("repeat")
            and prior.get("situations")
            and not re.search(
                rf"(?<!\d){prior['same']}\s*(?:/|／|of|out of)\s*{prior['situations']}(?!\d|\.\d)",
                combined,
                re.I,
            )
            and _ratio(combined) != (prior["same"], prior["situations"])
        ):
            note("habit", "prior_frequency", verified=f"{prior['same']}/{prior['situations']}")
        if re.search(
            r"反复犯|重蹈覆辙|又犯了|重复了.{0,5}错误|repeated (?:the |your )?(?:same )?(?:error|mistake)",
            habit + fields.mistake,
            re.I,
        ) and not re.search(
            r"不能|不足|未必|无法|尚无|不一定|不代表|缺少证据|not |cannot|insufficient|unproven|no evidence",
            habit + fields.mistake,
            re.I,
        ):
            note("mistake", "error_assumed")
        if "account" in h:
            if not re.search(
                r"代价|成本|承受|风险|暴露|损失|错过|少赚|放弃|回撤|失去|牺牲|波动|敞口|cost|risk|exposure|forgo|miss|give up|upside|downside|lose|sacrifice|pay|loss|drawdown",
                fields.alternative,
                re.I,
            ):
                note("alternative", "tradeoff_missing")
            if not re.search(
                r"不足|未证|无法|未能|难以|不能|没有证据|不确定|证据不|尚无|不代表|未必|不等于|反复|重复|unproven|cannot|can't|unclear|no evidence|does not|not enough|insufficient|recurr|repeat",
                fields.mistake + " " + habit,
                re.I,
            ):
                note("mistake", "no_error_review")
            if re.fullmatch(r"[，。.\s]*(?:无|没有|none|no)[。.\s]*", fields.mistake, re.I):
                note("mistake", "no_error_review")
            if re.search(r"这次|本次|第.{1,4}步|this |step", fields.alternative, re.I):
                first = re.split("[。；;]", fields.alternative)[0]
                if checks.off_target(first, n, str(f.get("kind"))):
                    note("alternative", "wrong_decision")
        if path and path.get("situations"):
            expected = (path["same"], path["situations"])
            ratios = {
                (int(a), int(b))
                for a, b in re.findall(
                    r"(?<![\d.])(\d+)\s*(?:/|／|of|out of)\s*(\d+)(?!\d|\.\d)", combined, re.I
                )
            }
            flip = path.get("same_flipped_cost_buy")
            prior = path.get("prior_add", {})
            allowed = {expected, (prior.get("same"), prior.get("situations")), *dp.sample_pairs(h)}
            if flip:
                allowed.add((flip[0], flip[1]))
                if (flip[0], flip[1]) not in ratios:
                    note("habit", "opposite_missing", verified=f"{flip[0]}/{flip[1]}")
            for group in (path, prior):
                if group.get("situations"):
                    allowed.add((group.get("round_losses"), group.get("same")))
                after = group.get("later_sales_vs_fill_no_rebuy")
                if after:
                    allowed.update((after.get(k), after.get("n")) for k in ("below", "above"))
            if ratios - allowed:
                note("habit", "path_counts")
            if expected not in ratios and _ratio(habit) != expected:
                note("habit", "path_missing", verified=f"{expected[0]}/{expected[1]}")
            if (
                not path.get("repeat")
                and re.search(
                    r"一贯|稳定习惯|反复犯|典型习惯|proven habit|habitually|repeated mistake",
                    habit,
                    re.I,
                )
                and not re.search(r"不能|不足|无法|not |cannot|insufficient", habit, re.I)
            ):
                note("habit", "weak_sample")
            if path.get("prior_add") and not re.search(
                r"补仓|加仓|追加|加码|加回|增持|(?:prior |earlier )?add|scale.d? in|averag\w* down",
                combined + fields.why,
                re.I,
            ):
                note("habit", "prior_omitted")
        elif h.get("id") and not re.search(
            r"\d|历史|以往|过去|对照|样本|histor|compar|prior (?:trades|rounds)", habit, re.I
        ):
            note("habit", "account_omitted")
        if (h.get("groups") or path.get("situations")) and not (
            re.search(
                r"也可能|另一种|也许|还是|或是|而非|抑或|可能是.+或|计划.{0,12}临时|instead|alternatively|rather than|or (?:a |an |it |the )|versus",
                combined,
                re.I,
            )
            and re.search(
                r"计划|事前|记录|当时写|触发|预先|预算|原定|上限|证据|plan|record|trigger|prior note|budget|log|intent|limit|pre[- ]?set",
                combined,
                re.I,
            )
        ):
            note("habit", "intent_test")
        gap = rr.metric(paired.get("gap_pp"))
        if gap is not None and paired.get("method") == "paired" and h.get("topic") == "trim":
            full = f.get("kind") == "close" and h.get("side") == "others"
            proposes_partial = bool(
                re.search(
                    r"留.{0,10}(?:仓|%)|减仓|retain|partial|keep .+open", fields.verdict, re.I
                )
            )
            if (
                full
                and gap < 0
                and body.get("action") == "change"
                and proposes_partial
                and not re.search(
                    r"(?:虽|尽管|逆着|即使|despite|although).{0,40}(?:配对|历史|样本|pair|history|prior)",
                    fields.why + fields.counter + fields.alternative,
                    re.I,
                )
            ):
                note("alternative", "against_history", paired.get("pairs"), gap)
        if (
            kept is not None
            and f.get("kind") == "close"
            and rr.metric(f.get("fill_vs_entry")) is not None
        ):
            rows = (payload.get("order_sequence") or {}).get("rows") or []
            mean = rows[-1][5] if rows and len(rows[-1]) > 5 else None
            if (
                mean
                and mean != f.get("fill_vs_entry")
                and any(
                    rr.agrees(m[1], v)
                    for m in rr.PERCENT.finditer(fields.alternative)
                    if (v := rr.metric(f.get("fill_vs_entry"))) is not None
                )
                and re.search(r"锁定|亏损|locks? in|loss", fields.alternative, re.I)
                and not re.search(
                    r"首买|首笔|首次|相对入场|vs entry|initial entry|first buy",
                    fields.alternative,
                    re.I,
                )
            ):
                note("alternative", "wrong_return_base", f.get("fill_vs_entry"), mean)
    # Share a note when both translations need exactly the same correction.
    merged: dict[tuple[str, str, str | None, str | None], rr.Finding] = {}
    for x in results:
        key = (x.field, x.code, x.observed, x.verified)
        if key in merged and merged[key].language != x.language:
            x = x.model_copy(update={"language": "both"})
        merged[key] = x
    return list(merged.values())
