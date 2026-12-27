"""Portfolio-scoped review and replay of frozen evaluation inputs."""

from collections import defaultdict
from datetime import datetime
from uuid import UUID

from fastapi import Request
from sqlalchemy import func, select

from app.domain.csv_import import digest
from app.errors import Problem
from app.models.agent import Feedback, Run, Tool
from app.models.bench import Candidate, Judgement, Result, Suite
from app.models.memory import Job
from app.models.positions import Decision
from app.schemas import Response
from app.schemas import evaluations as s
from app.services.assistant import PROMPT_C_REMOVE
from app.services.benchmark import ABC, approve, checked_cases, scan, variants_for
from app.services.history import scope
from app.services.inference import MODEL, Data
from app.services.memory import own
from app.services.regression import enqueue, key_for, round_info
from app.services.transactions import respond, write

from .review import access
from .routes import Db, Key
from .routes import router as router

ROOT = "/{portfolio_id}/evaluations"


def fields(raw: Data | None) -> dict[str, str]:
    allowed = {
        "balance",
        "document_id",
        "motive_id",
        "note_id",
        "question",
        "conclusion",
        "citation",
        "value",
        "reason",
        "action",
    }
    return {k: v for k, v in (raw or {}).items() if k in allowed and isinstance(v, str)}


@router.get(ROOT, operation_id="R33")
def dashboard(req: Request, db: Db, portfolio_id: UUID) -> Response[s.Dashboard]:
    p, ledger = access(req, db, portfolio_id)
    ids = scope(ledger)
    suites = list(db.scalars(select(Suite).filter_by(**ids).order_by(Suite.frozen_at.desc())))
    by_name = {suite.name: suite.id for suite in suites}
    tickets = []
    origins = {}
    rows = db.execute(
        select(Candidate, Run, Decision)
        .join(Run, Candidate.run_id == Run.id)
        .join(Decision, Run.decision_id == Decision.id)
        .where(
            Candidate.portfolio_id == p.id,
            Candidate.ledger_id == ledger.id,
            Run.ledger_id == ledger.id,
            Decision.ledger_id == ledger.id,
        )
        .order_by((Candidate.status == "pending").desc(), Candidate.created_at.desc())
    )
    for c, r, d in rows:
        sid = by_name.get("trace-" + str(c.id))
        if sid:
            origins[sid] = c.id
        events = r.input_snapshot.get("model_input", {}).get("tools", [])
        trade: Data = next(
            (
                e["result"]["trade"]
                for e in events
                if e.get("name") == "position" and "trade" in e.get("result", {})
            ),
            {},
        )
        tickets.append(
            s.Ticket(
                trade_at=trade.get("first_at") or d.trade_date.isoformat(),
                view=r.view,
                side=d.side,
                input_hash=r.input_snapshot.get("hash", ""),
                id=c.id,
                run_id=r.id,
                status=c.status,
                symbol=d.symbol,
                order=d.order_id or d.trade_date.isoformat(),
                decision_id=d.id,
                behavior=c.behavior,
                source=r.input_snapshot["source"],
                created_at=c.created_at,
                suite_id=sid,
                via="feedback" if c.feedback_id else "validator",
            )
        )
    history: dict[UUID, set[str]] = defaultdict(set)
    active = set()
    for suite_id, config, n in db.execute(
        select(Result.suite_id, Result.config_key, Result.repetition).filter_by(**ids).distinct()
    ):
        history[suite_id].add(key_for(config, n))
    for job in db.scalars(select(Job).filter_by(**ids, kind="regression")):
        suite_id = UUID(job.payload["suite"])
        history[suite_id].add(job.payload["key"])
        if job.status in ("queued", "running"):
            active.add(suite_id)
    collections = [
        s.Collection(
            id=x.id,
            name=x.name,
            size=len(x.manifest["cases"]),
            frozen_at=x.frozen_at,
            candidate_id=origins.get(x.id),
            active=x.id in active,
            rounds=len(history[x.id]),
        )
        for x in suites
    ]
    count = db.scalar(select(func.count()).select_from(Run).filter_by(**ids)) or 0
    return respond(
        req,
        s.Dashboard(
            tickets=tickets,
            suites=collections,
            local_enabled=req.app.state.settings.ai_mode == "local",
            model=MODEL,
            runs=count,
        ),
        p,
    )


@router.get(ROOT + "/candidates/{cid}", operation_id="R34")
def incident(req: Request, db: Db, portfolio_id: UUID, cid: UUID) -> Response[s.Incident]:
    p, ledger = access(req, db, portfolio_id)
    c = own(db, ledger, Candidate, cid)
    r = own(db, ledger, Run, c.run_id)
    ids = dict(**scope(ledger), run_id=r.id)
    events = [
        s.TraceEvent(
            seq=t.seq,
            name=t.tool_name,
            arguments=t.arguments,
            result=t.result,
            version=t.tool_version,
        )
        for t in db.scalars(select(Tool).filter_by(**ids).order_by(Tool.seq))
    ]
    comments = [
        s.Comment(category=f.category, comment=f.comment, at=f.created_at)
        for f in db.scalars(select(Feedback).filter_by(**ids).order_by(Feedback.created_at))
    ]
    inp = r.input_snapshot["model_input"]
    tools = [e.model_dump(include={"name", "arguments", "result"}) for e in events]
    intact = (
        [e.seq for e in events] == list(range(1, c.cut_seq + 1))
        and tools == inp["tools"]
        and digest(inp) == r.input_snapshot["hash"]
    )
    return respond(
        req,
        s.Incident(
            run_id=r.id,
            created_at=r.created_at,
            model=r.model_version,
            view=r.view,
            mode=r.mode,
            quality=r.quality_status,
            data_version=r.data_version,
            decision_version=r.decision_version,
            reason=c.reason,
            reviewed_at=c.reviewed_at,
            error=r.error_code,
            task=inp["task"],
            cut_seq=c.cut_seq,
            events=events,
            answer=fields(r.raw_response),
            comments=comments,
            intact=intact,
            rule_version=c.rule_version,
        ),
        p,
    )


@router.post(ROOT + "/scan", operation_id="R35")
def rescan(req: Request, db: Db, portfolio_id: UUID, key: Key) -> Response[s.Change]:
    def act(now: datetime) -> Response[s.Change]:
        p, ledger = access(req, db, portfolio_id, True)
        count = select(func.count()).select_from(Candidate).filter_by(**scope(ledger))
        before = db.scalar(count) or 0
        scan(db, ledger)
        db.flush()
        return respond(req, s.Change(id=p.id, added=(db.scalar(count) or 0) - before), p)

    return write(req, db, key, {}, 200, s.Change, act, portfolio_id)


@router.post(ROOT + "/candidates/{cid}/review", operation_id="R36")
def verdict(
    req: Request, db: Db, portfolio_id: UUID, cid: UUID, key: Key, body: s.Verdict
) -> Response[s.Change]:
    def act(now: datetime) -> Response[s.Change]:
        p, ledger = access(req, db, portfolio_id, True)
        c = own(db, ledger, Candidate, cid)
        if c.status != "pending":
            raise Problem(409, "already_reviewed")
        if body.action == "accept" and c.behavior == "other":
            if not body.behavior:
                raise Problem(422, "category_required")
            if db.scalar(
                select(Candidate.id).filter_by(
                    **scope(ledger),
                    run_id=c.run_id,
                    behavior=body.behavior,
                    cut_seq=c.cut_seq,
                    rule_version=c.rule_version,
                )
            ):
                raise Problem(409, "duplicate_category")
            c.behavior = body.behavior
        try:
            suite = approve(db, ledger, cid, body.action == "accept", body.reason)
        except ValueError as exc:
            raise Problem(409, "trace_not_eligible") from exc
        return respond(req, s.Change(id=suite.id if suite else cid), p)

    return write(req, db, key, body, 200, s.Change, act, portfolio_id)


@router.get(ROOT + "/suites/{sid}", operation_id="R37")
def experiment(
    req: Request, db: Db, portfolio_id: UUID, sid: UUID, round_key: str | None = None
) -> Response[s.Experiment]:
    p, ledger = access(req, db, portfolio_id)
    suite = own(db, ledger, Suite, sid)
    try:
        cases = checked_cases(db, ledger, suite)
    except ValueError as exc:
        raise Problem(409, "snapshot_changed") from exc
    samples = [
        s.Sample(
            id=c.id,
            label=c.rubric.get("group", "Trace"),
            behavior=c.behavior,
            role=c.case_role,
            split=c.split,
            source=c.source,
            version=c.version,
            model_input=c.model_input,
            input_hash=c.input_hash,
            needs_review=c.rubric.get("needs_review", False),
        )
        for c in cases
    ]
    variants = variants_for(cases)
    rounds = round_info(db, ledger, suite)
    selected = round_key if round_key is not None else rounds[0].key if rounds else None
    results = []
    if selected is not None:
        current = next((x for x in rounds if x.key == selected), None)
        if not current:
            raise Problem(404, "round_not_found")
        rows = [
            r
            for r in db.scalars(
                select(Result).filter_by(
                    **scope(ledger), suite_id=sid, repetition=current.repetition
                )
            )
            if key_for(r.config_key, r.repetition) == selected
        ]
        history: dict[UUID, list[s.Ruling]] = defaultdict(list)
        for j in db.scalars(
            select(Judgement)
            .filter_by(**scope(ledger))
            .where(Judgement.result_id.in_([r.id for r in rows]))
            .order_by(Judgement.created_at, Judgement.id)
        ):
            history[j.result_id].append(
                s.Ruling(id=j.id, outcome=j.outcome, reason=j.reason, at=j.created_at)
            )
        for r in rows:
            audit = history[r.id]
            results.append(
                s.Mark(
                    id=r.id,
                    case_id=r.case_id,
                    variant=r.config_key.split("/")[1],
                    automatic=r.outcome,
                    outcome=audit[-1].outcome if audit else r.outcome,
                    reason=r.reason,
                    tokens=r.usage.get("total_tokens"),
                    answer=fields(r.response),
                    judgements=audit,
                )
            )
    return respond(
        req,
        s.Experiment(
            id=sid,
            digest=suite.manifest_hash,
            rule=suite.manifest["rule"],
            delta=suite.manifest["prompt_delta"],
            variants=list(variants),
            c_remove=PROMPT_C_REMOVE if variants == ABC else None,
            samples=samples,
            rounds=rounds,
            selected=selected,
            results=results,
        ),
        p,
    )


@router.post(ROOT + "/suites/{sid}/runs", operation_id="R38", status_code=202)
def launch(
    req: Request, db: Db, portfolio_id: UUID, sid: UUID, key: Key, body: s.Launch
) -> Response[s.Change]:
    def act(now: datetime) -> Response[s.Change]:
        p, ledger = access(req, db, portfolio_id, True)
        if body.mode == "local" and req.app.state.settings.ai_mode != "local":
            raise Problem(409, "provider_disabled")
        job = enqueue(db, ledger, own(db, ledger, Suite, sid), now, body.mode)
        return respond(req, s.Change(id=job.id, key=job.payload["key"]), p)

    return write(req, db, key, body, 202, s.Change, act, portfolio_id)


@router.post(ROOT + "/results/{rid}/judgements", operation_id="R39")
def adjudicate(
    req: Request, db: Db, portfolio_id: UUID, rid: UUID, key: Key, body: s.Grade
) -> Response[s.Change]:
    def act(now: datetime) -> Response[s.Change]:
        p, ledger = access(req, db, portfolio_id, True)
        own(db, ledger, Result, rid)
        last = db.scalar(
            select(Judgement.id)
            .filter_by(**scope(ledger), result_id=rid)
            .order_by(Judgement.created_at.desc(), Judgement.id.desc())
        )
        if last != body.previous:
            raise Problem(409, "judgement_changed")
        j = Judgement(
            **scope(ledger),
            result_id=rid,
            reviewer_id=p.owner_id,
            outcome=body.outcome,
            reason=body.reason,
        )
        db.add(j)
        db.flush()
        return respond(req, s.Change(id=j.id), p)

    return write(req, db, key, body, 200, s.Change, act, portfolio_id)
