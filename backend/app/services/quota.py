"""One owner budget shared by the decision, coaching and regression APIs."""

from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.accelerator import LIMIT, WINDOW, for_db
from app.domain.csv_import import digest
from app.errors import Problem
from app.models import Receipt


def record(
    db: Session, journal: Session, owner: UUID, now: datetime, operation: UUID, units: int = 1
) -> None:
    # Only an owner-wide, short quota transaction. Never hold this lock during inference.
    key = int(digest(["inference-budget", owner])[:15], 16)
    journal.execute(select(func.pg_advisory_xact_lock(key)))
    path = "/model-quota"
    previous = journal.scalar(
        select(Receipt.id).filter_by(
            owner_id=owner, method="LIMIT", path=path, operation_key=operation
        )
    )
    if previous:
        raise Problem(409, "ai_attempt_recorded")
    used = journal.scalar(
        select(func.sum(Receipt.response["units"].as_integer()))
        .filter_by(owner_id=owner, method="LIMIT", path=path)
        .where(Receipt.expires_at > now)
    )
    if (used or 0) + units > LIMIT:
        raise Problem(429, "ai_rate_limit")
    store = for_db(db)
    if store:
        store.admit(owner, units)
    journal.add(
        Receipt(
            owner_id=owner,
            method="LIMIT",
            path=path,
            operation_key=operation,
            status_code=202,
            request_hash=digest(operation),
            created_at=now,
            expires_at=now + timedelta(seconds=WINDOW),
            response={"units": units},
        )
    )


def reserve(db: Session, owner: UUID, now: datetime, route: str, key: UUID, units: int = 1) -> None:
    with Session(bind=db.get_bind()) as journal, journal.begin():
        record(db, journal, owner, now, UUID(digest([owner, route, key])[:32]), units)
