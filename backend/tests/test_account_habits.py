"""Cross-account evidence from invented transactions. Never contact an AI provider."""

import json
from datetime import timedelta

import pytest

from app.services import account_habits as ah
from app.services import review_history as rh
from app.services import review_reasoning as rr
from app.services.decision_checks import check_habit
from tests.test_review_reasoning import T, chain


def large_history():
    pairs = []
    for i in range(60):
        start = -86400 * (65 - i)
        spec = [
            (start, 4, 50),
            (start + 6, 1, 55 if i % 2 else 40),
            (start + 1000, -5, 60 if i % 2 or i == 0 else 43),
        ]
        pairs.extend((f"STOCK_{i % 5}", leg) for leg in chain(spec))
    return pairs


def index(pairs):
    rounds = tuple(reversed(rh.rounds(pairs, T + timedelta(days=10))))
    orders = tuple(sorted((leg.last_at, leg.decision_id, sym) for sym, leg in pairs))
    return rh.Index(orders, tuple(x.at for x in rounds), rounds)


def test_all_history_includes_earliest_orders_excludes_future_and_current_episode():
    rows = large_history()
    seq = chain([(0, 2, 200), (86400, 1, 150), (90000, -3, 170)])
    overlapping = chain([(-300, 1, 100), (0, -1, 50)])
    recent = chain([(600, 1, 100), (800, -1, 50)])
    idx = index(rows + [("TIME", r) for r in overlapping + recent] + [("NOW", r) for r in seq])
    profile = ah.profile(idx, seq, "NOW", False)
    assert profile.orders == 181 and profile.closed == 60 and profile.symbols == 5
    assert profile.smaller_openings == 60 and profile.recurring[0].topic == "lower"
    assert profile.primary is None or profile.primary.comparison.topic == "trim"
    lower = next(x for x in profile.signals if x.comparison.topic == "lower")
    assert lower.step == 2 and lower.comparison.matches.count == 30
    assert lower.comparison.others.count == 30
    assert lower.comparison.matches.losses == 29 and lower.example_win and lower.example_loss
    assert lower.consistency == "lower" and lower.outside.matches.symbols == 5
    assert (
        lower.size_change == 50 and lower.rebound_before == 33.33 and lower.rebound_after == 22.22
    )
    assert ah.profile(idx, seq[:1], "NOW", False).signals == []
    assert ah.profile(idx, seq[:1], "NOW", False).recurring == profile.recurring
    assert lower in ah.profile(idx, seq[:2], "NOW", False).signals
    payload = json.dumps(ah.for_model(profile))
    assert "rise_to_gross_cost_before_after" in payload and "33.33%" in payload
    for private in [
        "STOCK_",
        str(lower.example_win.decision),
        "TIME",
        "2025-",
        '_opening":',
        "recorded_at",
    ]:
        assert private not in payload
    assert "_opening" not in lower.example_win.model_dump_json()


def test_single_stock_cannot_explain_general_behavior_and_reversal_matters():
    seq = chain([(0, 2, 40), (300, 1, 35)])
    rows = large_history()
    single = ah.profile(index([("ONLY", r) for _, r in rows]), seq, "ONLY", False)
    assert single.recurring == []
    assert (
        single.signals[0].consistency == "limited" and not single.signals[0].outside.matches.count
    )
    for _, r in rows[len(rows) // 2 :]:
        if not r.after_quantity:
            r.avg_price = 110 - r.avg_price
    mixed = ah.profile(index(rows), seq, "ANOTHER", False)
    assert mixed.signals[0].consistency == "mixed"


def test_repeated_lower_is_a_separate_hypothesis_with_a_real_comparator():
    a = chain([(-200000, 1, 12), (-199960, 1, 10), (-99999, 2, 9), (-98000, -4, 8)])
    b = chain([(-90000, 1, 12), (-89960, 1, 11), (-88888, -2, 13)])
    idx = index([("FIRST", r) for r in a] + [("SECOND", r) for r in b])
    for topic in ["repeat_lower", "later_lower"]:
        g = rh.compare(idx.before(T), topic)
        assert g.matches.count == g.others.count == 1 and g.matches.losses == 1
    repeat = ah.profile(idx, chain([(0, 2, 12), (30, 1, 11), (86400, 1, 10)]), "NEW", False)
    path = ah.for_model(repeat)["lower_path"]
    assert path["lower_adds_this_round_so_far"] == 2
    assert path["all_rounds_with_adds"] == 2
    assert path["at_least_two_vs_exactly_one_lower_add"]["matches"]["count"] == 1
    assert ah.triggers(a, False)["repeat_lower"] == [3]
    assert "repeat_lower" not in ah.triggers(a[:2], False)
    assert "later_lower" not in ah.triggers(b, False)
    assert ah.triggers(b[:1], True) == {"reopen": [1]}
    assert ah.triggers(b[:1], False) == {}
    assert ah.profile(idx, b[:1], "SECOND", False).smaller_openings is None


@pytest.mark.parametrize(
    ("text", "issue"),
    [
        ("同股样本只有一笔。", "account_omitted"),
        ("全账户可能反复出现这种行为。", "habit_step"),
        ("全账户2轮对照1轮，第2步可能希望降低成本，也可能是分批。", "habit_sample"),
        ("全账户30轮对照30轮，第2步你就是因为想回本才买的。", "habit_intent"),
        ("全账户30轮对照30轮，第2步可能忽略持仓增加的代价。", "habit_alternative"),
        ("全账户30轮对照30轮，第2步可能更看重降低成本，也可能是计划分批。", None),
        (
            "Across the account, 30 rounds vs 30. At step 2 you might have focused on cost. A planned add could also explain it.",
            None,
        ),
    ],
)
def test_account_link_is_checked_without_inventing_a_motive(text, issue):
    payload = ah.for_model(
        ah.profile(index(large_history()), chain([(0, 1, 50), (10, 2, 39)]), "NEW", False)
    )
    issues = []
    check_habit(text, payload, lambda field, code, a, b: issues.append(code))
    assert issue in issues if issue else not issues
    assert not rr.assess(
        {"habit": "同股样本只有一笔。"}, {}, {"personal_history": {"prior_orders": 6}}
    )


def test_whole_history_summary_is_not_limited_to_drilldowns(monkeypatch, api):
    pid = api.create()
    path = "/" + pid + "/coach/focus"
    assert api.send("GET", path)["orders"] == 0
    idx = index(large_history())
    monkeypatch.setattr(rh, "index", lambda db, ledger: idx)
    d = api.send("GET", path)
    assert d["orders"] == 180 and d["closed_count"] == 60 and d["symbols"] == 5
    assert len(d["examples"]) < d["closed_count"] and "_opening" not in json.dumps(d)
    adds = next(g for g in d["groups"] if g["topic"] == "lower")
    assert adds["matches"]["count"] == 30 and adds["others"]["count"] == 30
    assert "STOCK_" not in d["preview_json"]
