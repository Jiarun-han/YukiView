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
VERSION = "execution-review-6"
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
add_loss_pct tail_add_loss_pct tail_n tail_with_adds rest_loss_pct clip_n clip_help clip_hurt retained_pct underwater_count
basis rounds wins losses loss_multiple break_even_pct decisive_win_pct flipped lower_three_plus
lower_three_losses lower_three_per_1k lower_two lower_two_per_1k shared_names worse_names
overlap_overnight lower_signal replayed improved hurt actual_per_1k capped_per_1k spend_reduction_pct
prior_lower_second same_size extra_wins reversed_to_loss scope side buys state peak_multiple lower peer_group peers peer_losses extra_pct risk_increase_pct per_1k
""".split()
)
DIRECTION = frozenset(
    """
tail_loss rest_net tail_adds tail_three clip_net clip_rest first_result added_result later_result pre_add_mark marked_cycle down_five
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


SYSTEM = """你是个人交易复盘分析师。只返回 JSON，字段固定。
{"verdict":"一句有判断的结论，指出哪种做法值得改变或保留","explanation":"解释亏损是如何产生或放大的。用证据区分两种可能的解释，说明哪一种更有支持","challenge":"给一条真实反例或代价，说明这条建议在什么情况下不适用","experiment":"下一次面临同类决定时，给能当场照做的处理办法。说清触发条件、怎么做、什么时候停止或改用另一种办法","evidence":["输入键名","输入键名"]}
分析和建议各两三句，全文约二百五十个汉字。直接对用户说话，不用行话。先解释过去，再提出具体的风险控制流程。禁止只复述盈亏，禁止用‘关注、检查、记录、事后比较、等待更多样本’替代具体建议，禁止要求用户手算已知结果。
你的建议只能涉及预算、风险复核、费用核算或敞口，严禁虚构天数、止损规则、买卖时机、禁买或退出指令。只有证据支持时才能指出哪种解释更可信。不得臆造动机、新闻、价格路径或未来结果，不给个股买卖指令、收益承诺、最优仓位或预测。历史模拟不证明因果。不得把落后的一组说成更好。具体阈值只可作历史试算，不能当作交易指令。
evidence 填二至四个不同的输入键，正文不写键名。正负号仅为方向，禁止编造金额和百分比。引用数量或百分比用输入的阿拉伯数字原值，不计算新数字，不带货币符号。"""


def instruction(f: Facts) -> str:
    if "tail_n" in f:
        return """组合诊断。rounds 为全部已清仓周期，tail_n 为事后选出的最亏几轮，tail_loss 为这几轮的合计盈亏，rest_net 是其余周期的合计盈亏。tail_with_adds 是其中有加仓的轮数。tail_adds 和 tail_three 分别表示其中第二笔起及第三笔起买入的盈亏贡献，按每次实际卖出比例分摊，二者重叠。tail_add_loss_pct 为这几轮净亏中追加买入的贡献百分比。rest_loss_pct 为剩余周期净亏占总体净亏百分比，负数表示剩余盈利。
clip 是另一项模拟，在首笔成交时固定该轮持仓成本上限为首笔的两倍。加仓超额只截掉超额部分，减仓释放额度，卖出比例不变。clip_n 为触及上限轮数，clip_help 为改善轮数，clip_hurt 为变差轮数，clip_net 为合计改善方向。retained_pct 是去掉改善最大一轮后还剩原改善的百分之几，负数表示反转。少数大亏主导时指出这是历史防极端损失的测试，不能包装成普遍赚钱规律。不要把两种事后选组当作相同的一组。
actual_per_1k 是原做法，capped_per_1k 是只留前两笔，两者与 clip 不同。不要推荐按次数一概禁止加仓。结合持仓成本上限的实际得失，给加仓前的预算和例外处理步骤。若没有加仓证据就聚焦盈亏不对称。引用至少一个相关样本数。若有 clip_n、clip_help、clip_hurt、retained_pct，请在 explanation 同一句中写明触及上限的总轮数、几轮改善、几轮变差与剔除最大一轮后保留的改善百分比，并解释其意义。不同分组的数量不能混用。提到金额上限时用“首笔的两倍”，说明这只是试算。若提供 retained_pct，必须说明去掉最有效一轮后能否保留结论。"""
    if "rounds" in f:
        return "按账户已清仓记录分析。只讨论实际有数据的行为，若证据不足明确边界，给下一笔可用的预算核对步骤。"
    if "cash_change" in f:
        return """刚减回初始股数，底仓仍开着。cash_change 是卖出收款减追加支出，和单笔账面盈亏是两把尺子。extra_wins 为历史上多出现金的相似轮次，其中 reversed_to_loss 次最终整轮亏损。marked_cycle 是剩余持仓按最后成交价估值的整轮盈亏方向，down_five 是价格再跌百分之五时的整轮方向，均未扣未来费用。说明什么风险仍在。给一个把底仓当作独立决定的处理流程，例如何时原计划需重估、怎样避免小额盈利变成继续承担风险的理由。不要声称已清仓。"""
    if "added_result" in f:
        return """已清仓。first_result 是首笔买入分摊到的最终盈亏，added_result 是所有追加部分的合计贡献，later_result 是第三笔起的子集，每次按相同卖出比例分摊。add_loss_pct 为本轮净亏中由追加部分贡献的百分比。若给出该比例，请在 explanation 的独立一句中明确“追加买入贡献了本轮净亏的”该比例，解释其含义。underwater_count 是追加时原持仓浮亏的次数，按当笔成交价和卖出后剩余成本算。clip_net 是将持仓成本封顶在首笔两倍后相对实际的改善方向。明确区分首次判断和后续放大，结合证据给出下一次加仓前用得上的处理步骤。不可用一次结果推断普遍规律。"""
    return """side 为当前成交方向，state=open 说明这一刻仍有仓位，closed 才是清仓。sale_realized 是这一笔，cycle_realized 是整轮累计已实现。price_only 为不扣费用的成交价结果，gap 包含收付差距和舍入。marked_cycle 是按这笔价估算的整轮损益，down_five 是从本笔价再跌百分之五的压力试算，不是预测。pre_add_mark 是最近一次追加前原持仓的浮动盈亏方向。later_closed 仅为事后结果。分析此笔改变了什么风险，根据实际场景给出可当场使用的决策条件。"""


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


CANDIDATE = "execution-review-7"
PRACTICE = "请先比较相反结果，再明确哪一条条件会让你的建议失效。"


def practice(data: Facts) -> str:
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
        allowed = {"1", "2", "3"} | {v for k, v in data.items() if k in SAFE}
        if "down_five" in data:
            allowed.add("5")
        if any(m not in allowed for m in re.findall(r"-?[0-9]+(?:\.[0-9]+)?", prose)):
            raise ValueError
        if "tail_n" in data and not re.search(r"[0-9]", out.explanation + out.challenge):
            raise ValueError
        if (
            re.search(r"记录.{0,30}(?:清仓后|卖出后|事后).{0,6}比较", out.experiment)
            and len(out.experiment) < 52
        ):
            raise ValueError
        if "cash_change" in data and re.search(r"记账|平均成本|accounting|cost basis", prose, re.I):
            raise ValueError
        if (
            re.search(
                r"[$？?]|https?://|<think|保证盈利|建议(买入|卖出|加仓|清仓)|\b(buy now|sell now|guaranteed profit)\b",
                prose,
                re.I,
            )
            or key in prose
        ):
            raise ValueError
        return out
    except (ValidationError, ValueError, TypeError, KeyError, IndexError, AttributeError):
        raise Problem(503, "deepseek_invalid") from None
