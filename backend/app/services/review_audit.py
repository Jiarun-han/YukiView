"""Independent, read-only checks on the actual wording, even if metadata failed to parse."""

import re
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel

from app.services import decision_memo as dm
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
    pair = re.search(r"(?<![\d.])(\d+)\s*(?:/|／|of|out of)\s*(\d+)(?![\d.])", text, re.I)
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
    h = payload.get("personal_history") or {}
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
                    r"\s*(moderate|low|medium|high|weak|strong|一般|中等|偏高|良好)(?:[.。]?|[：:].*)\s*",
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
                r"可能|未必|无法确认|是否|或许|could|might|may |perhaps|cannot tell", text, re.I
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
        habit = fields.habit
        combined = habit + " " + fields.counter
        if path and path.get("situations"):
            expected = (path["same"], path["situations"])
            ratios = {
                (int(a), int(b))
                for a, b in re.findall(
                    r"(?<![\d.])(\d+)\s*(?:/|／|of|out of)\s*(\d+)(?![\d.])", habit, re.I
                )
            }
            flip = path.get("same_flipped_cost_buy")
            prior = path.get("prior_add", {})
            allowed = {expected, (prior.get("same"), prior.get("situations"))}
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
                habit,
                re.I,
            )
            and re.search(
                r"计划|事前|记录|当时写|触发|预先|预算|原定|上限|证据|plan|record|trigger|prior note|budget|log|intent|limit|pre[- ]?set",
                habit,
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
