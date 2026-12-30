"""Index verified decisions once per ledger revision, then slice at each decision time."""

from bisect import bisect_left
from collections import OrderedDict, defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from statistics import median
from threading import RLock
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field, PrivateAttr
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from app.accelerator import Store, for_db
from app.domain.csv_import import NY, digest
from app.models import Ledger
from app.models.positions import Decision, Revision
from app.services import behavior_paths as paths
from app.services import review_episodes as ep

Topic = Literal[
    "lower", "reopen", "quick", "trim", "overnight", "add", "repeat_lower", "later_lower"
]
TOPICS: tuple[Topic, ...] = (
    "lower",
    "repeat_lower",
    "later_lower",
    "reopen",
    "quick",
    "trim",
    "overnight",
    "add",
)


class Trigger(BaseModel):
    decision: UUID
    at: AwareDatetime


class Example(BaseModel):
    # Used only for an ordinal entry-size comparison. Never serialized.
    _events: tuple[paths.Event, ...] = PrivateAttr(default=())
    _opening: Decimal | None = PrivateAttr(default=None)
    _baseline: ep.Baseline | None = PrivateAttr(default=None)
    _grouped: ep.Baseline | None = PrivateAttr(default=None)
    triggers: dict[Topic, Trigger] = Field(default_factory=dict)
    reentry_known: bool = True
    decision: UUID
    symbol: str
    at: AwareDatetime
    change: float
    minutes: int
    tags: list[Topic]


class Group(BaseModel):
    symbols: int = 0
    count: int = 0
    losses: int = 0
    wins: int = 0
    typical_pct: float | None = None
    contrary_pct: float | None = None


class MatchedCheck(BaseModel):
    pairs: int
    symbols: int
    eligible: int
    supported: bool
    median_gap_pp: float | None = None


class Comparison(BaseModel):
    topic: Topic
    matches: Group
    others: Group


class Sensitivity(BaseModel):
    raw: Comparison
    grouped: Comparison
    changed: int
    matched: MatchedCheck
    grouped_matched: MatchedCheck


class HabitTrend(BaseModel):
    topic: Topic
    count: int
    eligible: int
    stocks: int
    losses: int
    grouped_count: int
    grouped_eligible: int
    recent: int
    recent_eligible: int
    previous: int
    previous_eligible: int
    comparable: bool
    recurrent: bool


class HabitProfile(BaseModel):
    key: str
    version: str = "profile-9"
    closed: int
    stocks: int
    orders: int
    trends: list[HabitTrend]


class Focus(BaseModel):
    profile: HabitProfile | None = None
    sensitivity: Sensitivity | None = None
    closed_count: int | None = None
    symbols: int = 0
    through: AwareDatetime
    orders: int
    examples: list[Example]
    groups: list[Comparison]
    latest: UUID | None
    symbol: str | None


def rounds(
    rows: list[tuple[str, Revision]], cut: datetime, *, first_day: date | None = None
) -> list[Example]:
    """Only score complete, ordered rounds within the window, strictly before cut."""
    from app.services.order_window import valid

    chains: dict[UUID, list[Revision]] = defaultdict(list)
    last: dict[str, Revision] = {}
    reopened: set[UUID] = set()
    result = []
    known: set[UUID] = set()
    oldest = min((r.last_at for _, r in rows if r.last_at and r.last_at < cut), default=cut)
    window_start = first_day or oldest.astimezone(NY).date()
    for symbol, r in sorted(rows, key=lambda pair: pair[1].last_at or cut):
        if not r.last_at or r.last_at >= cut:
            continue
        prev = last.get(symbol)
        last[symbol] = r
        if not r.cycle_id:
            continue
        chain = chains[r.cycle_id]
        chain.append(r)
        if not valid(r) or not r.first_at:
            continue
        # For entries at the left edge we may be missing an earlier sale that day.
        if r.before_quantity == 0 and (
            (not prev and r.first_at.astimezone(NY).date() > window_start)
            or (
                prev
                and valid(prev)
                and prev.last_at
                and prev.last_at < r.first_at
                and prev.after_quantity == 0
            )
        ):
            known.add(r.cycle_id)
        if (
            r.before_quantity == 0
            and prev
            and valid(prev)
            and prev.after_quantity == 0
            and prev.last_at
            and prev.last_at < r.first_at
            and prev.last_at.astimezone(NY).date() == r.first_at.astimezone(NY).date()
        ):
            reopened.add(r.cycle_id)
        if r.after_quantity != 0:
            continue
        first = chain[0]
        if (
            len(chain) < 2
            or first.before_quantity != 0
            or not first.first_at
            or any(not valid(x) for x in chain)
            or any(
                not a.last_at
                or not b.first_at
                or a.last_at >= b.first_at
                or not a.after_quantity
                or a.after_quantity != b.before_quantity
                for a, b in zip(chain, chain[1:], strict=False)
            )
        ):
            continue
        invested = Decimal(0)
        proceeds = Decimal(0)
        prior = None
        triggers: dict[Topic, Trigger] = {}
        cheaper = 0
        adds = trims = 0
        for leg in chain:
            assert leg.before_quantity is not None and leg.after_quantity is not None
            assert leg.first_at
            triggered = Trigger(decision=leg.decision_id, at=leg.first_at)
            if leg.after_quantity > leg.before_quantity:
                invested += leg.avg_price * leg.filled_quantity
                if leg.before_quantity > 0:
                    adds += 1
                    triggers.setdefault("add", triggered)
                if prior is not None and leg.avg_price < prior:
                    cheaper += 1
                    if cheaper >= 2:
                        triggers.setdefault("repeat_lower", triggered)
                    if leg.first_at.astimezone(NY).date() > first.first_at.astimezone(NY).date():
                        triggers.setdefault("later_lower", triggered)
                    triggers.setdefault("lower", triggered)
                prior = leg.avg_price
            else:
                proceeds += leg.avg_price * leg.filled_quantity
                if leg.after_quantity:
                    trims += 1
                    triggers.setdefault("trim", triggered)
        if not invested:
            continue
        minutes = int((r.last_at - first.first_at).total_seconds() // 60)
        tags: list[Topic] = []
        if cheaper:
            tags.append("lower")
            if "repeat_lower" in triggers:
                tags.append("repeat_lower")
            if "later_lower" in triggers:
                tags.append("later_lower")
        if adds:
            tags.append("add")
        if trims:
            tags.append("trim")
        if r.cycle_id in reopened:
            tags.append("reopen")
            triggers["reopen"] = Trigger(decision=first.decision_id, at=first.first_at)
        if r.last_at.astimezone(NY).date() != first.first_at.astimezone(NY).date():
            tags.append("overnight")
            triggers["overnight"] = Trigger(decision=r.decision_id, at=r.first_at)
        elif minutes < 15:
            tags.append("quick")
            triggers["quick"] = Trigger(decision=r.decision_id, at=r.first_at)
        result.append(
            Example(
                decision=r.decision_id,
                triggers=triggers,
                reentry_known=r.cycle_id in known,
                symbol=symbol,
                at=r.last_at,
                minutes=minutes,
                change=round(float(100 * (proceeds - invested) / invested), 4),
                tags=tags,
            )
        )
        result[-1]._events = paths.events(chain, r.cycle_id in reopened, closed=True)
        result[-1]._opening = first.avg_price * first.filled_quantity
        result[-1]._baseline = ep.baseline(ep.legs(chain, False))
        result[-1]._grouped = ep.baseline(ep.legs(chain, True))
    return list(reversed(result))


def group(rows: list[Example]) -> Group:
    if not rows:
        return Group()
    values = [x.change for x in rows]
    mid = median(values)
    opposite = [x for x in values if x * mid < 0]
    return Group(
        count=len(values),
        symbols=len({r.symbol for r in rows}),
        losses=sum(v < 0 for v in values),
        wins=sum(v > 0 for v in values),
        typical_pct=round(mid, 4),
        contrary_pct=min(opposite, key=abs) if opposite else None,
    )


def split(rows: list[Example], topic: Topic) -> tuple[list[Example], list[Example]]:
    # A lower-price add needs an actual add as its control. A quick exit
    # should be compared to other intraday exits, not overnight holdings.
    eligible = [
        r
        for r in rows
        if (topic != "lower" or "add" in r.tags)
        and (topic not in {"repeat_lower", "later_lower"} or "lower" in r.tags)
        and (topic != "quick" or "overnight" not in r.tags)
        and (topic != "reopen" or r.reentry_known)
    ]
    return [r for r in eligible if topic in r.tags], [r for r in eligible if topic not in r.tags]


def compare(rows: list[Example], topic: Topic) -> Comparison:
    matches, others = split(rows, topic)
    return Comparison(topic=topic, matches=group(matches), others=group(others))


def classify(x: Example, topic: Topic, grouped: bool) -> bool | None:
    b = x._grouped if grouped else x._baseline
    if b and topic in ("add", "lower", "repeat_lower", "later_lower"):
        if topic == "add":
            return b.has_add
        if topic == "lower":
            return b.lowers > 0 if b.has_add else None
        if not b.lowers:
            return None
        return b.lowers >= 2 if topic == "repeat_lower" else b.later
    yes, no = split([x], topic)
    return True if yes else False if no else None


def match(rows: list[Example], topic: Topic, grouped: bool = False) -> MatchedCheck:
    """Pre-outcome matching without replacement, not a causal estimate.
    Same instrument, earlier entries within 180d of each other and opening
    outlays within 2x. A repeated add has an additional first-add landmark.
    """
    sides: dict[tuple[str, bool], list[tuple[Example, ep.Baseline]]] = defaultdict(list)
    for x in rows:
        key = classify(x, topic, grouped)
        baseline = x._grouped if grouped else x._baseline
        if key is not None and baseline:
            sides[(x.symbol, key)].append((x, baseline))
    eligible = sum(len(v) for v in sides.values())
    gaps: list[float] = []
    symbols = set()
    for (symbol, side), group_rows in list(sides.items()):
        if not side:
            continue
        peers = sorted(sides.get((symbol, False), []), key=lambda p: (p[1].entry, p[0].decision))
        for x, a in sorted(group_rows, key=lambda p: (p[1].entry, p[0].decision)):
            candidates = []
            for j, (_, b) in enumerate(peers):
                days = abs((a.entry - b.entry).total_seconds()) / 86400
                ratio = max(a.notional, b.notional) / min(a.notional, b.notional)
                if days > 180 or ratio > 2:
                    continue
                if topic == "repeat_lower":
                    if (
                        a.first_lower_day != b.first_lower_day
                        or a.first_lower_gap is None
                        or b.first_lower_gap is None
                        or abs(a.first_lower_gap - b.first_lower_gap) > 3
                    ):
                        continue
                candidates.append((days / 180 + float(ratio - 1), j))
            if not candidates:
                continue
            y, _ = peers.pop(min(candidates)[1])
            gaps.append(x.change - y.change)
            symbols.add(symbol)
    supported = len(gaps) >= 5 and len(symbols) >= 2
    return MatchedCheck(
        pairs=len(gaps),
        symbols=len(symbols),
        eligible=eligible,
        supported=supported,
        median_gap_pp=round(median(gaps), 4) if supported else None,
    )


def sensitivity(rows: list[Example]) -> Sensitivity:
    topic: Topic = "repeat_lower"
    a: list[Example] = []
    b: list[Example] = []
    changed = 0
    for x in rows:
        alt = classify(x, topic, True)
        changed += int(alt != classify(x, topic, False))
        if alt is not None:
            (a if alt else b).append(x)
    return Sensitivity(
        raw=compare(rows, topic),
        grouped=Comparison(topic=topic, matches=group(a), others=group(b)),
        changed=changed,
        matched=match(rows, topic),
        grouped_matched=match(rows, topic, True),
    )


@dataclass(frozen=True)
class Index:
    orders: tuple[tuple[datetime, UUID, str], ...]
    dates: tuple[datetime, ...]
    completed: tuple[Example, ...]
    # Bound to this ledger/revision index, never shared across owners or corrections.
    profiles: OrderedDict[tuple[int, int], HabitProfile] = field(
        default_factory=OrderedDict, compare=False, repr=False
    )

    versions: dict[str, str] = field(default_factory=dict, repr=False, compare=False)
    store: Store | None = field(default=None, repr=False, compare=False)
    namespace: str = ""

    def before(self, cut: datetime) -> list[Example]:
        # A round becomes evidence only once the final sell has completed.
        return list(reversed(self.completed[: bisect_left(self.dates, cut)]))

    def count(self, cut: datetime) -> int:
        return bisect_left(self.orders, (cut, UUID(int=0), ""))


_index: OrderedDict[tuple[object, ...], Index] = OrderedDict()
_lock = RLock()


def index(db: Session, ledger: Ledger) -> Index:
    # Revisions are append-only. A later correction supersedes the old row even
    # when the corrected timestamp falls outside the requested historical window.
    where = (Revision.portfolio_id == ledger.portfolio_id, Revision.ledger_id == ledger.id)
    version = db.execute(select(func.count(), func.max(Revision.data_version)).where(*where)).one()
    key = (db.get_bind(), ledger.owner_id, ledger.portfolio_id, ledger.id, *version)
    with _lock:
        if key in _index:
            _index.move_to_end(key)
            return _index[key]
        # Fetch only revision pointers on change. Rebuild the affected symbols, including
        # their previous exits. A backfill changing the left edge can affect every symbol.
        previous = next((v for k, v in reversed(_index.items()) if k[:4] == key[:4]), None)
        heads = db.execute(
            select(Decision.symbol, Revision.decision_id, Revision.id, Revision.last_at)
            .join(Decision, Decision.id == Revision.decision_id)
            .where(
                *where,
                Decision.ledger_id == ledger.id,
                Decision.portfolio_id == ledger.portfolio_id,
            )
            .ext(distinct_on(Revision.decision_id))
            .order_by(Revision.decision_id, Revision.version.desc())
        ).all()
        orders = tuple(sorted((at, did, sym) for sym, did, _, at in heads if at))
        groups: dict[str, list[UUID]] = defaultdict(list)
        for sym, _, rid, _ in heads:
            groups[sym].append(rid)
        versions = {sym: digest(ids) for sym, ids in groups.items()}
        first = orders[0][0].astimezone(NY).date() if orders else None
        if previous and previous.orders and first == previous.orders[0][0].astimezone(NY).date():
            unchanged = {sym for sym, v in versions.items() if previous.versions.get(sym) == v}
            retained = [x for x in previous.completed if x.symbol in unchanged]
        else:
            unchanged = set()
            retained = []
        affected = [rid for sym, ids in groups.items() if sym not in unchanged for rid in ids]
        if affected:
            rows = [
                (sym, rev)
                for sym, rev in db.execute(
                    select(Decision.symbol, Revision)
                    .join(Decision, Decision.id == Revision.decision_id)
                    .where(*where, Revision.id.in_(affected))
                    .order_by(Revision.decision_id)
                )
            ]
            retained.extend(rounds(rows, datetime.max.replace(tzinfo=UTC), first_day=first))
        closed = tuple(sorted(retained, key=lambda x: (x.at, x.decision)))
        cached = Index(
            orders,
            tuple(x.at for x in closed),
            closed,
            versions=versions,
            store=for_db(db),
            namespace=digest(
                ["behavior-v9.1", ledger.owner_id, ledger.portfolio_id, ledger.id, versions]
            ),
        )
        # Keep summaries and opening notionals locally, never sessions, notes or ORM entities.
        _index[key] = cached
        if len(_index) > 4:
            _index.popitem(last=False)
        return cached


def focus(db: Session, ledger: Ledger, cut: datetime) -> Focus:
    idx = index(db, ledger)
    n = idx.count(cut)
    shared = idx.store
    name = shared.key("focus", [idx.namespace, n, bisect_left(idx.dates, cut)]) if shared else ""
    if shared and (hot := shared.load(name, Focus)):
        hot.through = cut
        return hot
    examples = idx.before(cut)
    groups = [compare(examples, k) for k in TOPICS]
    groups.sort(
        key=lambda g: (not g.matches.count, -min(g.matches.count, g.others.count), -g.matches.count)
    )
    # Return a bounded drill-down, never all account records or one line per order.
    selected: set[UUID] = set()
    for topic in TOPICS:
        cohort = [r for r in examples if topic in r.tags]
        if cohort:
            selected.update(r.decision for r in cohort[:2])
            opposite = next((r for r in cohort if r.change * cohort[0].change < 0), None)
            if opposite:
                selected.add(opposite.decision)
    from app.services import behavior_profile

    result = Focus(
        profile=behavior_profile.build(idx, cut),
        sensitivity=sensitivity(examples),
        through=cut,
        orders=n,
        symbols=len({r.symbol for r in examples}),
        closed_count=len(examples),
        examples=[r for r in examples if r.decision in selected],
        groups=groups,
        latest=idx.orders[n - 1][1] if n else None,
        symbol=idx.orders[n - 1][2] if n else None,
    )
    if shared:
        shared.put(name, result.model_dump_json().encode(), 900)
    return result
