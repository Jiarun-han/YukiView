"""Cross-check a saved decision against only its frozen inputs. No generated advice."""

import re
from collections.abc import Callable
from decimal import Decimal as D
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
    info = payload.get("personal_history", {}).get("account", {}).get("interpretation")
    if info is not None:
        return bool(info["bundles"])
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
    selected = [m for m in matches if numbers.intersection(m.get("steps") or [m["step"]])]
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
    for match in re.finditer(
        r"([+−-]?\d+(?:\.\d+)?)\s*(?:个百分点|pp\b|percentage points?)", text, re.I
    ):
        candidates = [
            m for m in selected if {m["matches"]["count"], m["others"]["count"]} <= figures
        ]
        local = text[max(0, match.start() - 36) : match.start()]
        if re.search(r"加仓对不加仓|有无加仓|add.versus.no.add|add vs no add", local, re.I):
            # An explicitly labelled second comparison can stand on its own.
            candidates = [m for m in selected if m.get("topic") == "add"]
        if not any(
            (g.get("paired") or {}).get("supported")
            and (g.get("paired") or {}).get("median_gap_pp") is not None
            and abs(D(str(g["paired"]["median_gap_pp"])) - D(match[1].replace("−", "-")))
            < D("0.0001")
            for g in candidates
        ):
            note("habit", "control_scope", None, None)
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


def earlier_choice(text: str, selected: int) -> bool:
    # Only an explicit recommendation for an earlier order, with no advice on the selected action.
    steps = [int(a or b) for a, b in re.findall(r"第\s*(\d+)\s*步|\bstep[- ]*(\d+)", text, re.I)]
    return bool(
        steps
        and max(steps) < selected
        and re.match(r"\s*(?:第\s*\d+\s*步|(?:at |on |for )?step[- ]*\d+)", text, re.I)
        and not re.search(
            r"这(?:笔|次)|本次|当前|此时|this (?:sale|fill|trade|exit|trim)|now|selected",
            text,
            re.I,
        )
    )


def off_target(text: str, selected: int, kind: str) -> bool:
    """An earlier remedy is not advice about this sale, even with a correct heading."""
    if not text.strip():
        return True
    if kind not in ("trim", "close"):
        return earlier_choice(text, selected)
    sale = re.search(
        r"卖出|减仓|部分卖|少卖|不卖|全卖|卖掉|卖一|卖掉|清仓|离场|退出|降仓|落袋|减持|出清|减掉|保留底仓|"
        r"\b(?:sell|sold|selling|trim|trimmed|trimming|sale|exit|exiting|liquidate|liquidation|close|closing|reduce|cut|scale out)\b",
        text,
        re.I,
    )
    if sale:
        return False
    return earlier_choice(text, selected) or bool(
        re.search(
            r"加仓|补仓|追加|加码|入场|建仓|买入|加注|再买|第\s*[零一二两三四五六七八九十\d]+\s*步|"
            r"\b(?:add|adds|adding|entry|increase|buy|buying|purchase|average down|step\s+\w+)\b",
            text,
            re.I,
        )
    )


def compound(text: str) -> bool:
    return bool(
        re.search(
            r"(?:且|并且|同时|还需|等到|待|须|直到|之后|先|and |once |after |until |provided |requires? )[^。;；]{0,40}(?:公告|披露|财报|业绩|earnings|results|disclos|release|news)|(?:业绩|财报|公告|披露)(?:公布|发布|确认|后|出来)|(?:跌破|回落|pullback|fall[s]? below|drop).{0,80}(?:再|重新|recovers?|reclaims?|back above)",
            text,
            re.I,
        )
    )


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
    if choice and off_target(choice, selected, decision):
        note("alternative", "wrong_decision", None, str(selected))
    account = payload.get("personal_history", {}).get("account", {})
    hypothesis = answer.get("habit", "")
    if account.get("lower_path") and re.search(
        r"只(?:加|补|追加)(?:仓)?一次或其他|(?:one|once|single) (?:add )?or (?:other|fewer|less)",
        hypothesis,
        re.I,
    ):
        note("habit", "control_scope", None, None)
    if (
        account.get("interpretation", {}).get("status") == "sensitive"
        and hypothesis
        and not re.search(
            r"(?:合并|合看|并作|视作|算作|视为|按一次|若当作|grouped|combined|count(?:ing|ed)? as|treated as)",
            hypothesis + " " + mistake,
            re.I,
        )
    ):
        note("habit", "group_scope", None, None)
    if mistake:
        stated = stated_focus(mistake)
        if focus is not None and stated is not None and focus != stated:
            note("mistake", "focus_conflict", str(focus), str(stated))
        elif focus is not None and selected > 1 and stated is None and "decision_frame" in payload:
            note("mistake", "focus_unexplained", str(focus), None)
        if neighboring_buys(payload):
            split = re.search(
                r"分批|拆单|同一(?:个)?(?:计划|决定|指令)|分次|拆分|同一笔|(?:single|same|one) (?:planned |initial )?(?:order|plan|decision)|split (?:fill|execution|order)|tranches?|staged (?:entry|buy|build|purchase)|scal(?:e|ing)[ -]in|planned (?:scale|add)|one[- ]time (?:purchase|add)",
                " ".join((mistake, choice, answer.get("habit", ""), answer.get("counter", ""))),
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
        for sentence in re.split(r"[。；;!?]|\.\s", text):
            if re.search(
                r"可能|假如|不一定|未必|并非|不能|无法|未知|没有证据|不代表|未能|不足以|若|whether|if |might|may |could|cannot|no evidence|does not|not necessarily|unknown",
                sentence,
                re.I,
            ):
                continue
            if re.search(
                r"属于(?:题材|情绪|恐慌)驱动|(?:理由|动机|目的)(?:只剩|就是|仅有)|唯一(?:理由|目的|动机)|(?:was|were|is) (?:purely )?(?:theme|emotion|hype|fear)[- ]driven|the only (?:reason|motive|motivation)",
                sentence,
                re.I,
            ):
                note(field, "motive_claim", None, None)
            if (
                not payload.get("decision_path")
                and not payload.get("market_facts", {}).get("open_vs_prior_close")
                and re.search(
                    r"(?:相对|相比|较|高于|低于|对比)(?:当日|今天)?开盘|(?:versus|vs\.?|from|relative to|above|below) (?:the )?(?:session.s )?open\b",
                    sentence,
                    re.I,
                )
            ):
                note(field, "opening_unknown", None, None)
            if not news_ages and re.search(
                r"(?:公司|市场)(?:层面)?(?:没有|并无|无)(?:任何)?新(?:消息|公告|披露|进展)|there (?:was|were) no (?:new )?(?:company |corporate )?(?:news|announcements?|disclosures?)",
                sentence,
                re.I,
            ):
                note(field, "coverage", None, None)
        if payload.get("decision_path") and field in (
            "mistake",
            "verdict",
            "habit",
            "why",
            "alternative",
        ):
            ordinal = selected
            for sentence in re.split(r"[。；;!?]|\.\s", text):
                if re.search(
                    r"假设|可能|未必|不确定|无法|不能|未知|如|若|whether|if |could|might|may |unknown|cannot|no evidence",
                    sentence,
                    re.I,
                ):
                    continue
                ordinals = {
                    int(a or b)
                    for a, b in re.findall(r"第\s*(\d+)\s*步|\bstep[- ]*(\d+)", sentence, re.I)
                }
                if len(ordinals) > 1:
                    continue
                ordinal = next(iter(ordinals), ordinal)
                point: dict[str, Any] = next(
                    (x for x in payload["decision_path"]["by_step"] if x["step"] == ordinal), {}
                )
                if point.get("budget") != "exceeded" and re.search(
                    r"(?:超出|超过|突破|违反)(?:了)?(?:你的|原定|计划|既定|自定)?(?:风险预算|持仓上限|仓位上限)|(?:breached|exceeded) (?:your |the )?(?:position limit|risk budget)",
                    sentence,
                    re.I,
                ):
                    note(field, "unverified_limit", None, str(ordinal))
                if re.search(
                    r"(?:行业|板块)(?:指数)?(?:大涨|下跌|上涨|走弱|走强)|(?:强于|弱于|跑输|跑赢)(?:同行|板块|行业)|(?:outperformed|underperformed) (?:the |its )?sector",
                    sentence,
                    re.I,
                ) and not point.get("sector"):
                    note(field, "sector_unknown", None, str(ordinal))

                def number(key: str, data: dict[str, Any] = point) -> D | None:
                    val = data.get(key)
                    return D(str(val).rstrip("%")) if val is not None else None

                stock = number("stock")
                for name, pattern in (
                    (
                        "market",
                        r"(?:前一|上个|上一)交易日.{0,18}(?:强于|弱于|跑赢|跑输)大盘|(?:previous|prior) session.{0,30}(?:outperformed|underperformed) (?:the )?market|(?:outperformed|underperformed) (?:the )?market (?:in |during )?(?:the )?(?:previous|prior) session",
                    ),
                    (
                        "sector",
                        r"(?:强于|弱于|跑赢|跑输)(?:板块|行业)|(?:outperformed|underperformed) (?:the |its )?sector",
                    ),
                ):
                    claim = re.search(pattern, sentence, re.I)
                    other = number(name)
                    if claim:
                        if stock is None or other is None:
                            note(
                                field,
                                "previous_unknown" if name == "market" else "sector_unknown",
                                None,
                                str(ordinal),
                            )
                        elif (
                            bool(re.search("强于|跑赢|outperformed", claim[0], re.I))
                            != (stock > other)
                            or stock == other
                        ):
                            note(field, "step_market", None, str(ordinal))
                gap = number("open_gap")
                op = re.search(
                    r"高开|低开|平开|(?:相对|相比|较|高于|低于|对比)(?:当日|今天)?开盘|(?:vs\.?|from|relative to|above|below) (?:the )?open\b|open(?:ed|ing) (?:higher|lower|flat)|gap(?:ped)? (?:up|down)",
                    sentence,
                    re.I,
                )
                if op:
                    if gap is None:
                        note(field, "opening_unknown", None, str(ordinal))
                    elif (
                        (re.search(r"高开|higher|up", op[0], re.I) and gap <= 0)
                        or (re.search(r"低开|lower|down", op[0], re.I) and gap >= 0)
                        or (re.search("平开|flat", op[0], re.I) and gap != 0)
                    ):
                        note(field, "step_market", None, str(ordinal))
                comparison = re.search(
                    r"(?:成交价|成交时股价)(?:明显|略)?(?:低于|高于)(?:前收|昨日收盘)|(?:fill|execution) (?:was )?(?:below|above) (?:the )?(?:prior|previous) close",
                    sentence,
                    re.I,
                )
                if comparison:
                    diff = number("vs_previous_close")
                    if (
                        diff is None
                        or diff == 0
                        or bool(re.search("高于|above", comparison[0], re.I)) != (diff > 0)
                    ):
                        note(field, "step_market", None, str(ordinal))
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
