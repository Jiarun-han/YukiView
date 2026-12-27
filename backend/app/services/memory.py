from datetime import datetime, time, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.csv_import import NY, digest
from app.errors import Problem
from app.models import Ledger, Record
from app.models.memory import Evidence, Item, Job, Link, Note
from app.models.positions import Decision, Revision
from app.schemas.review import Document, Packet, Thesis

from .history import scope


def own[T: Record](db: Session, ledger: Ledger, m: type[T], id: UUID) -> T:
    row = db.scalar(select(m).filter_by(**scope(ledger), id=id))
    if not row:
        raise Problem(404, "not_found")
    return row


def order(db: Session, ledger: Ledger, id: UUID, v: int | None = None) -> tuple[Decision, Revision]:
    d = own(db, ledger, Decision, id)
    q = select(Revision).filter_by(**scope(ledger), decision_id=id)
    r = db.scalar(
        (q.filter_by(version=v) if v is not None else q).order_by(Revision.version.desc())
    )
    if not r:
        raise Problem(404, "not_found")
    return d, r


def notes(
    db: Session,
    ledger: Ledger,
    symbol: str | None,
    at: datetime,
    history: bool = False,
    cycle: UUID | None = None,
) -> list[Note]:
    q = select(Note).filter_by(**scope(ledger)).where(Note.recorded_at <= at)
    if symbol is not None:
        q = q.filter_by(symbol=symbol)
    if cycle:
        q = q.filter_by(cycle_id=cycle)
    rows = list(db.scalars(q.order_by(Note.recorded_at.desc(), Note.version.desc(), Note.id)))
    if history:
        return rows
    latest: dict[UUID, Note] = {}
    for n in rows:
        latest.setdefault(n.note_key, n)
    return [n for n in latest.values() if not n.closed_at]


def doc(e: Evidence, t: datetime | None = None) -> Document:
    data = {k: getattr(e, k) for k in Document.model_fields if k not in ("late", "published_at")}
    return Document(
        **data,
        published_at=e.published_at.isoformat()
        if e.precision == "second"
        else e.published_at.astimezone(NY).date().isoformat(),
        late=t is not None and e.ingested_at >= t,
    )


def cutoff(d: Decision, r: Revision) -> datetime:
    return r.first_at or datetime.combine(d.trade_date, time.min, NY)


def packet(
    db: Session, ledger: Ledger, d: Decision, r: Revision, view: str, now: datetime
) -> Packet:
    t = cutoff(d, r)
    rows = db.scalars(
        select(Evidence)
        .join(Link, Link.evidence_id == Evidence.id)
        .filter(
            Evidence.portfolio_id == ledger.portfolio_id,
            Link.ledger_id == ledger.id,
            Evidence.symbol == d.symbol,
            Evidence.ingested_at <= now,
            Evidence.published_at <= now,
        )
        .order_by(Evidence.published_at.desc(), Evidence.version.desc(), Evidence.id)
    )
    early: dict[str, Document] = {}
    late: dict[str, Document] = {}
    skip = []
    for e in rows:
        if e.precision == "day" and e.published_at.astimezone(NY).date() == t.astimezone(NY).date():
            skip.append("Same day · publication time unknown")
            continue
        if e.published_at < t:
            early.setdefault(e.evidence_key, doc(e, t))
        elif view == "later":
            late.setdefault(e.evidence_key, doc(e))
        else:
            skip.append("Not strictly before first execution")
    before = [
        n
        for n in notes(db, ledger, d.symbol, t - timedelta(microseconds=1))
        if n.kind == "thesis" and n.cycle_id in (None, r.cycle_id) and n.decision_id in (None, d.id)
    ]
    before.sort(key=lambda n: n.decision_id != d.id)
    if view == "later":
        before.extend(
            n
            for n in notes(db, ledger, d.symbol, now)
            if n.recorded_at >= t and n.decision_id in (None, d.id)
        )
    return Packet(
        cutoff=t if view == "then" else now,
        public_evidence=list(early.values()),
        later_evidence=list(late.values()),
        user_records=[Thesis.model_validate(n) for n in before],
        snapshot_available=False,
        exclusions=skip,
    )


def stamp(db: Session, ledger: Ledger, symbol: str) -> str:
    return digest(
        [
            sorted(
                str(i) for i in db.scalars(select(m.id).filter_by(**scope(ledger), symbol=symbol))
            )
            for m in (Note, Evidence)
        ]
    )


def schedule(
    db: Session, ledger: Ledger, kind: str, source: UUID, at: datetime, version: int = 1
) -> Job:
    key = f"{source}:{version}"
    job = Job(
        **scope(ledger), kind=kind, dedup_key=key, payload={"source": str(source)}, available_at=at
    )
    db.add(job)
    db.flush()
    return job


def attach(db: Session, ledger: Ledger, e: Evidence) -> None:
    db.add(e)
    db.flush()
    db.add(Link(**scope(ledger), evidence_id=e.id))
    if e.kind == "earnings":
        schedule(db, ledger, "earnings", e.id, max(e.ingested_at, e.published_at))


def save_note(db: Session, ledger: Ledger, n: Note) -> None:
    db.add(n)
    db.flush()
    if n.review_at and not n.closed_at and n.kind == "thesis":
        schedule(db, ledger, "thesis", n.id, n.review_at)


def due(db: Session, ledger: Ledger, j: Job, now: datetime) -> None:
    src = UUID(j.payload["source"])
    if j.kind == "wake":
        item = own(db, ledger, Item, src)
        if item.status == "snoozed" and item.snoozed_until and item.snoozed_until <= now:
            item.status = "pending"
            item.snoozed_until = None
            item.version += 1
        return
    if j.kind == "thesis":
        n = own(db, ledger, Note, src)
        if n not in notes(db, ledger, n.symbol, now):
            return
        symbol = n.symbol
        reason = n.condition or n.body
    else:
        e = own(db, ledger, Evidence, src)
        symbol = e.symbol
        reason = e.label
        prior = list(
            db.scalars(
                select(Evidence.id).filter_by(
                    **scope(ledger), symbol=symbol, evidence_key=e.evidence_key
                )
            )
        )
        previous = db.scalar(
            select(Item).filter_by(**scope(ledger), rule=j.kind).where(Item.source_id.in_(prior))
        )
        if previous:
            if own(db, ledger, Evidence, previous.source_id).version < e.version:
                previous.source_id = e.id
                previous.reason = reason
                previous.version += 1
            return
    if not db.scalar(select(Item).filter_by(**scope(ledger), rule=j.kind, source_id=src)):
        db.add(
            Item(
                **scope(ledger),
                symbol=symbol,
                rule=j.kind,
                source_id=src,
                reason=reason,
                event_at=j.available_at,
            )
        )
