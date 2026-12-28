"""An explicitly requested context snapshot and one reusable bilingual decision review."""

import json
from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import Request
from pydantic import BaseModel
from sqlalchemy import func, select

from app.domain.csv_import import digest
from app.errors import Problem
from app.models import Portfolio
from app.models.positions import TradeBrief
from app.schemas import Input, Response
from app.services import decision_memo as dm
from app.services import order_window, vault
from app.services import public_context as pc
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
    pack = pc.Evidence.model_validate(row.context) if row else None
    saved = row.reports if row else {}
    issue = saved.get("issue")
    memo = (
        dm.checked(dm.Memo.model_validate(row.reports), pack)
        if row and row.reports and pack and not issue
        else None
    )
    if memo and scene.window:
        memo.cautions = order_window.cautions(
            scene.window, memo.zh.model_dump(), memo.en.model_dump()
        )
    if (
        pack
        and not memo
        and scene.symbol != "SPY"
        and "benchmark" not in pack.flags
        and not any(s.kind == "benchmark" for s in pack.sources)
    ):
        pack.flags.append("benchmark")
    preview = saved.get("snapshot") or (
        dm.preview(scene, pack, history=not bool(memo)) if pack else None
    )
    return BriefView(
        scene=scene,
        pack=pack,
        memo=memo,
        configured=bool(req.app.state.deepseek_key),
        persistent=vault.location(req.app.state.settings) is not None,
        issue=issue,
        can_recheck=bool(issue and saved.get("saved")),
        signature=digest(
            [
                scene.identity,
                row.context if row else None,
                dm.VERSION,
                preview,
                saved.get("attempt_id"),
            ]
        ),
        preview_json=json.dumps(preview, ensure_ascii=False, indent=2) if pack else None,
    )


@router.get(ROOT, operation_id="R61")
def current_brief(
    req: Request, db: Db, portfolio_id: UUID, decision_id: UUID
) -> Response[BriefView]:
    p, s, record = find(req, db, portfolio_id, decision_id)
    return respond(req, view(req, s, record), p)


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
        if row and (row.reports or (old.pack and not old.pack.flags)):
            return respond(req, old, p)
        pack = pc.collect(s.symbol, s.cut, s.price, old.pack)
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
        row.context = pack.model_dump(mode="json")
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
        if not item.memo:
            if not any(x.kind in ("market", "earnings") for x in item.pack.sources):
                raise Problem(409, "insufficient_evidence")
            snapshot = row.reports.get("snapshot") or dm.preview(s, item.pack)
            previous = row.reports
            recheck = bool(item.issue and not body.retry_paid)
            if recheck and not item.can_recheck:
                return respond(req, item, p)
            try:
                if recheck:
                    memo = dm.parse_saved(
                        previous["saved"], snapshot, datetime.fromisoformat(previous["at"])
                    )
                else:
                    memo = dm.analyze(req.app.state.deepseek_key, snapshot, now)
            except dm.ReplyProblem as exc:
                # A rejected generation may be billable. Keep only the bounded
                # answer and its snapshot locally, not the credential or headers.
                row.reports = {
                    "issue": exc.reason,
                    "saved": exc.saved,
                    "snapshot": snapshot,
                    "at": previous["at"] if recheck else now.isoformat(),
                    "attempt_id": previous["attempt_id"] if recheck else str(req.state.rid),
                }
            else:
                row.reports = {**memo.model_dump(mode="json"), "snapshot": snapshot}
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
        memo = dm.checked(
            dm.Memo.model_validate(row.reports), pc.Evidence.model_validate(row.context)
        )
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
