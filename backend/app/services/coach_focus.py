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
from app.services import review_dispatch as rd
from app.services import review_history as rh
from app.services import review_reasoning as rr
from app.services.decision_memo import completion, unpack
from app.services.decision_memo import usage as known_usage


class RequestFocus(Input):
    topic: rh.Topic | None = None
    intent: rd.Intent | None = None
    confirmation_id: str | None = None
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
    topic: rh.Topic | None = None
    dispatch: rd.Dispatch
    configured: bool
    signature: str
    report: CoachAnswer | None
    preview_json: str
    eligible: bool


PROMPT = """Review pre-cutoff closed rounds, no hindsight or causal claims. Select one supported topic. Arrays per side=[n,stocks,gross median return %,contrary %]. Whole rounds overlap, no fees. add vs no add; lower vs other adds; repeat_lower 2+ vs 1 lower add; later_lower later vs first day; quick <15 vs other intraday; reopen same-day vs other entry; trim staged vs single sale; overnight vs intraday. Check grouped sensitivity. JSON {topic,zh:{decision,evidence,exception,action},en:same}. Natural Chinese/English. Explain one plausible habit and cost, strongest alternative and how to tell, specific next-order trigger/check. No invented numbers, motives or buy/sell calls."""


def prepare(
    data: rh.Focus, scope: object, configured: bool, topic: rh.Topic | None = None
) -> CoachView:
    usable = [
        g
        for g in data.groups
        if g.matches.count and g.others.count and (not topic or g.topic == topic)
    ]

    def side(x: rh.Group) -> list[object]:
        return [x.count, x.symbols, rr.rate(x.typical_pct), rr.rate(x.contrary_pct)]

    def pair(g: rh.Comparison) -> list[list[object]]:
        return [side(g.matches), side(g.others)]

    payload: dict[str, Any] = {
        "closed_rounds": data.closed_count if data.closed_count is not None else len(data.examples),
        "symbols": data.symbols,
        "groups": {g.topic: pair(g) for g in usable},
    }
    if data.sensitivity and any(g.topic == "repeat_lower" for g in usable):
        payload["grouped_repeat_lower"] = pair(data.sensitivity.grouped)
        payload["rounds_reclassified"] = data.sensitivity.changed
    signature = digest(["coach-7", scope, topic, deepseek.MODEL, PROMPT, payload, rd.COUNTER])
    dispatch = rd.plan(
        "coach", "coach-7", PROMPT, payload, configured, None if usable else "no_control"
    )
    return CoachView(
        **data.model_dump(),
        signature=signature,
        dispatch=dispatch,
        topic=topic,
        preview_json=rd.wire(payload),
        eligible=bool(usable and dispatch.blocked in (None, "missing_key")),
        configured=configured,
        report=None,
    )


def analyze(view: CoachView, key: str, attempt: str | None = None) -> CoachAnswer:
    from app.services.decision_memo import ReplyProblem

    usage: dict[str, Any] = {}
    result = CoachAnswer(
        signature=view.signature,
        attempt=attempt or uuid4().hex,
        sequence=view.report.sequence + 1 if view.report else 1,
    )
    try:
        payload = json.loads(view.preview_json)
        raw = completion(key, PROMPT, payload)
        counts = known_usage(raw)
        result.input_tokens = counts.get("input_tokens")
        result.output_tokens = counts.get("output_tokens")
        usage = json.loads(unpack(key, raw))
        result.input_tokens = usage.get("input")
        result.output_tokens = usage.get("output")
        note = CoachNote.model_validate_json(usage["content"])
        selected = payload["groups"].get(note.topic)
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
        result.issue = "uncertain" if ex.code == "deepseek_unavailable" else ex.code
    return result
