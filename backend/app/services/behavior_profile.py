"""Descriptive account history, independent of the order being explained or the model."""

from bisect import bisect_left
from datetime import datetime
from threading import RLock

from app.domain.csv_import import digest
from app.services import review_history as rh

_lock = RLock()
RECENT = 30


def _trend(rows: list[rh.Example], topic: rh.Topic) -> rh.HabitTrend:
    matched, other = rh.split(rows, topic)
    split = [rh.classify(x, topic, True) for x in rows]
    recent = rh.split(rows[:RECENT], topic)
    previous = rh.split(rows[RECENT:], topic)
    stocks = len({r.symbol for r in matched})
    return rh.HabitTrend(
        topic=topic,
        count=len(matched),
        eligible=len(matched) + len(other),
        stocks=stocks,
        losses=sum(x.change < 0 for x in matched),
        grouped_count=split.count(True),
        grouped_eligible=len(rows) - split.count(None),
        recent=len(recent[0]),
        recent_eligible=sum(map(len, recent)),
        previous=len(previous[0]),
        previous_eligible=sum(map(len, previous)),
        comparable=all(
            len(s) >= 3 and len({x.symbol for x in s}) >= 2 for s in (*recent, *previous)
        ),
        recurrent=len(matched) >= 3 and stocks >= 2,
    )


def build(index: rh.Index, before: datetime) -> rh.HabitProfile:
    """One local snapshot per distinct historical prefix. No selected symbol, outcome or network."""
    end = bisect_left(index.dates, before)
    orders = index.count(before)
    key = end, orders
    with _lock:
        cache = index.profiles
        store = index.store
        shared = store.key("profile", [index.namespace, key]) if store else ""
        if key not in cache and store and (hit := store.load(shared, rh.HabitProfile)):
            if hit.orders == orders and hit.closed == end and hit.version == "profile-9":
                cache[key] = hit
        if key not in cache:
            rows = index.before(before)
            trends = [_trend(rows, topic) for topic in rh.TOPICS]
            trends.sort(key=lambda t: (not t.recurrent, -t.count, -t.stocks, t.topic))
            cache[key] = rh.HabitProfile(
                key=digest(["profile-9", orders, [(r.decision, r.at) for r in rows], trends]),
                closed=len(rows),
                stocks=len({r.symbol for r in rows}),
                orders=orders,
                trends=trends,
            )
            if store:
                store.put(shared, cache[key].model_dump_json().encode(), 3600)
        if len(cache) > 48:
            cache.popitem(last=False)
        cache.move_to_end(key)
        return cache[key].model_copy(deep=True)
