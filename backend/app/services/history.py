"""Rebuild one ledger from immutable fills. SQL computes running quantities before any joins."""

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, time
from decimal import ROUND_HALF_UP, Decimal, localcontext
from uuid import UUID, uuid4

from sqlalchemy import case, func, insert, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from app.domain.csv_import import NY, digest
from app.models import Ledger, Portfolio
from app.models.imports import Fill, Opening
from app.models.positions import Cycle, Decision, Part, Revision


def number(n: Decimal | None) -> str | None:
    if n is None:
        return None
    raw = format(n, "f")
    return raw.rstrip("0").rstrip(".") if "." in raw else raw


def scope(lgr: Ledger) -> dict[str, UUID]:
    return dict(portfolio_id=lgr.portfolio_id, ledger_id=lgr.id)


@dataclass
class Step:
    fill: Fill
    at: datetime
    before: Decimal | None
    after: Decimal | None
    uncertain: bool
    cycle: UUID | None = None


@dataclass
class Book:
    opening: Opening | None
    steps: list[Step]

    def balance(self, at: datetime) -> tuple[Decimal | None, str | None]:
        if not self.opening or self.opening.opening_at > at:
            return None, "missing_opening"
        qty = self.opening.quantity
        # A later precise trade on the cutoff date must not hide a date-only fill.
        if any(
            s.fill.executed_at is None
            and s.fill.trade_date == at.astimezone(NY).date()
            and self.opening.opening_at < s.at
            and at < s.at
            for s in self.steps
        ):
            return None, "time_uncertain"
        for index, step in enumerate(self.steps):
            if not step.fill.executed_at:
                first = datetime.combine(step.fill.trade_date, time.min, NY)
                if first <= at and (first <= self.opening.opening_at < step.at or at < step.at):
                    return None, "time_uncertain"
            if step.at > at:
                break
            if step.at <= self.opening.opening_at:
                continue
            if step.after is None:
                return None, "time_uncertain"
            qty = step.after
            if (
                step.uncertain
                and index + 1 < len(self.steps)
                and self.steps[index + 1].at == step.at
            ):
                continue
            if qty < 0:
                return None, "negative_position"
        return qty, None


def books(db: Session, lgr: Ledger) -> dict[str, Book]:
    opened = {o.symbol: o for o in db.scalars(select(Opening).filter_by(**scope(lgr)))}
    result = {s: Book(o, []) for s, o in opened.items()}
    ordered = (
        Fill.trade_date,
        Fill.executed_at.nulls_last(),
        Fill.execution_seq.nulls_last(),
        Fill.id,
    )
    net = func.sum(case((Fill.side == "BUY", Fill.quantity), else_=-Fill.quantity)).over(
        partition_by=Fill.symbol, order_by=ordered, rows=(None, 0)
    )
    data = db.execute(
        select(Fill, net).filter_by(**scope(lgr)).order_by(Fill.symbol, *ordered)
    ).all()
    counts = Counter((f.symbol, f.executed_at) for f, _ in data)
    incomplete = {(f.symbol, f.trade_date) for f, _ in data if not f.executed_at}
    excluded: dict[str, Decimal] = defaultdict(Decimal)
    ambiguous = set()
    for f, total in data:
        book = result.setdefault(f.symbol, Book(None, []))
        o = book.opening
        at = f.executed_at or datetime.combine(f.trade_date, time.max, NY)
        uncertain = (f.symbol, f.trade_date) in incomplete or (
            counts[f.symbol, f.executed_at] > 1 and f.execution_seq is None
        )
        before = after = None
        if o:
            if at <= o.opening_at:
                excluded[f.symbol] = total
            elif not f.executed_at and o.opening_at.astimezone(NY).date() == f.trade_date:
                ambiguous.add(f.symbol)
            elif f.symbol not in ambiguous:
                after = o.quantity + (total - excluded[f.symbol])
                before = after - (f.quantity if f.side == "BUY" else -f.quantity)
        book.steps.append(Step(f, at, before, after, uncertain))
    return result


def rebuild_decisions(db: Session, p: Portfolio, lgr: Ledger, all_books: dict[str, Book]) -> None:
    ids = scope(lgr)
    cycles = {
        (x.opening_ref or x.start_fill_ref): x.id
        for x in db.scalars(select(Cycle).filter_by(**ids))
    }
    events = {
        (d.symbol, d.trade_date, d.side, d.grouping_key): d.id
        for d in db.scalars(select(Decision).filter_by(**ids))
    }
    latest = {
        r.decision_id: r
        for r in db.scalars(
            select(Revision)
            .filter_by(**ids)
            .ext(distinct_on(Revision.decision_id))
            .order_by(Revision.decision_id, Revision.version.desc())
        )
    }
    links: list[dict[str, UUID]] = []

    def anchor(symbol: str, ref: UUID, opening: bool) -> UUID:
        if ref not in cycles:
            cycles[ref] = uuid4()
            db.add(
                Cycle(
                    id=cycles[ref],
                    symbol=symbol,
                    opening_ref=ref if opening else None,
                    start_fill_ref=None if opening else ref,
                    **ids,
                )
            )
        return cycles[ref]

    revisions = []
    for symbol, book in all_books.items():
        cycle = (
            anchor(symbol, book.opening.id, True)
            if book.opening and book.opening.quantity > 0
            else None
        )
        orders: dict[str, list[int]] = defaultdict(list)
        for i, s in enumerate(book.steps):
            f = s.fill
            if s.uncertain:
                cycle = None
            elif s.before == 0 and s.after is not None and s.after > 0:
                cycle = anchor(symbol, f.id, False)
            s.cycle = cycle if s.before is not None else None
            if s.after is not None and s.after <= 0:
                cycle = None
            key = f"order:{f.order_id}" if f.order_id else f"fill:{f.fill_id}"
            orders[digest([key, f.side, f.trade_date])].append(i)
        for indices in orders.values():
            parts = [book.steps[i] for i in indices]
            first, last = parts[0], parts[-1]
            f = first.fill
            key = f"order:{f.order_id}" if f.order_id else f"fill:{f.fill_id}"
            group = (symbol, f.trade_date, f.side, key)
            did = events.get(group)
            if not did:
                did = uuid4()
                db.add(
                    Decision(
                        id=did,
                        symbol=symbol,
                        trade_date=f.trade_date,
                        side=f.side,
                        grouping_key=key,
                        order_id=f.order_id,
                        **ids,
                    )
                )
            uncertain = any(s.uncertain for s in parts)
            interleaved = indices[-1] - indices[0] + 1 != len(parts)
            with localcontext() as ctx:
                ctx.prec = 64
                quantity = sum((s.fill.quantity for s in parts), Decimal(0))
                gross = sum((s.fill.quantity * s.fill.price_usd for s in parts), Decimal(0))
                avg = (gross / quantity).quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP)
            values = dict(
                first_at=None if any(not s.fill.executed_at for s in parts) else f.executed_at,
                last_at=last.fill.executed_at,
                before_quantity=None if uncertain else first.before,
                after_quantity=None if uncertain else last.after,
                filled_quantity=quantity,
                avg_price=avg,
                cycle_id=first.cycle if len({s.cycle for s in parts}) == 1 else None,
                sequence_uncertain=uncertain,
                interleaved=interleaved,
            )
            signature = digest([values, [s.fill.id for s in parts]])
            old = latest.get(did)
            if old and signature == old.signature:
                continue
            rid = uuid4()
            revisions.append(
                dict(
                    **ids,
                    **values,
                    id=rid,
                    decision_id=did,
                    signature=signature,
                    data_version=p.data_version,
                    version=old.version + 1 if old else 1,
                )
            )
            links.extend(dict(**ids, revision_id=rid, fill_ref=s.fill.id) for s in parts)
    db.flush()
    if revisions:
        db.execute(insert(Revision), revisions, execution_options={"render_nulls": True})
        db.execute(insert(Part), links)
