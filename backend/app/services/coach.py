"""Frozen, scoped review bundles for the local model. Arithmetic never comes from inference."""

import os
import re
from datetime import date, datetime, time
from time import perf_counter
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.csv_import import NY, digest
from app.errors import Problem
from app.models import Ledger, Portfolio
from app.models.memory import Evidence, Item, Job, Note
from app.models.valuation import ValuationInput
from app.schemas import coach as s
from app.services.habits import Study, study
from app.services.history import number, scope
from app.services.inference import MODEL, Data, complete
from app.services.memory import notes, order, own, packet
from app.services.valuation import dollars

VERSION = "coach-1"
SYSTEM = """你负责整理个人历史成交复盘。只输出 JSON。choose focus from the supplied candidates for review. 优先选择有足够样本、剔除极端亏损后仍为负、且与对照组差异大的可检查行为。lower=未清仓时再次买入且成交价低于本轮首买价。reentry=同一标的当天清仓后重开。intraday=纽约同日完成。short=持仓不足十五分钟。volume=开仓当天全账户成交至少十笔。cost=按成交单价为正但按报表金额不再盈利。tail=最大亏损样本。examples 每组是同一行为下结果最差和最好的两个样本。只围绕已选择的同一个行为提问。question 请第一人称询问我在第一个样本下单前预设过什么具体限制（如加仓总额上限），contrast 请第一人称比较两个样本执行时有什么可核对的差异，例如买入次数不同，哪次的持仓峰值超过了自己原先设想的范围？清仓后仓位归零，不询问清仓后持仓。若该组仅一个样本，请只问该样本。不可改问另一行为，不要问该行为是否发生过（已知发生过）。聚焦能用下单前笔记、成交记录核实的事实。两句都以中文问号结束。不要给出答案、数字、股票名称、投资建议、心理判断、原因推断或假定存在笔记。"""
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
    candidates = {k: v for k, v in PAIRS.items() if groups[k].n}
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
            for t in (options[0], options[-1])
        ]
    days = sorted(a.days, reverse=True)
    log(
        "cycles",
        start,
        {"through": day.isoformat(), "version": p.data_version},
        {
            "mode": a.mode,
            "groups": simple,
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


def infer(payload: Data) -> Data:
    inp = payload["model_input"]
    if digest([VERSION, MODEL, inp]) != payload["fingerprint"]:
        raise ValueError("snapshot_changed")
    raw, usage = complete(inp, s.Choice)
    choice = s.Choice.model_validate(raw)
    if choice.focus not in inp["candidates"] or choice.contrast == choice.question:
        raise ValueError("invalid_focus")
    for q in (choice.question, choice.contrast):
        if (
            not q.endswith(("?", "？"))
            or not re.search("[一-鿿]", q)
            or re.search(
                r"[0-9a-zA-Z$%<>]|应该|建议|必然|保证|一定会|推荐|立刻|因为|必赚|恐慌|贪婪|冲动|报复|抄底|追涨|导致|不如|最好",
                q,
            )
        ):
            raise ValueError("unsupported_question")
    return {"answer": choice.model_dump(), "tokens": usage.get("total_tokens")}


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
