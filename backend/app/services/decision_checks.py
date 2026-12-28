"""Cross-check a saved decision against only its frozen inputs. No generated advice."""

import re
from collections.abc import Callable
from typing import Any

Note = Callable[[str, str, str | None, str | None], None]

_FOCUS = re.compile(
    r"(?:最(?:应|该|值得|需要)(?:当|该|优先)?(?:重新)?(?:审视|评估|复盘|改进|调整|修改|改|检查|回看)(?:的(?:决定|动作|操作)?)?(?:是|为)?|优先(?:复盘|重审|改动))\s*第\s*(\d+)\s*步"
    r"|(?:\brevisit|\breconsider|\breview|(?:most worth revisiting|main concern|focus|priority) (?:is|was))\s*(?:the )?step[\s-]*(\d+)",
    re.I,
)


def stated_focus(text: str) -> int | None:
    match = _FOCUS.search(text)
    return int(match[1] or match[2]) if match else None


def neighboring_buys(payload: dict[str, Any]) -> bool:
    frame = payload.get("decision_frame")
    if frame:
        return any(g["first"] < g["last"] for g in frame["compare"])
    # Archived responses have only the previously transmitted rows. Never
    # bridge a missing row or interpret an overnight addition as a split.
    seq = payload["order_sequence"]["steps"]
    return any(
        a["kind"] in {"start", "add"}
        and b["kind"] == "add"
        and b["ordinal"] == a["ordinal"] + 1
        and b.get("new_session") is False
        for a, b in zip(seq, seq[1:], strict=False)
    )


def check_habit(text: str, account: dict[str, Any], note: Note) -> None:
    if not text or not account:
        return
    if re.search(
        r"你(?:就是|一定|显然|肯定|是因为|就是因为).{0,14}(?:回本|不甘心|害怕|恐慌|报复|贪婪)|you (?:clearly |obviously |definitely )?(?:were afraid|panicked|wanted to break even|feared|were desperate)",
        text,
        re.I,
    ):
        note("habit", "habit_intent", None, None)
    matches = account.get("matches_here", [])
    if not matches:
        if re.search(r"这次(?:再次|又|延续|重复)|you (?:again|repeated|reverted)", text, re.I):
            note("habit", "habit_unseen", None, None)
        return
    if not re.search(
        r"全(?:部)?账[户本]|跨(?:股|标的)|全组合|account[- ]?(?:wide|history)|across (?:the |your )?(?:account|stocks|portfolio)|whole (?:account|portfolio)",
        text,
        re.I,
    ):
        note("habit", "account_omitted", None, None)
        return
    # Match the section to a real trigger. A valid account total alone is insufficient.
    numbers = {int(x or y) for x, y in re.findall(r"第\s*(\d+)\s*步|\bstep[- ]*(\d+)", text, re.I)}
    selected = [m for m in matches if m["step"] in numbers]
    if not selected:
        note("habit", "habit_step", None, " / ".join(str(m["step"]) for m in matches))
        return
    figures = {
        int(x.replace(",", ""))
        for x in re.findall(r"(?<![\d.])(\d+(?:,\d{3})*)(?![\d.%％])", text, re.I)
    }
    if not any({g["matches"]["count"], g["others"]["count"]} <= figures for g in selected):
        note(
            "habit",
            "habit_sample",
            None,
            " / ".join(
                str(g["matches"]["count"]) + " vs " + str(g["others"]["count"]) for g in selected
            ),
        )
    if not re.search(
        r"可能|或许|假设|也许|无法|未必|不确定|不能|不足|could|might|may\b|perhaps|uncertain|hypothesis|cannot|too (?:few|small)|not enough",
        text,
        re.I,
    ):
        note("habit", "habit_intent", None, None)
    if not re.search(
        r"另一个|另一种|也可能|也许是|亦可能|反例|也有|也曾|也会|分批|另一解释|若是|无法区分|不能区分|alternative|instead|also|equally|counterexample|counter-example|planned|split order|cannot distinguish|could be|may be",
        text,
        re.I,
    ):
        note("habit", "habit_alternative", None, None)


def context_checks(
    answer: dict[str, str], payload: dict[str, Any], focus: int | None, note: Note
) -> None:
    if "order_sequence" not in payload or not answer:
        return
    check_habit(
        answer.get("habit", ""), payload.get("personal_history", {}).get("account", {}), note
    )
    selected = payload["order_sequence"]["selected_step"]
    decision = payload["decision"]
    mistake = answer.get("mistake", "")
    choice = answer.get("alternative", "")
    trigger = answer.get("reconsider", "")
    if mistake:
        stated = stated_focus(mistake)
        if focus is not None and stated is not None and focus != stated:
            note("mistake", "focus_conflict", str(focus), str(stated))
        elif focus is not None and selected > 1 and stated is None and "decision_frame" in payload:
            note("mistake", "focus_unexplained", str(focus), None)
        if neighboring_buys(payload):
            split = re.search(
                r"分批|拆单|同一(?:个)?(?:计划|决定|指令)|分次|拆分|同一笔|(?:single|same|one) (?:planned |initial )?(?:order|plan|decision)|split (?:fill|execution|order)|tranches|staged (?:entry|buy)",
                mistake + " " + choice,
                re.I,
            )
            if not split:
                note("mistake", "sequence_omitted", None, None)

    if decision == "trim":
        if choice and not re.search(
            r"余下|剩余|留(?:下|有)?的|保留(?:原有|原来|现有|剩余)?(?:的)?(?:部分|底仓|持仓)|底仓|剩下|未卖|全部(?:退出|卖出|清仓)|清掉|全清|全卖|remaining|remainder|residual|(?:original|base|core) (?:stake|holding)|(?:full|complete) (?:exit|sale)|exit (?:fully|entirely)|sell (?:all|everything)",
            choice,
            re.I,
        ):
            note("alternative", "residual_missing", None, None)
        # Re-entering later is possible. Continuing to hold a part already sold is not.
        if payload.get("verified_trade_facts", {}).get(
            "pattern"
        ) == "quantity_restored_after_add" or re.search(
            r"returns exactly to the share count", payload.get("preceding_execution", "")
        ):
            if re.search(
                r"(?:改为|转为|就|会|可以|应)(?:继续)?(?:持有|保留)(?:此前|原来|之前)?(?:卖出|已卖出|追加|加仓)(?:的)?(?:部分|份额|仓位)|(?:switch to |would |keep |continue )+(?:holding|hold|keep|retain) (?:the )?(?:added|sold|trimmed) (?:portion|shares|size)",
                trigger,
                re.I,
            ) and not re.search(
                r"重新买|买回|接回|回补|re-?buy|repurchase|buy back|re-?enter", trigger, re.I
            ):
                note("reconsider", "sold_exposure", None, None)
    elif (
        decision == "close"
        and re.search(
            r"(?:改为|转为|就|会|应)(?:进一步|继续)?(?:减仓|卖出剩余|持有剩余|持有底仓)|(?:would|switch to) (?:further )?(?:trim|reduce|keep|holding|hold)(?:ming)? (?:the )?(?:rest|remaining|position|remainder)",
            trigger,
            re.I,
        )
        and not re.search("重新买|买回|再入场|re-?enter|buy back", trigger, re.I)
    ):
        note("reconsider", "flat_position", None, None)

    news_ages = {
        s["days_ago"] for s in payload.get("sources", []) if s["type"] == "news" and "days_ago" in s
    }
    for field, text in answer.items():
        if not text:
            continue
        if not payload.get("timing", {}).get("intraday_range"):
            for sentence in re.split(r"[。；，;!?]|\.\s", text):
                if re.search(
                    r"无法|不能|未能|无从|未知|并非|不代表|是否|想象|not |cannot|unknown|whether|no evidence|can't",
                    sentence,
                    re.I,
                ):
                    continue
                if re.search(
                    r"(?:清仓|减仓|买入|加仓|成交|卖出)(?:价|发生|位置|时|了|点|恰好|正好|接近|在){0,5}(?:当日|当天|盘中|日内|当天的|当日的)?(?:最低点|最高点|低点附近|高点附近|最低价|最高价)|(?:sold|bought|sale|fill|selling|buying|exit|purchase) (?:was |occurred )?(?:near|at|around) (?:a |the )?(?:day.s |local |intraday |session )?(?:low|high)\b",
                    sentence,
                    re.I,
                ):
                    note(field, "range_unknown", None, None)
                    break
        if news_ages:
            for age in re.finditer(
                r"(?:产品公告|公司公告|产品消息|新闻|(?:product |company )?(?:announcement|news|release)s?)[^。.,，;；]{0,34}?(\d+)\s*(?:天前|days? (?:old|ago))",
                text,
                re.I,
            ):
                if int(age[1]) not in news_ages:
                    note(field, "source_age", age[1], ", ".join(str(n) for n in sorted(news_ages)))
