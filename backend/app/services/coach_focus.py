"""An explicitly requested, bilingual review of the account-wide closed-cycle comparisons."""

import json
import re
from datetime import date
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, Field, ValidationError

from app.domain.csv_import import digest
from app.errors import Problem
from app.schemas import Input
from app.services import deepseek
from app.services import review_history as rh
from app.services import review_reasoning as rr
from app.services.decision_memo import completion, unpack


class RequestFocus(Input):
    signature: str
    day: date | None = None
    consent: Literal[True]
    retry_paid: bool = False
    previous_attempt: str | None = None


class Lesson(BaseModel):
    decision: str = Field(min_length=8)
    evidence: str = Field(min_length=10)
    exception: str = Field(min_length=8)
    action: str = Field(min_length=10)


class CoachNote(BaseModel):
    topic: rh.Topic
    zh: Lesson
    en: Lesson


class CoachAnswer(BaseModel):
    signature: str
    attempt: str = ""
    sequence: int = 1
    report: CoachNote | None = None
    issue: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None


class CoachView(rh.Focus):
    configured: bool
    signature: str
    report: CoachAnswer | None
    preview_json: str
    eligible: bool


PROMPT = """你是个人交易教练。相邻买入可能是分批建仓。grouped_repeat_lower 是将同日短时间内价格接近的连续买入合看后，重新统计至少两次低价追加与恰好一次的结果。如两种分法改变了结论，须说明不稳定。paired 是同股票、时期和初始规模相近时的配对检查，不支持时不要推断策略优劣。观察本账户截至所选时点的所有完整交易，找一个最值得改变或保留的习惯。只使用输入中的分组统计，不能推断个股、动机、市场、手续费或风险承受能力。每轮从空仓到空仓。输入里的百分数已带符号，按原值阅读，不得再乘或除一百。不要自行换算或引入其他百分数。typical_pct 是每轮毛盈亏除以本轮买入总额的百分比中位数，费用未计，contrary_pct 是该组内符号与中位数相反的一个实例，空值表示没找到。分组会重叠，禁止相加。比较 matches 和 others，先用跨股票反复出现的行为解释交易者可能在哪个决策上犯错，再给出另一种合理解释及可推翻它的证据。明确这是待验证的假设。只有单个标的或个别案例时不能归纳全账户习惯。lower 为有低于上笔买价追加与其他有加仓的轮次，repeat_lower 为至少两次低价追加与仅一次，later_lower 为曾在开仓日后低价追加与低价追加均在开仓当天，quick 为不足15分钟与其他日内，reopen 为当天重新开仓与其余开仓，trim 为分批卖出与一次性卖出，overnight 为跨日与日内，add 为有无加仓。选一个两边都有样本的 topic。不要凭亏损总额下结论，不能暗示因果。样本少时说明不能支持哪些调整。给一个下次下单前就能执行的步骤，包括触发条件和动作。不能只说控制风险、列数字、提问、编止损价或直接下单。
返回一个 JSON 对象，顶层 topic、zh、en。topic 为选定的输入分组英文键。zh、en 是结论相同的两个对象，分别用自然中文和英文，每个对象只有四个字符串字段。decision 是最重要的判断，evidence 说明对照差异为什么重要，exception 讲反例及限制，action 写具体触发条件和行为。不要输出股票代码或其他内容。"""


def prepare(data: rh.Focus, scope: object, configured: bool) -> CoachView:
    usable = [g for g in data.groups if g.matches.count and g.others.count]
    payload = {
        "closed_rounds": data.closed_count if data.closed_count is not None else len(data.examples),
        "scope": "all prior completed rounds",
        "symbols": data.symbols,
        "overlap": True,
        **(
            {
                "grouped_repeat_lower": rr.groups(data.sensitivity.grouped.model_dump()),
                "rounds_reclassified": data.sensitivity.changed,
                "paired_repeat_lower": data.sensitivity.matched.model_dump(exclude_none=True),
                "paired_repeat_lower_grouped": data.sensitivity.grouped_matched.model_dump(
                    exclude_none=True
                ),
            }
            if data.sensitivity
            else {}
        ),
        "groups": [rr.groups(g.model_dump(mode="json")) for g in usable],
    }
    signature = digest([scope, deepseek.MODEL, PROMPT, payload])
    return CoachView(
        **data.model_dump(),
        signature=signature,
        preview_json=json.dumps(payload, ensure_ascii=False, indent=2),
        eligible=bool(usable),
        configured=configured,
        report=None,
    )


def analyze(view: CoachView, key: str) -> CoachAnswer:
    from app.services.decision_memo import ReplyProblem

    usage: dict[str, Any] = {}
    result = CoachAnswer(
        signature=view.signature,
        attempt=uuid4().hex,
        sequence=view.report.sequence + 1 if view.report else 1,
    )
    try:
        payload = json.loads(view.preview_json)
        raw = completion(key, PROMPT, payload)
        usage = json.loads(unpack(key, raw))
        result.input_tokens = usage.get("input")
        result.output_tokens = usage.get("output")
        note = CoachNote.model_validate_json(usage["content"])
        selected = next((g for g in payload["groups"] if g["topic"] == note.topic), None)
        if selected is None:
            raise ValueError
        supplied = rr.rates(selected)
        if note.topic == "repeat_lower":
            supplied.update(rr.rates(payload.get("grouped_repeat_lower", {})))
        for reading, chinese in [(note.zh, True), (note.en, False)]:
            parts = list(reading.model_dump().values())
            if (
                len(set(parts)) != 4
                or any(
                    bool(re.search("[一-鿿]", v)) != chinese
                    or re.search(
                        r"https?://|[<>]|保证盈利|稳赚|guaranteed profit|buy now|sell now", v, re.I
                    )
                    for v in parts
                )
                or any(
                    not rr.matches_rate(m[1], supplied)
                    for part in parts
                    for m in rr.PERCENT.finditer(part)
                )
                or reading.action.endswith(("?", "？"))
            ):
                raise ValueError
        result.report = note
    except (ValueError, TypeError, ValidationError, ReplyProblem):
        result.issue = "invalid"
    except Problem as ex:
        if ex.code != "deepseek_unavailable":
            raise
        result.issue = "uncertain"
    return result
