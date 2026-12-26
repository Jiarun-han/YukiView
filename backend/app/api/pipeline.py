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
    jobs = db.scalars(
        select(Job)
        .filter_by(**scope(lgr), kind="pipeline")
        .order_by(Job.created_at.desc(), Job.id.desc())
        .limit(10)
    )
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
            runs=[pipeline.show(x) for x in jobs],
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
            raise Problem(422, str(exc)) from exc
        return respond(req, pipeline.show(job), p)

    return write(req, db, key, body, 202, s.Build, act, portfolio_id)
