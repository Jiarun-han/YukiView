from datetime import datetime
from math import ceil
from uuid import UUID

from fastapi import Request
from sqlalchemy import func, select

from app.errors import Problem
from app.models.memory import Job
from app.models.valuation import ValuationInput
from app.schemas import Response
from app.schemas import pipeline as s
from app.services import pipeline
from app.services.history import scope
from app.services.transactions import respond, write

from .review import access
from .routes import Db, Key
from .routes import router as router

PATH = "/{portfolio_id}/pipeline"


@router.get(PATH, operation_id="R50")
def info(req: Request, db: Db, portfolio_id: UUID) -> Response[s.Pipeline]:
    p, lgr = access(req, db, portfolio_id)
    j = pipeline.latest(db, lgr)
    timing = list(req.app.state.requests)
    count = len(timing)
    counts = dict(
        db.execute(
            select(Job.status, func.count()).filter_by(**scope(lgr)).group_by(Job.status)
        ).all()
    )
    return respond(
        req,
        s.Pipeline(
            runs=pipeline.runs(db, lgr),
            published=pipeline.show(j) if j else None,
            report=s.Release.model_validate(j.payload["result"]) if j else None,
            enabled=pipeline.PYTHON.is_file(),
            request_count=count,
            errors=sum(v >= 500 for _, v in timing),
            p95=sorted(x for x, _ in timing)[ceil(count * 0.95) - 1] if count else None,
            queued=counts.get("queued", 0) + counts.get("running", 0),
            failed=counts.get("failed", 0),
            quote_day=db.scalar(
                select(func.max(ValuationInput.as_of)).filter_by(**scope(lgr), kind="quote")
            ),
        ),
        p,
    )


@router.get(PATH + "/runs/{job_id}", operation_id="R69")
def run_status(req: Request, db: Db, portfolio_id: UUID, job_id: UUID) -> Response[s.Build]:
    p, ledger = access(req, db, portfolio_id)
    runs = pipeline.runs(db, ledger, job_id)
    if not runs:
        raise Problem(404, "not_found")
    return respond(req, runs[0], p)


@router.post(PATH, operation_id="R51", status_code=202)
def start(req: Request, db: Db, portfolio_id: UUID, key: Key, body: s.Launch) -> Response[s.Build]:
    def act(now: datetime) -> Response[s.Build]:
        p, lgr = access(req, db, portfolio_id, True)
        if not pipeline.PYTHON.is_file():
            raise Problem(409, "analytics_missing")
        try:
            job = pipeline.enqueue(db, p, lgr, now, body)
            if "request_id" not in job.payload:
                job.payload = {**job.payload, "request_id": str(req.state.rid)}
        except pipeline.Blocked as exc:
            raise Problem(409 if str(exc) == "pipeline_in_progress" else 422, str(exc)) from exc
        return respond(req, pipeline.show(job), p)

    return write(req, db, key, body, 202, s.Build, act, portfolio_id)
