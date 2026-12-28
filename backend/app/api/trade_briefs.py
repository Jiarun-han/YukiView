"""An explicitly requested context snapshot and one reusable bilingual decision review."""

import json
from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from app.domain.csv_import import NY, digest
from app.errors import Problem
from app.models import Portfolio
from app.models.positions import TradeBrief
from app.schemas import Input, Response
from app.services import decision_memo as dm
from app.services import deepseek, order_window, vault
from app.services import public_context as pc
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


class BriefView(BaseModel):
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
    attempts: int = 0
    findings: list[rr.Finding] = Field(default_factory=list)
    recovered: bool = False
    reply_at: datetime | None = None
    reply_input: int | None = None
    reply_output: int | None = None
    partial: dict[str, dm.Assessment] = Field(default_factory=dict)


class Approval(Input):
    signature: str
    consent: Literal[True]
    retry_paid: bool = False


def find(
    req: Request, db: Db, pid: UUID, did: UUID, lock: bool = False
) -> tuple[Portfolio, dm.Scene, TradeBrief | None]:
    p, ledger = access(req, db, pid)
    d, r = order(db, ledger, did)
    scene = dm.scene(db, ledger, d, r, req.app.state.clock())
    scene.window = order_window.inspect(db, ledger, d, r)
    if lock:
        if p.archived_at:
            raise Problem(409, "archived")
        if not db.scalar(select(func.pg_try_advisory_xact_lock(int(scene.identity[:15], 16)))):
            raise Problem(409, "in_progress")
    stored = db.scalar(
        select(TradeBrief).filter_by(**scope(ledger), decision_id=did, fingerprint=scene.identity)
    )
    return p, scene, stored


def view(req: Request, scene: dm.Scene, row: TradeBrief | None) -> BriefView:
    context = row.context if row else {}
    pack = pc.Evidence.model_validate(context) if context.get("sources") else None
    if scene.window:
        settings = rt.ReviewSettings.model_validate(context.get("review_settings", {}))
        scene.trace = rt.build(scene.window, pack, settings)
    saved = row.reports if row else {}
    issue = saved.get("issue")
    memo = dm.Memo.model_validate(saved) if saved.get("created") else None
    if (
        pack
        and scene.symbol != "SPY"
        and "benchmark" not in pack.flags
        and not any(s.kind == "benchmark" for s in pack.sources)
    ):
        pack.flags.append("benchmark")
    preview = dm.preview(scene, pack) if pack else None
    original = saved.get("snapshot")
    recovered = False
    findings: list[rr.Finding] = []
    # Read-only recovery always uses the precise payload that was sent. Never
    # re-label an old answer as produced with the newly available timeline.
    if (
        not memo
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
    partial = {}
    reply_at = None
    reply_input = None
    reply_output = None
    if (
        not memo
        and issue in {"sections", "language", "plan", "history", "vague", "uncited"}
        and saved.get("saved")
        and isinstance(original, dict)
    ):
        partial = dm.readable_parts(saved["saved"], original)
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
    if memo and scene.window:
        if isinstance(original, dict) and "personal_history" in original:
            findings = rr.assess(
                memo.zh.model_dump(),
                memo.en.model_dump(),
                original,
                memo.condition,
                memo.focus_step,
            )
        memo.cautions = order_window.cautions(
            scene.window, memo.zh.model_dump(), memo.en.model_dump()
        )
        if memo.cautions:
            issue = "conflict"
        elif findings:
            issue = "quality"
        elif (
            memo.version != dm.REPORT_VERSION
            or memo.model != deepseek.MODEL
            or saved.get("prompt") != digest(dm.PROMPT)
            or original != preview
            or not all(a.habit and a.counter for a in (memo.zh, memo.en))
        ):
            issue = "outdated"
    return BriefView(
        scene=scene,
        findings=findings,
        recovered=recovered,
        used_decision_path=isinstance(original, dict)
        and "decision_path" in original
        and original == preview,
        used_account_history=bool(
            isinstance(original, dict) and original.get("personal_history", {}).get("account")
        ),
        reply_at=reply_at,
        reply_input=reply_input,
        reply_output=reply_output,
        partial=partial,
        pack=pack,
        memo=memo,
        configured=bool(req.app.state.deepseek_key),
        persistent=vault.location(req.app.state.settings) is not None,
        issue=issue,
        can_recheck=bool(
            issue and saved.get("saved") and original == preview and not memo and not partial
        ),
        signature=digest(
            [
                scene.identity,
                row.context if row else None,
                dm.REPORT_VERSION,
                deepseek.MODEL,
                digest(dm.PROMPT),
                preview,
                saved.get("attempt_id"),
                issue,
            ]
        ),
        preview_json=json.dumps(preview, ensure_ascii=False, indent=2) if pack else None,
        previous_preview_json=json.dumps(original, ensure_ascii=False, indent=2)
        if issue and original
        else None,
        attempts=len(saved.get("archive", [])) + int(bool(saved)),
    )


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
    return respond(req, view(req, s, record), p)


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
        old = view(req, scene, row)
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
        row.context = {**context, "review_settings": body.settings.model_dump(mode="json")}
        db.flush()
        return respond(req, view(req, scene, row), p)

    return write(req, db, key, body, 200, BriefView, act, portfolio_id)


@router.post(ROOT + "/sources", operation_id="R62")
def sources(
    req: Request, db: Db, portfolio_id: UUID, decision_id: UUID, key: Key, body: Approval
) -> Response[BriefView]:
    browser(req)

    def act(now: datetime) -> Response[BriefView]:
        p, s, row = find(req, db, portfolio_id, decision_id, True)
        old = view(req, s, row)
        if old.signature != body.signature:
            raise Problem(409, "brief_changed")
        trace = s.trace
        if (
            row
            and not (trace and trace.needs_bars)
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
        row.context = context
        db.flush()
        return respond(req, view(req, s, row), p)

    return write(req, db, key, body, 200, BriefView, act, portfolio_id)


@router.post(ROOT + "/analyze", operation_id="R63")
def analyze_brief(
    req: Request, db: Db, portfolio_id: UUID, decision_id: UUID, key: Key, body: Approval
) -> Response[BriefView]:
    browser(req)

    def act(now: datetime) -> Response[BriefView]:
        p, s, row = find(req, db, portfolio_id, decision_id, True)
        item = view(req, s, row)
        if not row or not item.pack or body.signature != item.signature:
            raise Problem(409, "brief_changed")
        if item.memo and not item.issue:
            return respond(req, item, p)
        previous = row.reports
        recheck = bool(item.issue and not body.retry_paid)
        if recheck and not item.can_recheck:
            return respond(req, item, p)
        if not any(x.kind in ("market", "earnings") for x in item.pack.sources):
            raise Problem(409, "insufficient_evidence")
        if not s.window or not s.window.complete:
            raise Problem(409, "insufficient_evidence")
        snapshot = dm.preview(s, item.pack)
        meta = {
            "snapshot": snapshot,
            "provider_model": previous.get("provider_model", deepseek.MODEL)
            if recheck
            else deepseek.MODEL,
            "at": previous["at"] if recheck else now.isoformat(),
            "attempt_id": previous["attempt_id"] if recheck else str(req.state.rid),
            "prompt": previous.get("prompt") if recheck else digest(dm.PROMPT),
            "archive": previous.get("archive", [])
            if recheck
            else archived_reports(previous, row.context),
        }
        try:
            if recheck:
                memo = dm.parse_saved(
                    previous["saved"], snapshot, datetime.fromisoformat(previous["at"])
                )
            else:
                memo = dm.analyze(req.app.state.deepseek_key, snapshot, now)
        except dm.ReplyProblem as exc:
            row.reports = {**meta, "issue": exc.reason, "saved": exc.saved}
        except Problem as exc:
            if exc.code != "deepseek_unavailable":
                raise
            # A network interruption can happen after billing. A fresh request
            # for the same decision must not be sent on refresh or double click.
            row.reports = {**meta, "issue": "uncertain"}
        else:
            row.reports = {**meta, **memo.model_dump(mode="json")}
            if recheck and previous.get("saved"):
                row.reports["saved"] = previous["saved"]
        db.flush()
        return respond(req, view(req, s, row), p)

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
        report = view(req, s, row)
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
