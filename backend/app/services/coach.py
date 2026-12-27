"""Frozen, scoped review bundles for the local model. Arithmetic never comes from inference."""

import os
import re
from datetime import date, datetime, time
from time import perf_counter
from typing import Any
from uuid import UUID

from pydantic import Field, create_model
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.csv_import import NY, digest
from app.errors import Problem
from app.models import Ledger, Portfolio
from app.models.memory import Evidence, Item, Job, Note
from app.models.valuation import ValuationInput
from app.schemas import coach as s
from app.services.habits import COMPARISONS, Study, study
from app.services.history import number, scope
from app.services.inference import MODEL, Data, complete
from app.services.memory import notes, order, own, packet
from app.services.valuation import dollars

VERSION = "coach-3"
SYSTEM = """你帮助交易者复查自己的历史执行记录，只输出 JSON。focus 选择 candidates 的一个键。优先比较同一情境中每千美元盈亏差距大的组，选择剔除极端亏损后仍然亏损且前后两段都亏损的行为。overnight_lower 表示持仓跨日且曾低于首买价再次买入，repeated_lower 表示至少有一次低于首买价的买入且买入总成交至少三笔，不一定多次低价买入，quick_day 表示同日短时间内清仓，loss_reentry 表示亏后同日重开同一标的。lower=低于首价再买，intraday=日内，reentry=同日重开，short=短持，volume=全天高频。
examples 是同组最低和最高的周期，可能一盈一亏或同号，也可能只有一轮。compare_by 选最值得回看且差异明显的一项。peak 为最高股数相对首笔的倍数，buys 为买入成交笔数，minutes 为持有分钟数。不要自行描述案例。question 只提一个用“我在”开头的中文问题，问首笔下单前是否记录过明确的执行边界，例如加仓的仓位上限。问题不用数字、英文、股票名或盈亏描述，不假定存在原计划、策略或多次低价买入，不虚构规则、不假定有笔记，不猜测动机或因果，不建议买卖。check 选一个最需要核实的替代解释：same_symbol 检查标的差异，time_split 检查前后两段，without_worst 检查极端个股影响，cost 检查收付差额。"""
PAIRS = {
    "lower": "not_lower",
    "reentry": "first",
    "intraday": "overnight",
    "short": "longer",
    "volume": "quiet",
    "cost": "all",
    "tail": "all",
}


def boundary(day: date, now: datetime) -> datetime:
    if day > now.astimezone(NY).date() or day.year < 1970:
        raise Problem(422, "invalid_review_date")
    return min(now, datetime.combine(day, time.max, NY))


def signals(db: Session, lgr: Ledger, cut: datetime) -> list[s.Event]:
    ids = scope(lgr)
    rows = db.scalars(
        select(Evidence)
        .filter_by(**ids)
        .where(Evidence.ingested_at <= cut, Evidence.published_at <= cut)
        .order_by(Evidence.ingested_at.desc(), Evidence.version.desc(), Evidence.id)
    )
    events = []
    seen: set[tuple[str, str]] = set()
    for e in rows:
        key = (e.symbol, e.evidence_key)
        if key in seen:
            continue
        seen.add(key)
        events.append(
            s.Event(
                id=e.id,
                symbol=e.symbol,
                kind=e.kind,
                source=e.source_ref,
                label=e.label,
                body=e.body[:300],
                published=e.published_at.astimezone(NY).date().isoformat()
                if e.precision == "day"
                else e.published_at.isoformat(),
                observed=e.ingested_at,
                version=e.version,
                precision=e.precision,
            )
        )
        if len(events) >= 24:
            break
    prices = db.scalars(
        select(ValuationInput)
        .filter_by(**ids, kind="quote")
        .where(ValuationInput.created_at <= cut, ValuationInput.as_of <= cut.astimezone(NY).date())
        .order_by(
            ValuationInput.as_of.desc(), ValuationInput.revision.desc(), ValuationInput.symbol
        )
    )
    last: dict[str, ValuationInput] = {}
    matched = set()
    for m in prices:
        if m.symbol in matched:
            continue
        if m.symbol not in last:
            last[m.symbol] = m
            continue
        prev = last[m.symbol]
        if m.as_of == prev.as_of:
            continue
        matched.add(m.symbol)
        events.append(
            s.Event(
                id=prev.id,
                symbol=m.symbol,
                kind="price",
                source=prev.source,
                label=f"报价变化 {((prev.price / m.price - 1) * 100):+.2f}%",
                body=f"{m.as_of} · ${number(m.price)} → {prev.as_of} · ${number(prev.price)}",
                published=prev.as_of.isoformat(),
                observed=prev.created_at,
                version=prev.revision,
                precision="day",
            )
        )
    return sorted(events, key=lambda e: e.observed, reverse=True)[:24]


def active_notes(db: Session, lgr: Ledger, cut: datetime) -> list[str]:
    rows = db.scalars(
        select(Note)
        .filter_by(**scope(lgr), kind="thesis")
        .where(Note.recorded_at <= cut)
        .order_by(Note.recorded_at.desc(), Note.version.desc(), Note.id)
    )
    seen = set()
    result = []
    for n in rows:
        if n.note_key in seen:
            continue
        seen.add(n.note_key)
        if not n.closed_at:
            result.append(n.symbol + " · " + (n.condition or n.body)[:160])
        if len(result) >= 10:
            break
    return result


def public(j: Job) -> s.Coaching:
    x = j.payload
    a = x.get("answer", {})
    return s.Coaching(
        calls=[s.ToolCall.model_validate(c) for c in x["trace"]],
        id=j.id,
        status=j.status,
        error=j.error_code,
        created_at=j.created_at,
        model=x["model"],
        focus=a.get("focus", ""),
        question=a.get("question", ""),
        contrast=a.get("contrast", ""),
        check=a.get("check", ""),
        elapsed_ms=x.get("elapsed_ms", 0),
        tokens=x.get("tokens"),
        fingerprint=x["fingerprint"],
        replay=bool(x.get("parent")),
    )


def report(
    db: Session, p: Portfolio, lgr: Ledger, day: date, now: datetime, local: bool
) -> tuple[s.Brief, Study, Data]:
    cut = boundary(day, now)
    traces = []

    def log(name: str, started: float, arguments: Data, result: Any) -> None:
        traces.append(
            dict(
                name=name,
                version=VERSION,
                ms=round(1000 * (perf_counter() - started), 2),
                arguments=arguments,
                result=result,
            )
        )

    start = perf_counter()
    a = study(db, p, lgr, cut)
    groups = {v.key: v for v in a.stats}
    # Outcome-defined tags such as the largest losses cannot predict a habit.
    candidates = {x.key: x.peer for x in a.patterns if x.signal == "recurring"}
    if not candidates:
        candidates = {k: v for k, v in COMPARISONS.items() if min(groups[k].n, groups[v].n) >= 15}
    if not candidates:
        candidates = {k: v for k, v in PAIRS.items() if k not in ("tail", "cost") and groups[k].n}
    simple = {
        g.key: dict(
            n=g.n, net=g.net, per_thousand=g.normalized, without_worst_three=g.trimmed, wins=g.wins
        )
        for g in a.stats
        if g.key in candidates
        or g.key in candidates.values()
        or g.key.startswith(("overnight_", "intraday_"))
    }
    examples = {}
    for k in candidates:
        options = [r for r in a.trips if k in r.tags]
        examples[k] = [
            dict(
                symbol=t.symbol,
                buys=t.buys,
                peak_shares_over_initial=t.peak_multiple,
                legs=t.legs,
                result=t.net,
                spent=t.spent,
                minutes=t.minutes,
                day=t.entry.astimezone(NY).date().isoformat(),
            )
            for t in (options if len(options) == 1 else [options[0], options[-1]])
        ]
    days = sorted(a.days, reverse=True)
    log(
        "cycles",
        start,
        {"through": day.isoformat(), "version": p.data_version},
        {
            "mode": a.mode,
            "groups": simple,
            "recurrence": [x.model_dump() for x in a.patterns],
            "examples": examples,
            "flips": groups["all"].flipped,
            "trades_today": a.days[day],
            "latest": str(days[0]) if days else None,
        },
    )
    start = perf_counter()
    log(
        "position",
        start,
        {"through": day.isoformat()},
        {"shares": a.positions, "open_realized": dollars(a.partial)},
    )
    start = perf_counter()
    events = signals(db, lgr, cut)
    log(
        "evidence",
        start,
        {"through": day.isoformat()},
        [dict(symbol=e.symbol, kind=e.kind, date=e.published, id=str(e.id)) for e in events],
    )
    start = perf_counter()
    active = active_notes(db, lgr, cut)
    log(
        "theses",
        start,
        {"through": day.isoformat()},
        {"count": len(active), "digest": digest(active)},
    )
    inp = dict(
        system=SYSTEM,
        candidates=candidates,
        tools=[{k: v for k, v in x.items() if k != "ms"} for x in traces],
    )
    fp = digest([VERSION, MODEL, inp])
    jobs = db.scalars(
        select(Job)
        .filter_by(**scope(lgr), kind="coach")
        .where(Job.payload["fingerprint"].astext == fp)
        .order_by(Job.created_at.desc(), Job.id.desc())
        .limit(12)
    )
    brief = s.Brief(
        day=day,
        latest=days[0] if days else None,
        days=days,
        mode=a.mode,
        total_fills=sum(a.days.values()),
        excluded=a.excluded,
        missing=a.missing,
        realized=dollars(a.realized),
        partial=dollars(a.partial),
        open_fills=a.open_fills,
        daily_fills=a.days[day],
        daily_realized=dollars(a.daily_realized),
        symbols=a.symbols,
        groups=a.stats,
        trips=a.trips,
        patterns=a.patterns,
        events=events,
        open_symbols=sorted(a.positions),
        notes=active,
        fingerprint=fp,
        local_enabled=local,
        sec_enabled="@" in os.getenv("SEC_USER_AGENT", ""),
        runs=[public(j) for j in jobs],
        tools=[x["name"] for x in traces],
        version=p.data_version,
    )
    return (
        brief,
        a,
        dict(
            model_input=inp,
            trace=traces,
            cut=cut.isoformat(),
            fingerprint=fp,
            model=MODEL,
            version=VERSION,
        ),
    )


def launch(db: Session, p: Portfolio, lgr: Ledger, body: s.LaunchBrief, now: datetime) -> Job:
    brief, a, bundle = report(db, p, lgr, body.day, now, True)
    if body.fingerprint != brief.fingerprint:
        raise Problem(409, "brief_changed")
    if not a.trips:
        raise Problem(409, "no_closed_cycles")
    if body.replay_id:
        prior = own(db, lgr, Job, body.replay_id)
        if prior.kind != "coach" or prior.payload["fingerprint"] != brief.fingerprint:
            raise Problem(409, "brief_changed")
        bundle = {
            k: prior.payload[k]
            for k in ("model_input", "trace", "cut", "fingerprint", "model", "version")
        }
        bundle["parent"] = str(prior.id)
    for run in brief.runs:
        if run.status in ("running", "queued") or (
            not body.replay_id and run.status == "succeeded"
        ):
            return own(db, lgr, Job, run.id)
    key = brief.fingerprint + ":" + str(body.replay_id or "first")
    prev = db.scalar(select(Job).filter_by(**scope(lgr), kind="coach", dedup_key=key))
    if prev:
        return prev
    j = Job(
        **scope(lgr), kind="coach", payload=bundle, created_at=now, available_at=now, dedup_key=key
    )
    db.add(j)
    db.flush()
    return j


def contrast_examples(choice: s.Choice, inp: Data) -> str:
    """Only show facts copied from the frozen cycles, even if both have the same sign."""
    rows = inp["tools"][0]["result"]["examples"][choice.focus]
    metric, unit, follow_up = {
        "peak": ("peak_shares_over_initial", "倍", "持仓股数最高是首笔的多少倍？"),
        "buys": ("buys", "笔", "买入成交有几笔？"),
        "minutes": ("minutes", "分钟", "从建仓到清仓用了多久？"),
    }[choice.compare_by]
    values = "，".join(f"{r['symbol']}（{r['day']}）{r[metric]} {unit}" for r in rows)
    return f"{follow_up}{values}。"


def infer(payload: Data) -> Data:
    inp = payload["model_input"]
    if digest([VERSION, MODEL, inp]) != payload["fingerprint"]:
        raise ValueError("snapshot_changed")
    # Constrain the local decoder to eligible cohorts. The ledger, never the
    # language model, supplies every numerical claim shown next to the questions.
    schema = create_model(
        "GuidedChoice",
        __base__=s.Choice,
        focus=(str, Field(json_schema_extra={"enum": list(inp["candidates"])})),
        question=(str, Field(pattern=r"^我在[一-龥，、]{8,68}？$")),
        check=(
            str,
            Field(
                json_schema_extra={"enum": ["same_symbol", "time_split", "without_worst", "cost"]}
            ),
        ),
    )
    raw, usage = complete(inp, schema)
    choice = s.Choice.model_validate(raw)
    if choice.focus not in inp["candidates"]:
        raise ValueError("invalid_focus")
    q = choice.question
    if not re.fullmatch(r"我在[一-龥，、]{8,68}？", q) or re.search(
        r"应该|建议|必然|保证|一定会|推荐|立刻|因为|必赚|恐慌|贪婪|冲动|报复|抄底|追涨|导致|不如|最好|必须|止损卖出|稳赚|肯定|减仓吧|亏|盈利|赚钱|获利|两轮|两次|两个周期",
        q,
    ):
        raise ValueError("unsupported_question")
    answer = {**choice.model_dump(), "contrast": contrast_examples(choice, inp)}
    return {"answer": answer, "tokens": usage.get("total_tokens")}


def detail(
    db: Session, p: Portfolio, lgr: Ledger, day: date, now: datetime, trip_id: UUID
) -> s.ReviewCycle:
    cut = boundary(day, now)
    a = study(db, p, lgr, cut)
    t = next((x for x in a.trips if x.id == trip_id), None)
    if not t:
        raise Problem(404, "not_found")
    fills = a.fills[t.id]
    chosen = next(x for x in fills if x.id == t.focus)
    d, r = order(db, lgr, chosen.decision)
    pack = packet(db, lgr, d, r, "then", cut)
    # A public document added later cannot be described as available in this workspace then.
    docs = [e.label + (" · 后补录" if e.late else " · 当时已入库") for e in pack.public_evidence]
    records = [n.body for n in pack.user_records]
    records.extend(
        "事后记录 · " + n.body
        for n in notes(db, lgr, t.symbol, now)
        if n.decision_id == d.id and n.kind == "recollection"
    )
    item = db.scalar(select(Item).filter_by(**scope(lgr), rule="habit", source_id=d.id))
    return s.ReviewCycle(
        trip=t,
        fills=fills,
        status=item.status if item else None,
        task_id=item.id if item else None,
        notes=records,
        evidence=docs,
    )
