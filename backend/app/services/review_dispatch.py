"""One explicit approval per dispatch. A committed marker survives loss of the HTTP transaction."""

import json
from datetime import datetime, timedelta
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.csv_import import digest
from app.errors import Problem
from app.models import Receipt
from app.services import deepseek, quota

Intent = Literal["read_saved", "generate", "regenerate"]
COUNTER = "flash-utf8-ceiling-v1"
LIMITS = {"decision": (4000, 1800), "coach": (2000, 1000)}


def wire(payload: dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def ceiling(prompt: str, payload: dict[str, Any]) -> int | None:
    # Byte-level upper bound, not a price quote. Reserve wrapper + role tokens for two messages.
    if deepseek.MODEL != "deepseek-flash" or not payload or not prompt:
        return None
    try:
        return len((prompt + wire(payload)).encode("utf-8")) + 96
    except (ValueError, TypeError):
        return None


class Dispatch(BaseModel):
    status: Literal[
        "unavailable", "unread", "ready", "processing", "completed", "unknown", "failed"
    ] = "unread"
    blocked: str | None = None
    actions: list[Intent] = []
    confirmation_id: str | None = None
    expires_at: datetime | None = None
    attempt: str | None = None
    may_be_charged: bool = False
    input_estimate: int | None = None
    input_limit: int = 4000
    output_limit: int = 1800
    counter: str = COUNTER
    version: str
    model: str = deepseek.MODEL
    system_prompt: str = ""


def plan(
    kind: str,
    version: str,
    prompt: str,
    payload: dict[str, Any],
    configured: bool,
    blocked: str | None = None,
) -> Dispatch:
    limit, out = LIMITS[kind]
    n = ceiling(prompt, payload)
    reason = blocked or (
        "estimate_unavailable"
        if n is None
        else "over_budget"
        if n > limit
        else "missing_key"
        if not configured
        else None
    )
    return Dispatch(
        version=version,
        system_prompt=prompt,
        blocked=reason,
        input_estimate=n,
        input_limit=limit,
        output_limit=out,
    )


def latest(db: Session, owner: UUID, scope: str) -> Receipt | None:
    return db.scalar(
        select(Receipt)
        .filter_by(owner_id=owner, method="POST", path="/review-attempt/" + scope)
        .order_by(Receipt.response["sequence"].as_integer().desc())
        .limit(1)
    )


def present(
    plan: Dispatch,
    signature: str,
    now: datetime,
    attempt: str | None,
    issue: str | None,
    marker: Receipt | None,
    *,
    complete: bool = False,
    recheck: bool = False,
) -> None:
    plan.attempt = attempt
    if marker and marker.response["attempt"] != attempt:
        plan.attempt = marker.response["attempt"]
        issue = "uncertain"
        recheck = False
        complete = False
        if (now - marker.created_at).total_seconds() < 60:
            plan.status = "processing"
            plan.may_be_charged = True
            return
    plan.status = (
        "unknown"
        if issue == "uncertain"
        else "completed"
        if complete
        else "failed"
        if issue and issue != "outdated"
        else "unavailable"
        if plan.blocked
        else "ready"
    )
    plan.may_be_charged = bool(plan.attempt)
    if recheck:
        plan.actions.append("read_saved")
    if plan.blocked:
        return
    intent: Intent = "regenerate" if plan.attempt else "generate"
    plan.actions.append(intent)
    # A short validity interval, encoded in the ticket. Multiple previews share one reservation.
    exp = int(now.timestamp()) + 600
    plan.expires_at = datetime.fromtimestamp(exp, tz=now.tzinfo)
    plan.confirmation_id = str(exp) + "." + digest([signature, plan.attempt, intent, exp])


def reserve(
    db: Session,
    owner: UUID,
    scope: str,
    now: datetime,
    signature: str,
    plan: Dispatch,
    intent: Intent | None,
    ticket: str | None,
    previous: str | None,
) -> str:
    if (
        intent not in ("generate", "regenerate")
        or intent not in plan.actions
        or plan.attempt != previous
        or not ticket
    ):
        raise Problem(409, "brief_changed")
    try:
        exp = int(ticket.partition(".")[0])
    except ValueError:
        raise Problem(409, "brief_changed") from None
    if not now.timestamp() < exp <= int(now.timestamp()) + 600 or ticket != str(exp) + "." + digest(
        [signature, previous, intent, exp]
    ):
        raise Problem(409, "brief_changed")
    # Independent short transaction; never store the key, trade, or model text here.
    op = UUID(digest([owner, scope, previous, "dispatch"])[:32])
    with Session(bind=db.get_bind()) as journal, journal.begin():
        marker = latest(journal, owner, scope)
        if marker and marker.response["attempt"] != previous:
            raise Problem(409, "brief_changed")
        quota.record(db, journal, owner, now, op)
        seq = marker.response["sequence"] + 1 if marker else 1
        journal.add(
            Receipt(
                owner_id=owner,
                method="POST",
                path="/review-attempt/" + scope,
                operation_key=op,
                status_code=202,
                request_hash=signature,
                created_at=now,
                expires_at=now + timedelta(days=36500),
                response={
                    "attempt": op.hex,
                    "sequence": seq,
                    "intent": intent,
                    "version": plan.version,
                    "confirmation": digest(ticket),
                },
            )
        )
    return op.hex
