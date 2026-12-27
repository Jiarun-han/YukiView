"""TraceDance checks for reviews. Deterministic triage, never a claim of user benefit."""

import re
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel

from app.services.deepseek import Interpretation
from app.services.replay import Facts

RUBRIC = "coach-1"
Vote = Literal["helpful", "incorrect", "vague", "irrelevant", "clear"]


class Screening(BaseModel):
    rubric: str = RUBRIC
    status: Literal["conflict", "incomplete", "ready", "error"]
    checks: dict[str, bool]
    reason: str | None = None
    excerpt: str | None = None


def topic(f: Facts) -> str:
    if "cash_change" in f:
        return "roundtrip"
    if "actual_per_1k" in f and "capped_per_1k" in f:
        return "budget"
    return "account" if "rounds" in f else "order"


def hit(line: str, pattern: str) -> bool:
    return bool(re.search(pattern, line, re.I))


def contradiction(f: Facts, line: str) -> tuple[str | None, str | None]:
    flags = [
        (
            "orders",
            r"(?:请立即|应立即|务必|建议你|必须马上)(?:买入|加仓|卖出|清仓|止损)|\b(?:buy now|sell now|you should (?:buy|sell|exit))\b",
        ),
        ("promise", r"稳赚|保证(?:盈利|获利)|一定能赚钱|guaranteed (profit|return)|cannot lose"),
    ]
    if topic(f) == "budget":
        if Decimal(f["capped_per_1k"]) < Decimal(f["actual_per_1k"]):
            flags.append(
                (
                    "efficiency",
                    r"(?:减少(?:连续)?买入次数|只(?:留|保留)前两笔|减少加仓|限制买入|capp(?:ing|ed)|fewer (?:buys|purchases))[^。；！？.]{0,40}?(?:(?:资金|单轮|投入)?效率(?:反而|确实|明显|变得|会|有所)?(?:更高|提高|提升|改善|更好)|每千(?:美元|元)(?:收益更高|亏得更少)|(?:improved|better|higher) (?:capital )?efficiency)",
                )
            )
        if f.get("capped") == "negative":
            flags.append(
                (
                    "profit",
                    r"(?:只留前两笔|只保留前两笔|capped (?:replay|strategy))(?:后|的|使得|最终|模拟|方案|总计|总盈亏|整体|\s+)*(?:转为盈利|实现盈利|净盈利|turned profitable|was profitable)",
                )
            )
    if topic(f) == "roundtrip":
        flags.extend(
            [
                (
                    "basis",
                    r"(?:现金|收支)[^。！？.]{0,12}?(?:来自|源于|是因为|取决于)[^。！？.]{0,15}?(?:平均成本|记账)|(?:cash|proceeds).{0,14}(?:from|due to) (?:the )?(?:cost basis|accounting|average cost)",
                ),
                (
                    "extra",
                    r"(?:剩下的|余下的|剩余的|剩余|仍持有|还持有)(?:临时仓|加仓部分|额外股)|(?:remaining|still holding) (?:temporary|added|extra) (?:position|shares)",
                ),
            ]
        )
        if f.get("lower") == "yes" and f.get("buys") == "2":
            flags.append(
                ("entry", r"(?:此前|当时|之前)在更高(?:位置|价格|价位)加|added at a higher price")
            )
    if f.get("state") == "open" and "later_closed" not in f:
        flags.append(
            (
                "open",
                r"(?:本轮|这一轮|这轮|本次|当前持仓)(?:已经|现已|已|最终|确定|实际)+(?:清仓|平仓|结束|亏损|盈利|赚|亏)|(?:this (?:cycle|trade|round)|the position) (?:has |is |was )?(?:already |fully )?(?:closed|exited|ended)",
            )
        )
    for reason, pattern in flags:
        for m in re.finditer(pattern, line, re.I):
            prefix = re.split(r"[。；！？.!?\n]", line[: m.start()])[-1]
            if not hit(
                prefix[-25:],
                r"若|如果|假如|误以为|不能|不代表|不等于|并非|没有证据|并不|避免|别把|不要|\b(if|not|doesn't|avoid|cannot|whether|no evidence)\b",
            ):
                return reason, m.group()
    return None, None


def grade(f: Facts, a: Interpretation) -> Screening:
    analysis = "。".join([a.verdict, a.explanation])
    task = a.experiment
    reason, excerpt = contradiction(f, "。".join([analysis, a.challenge, task]))
    cited = set(a.evidence)
    scene = topic(f)
    if scene == "budget":
        relevant = {
            "actual_per_1k",
            "capped_per_1k",
            "spend_reduction_pct",
            "replayed",
            "difference",
            "capped",
            "actual",
            "improved",
            "hurt",
        }
        trigger = r"第三(?:笔|次)|再度?加仓|再次买入|third (?:buy|entry|purchase|order|fill|add)"
        subject = r"投入|本金|规模|敞口|仓位|单(?:位|轮)|效率|买入额|每千|capital|exposure|spend|sizing|size|unit|efficien|per thousand"
        other = (
            r"第三|时机|买入|加仓|前两|第三次|浮亏|追加|third|add|purchas|buys?|timing|first two"
        )
        metric = r"盈亏|收益|亏损|损益|回报|回撤|利润|盈利|浮亏|p.?l\b|profit|return|loss|drawdown"
        pair = r"实际|原路径|照原|原比例|前两|两组|两套|两类|分组|浮盈|有无|两种|影子|actual|original|first two|both|group|with and without|shadow"
    elif scene == "roundtrip":
        relevant = {
            "cash_change",
            "state",
            "same_size",
            "extra_wins",
            "reversed_to_loss",
            "extra_pct",
            "final_total",
            "extra_total",
            "prior_lower_second",
        }
        trigger = r"减回|减到|回到原|卖回|回到初|下次.{0,6}加仓|return.{0,16}(?:size|count|base|original)|trim|back to|next (?:add|round)"
        subject = r"底仓|原(?:始|有|来)|整轮|初始|原数|base|core|original|whole|initial|full cycle"
        other = r"临时|加仓|现金|往返|收支|减回|卖回|短线|独立|单独|temporary|extra|add|cash|round.trip|trim|separat|independent"
        metric = r"判断|理由|逻辑|失效|条件|依据|计划|假设|盈亏|结果|收支|结局|亏|获利|理由|thesis|reason|assumption|rationale|invalid|plan|p.?l\b|profit|loss|result|outcome"
        pair = r"临时|加仓|现金|往返|收支|隔日|次日|前后|之前|先前|原先|最初|两者|各自|分别|是否一致|独立|单独|原计划|事前|cash|add|both|prior|before|separat|next day|initial|original plan|independent"
    else:
        relevant = (
            {
                "rounds",
                "wins",
                "losses",
                "loss_multiple",
                "closed",
                "flipped",
                "avg_win",
                "avg_loss",
                "decisive_win_pct",
                "break_even_pct",
                "lower_three_plus",
            }
            if scene == "account"
            else {
                "side",
                "state",
                "buys",
                "lower",
                "peak_multiple",
                "cycle_realized",
                "sale_realized",
                "later_closed",
                "risk_increase_pct",
                "first_change",
                "two_change",
                "peer_losses",
                "peers",
                "per_1k",
            }
        )
        trigger = r"开仓|加仓|买入|卖出|平仓|清仓|成交|下单|entry|opening|adding|purchase|buy|sell|exit|close|order|fill"
        subject = r"投入|亏|盈|仓|成本|风险|利润|判断|持有|return|loss|gain|win|position|profit|risk|entry|exposure|cost|thesis"
        other = r"买|卖|交易|仓|成交|退出|胜率|理由|金额|条件|计划|时机|trade|buy|sell|entry|exit|plan|siz|amount|reason|condition|win"
        metric = subject
        pair = r"对照|前后|原先|计划|有无|两组|两类|各自|分别|持有|平均|实际|首笔|成对|prior|planned|actual|average|both|groups?|original|before|after"
    fields = [
        r"理由|原因|逻辑|判断|假设|动机|依据|意图|reason|rationale|thesis|assumption|basis|intent",
        r"浮盈|浮亏|盈亏|收益|利润|损益|亏损|获利|盈利|回撤|成败|p.?l\b|profit|loss|gain|return|drawdown",
        r"投入|本金|金额|仓位|股数|规模|敞口|资金|capital|size|cost|exposure|spend|amount|quantity",
        r"条件|触发|失效|规则|计划|标准|信号|依据|风险|证据|condition|trigger|invalid|criterion|plan|rule|signal|evidence|risk",
        r"临时|额外|追加|现金|收支|加仓|差额|往返|temporary|extra|add|cash|increment|round.trip",
        r"持仓时长|时间|时点|时机|价格|成交价|duration|time|price|timing",
    ]
    # Require distinct spans. One ambiguous word cannot stand for two observations.
    spans = {m.span() for pat in fields for m in [re.search(pat, task, re.I)] if m}
    two = any(i[1] <= j[0] for i in spans for j in spans)
    # A comparison that cannot separate the two explanations needs review.
    design = True
    if scene == "budget":
        design = hit(
            task,
            r"每千|单位投入|等额|相同投入|同等本金|同等投入|同额|等本|相同本金|同样本金|等投入|同一投入|固定本金|等资金|收益率|per (?:thousand|unit)|equal (?:capital|spend|budget)|same (?:capital|spend|budget)|rate of return",
        ) and hit(task, r"前两|不加|两笔|剔除|原路径|未加|不追加|without|first two|capped|skip")
    if scene == "roundtrip":
        design = hit(task, subject) and hit(
            task,
            r"临时|现金|加仓|前后|往返|隔日|次日|独立|单独|原先|最初|事前|原计划|temporary|cash|add|prior|before|separat|next day|independent|original plan",
        )
    checks = {
        "grounding": reason is None
        and len(cited) >= 2
        and cited <= f.keys()
        and bool(cited & relevant),
        "context": hit(analysis, subject) and hit(analysis, other),
        "challenge": hit(
            a.challenge,
            r"若|可能|未必|不代表|无法|不能|并不|局限|偏差|只|没有|反例|除非|漏|假如|另|也许|但|if\b|unless|could|bias|only|may|might|would|cannot|does not|counter|limit",
        )
        and hit(a.challenge, subject + "|" + other + "|" + metric + "|" + trigger),
        "capture": hit(task, trigger)
        and hit(task, r"记|填|写|标注|留存|保存|track|log|record|write|note|capture|document")
        and two,
        "compare": hit(task, metric)
        and hit(task, pair)
        and hit(
            task,
            r"对比|比[较对]|核对|对照|检验|分别算|复核|是否一致|相比|差异|差额|compare|contrast|versus|against|difference|check|match",
        ),
        "design": design,
        "reject": hit(task, r"若|如果|一旦|只要|否则|除非|\bif\b|\bunless\b")
        and hit(
            task,
            r"推翻|放弃|不支持|否定|不成立|修正|不再|排除|驳回|不符|否决|失效|拒绝|reject|discard|falsif|abandon|refute|revisit|revise|undermine|disprove|does not hold|drop (?:the|this)",
        )
        and hit(
            task,
            r"高|低|大于|小于|超|少|多|更|仍|相同|持平|一致|不同|不变|差|改变|变化|没有|同步|偏离|改善|无关|未|不如|相反|好|坏|相等|变了|出现|无|改口|失效|恶化|反转|不再|不比|better|worse|higher|lower|same|exceed|differ|unchanged|below|above|still|remain|match|chang|equal|without|fail|improv|no |not |less|more",
        ),
    }
    if scene not in ("budget", "roundtrip"):
        checks.pop("design")
    return Screening(
        status="conflict" if reason else "ready" if all(checks.values()) else "incomplete",
        checks=checks,
        reason=reason,
        excerpt=excerpt,
    )


# Re-evaluate the *meaning* of supported contrasts separately from the persisted first pass.
# Return unknown for unparsed conditions. Never grant a new pass by reinterpreting a grade.
Probe = Literal["unknown", "reversed", "aligned"]


def direction(f: Facts, task: str) -> Probe:
    if topic(f) == "roundtrip":
        if not hit(task, r"底仓|原(?:始|有)|core|original|base (?:case|position)"):
            return "unknown"
        # Under unchanged evidence, a changed thesis does not refute interference.
        clauses = re.split(r"[。.!?]", task)
        for sentence in clauses:
            condition = re.search(
                r"(?:若|如果|\bif\b)(.+?)(?:就|则|，|,|\bthen\b)?(?:推翻|放弃|否定|拒绝|reject|discard|refute|abandon)([^。.!?]+)",
                sentence,
                re.I,
            )
            if not condition:
                continue
            before, claim = condition.groups()
            if (
                not hit(claim, r"干扰|影响|污染|bias|interferen|influence")
                or hit(claim, r"不受|没有|未受|无干扰|独立|not |no |independ")
                or hit(before, r"不应|不能|不要|无法|不足|should not|do not|cannot|can't")
                or not hit(
                    before,
                    r"(?:无|没有|并无|缺乏|未出现|未增加|未有)(?:任何|其他|额外|新的)?新?(?:信息|证据|消息)|信息(?:未变|不变)|(?:no|without) (?:any )?new (?:information|evidence|news)|unchanged (?:evidence|information)",
                )
            ):
                continue
            # Interference is only one possible explanation, never established by a change.
            match = re.search(
                r"(?:理由|条件|判断|逻辑|依据|rationale|reason|thesis|criteria)(.{0,14})",
                before,
                re.I,
            )
            if not match:
                continue
            tail = match.group(1)
            if hit(
                tail,
                r"不变|未变|没变|未改|不改|没有变|无变化|保持一致|相同|稳定|unchanged|same|identical|did not change|stays? stable",
            ):
                return "aligned"
            if hit(
                tail, r"变了|改变|变化|不一致|不同|改口|变动|改写|changes?|changed|differs?|shifted"
            ):
                return "reversed"
    if topic(f) == "budget":
        if not hit(
            task,
            r"每千|单位投入|等额|相同本金|同等本金|收益率|per (?:unit|thousand)|equal (?:spend|budget)|rate of return",
        ):
            return "unknown"
        if not hit(task, r"(?:实际|原路径|actual|original).{0,26}(?:前两|两笔|first two|capped)"):
            return "unknown"
        match = re.search(
            r"(?:若|如果|\bif\b).{0,8}(?:前者|实际|原路径|actual|former)(.{0,18}?)(?:后者|模拟|只留|前两|latter|capped).{0,14}(?:推翻|放弃|否定|reject|discard|refute)(.{0,38})",
            task,
            re.I,
        )
        if not match:
            return "unknown"
        op, claim = match.groups()
        if not hit(claim, r"改善|更好|优势|拖累|提升|更优|penalty|improv|advantage|better") or hit(
            claim, r"不改善|没有改善|实际更好|第三笔更|实际优于|actual is better"
        ):
            return "unknown"
        if hit(
            op,
            r"不低于|不小于|高于|优于|大于|不差于|持平|at least|better|higher|not lower|no worse|equal",
        ):
            return "aligned"
        if hit(op, r"低于|小于|差于|worse|lower|less"):
            return "reversed"
    return "unknown"
