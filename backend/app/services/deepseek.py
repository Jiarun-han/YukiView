"""Opt-in synthesis. No free text, identifiers, fills or absolute amounts leave the machine."""

import json
import re
from decimal import Decimal
from http.client import HTTPSConnection
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.errors import Problem
from app.services.replay import Facts

MODEL = "deepseek-flash"
VERSION = "execution-review-4"
Lang = Literal["en", "zh"]


class Interpretation(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    verdict: str = Field(min_length=5, max_length=250)
    explanation: str = Field(min_length=10, max_length=650)
    challenge: str = Field(min_length=8, max_length=540)
    experiment: str = Field(min_length=10, max_length=540)
    evidence: list[str] = Field(min_length=2, max_length=4)


# Only allow fields produced by the calculator, no matter what future inputs are added.
SAFE = frozenset(
    """
basis rounds wins losses loss_multiple break_even_pct decisive_win_pct flipped lower_three_plus
lower_three_losses lower_three_per_1k lower_two lower_two_per_1k shared_names worse_names
overlap_overnight lower_signal replayed improved hurt actual_per_1k capped_per_1k spend_reduction_pct
prior_lower_second same_size extra_wins reversed_to_loss scope side buys state peak_multiple lower peer_group peers peer_losses extra_pct risk_increase_pct per_1k
""".split()
)
DIRECTION = frozenset(
    """
extra_total final_total closed gross gap actual capped difference early_change late_change without_best first_only first_change
first_two two_change cash_change basis_change sale_realized cycle_realized later_closed peer_net price_only
""".split()
)


def outbound(facts: Facts) -> Facts:
    public = {k: v for k, v in facts.items() if k in SAFE}
    for k in DIRECTION & facts.keys():
        x = Decimal(facts[k])
        public[k] = "positive" if x > 0 else "negative" if x < 0 else "zero"
    if "difference" in facts and Decimal(facts["difference"]) > 0:
        public["best_explains_majority"] = (
            "yes" if Decimal(facts["max_benefit"]) * 2 > Decimal(facts["difference"]) else "no"
        )
    if "rounds" in facts:
        for key in ("without_best", "early_change", "late_change"):
            public.pop(key, None)
    if "cash_change" in facts:
        for key in (
            "basis_change",
            "peer_group",
            "peer_net",
            "peers",
            "peer_losses",
            "peak_multiple",
        ):
            public.pop(key, None)
    return public


SYSTEM = """你是交易日志教练，专门设计可推翻的假设与复盘练习。只写简明 JSON。读者另有准确的账本分析。请补足人应该如何复盘的具体建议，不复述历史、不解释数字从哪来，不编故事、心理、交易路径或因果。不得发出实盘买卖指令、预测收益或许诺。每段一句，总计约一百六十个汉字。避免阿拉伯数字、百分号、金额、字段名、反问、占位符和术语堆砌。必须遵循以下语义。
{"verdict":"直接建议优先检查的一个行为，动作开头","explanation":"用假设句给出解释该行为为何值得查的一条可能机制","challenge":"指出这个检验漏掉的一种情形，或一个会推翻假设的反例","experiment":"下次在具体时点记录的两个字段，以及如何用它们做比较，给出明确判据","evidence":["第一项英文键名","第二项英文键名"]}
evidence 必须从本次输入中精确复制二至四个不同的英文键名，不自行创造。只用条件性建议，不宣称用户实际做了某件没有证据的事。"""


def instruction(f: Facts) -> str:
    if "cash_change" in f:
        return """场景为加仓后刚把持股数量减回最初的水平。临时增加的股份已全部卖回，仍持有原数量的底仓。cash_change 为相对一直持有的现金增减。历史上 extra_wins 次往返有赚，其中 reversed_to_loss 次最终整轮反而亏钱。围绕如何避免临时操作的结果干扰对原始持仓的独立判断，设计一条可检验建议。只写未来怎么记录和检验，禁止描述过去走势、记账、成本、历史因果或未来盈亏。"""
    if "rounds" in f and "replayed" in f:
        return """账户层面的练习。已在全部至少三笔买入的完整周期中模拟只保留前两笔买入，并照原比例卖出。difference 是模拟减实际的总盈亏变化，actual_per_1k 和 capped_per_1k 是每千美元买入额的盈亏。spend_reduction_pct 是模拟投入减少比例。练习目标是区分更少的本金暴露和更好的买入时机。这类模拟只覆盖已清仓周期。下一次在出现第三笔买入时如何做影子记录，下次卖出后应比较什么。不要声称已模拟过其他方案。只写未来要做的检验。"""
    if "rounds" in f:
        return """基于已清仓的历史，对单次亏损和获利大小如何记录，设计一个将来可核实的复盘练习。"""
    return """分析所选成交。first_only、first_two 是只保留首笔或前两笔买入且每次卖出比例不变的模拟，first_change、two_change 是模拟盈亏减实际盈亏，正值表示模拟更好。只讨论存在的模拟。sale_realized 是这一笔，cycle_realized 是这一轮。state=open 表示仍有仓位，不能推断最终结果。lower 仅指曾低于首买价再次买入，peak_multiple 为股数倍数。peer 为开仓前已完成的同类周期。later_closed 仅为事后结果。聚焦能用记录核对的一项动作。"""


def transport(key: str, payload: bytes) -> bytes:
    connection = HTTPSConnection("api.deepseek.com", timeout=42)
    try:
        connection.request(
            "POST",
            "/chat/completions",
            body=payload,
            headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"},
        )
        response = connection.getresponse()
        if response.status != 200:
            reason = {
                401: "deepseek_key",
                403: "deepseek_denied",
                402: "deepseek_balance",
                429: "deepseek_busy",
            }.get(response.status, "deepseek_unavailable")
            raise Problem(503, reason)
        return response.read(65536)
    finally:
        connection.close()


CANDIDATE = "execution-review-5"
PRACTICE = """
给出用户照着就能做的纸面检验。解释要紧扣本题中两项可核实的事实或对照，区分观察和假设。
experiment 必须是可执行的一句，包含下次发生什么时记下哪两项、哪个时点如何比较同一指标、若观察到什么就推翻哪条解释。不要下交易指令。只使用对应场景的信息。
"""


def practice(data: Facts) -> str:
    if "cash_change" in data:
        return (
            PRACTICE
            + "本题要区分临时收支和未平仓的底仓，检验底仓理由是否独立。比较临时加仓前和减回原股数时的底仓理由及失效条件，同时记现金差。给出可推翻干扰假设的观察结果。"
        )
    if "replayed" in data:
        return (
            PRACTICE
            + "本题要区分本金规模与买入时机。第三笔前记浮盈亏及理由。清仓后同口径对照实际与只留前两笔时的每千美元盈亏，用每千美元的比较给出可推翻假设的方向。"
        )
    return PRACTICE


def prompt(data: Facts, lang: Lang, variant: str) -> str:
    if variant not in (VERSION, CANDIDATE):
        raise ValueError("Unknown prompt")
    return (
        SYSTEM
        + instruction(data)
        + (practice(data) if variant == CANDIDATE else "")
        + (
            "\nWrite entirely in natural simplified Chinese. Keep JSON keys and evidence keys unchanged."
            if lang == "zh"
            else "\nWrite entirely in English."
        )
    )


def interpret(key: str, facts: Facts, lang: Lang) -> Interpretation:
    return replay_frozen(key, outbound(facts), lang, VERSION)


def replay_frozen(key: str, data: Facts, lang: Lang, variant: str) -> Interpretation:
    if not key:
        raise Problem(409, "deepseek_missing")
    system = prompt(data, lang, variant)
    payload = json.dumps(
        {
            "model": MODEL,
            "thinking": {"type": "disabled"},
            "stream": False,
            "max_tokens": 1350,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": json.dumps(data, sort_keys=True)},
            ],
        }
    ).encode()
    try:
        raw = transport(key, payload)
    except Problem:
        raise
    except Exception:
        raise Problem(503, "deepseek_unavailable") from None
    try:
        pick = json.loads(raw)["choices"][0]
        if pick["finish_reason"] != "stop" or pick["message"].get("reasoning_content"):
            raise ValueError
        out = Interpretation.model_validate_json(pick["message"]["content"])
        if len(set(out.evidence)) != len(out.evidence) or not set(out.evidence) <= data.keys():
            raise ValueError
        lines = [out.verdict, out.explanation, out.challenge, out.experiment]
        if len(set(lines)) < 4 or any(
            bool(re.search(r"[\u4e00-\u9fff]", x)) != (lang == "zh") for x in lines
        ):
            raise ValueError
        prose = " ".join(lines)
        if "cash_change" in data and re.search(r"记账|平均成本|accounting|cost basis", prose, re.I):
            raise ValueError
        if (
            re.search(
                r"[\d$%？?]|https?://|<think|保证盈利|建议(买入|卖出|加仓|清仓)|\b(buy now|sell now|guaranteed profit)\b",
                prose,
                re.I,
            )
            or key in prose
        ):
            raise ValueError
        return out
    except (ValidationError, ValueError, TypeError, KeyError, IndexError, AttributeError):
        raise Problem(503, "deepseek_invalid") from None
