"""Short, auditable excerpts from a review. Never execute or display free-form trading rules."""

import re
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel

from app.services.deepseek import Interpretation
from app.services.replay import Facts


class Reading(BaseModel):
    analysis: str | None
    basis: Literal["budget", "adds", "cash", "record", "unverified"]
    action: Literal["budget", "drawdown", "separate", "manual"]


def mentions(text: str, num: str) -> bool:
    return bool(re.search(r"(?<![\d.])" + re.escape(num) + r"(?!\d|\.\d)", text))


def audit(data: Facts, answer: Interpretation) -> Reading:
    # Validate a complete comparison, not any number occurring somewhere in the account.
    # Preserve the source in the local archive. Never turn unverified free text into an order rule.
    sentences = [
        s.strip()
        for s in re.split(
            r"(?<=[。！？])|(?<=[.!?])\s+", answer.explanation + " " + answer.challenge
        )
        if s.strip()
    ]

    def valid(line: str, names: list[str]) -> bool:
        if not all(name in data for name in names):
            return False
        numbers = re.findall(r"-?\d+(?:\.\d+)?", line)
        return all(x in [data[k] for k in names] for x in numbers)

    def accept(line: str, basis: Literal["budget", "adds", "cash", "record"]) -> Reading:
        suggestion = answer.experiment
        if basis == "budget" and re.search(r"预算|上限|两倍|cap|limit|budget", suggestion, re.I):
            return Reading(analysis=line, basis=basis, action="budget")
        if basis == "adds" and re.search(
            r"浮亏|账面亏|underwater|unrealized loss|drawdown", suggestion, re.I
        ):
            return Reading(analysis=line, basis=basis, action="drawdown")
        if basis == "cash" and re.search(r"底仓|独立|core|independent", suggestion, re.I):
            return Reading(analysis=line, basis=basis, action="separate")
        return Reading(analysis=line, basis=basis, action="manual")

    for s in sentences:
        if re.search(
            r"清仓指令|立即|卖出全部|持有到|几天后|交易日|止损|仓位建议|回本再|一定会|保证|没有反向|没有出现反向|"
            r"直接退出|不要再买|卖光|买进|加仓到|减持|全部退出|应当卖|建议买|建议卖|赶紧|直接卖|马上买|"
            r"always |trading days?|sell now|you should buy|stop.loss|guarantee|buy more|exit now|must sell|sell all",
            s,
            re.I,
        ):
            continue
        if (
            "tail_n" in data
            and "retained_pct" not in data
            and "tail_add_loss_pct" in data
            and valid(s, ["tail_n", "tail_add_loss_pct"])
            and re.search(
                r"(?:最差|最大|最亏|worst|largest).{0,14}"
                + re.escape(data["tail_n"])
                + r"\s*(?:轮|cycles?)",
                s,
                re.I,
            )
            and re.search(
                r"(?:追加|加仓|later buys|adds).{0,48}"
                + re.escape(data["tail_add_loss_pct"])
                + r"\s*%",
                s,
                re.I,
            )
            and re.search(r"净亏|净损失|net loss", s, re.I)
            and not re.search(
                r"其余|剩余|盈利|收益|赢|获利|而非|而不是|不是因为|全部有|profit|other cycles|rather than|all had",
                s,
                re.I,
            )
        ):
            return accept(s, "adds")
        if "tail_n" in data and "retained_pct" in data:
            keys = ["clip_n", "clip_help", "clip_hurt", "retained_pct"]
            if not valid(s, keys) or not all(mentions(s, data[k]) for k in keys):
                continue
            if int(data["clip_help"]) + int(data["clip_hurt"]) > int(data["clip_n"]):
                continue
            good, bad = map(re.escape, [data["clip_help"], data["clip_hurt"]])
            if not re.search(
                rf"({good}\s*轮(?:有|结果)?(?:改善|变好|更好)|{good}\s*(?:cycles? )?(?:improved|better)|improved (?:in )?{good}\b)",
                s,
                re.I,
            ):
                continue
            if not re.search(
                rf"({bad}\s*轮(?:有|结果)?(?:变差|更差|恶化)|{bad}\s*(?:cycles? )?(?:worsened|worse)|worse (?:in )?{bad}\b)",
                s,
                re.I,
            ):
                continue
            if (
                re.search(r"去掉|剔除|排除|移除|without|excluding|removing", s, re.I)
                and re.search(r"上限|封顶|cap|limit", s, re.I)
                and re.search(re.escape(data["retained_pct"]) + r"\s*%", s)
            ):
                return accept(s, "budget")
        elif "add_loss_pct" in data:
            if not valid(s, ["add_loss_pct", "underwater_count", "buys"]) or not mentions(
                s, data["add_loss_pct"]
            ):
                continue
            if (
                data.get("added_result") == "negative"
                and data.get("cycle_realized") == "negative"
                and re.search(
                    r"(?:追加|加仓|add(?:s|itional)?).{0,55}"
                    + re.escape(data["add_loss_pct"])
                    + r"\s*%",
                    s,
                    re.I,
                )
                and re.search(r"亏|loss|lost", s, re.I)
            ):
                if data.get("first_result") == "negative" and re.search(
                    r"首笔.{0,8}(?:盈利|赚|为正)", s
                ):
                    continue
                if Decimal(data["add_loss_pct"]) < 50 and re.search(
                    r"大部分|主要|过半|most|majority", s, re.I
                ):
                    continue
                return accept(s, "adds")
        elif "cash_change" in data and data.get("extra_wins"):
            if (
                valid(s, ["extra_wins", "reversed_to_loss"])
                and all(mentions(s, data[k]) for k in ("extra_wins", "reversed_to_loss"))
                and re.search(r"亏损|亏钱|仍亏|loss|lost", s, re.I)
                and not re.search(r"已清仓|已经结束|closed this", s, re.I)
            ):
                return accept(s, "cash")
        elif valid(s, []) and not re.search(
            r"之后|若|当时你|因为你|必然|buy now|must|definitely|you were", s, re.I
        ):
            if re.search(
                r"亏损|风险|底仓|成本|本金|盈亏|price|cost|loss|exposure|position|capital|risk",
                s,
                re.I,
            ):
                return accept(s, "record")
    return Reading(analysis=None, basis="unverified", action="manual")
