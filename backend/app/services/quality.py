from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.csv_import import digest
from app.models import Ledger, Portfolio
from app.models.imports import Batch, RawRow
from app.models.quality import Checkpoint, Issue, IssueCheck, Release, Snapshot
from app.services.history import Book, books, number, rebuild_decisions, scope

Data = dict[str, Any]


class Evaluation:
    def __init__(self, db: Session, p: Portfolio, lgr: Ledger):
        self.db = db
        self.ids = scope(lgr)
        self.p = p
        self.books = books(db, lgr)
        self.brokers = list(
            db.scalars(
                select(Snapshot).filter_by(**self.ids, source="broker").order_by(Snapshot.as_of)
            )
        )
        self.symbols = sorted(set(self.books) | {r.symbol for r in self.brokers})
        self.open = list(db.scalars(select(Issue).filter_by(**self.ids, resolved_at=None)))
        self.releases = {
            (r.symbol, r.as_of): r for r in db.scalars(select(Release).filter_by(**self.ids))
        }
        self.verified = list(
            db.execute(
                select(Checkpoint, Snapshot)
                .join(Snapshot, Snapshot.id == Checkpoint.reconstructed_id)
                .where(
                    Checkpoint.ledger_id == lgr.id,
                    Checkpoint.portfolio_id == p.id,
                    Checkpoint.quality_status == "verified",
                )
                .order_by(Checkpoint.as_of.desc(), Checkpoint.data_version.desc())
            ).all()
        )

    def latest(self, symbol: str) -> datetime | None:
        b = self.books.get(symbol)
        times = [s.as_of for s in self.brokers if s.symbol == symbol]
        if b:
            if b.opening:
                times.append(b.opening.opening_at)
            if b.steps:
                times.append(b.steps[-1].at)
        return max(times, default=None)

    def evaluate(self, symbol: str, at: datetime, recheck: bool = False) -> Data:
        book = self.books.get(symbol, Book(None, []))
        qty, reason = book.balance(at)
        o = book.opening
        start = o.quantity if o and o.opening_at <= at else None
        broker = next(
            (
                x
                for x in self.brokers
                if x.symbol == symbol and x.as_of == at and x.basis == "trade_date"
            ),
            None,
        )
        external = broker.quantity if broker else None
        diff = external - qty if external is not None and qty is not None else None
        issues = [
            i
            for i in self.open
            if i.symbol in (None, symbol) and (i.as_of is None or i.as_of <= at)
        ]
        blocking = [i for i in issues if not (recheck and i.as_of == at and not i.raw_row_id)]
        status = "unverified"
        blocked = True
        if reason:
            pass
        elif diff is not None and diff != 0:
            status = "mismatch"
            reason = "quantity_mismatch"
        elif blocking:
            reason = (
                "pending_recheck" if not any(i.raw_row_id for i in blocking) else "quarantined_rows"
            )
        else:
            blocked = False
            if diff is None:
                reason = "no_comparable_snapshot"
            else:
                status = "verified"
        verified = next(
            (
                dict(
                    as_of=c.as_of,
                    data_version=c.data_version,
                    quantity=number(s.quantity),
                    checked_at=c.checked_at,
                )
                for c, s in self.verified
                if c.symbol == symbol and c.as_of <= at
            ),
            None,
        )
        return dict(
            symbol=symbol,
            opening_quantity=number(start),
            net_change=number(qty - start if qty is not None and start is not None else None),
            reconstructed_quantity=number(qty),
            broker_quantity=number(external),
            difference=number(diff),
            as_of=at,
            quality_status=status,
            blocked=blocked,
            reason=reason,
            issue_ids=[i.id for i in issues],
            latest_verified=verified,
        )

    def positions(self, at: datetime | None = None, symbol: str | None = None) -> list[Data]:
        result = []
        for s in self.symbols:
            if symbol and symbol != s:
                continue
            cutoff = at or self.latest(s)
            if cutoff:
                result.append(self.evaluate(s, cutoff))
        return result

    def add_issue(
        self,
        key: str,
        code: str,
        symbol: str | None,
        at: datetime | None,
        now: datetime,
        batch: Batch | None,
        row: RawRow | None = None,
    ) -> None:
        if any(i.issue_key == key for i in self.open):
            return
        issue = Issue(
            **self.ids,
            id=uuid4(),
            symbol=symbol,
            as_of=at,
            issue_key=key,
            code=code,
            severity="blocking",
            batch_id=batch.id if batch else None,
            raw_row_id=row.id if row else None,
            opened_version=self.p.data_version,
            last_seen_version=self.p.data_version,
            created_at=now,
            updated_at=now,
            version=1,
        )
        self.db.add(issue)
        self.open.append(issue)

    def record(
        self, symbol: str, at: datetime, now: datetime, batch: Batch | None, recheck: bool = False
    ) -> None:
        version = self.p.data_version
        result = self.evaluate(symbol, at, recheck)
        reason = result["reason"]
        if reason in (
            "quantity_mismatch",
            "negative_position",
            "missing_opening",
            "time_uncertain",
        ):
            key = digest([symbol, at.astimezone(UTC).isoformat(), reason])
            self.add_issue(key, reason, symbol, at, now, batch)
        broker = next(
            (
                s
                for s in self.brokers
                if s.symbol == symbol and s.as_of == at and s.basis == "trade_date"
            ),
            None,
        )
        calculated = Snapshot(
            **self.ids,
            symbol=symbol,
            as_of=at,
            basis="trade_date",
            source="reconstructed",
            quantity=result["reconstructed_quantity"],
            data_version=version,
        )
        self.db.add(calculated)
        self.db.flush()
        c = Checkpoint(
            **self.ids,
            symbol=symbol,
            as_of=at,
            data_version=version,
            reconstructed_id=calculated.id,
            broker_id=broker.id if broker else None,
            difference=result["difference"],
            quality_status=result["quality_status"],
            blocked=result["blocked"],
            reasons=[reason] if reason else [],
            checked_at=now,
            rule_version="1",
        )
        self.db.add(c)
        self.db.flush()
        release = self.releases.get((symbol, at))
        if not release:
            release = Release(**self.ids, symbol=symbol, as_of=at, current_check_id=c.id)
            self.db.add(release)
        else:
            release.version += 1
            release.current_check_id = c.id
        if c.quality_status == "verified":
            release.latest_verified_id = c.id
        for issue in self.open.copy():
            if issue.symbol not in (symbol, None) or issue.as_of not in (None, at):
                continue
            resolved = (
                recheck
                and not c.blocked
                and not issue.raw_row_id
                and (c.quality_status == "verified" or issue.code != "quantity_mismatch")
            )
            if resolved:
                issue.resolved_at = now
                issue.closed_version = version
                self.open.remove(issue)
            if issue.last_seen_version != version:
                issue.last_seen_version = version
                issue.version += 1
                issue.updated_at = now
            self.db.add(
                IssueCheck(
                    **self.ids,
                    issue_id=issue.id,
                    check_id=c.id,
                    result="resolved"
                    if resolved
                    else ("opened" if issue.opened_version == version else "persists"),
                )
            )
        self.db.flush()


def refresh(
    db: Session, p: Portfolio, ledger: Ledger, now: datetime, b: Batch | None = None
) -> None:
    view = Evaluation(db, p, ledger)
    if not b or b.kind != "snapshots":
        rebuild_decisions(db, p, ledger, view.books)
    q = (
        select(RawRow)
        .join(Batch, Batch.id == RawRow.batch_id)
        .where(
            RawRow.ledger_id == ledger.id,
            RawRow.portfolio_id == p.id,
            RawRow.disposition == "quarantined",
            Batch.status == "confirmed",
        )
    )
    if b:
        q = q.where(RawRow.batch_id == b.id)
    for row in db.scalars(q):
        view.add_issue(
            row.row_hash,
            row.reason_code or "invalid_row",
            row.normalized.get("symbol"),
            None,
            now,
            b or db.get(Batch, row.batch_id),
            row,
        )
    for symbol in view.symbols:
        if b and symbol not in b.affected_symbols and not any(i.symbol is None for i in view.open):
            continue
        targets = {r.as_of for r in view.brokers if r.symbol == symbol}
        targets.update(i.as_of for i in view.open if i.symbol == symbol and i.as_of)
        latest = view.latest(symbol)
        if latest:
            targets.add(latest)
        for at in sorted(targets):
            view.record(symbol, at, now, b)
    db.flush()
