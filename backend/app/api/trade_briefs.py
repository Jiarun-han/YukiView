"""An explicitly requested context snapshot and one reusable bilingual decision review."""

import json
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from app import accelerator
from app.domain.csv_import import NY, digest
from app.errors import Problem
from app.models import Portfolio, Receipt
from app.models.positions import TradeBrief
from app.schemas import Failure, Input, Response
from app.services import decision_memo as dm
from app.services import decision_review as v7
from app.services import deepseek, order_window, vault
from app.services import public_context as pc
from app.services import review_audit as audit
from app.services import review_dispatch as rd
from app.services import review_reasoning as rr
from app.services import review_timeline as rt
from app.services.history import scope
from app.services.memory import order
from app.services.transactions import respond, write

from .insights import browser
from .review import access
from .routes import Db, Key
from .routes import router as router

ROOT = "/{portfolio_id}/decisions/{decision_id}/brief"


class ArchivedAnswer(BaseModel):
    version: str
    attempt: str | None = None
    at: str | None = None
    raw: str | None = None
    preview_json: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None


class BriefView(BaseModel):
    dispatch: rd.Dispatch
    chart_days: int = 49
    report_version: str | None = None
    raw: str | None = None
    history: list[ArchivedAnswer] = Field(default_factory=list)
    old_version: bool = False
    changed: bool = False
    checker: str = "decision-checks-9"
    scene: dm.Scene
    pack: pc.Evidence | None
    memo: dm.Memo | None
    configured: bool
    persistent: bool
    signature: str
    preview_json: str | None
    issue: str | None = None
    can_recheck: bool = False
    used_account_history: bool = False
    used_decision_path: bool = False
    previous_preview_json: str | None = None
    recorded_at: datetime | None = None
    attempts: int = 0
    findings: list[rr.Finding] = Field(default_factory=list)
    recovered: bool = False
    reply_at: datetime | None = None
    reply_input: int | None = None
    reply_output: int | None = None
    partial: dict[str, dm.Assessment | audit.ReadableSections] = Field(default_factory=dict)


class Approval(Input):
    signature: str
    consent: Literal[True]
    retry_paid: bool = False
    intent: rd.Intent | None = None
    previous_attempt: str | None = None
    confirmation_id: str | None = None


def find(
    req: Request, db: Db, pid: UUID, did: UUID, lock: bool = False
) -> tuple[Portfolio, dm.Scene, TradeBrief | None]:
    p, ledger = access(req, db, pid)
    d, r = order(db, ledger, did)
    scene = dm.scene(db, ledger, d, r, req.app.state.clock())
    scene.window = order_window.inspect(db, ledger, d, r)
    scene.local_scope = digest([ledger.owner_id, ledger.id, pid, did, r.id, r.signature])
    scene.ledger_version = p.data_version
    if lock:
        if p.archived_at:
            raise Problem(409, "archived")
        if not db.scalar(select(func.pg_try_advisory_xact_lock(int(scene.identity[:15], 16)))):
            raise Problem(409, "in_progress")
    stored = db.scalar(
        select(TradeBrief).filter_by(**scope(ledger), decision_id=did, fingerprint=scene.identity)
    )
    return p, scene, stored


def archived_answer(data: dict[str, Any]) -> ArchivedAnswer:
    return ArchivedAnswer(
        version=str(data.get("version") or "legacy"),
        attempt=str(data.get("attempt_id") or "") or None,
        at=str(data.get("at") or data.get("created") or "") or None,
        raw=v7.original(data),
        preview_json=json.dumps(data["snapshot"], ensure_ascii=False, indent=2)
        if data.get("snapshot")
        else None,
        input_tokens=data.get("input_tokens") if type(data.get("input_tokens")) is int else None,
        output_tokens=data.get("output_tokens") if type(data.get("output_tokens")) is int else None,
    )


def view(
    req: Request, scene: dm.Scene, row: TradeBrief | None, marker: Receipt | None = None
) -> BriefView:
    context = row.context if row else {}
    pack = pc.Evidence.model_validate(context) if context.get("sources") else None
    if scene.window:
        settings = rt.ReviewSettings.model_validate(context.get("review_settings", {}))
        scene.trace = rt.build(scene.window, pack, settings)
    saved = row.reports if row else {}
    issue = saved.get("issue")
    try:
        memo = dm.Memo.model_validate(saved) if saved.get("created") else None
    except (ValueError, TypeError):
        memo = None
        issue = "sections"
    if (
        pack
        and scene.symbol != "SPY"
        and "benchmark" not in pack.flags
        and not any(s.kind == "benchmark" for s in pack.sources)
    ):
        pack.flags.append("benchmark")
    preview, blocked = v7.prepare(scene, pack)
    structured = saved.get("version") in v7.STRUCTURED
    is_new = saved.get("version") == v7.VERSION
    dispatch = rd.plan(
        "decision", v7.VERSION, v7.PROMPT, preview, bool(req.app.state.deepseek_key), blocked
    )
    original = saved.get("snapshot")
    recovered = False
    findings: list[rr.Finding] = []
    # Read-only recovery always uses the precise payload that was sent. Never
    # re-label an old answer as produced with the newly available timeline.
    if (
        not memo
        and not structured
        and isinstance(original, dict)
        and saved.get("saved")
        and saved.get("at")
        and issue in {"sections", "price", "plan", "malformed", "language", "citations", "uncited"}
    ):
        try:
            memo = dm.parse_saved(saved["saved"], original, datetime.fromisoformat(saved["at"]))
        except dm.ReplyProblem as error:
            issue = error.reason
        except (ValueError, TypeError):
            issue = "malformed"
        else:
            memo.model = saved.get("provider_model") or "DeepSeek"
            issue = None
            recovered = True
    partial: dict[str, dm.Assessment | audit.ReadableSections] = {}
    reply_at = None
    reply_input = saved.get("input_tokens")
    reply_output = saved.get("output_tokens")
    if (
        not memo
        and not structured
        and issue in {"sections", "language", "plan", "history", "vague", "uncited"}
        and saved.get("saved")
        and isinstance(original, dict)
    ):
        partial.update(dm.readable_parts(saved["saved"], original))
        if partial:
            recovered = True
            usage, _ = dm.read_body(saved["saved"])
            reply_input = usage.get("input") if type(usage.get("input")) is int else None
            reply_output = usage.get("output") if type(usage.get("output")) is int else None
            try:
                reply_at = datetime.fromisoformat(saved["at"])
            except (TypeError, ValueError, KeyError):
                reply_at = None
            findings = rr.assess(
                partial["zh"].model_dump() if "zh" in partial else {},
                partial["en"].model_dump() if "en" in partial else {},
                original,
            )
    if structured and not memo and saved.get("saved"):
        partial.update(v7.readable(saved["saved"]))
        recovered = bool(partial)
        if partial:
            # Even a format error must not suppress readable text or skip evidence checks.
            issue = issue or "sections"
            try:
                _, body = dm.read_body(saved["saved"])
                source = original if isinstance(original, dict) else {}
                if "behavior_id" in body:
                    try:
                        body = v7.bind_response(body, source)
                    except (ValueError, TypeError, KeyError):
                        pass
                findings = audit.audit(partial, source, body)
            except (TypeError, KeyError, ValueError, IndexError, AttributeError, dm.ReplyProblem):
                findings = [rr.Finding(field="verdict", code="missing_judgment")]
        reply_at = datetime.fromisoformat(saved["at"])
        reply_input = saved.get("input_tokens")
        reply_output = saved.get("output_tokens")
    if memo and structured:
        if isinstance(original, dict) and original.get("decision_frame"):
            try:
                findings = v7.findings(memo, original)
            except (TypeError, KeyError, ValueError, IndexError):
                findings = [rr.Finding(field="verdict", code="missing_judgment")]
        if findings:
            issue = "quality"
        elif (
            not is_new
            or not original
            or blocked
            or original != preview
            or memo.model != deepseek.MODEL
            or saved.get("prompt") != digest(v7.PROMPT)
            or saved.get("revision") != scene.ledger_version
        ):
            issue = "outdated"
    elif memo and scene.window:
        if isinstance(original, dict) and "personal_history" in original:
            findings = rr.assess(
                memo.zh.model_dump(),
                memo.en.model_dump(),
                original,
                memo.condition,
                memo.focus_step,
            )
        # Old answers are assessed against the old snapshot, never against a newer position.
        issue = "quality" if findings else "outdated"
    attempt = saved.get("attempt_id") or (
        digest([scene.identity, saved.get("at"), original]) if saved else None
    )
    matched = bool(
        is_new
        and original == preview
        and saved.get("revision") == scene.ledger_version
        and saved.get("prompt") == digest(v7.PROMPT)
    )
    same_legacy = bool(
        not structured
        and pack
        and scene.window
        and scene.window.complete
        and all(x.published < scene.cut for x in pack.sources)
        and original == dm.preview(scene, pack)
    )
    recheck = bool(
        issue and saved.get("saved") and (matched or same_legacy) and not memo and not partial
    )
    signature = digest(
        [
            scene.local_scope,
            scene.ledger_version,
            scene.identity,
            context,
            v7.VERSION,
            deepseek.MODEL,
            digest(v7.PROMPT),
            rd.COUNTER,
            preview,
            attempt,
            issue,
            blocked,
        ]
    )
    clock = getattr(req.app.state, "clock", None)
    rd.present(
        dispatch,
        signature,
        clock() if clock else scene.cut,
        attempt,
        issue,
        marker,
        complete=bool(memo and not issue),
        recheck=recheck,
    )
    if marker and marker.response["attempt"] != attempt:
        issue = "uncertain"
    return BriefView(
        dispatch=dispatch,
        chart_days=pc.chart_days(
            scene.window.sequence[0].at if scene.window and scene.window.sequence else scene.cut,
            scene.cut,
        ),
        raw=v7.original(saved),
        recorded_at=context.get("review_recorded_at"),
        report_version=saved.get("version") or (memo.version if memo else None),
        old_version=bool(saved and not is_new),
        changed=bool(saved and not (same_legacy or matched)),
        history=[
            archived_answer(entry["report"])
            for entry in reversed(saved.get("archive", []))
            if entry.get("report")
        ],
        scene=scene,
        findings=findings,
        recovered=recovered,
        used_decision_path=isinstance(original, dict)
        and "decision_path" in original
        and original == preview,
        used_account_history=bool(isinstance(original, dict) and original.get("personal_history")),
        reply_at=reply_at,
        reply_input=reply_input,
        reply_output=reply_output,
        partial=partial,
        pack=pack,
        memo=memo,
        configured=bool(req.app.state.deepseek_key),
        persistent=vault.location(req.app.state.settings) is not None,
        issue=issue,
        can_recheck="read_saved" in dispatch.actions,
        signature=signature,
        preview_json=rd.wire(preview) if preview else None,
        previous_preview_json=json.dumps(original, ensure_ascii=False, indent=2)
        if (issue or not matched) and original
        else None,
        attempts=len(saved.get("archive", [])) + int(bool(saved)),
    )


def current(req: Request, db: Db, scene: dm.Scene, row: TradeBrief | None) -> BriefView:
    marker = rd.latest(db, req.app.state.settings.owner_id, scene.local_scope)
    return view(req, scene, row, marker)


def archived_reports(
    data: dict[str, object], context: dict[str, object]
) -> list[dict[str, object]]:
    if not data:
        return []
    archive = data.get("archive", [])
    return [
        *(archive if isinstance(archive, list) else []),
        {
            "context": data.get("original_context", context),
            "report": {k: v for k, v in data.items() if k not in ("archive", "original_context")},
        },
    ]


@router.get(ROOT, operation_id="R61")
def current_brief(
    req: Request, db: Db, portfolio_id: UUID, decision_id: UUID
) -> Response[BriefView]:
    p, s, record = find(req, db, portfolio_id, decision_id)
    store = accelerator.for_db(db)
    if not store or not record or not record.reports:
        return respond(req, current(req, db, s, record), p)
    # Authorization, current scene and the durable payment marker are always read first.
    marker = rd.latest(db, p.owner_id, s.local_scope)
    name = store.key(
        "review",
        [
            "checked-9.1",
            p.owner_id,
            s.local_scope,
            s.ledger_version,
            s.model_dump(mode="json"),
            record.context,
            record.reports,
            marker.response if marker else None,
            v7.VERSION,
            v7.PROMPT,
            deepseek.MODEL,
            rd.COUNTER,
            bool(req.app.state.deepseek_key),
            vault.location(req.app.state.settings) is not None,
        ],
    )
    hot = store.load(name, BriefView)
    if hot and hot.scene.local_scope == s.local_scope:
        # Never replay a confirmation or a transient dispatch state from the cache.
        dispatch = hot.dispatch
        dispatch.actions = []
        rd.present(
            dispatch,
            hot.signature,
            req.app.state.clock(),
            dispatch.attempt,
            hot.issue,
            marker,
            complete=bool(hot.memo and not hot.issue),
            recheck=hot.can_recheck,
        )
        return respond(req, hot, p)
    item = view(req, s, record, marker)
    if item.dispatch.status not in {"processing", "unknown"}:
        copy = item.model_copy(deep=True)
        copy.dispatch.confirmation_id = None
        copy.dispatch.expires_at = None
        copy.dispatch.actions = []
        store.put(name, copy.model_dump_json().encode(), 600)
    return respond(req, item, p)


class SettingsInput(Input):
    signature: str
    settings: rt.ReviewSettings


@router.post(ROOT + "/settings", operation_id="R67")
def save_settings(
    req: Request, db: Db, portfolio_id: UUID, decision_id: UUID, key: Key, body: SettingsInput
) -> Response[BriefView]:
    browser(req)

    def act(now: datetime) -> Response[BriefView]:
        p, scene, row = find(req, db, portfolio_id, decision_id, True)
        old = current(req, db, scene, row)
        if old.signature != body.signature:
            raise Problem(409, "brief_changed")
        if not scene.trace or not scene.window or not rt.validate(body.settings, scene.window):
            raise Problem(409, "brief_changed")
        if not row:
            _, ledger = access(req, db, portfolio_id)
            row = TradeBrief(
                **scope(ledger),
                decision_id=decision_id,
                fingerprint=scene.identity,
                reports={},
                context={},
                created_at=now,
            )
            db.add(row)
        if row.reports and "original_context" not in row.reports:
            row.reports = {**row.reports, "original_context": row.context}
        context = dict(row.context)
        if context.get("sector_symbol") != body.settings.sector:
            context.pop("sector", None)
            context.pop("sector_symbol", None)
        row.context = {
            **context,
            "review_settings": body.settings.model_dump(mode="json"),
            "review_recorded_at": now.isoformat(),
        }
        db.flush()
        return respond(req, current(req, db, scene, row), p)

    return write(req, db, key, body, 200, BriefView, act, portfolio_id)


@router.post(ROOT + "/sources", operation_id="R62")
def sources(
    req: Request, db: Db, portfolio_id: UUID, decision_id: UUID, key: Key, body: Approval
) -> Response[BriefView]:
    browser(req)

    def act(now: datetime) -> Response[BriefView]:
        p, s, row = find(req, db, portfolio_id, decision_id, True)
        old = current(req, db, s, row)
        if old.signature != body.signature:
            raise Problem(409, "brief_changed")
        trace = s.trace
        if (
            row
            and not (trace and trace.needs_bars)
            and old.dispatch.blocked != "stock_or_earnings"
            and ((row.reports and not old.issue) or (old.pack and not old.pack.flags))
        ):
            return respond(req, old, p)
        first = s.window.sequence[0].at if s.window and s.window.sequence else s.cut
        days = pc.chart_days(first, s.cut)
        pack = (
            pc.collect(s.symbol, s.cut, s.price, old.pack, days=days)
            if days > 49
            else pc.collect(s.symbol, s.cut, s.price, old.pack)
        )
        if trace and trace.needs_bars:
            # Refresh only cached, incomplete charts. Do not retry newly unavailable providers.
            pack = pc.extend_sessions(
                pack,
                s.symbol,
                s.cut,
                s.price,
                trace.settings.sector,
                days=days,
                refresh_before=first.astimezone(NY).date() if old.pack else None,
            )
        if not pack.sources:
            raise Problem(503, "sources_unavailable")
        if not row:
            _, ledger = access(req, db, portfolio_id)
            row = TradeBrief(
                **scope(ledger),
                decision_id=decision_id,
                fingerprint=s.identity,
                reports={},
                created_at=now,
            )
            db.add(row)
        if row.reports and "original_context" not in row.reports:
            row.reports = {**row.reports, "original_context": row.context}
        context = pack.model_dump(mode="json")
        if trace and trace.settings != rt.ReviewSettings():
            context["review_settings"] = trace.settings.model_dump(mode="json")
            context["review_recorded_at"] = (
                row.context.get("review_recorded_at") if row.context else None
            )
        row.context = context
        db.flush()
        return respond(req, current(req, db, s, row), p)

    return write(req, db, key, body, 200, BriefView, act, portfolio_id)


@router.post(ROOT + "/analyze", operation_id="R63", responses={429: {"model": Failure}})
def analyze_brief(
    req: Request, db: Db, portfolio_id: UUID, decision_id: UUID, key: Key, body: Approval
) -> Response[BriefView]:
    browser(req)

    def act(now: datetime) -> Response[BriefView]:
        p, s, row = find(req, db, portfolio_id, decision_id, True)
        item = current(req, db, s, row)
        if not row or not item.pack or body.signature != item.signature:
            raise Problem(409, "brief_changed")
        previous = row.reports
        plan = item.dispatch
        if body.intent is None:
            if previous:
                return respond(req, item, p)
            raise Problem(409, "brief_changed")
        if body.intent == "read_saved":
            if (
                not item.can_recheck
                or body.previous_attempt != plan.attempt
                or body.confirmation_id
            ):
                raise Problem(409, "brief_changed")
            # A local check has a separate receipt. Never overwrite the original answer.
            original = previous["snapshot"]
            try:
                parser = v7.parse if previous.get("version") in v7.STRUCTURED else dm.parse_saved
                parsed = parser(previous["saved"], original, datetime.fromisoformat(previous["at"]))
                item.memo = parsed
                item.recovered = True
                item.issue = "outdated" if parsed.version != v7.VERSION else "quality"
                if parsed.version == v7.VERSION:
                    item.findings = v7.findings(parsed, original)
                    item.issue = "quality" if item.findings else None
            except dm.ReplyProblem as exc:
                item.issue = exc.reason
            return respond(req, item, p)
        if body.intent == "generate" and previous:
            return respond(req, item, p)
        if not item.preview_json or plan.blocked or not req.app.state.deepseek_key:
            raise Problem(409, "insufficient_evidence")
        snapshot = json.loads(item.preview_json)
        with accelerator.lock(accelerator.for_db(db), [p.owner_id, "decision", s.local_scope]):
            attempt = rd.reserve(
                db,
                p.owner_id,
                s.local_scope,
                now,
                item.signature,
                plan,
                body.intent,
                body.confirmation_id,
                body.previous_attempt,
            )
            meta: dict[str, object] = {
                "snapshot": snapshot,
                "version": v7.VERSION,
                "provider_model": deepseek.MODEL,
                "at": now.isoformat(),
                "attempt_id": attempt,
                "prompt": digest(v7.PROMPT),
                "counter": rd.COUNTER,
                "estimate": plan.input_estimate,
                "revision": s.ledger_version,
                "scope": s.local_scope,
                "archive": archived_reports(previous, row.context),
            }
            try:
                secret = req.app.state.deepseek_key
                raw = dm.completion(secret, v7.PROMPT, snapshot)
                meta.update(dm.usage(raw))
                original_text = dm.unpack(secret, raw)
                meta["saved"] = original_text
                memo = v7.parse(original_text, snapshot, now)
                if memo.version != v7.VERSION:
                    raise dm.ReplyProblem("sections", original_text)
            except dm.ReplyProblem as exc:
                if exc.saved:
                    meta["saved"] = exc.saved
                row.reports = {**meta, "issue": exc.reason}
            except Problem as exc:
                row.reports = {
                    **meta,
                    "issue": "uncertain" if exc.code == "deepseek_unavailable" else exc.code,
                }
            else:
                row.reports = {**meta, **memo.model_dump(mode="json")}
            db.flush()
            return respond(req, current(req, db, s, row), p)

    return write(req, db, key, body, 200, BriefView, act, portfolio_id)


class MemoLink(BaseModel):
    decision: UUID
    kind: str
    shares: str
    price: str
    at: datetime
    symbol: str
    zh: dm.Assessment
    en: dm.Assessment
    price_reconciled: bool


class RecentMemos(BaseModel):
    items: list[MemoLink]


@router.get("/{portfolio_id}/trade-briefs", operation_id="R64")
def recent_memos(req: Request, db: Db, portfolio_id: UUID) -> Response[RecentMemos]:
    p, ledger = access(req, db, portfolio_id)
    rows = db.scalars(
        select(TradeBrief)
        .filter_by(**scope(ledger))
        .where(TradeBrief.reports["created"].astext.is_not(None))
        .order_by(TradeBrief.reports["created"].astext.desc())
        .limit(8)
    )
    items = []
    for row in rows:
        try:
            d, r = order(db, ledger, row.decision_id)
            s = dm.scene(db, ledger, d, r, req.app.state.clock())
        except Problem:
            continue
        if row.fingerprint != s.identity:
            continue
        s.window = order_window.inspect(db, ledger, d, r)
        s.local_scope = digest([ledger.owner_id, ledger.id, p.id, d.id, r.id, r.signature])
        s.ledger_version = p.data_version
        report = current(req, db, s, row)
        memo = report.memo
        if not memo or report.issue:
            continue
        items.append(
            MemoLink(
                decision=d.id,
                at=s.cut,
                symbol=d.symbol,
                kind=s.kind,
                shares=format(r.filled_quantity.normalize(), "f"),
                price=format(r.avg_price.normalize(), "f"),
                zh=memo.zh,
                en=memo.en,
                price_reconciled=memo.price_reconciled,
            )
        )
        if len(items) == 3:
            break
    return respond(req, RecentMemos(items=items), p)
