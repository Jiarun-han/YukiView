"""V9 local generation boundary. No broker rows, network requests or provider credentials."""

import json
from copy import deepcopy
from datetime import timedelta

import pytest

from app.services import account_habits as ah
from app.services import behavior_profile as bp
from app.services import decision_memo as dm
from app.services import decision_profile as dp
from app.services import decision_review as review
from app.services import review_audit
from app.services import review_history as rh
from app.services import review_reasoning as rr
from app.services import review_timeline as rt
from tests.test_behavior_paths import setup_history
from tests.test_review_reasoning import T, chain, example_scene
from tests.test_review_v7 import example_reply
from tests.test_review_v8 import packed

BUY = [(0, 6, 40), (740, 4, 33)]
TRIM = BUY + [(1360, -4, 39)]
CLOSE = TRIM + [(1820, -6, 42)]


def test_profile_is_order_independent_and_cached_per_prefix():
    idx = setup_history([CLOSE] * 5 + [[(0, 4, 50), (950, -4, 45)]] * 4)
    snap = bp.build(idx, T)
    assert snap.closed == 9 and snap.stocks == 9 and len(snap.trends) == 8
    for topic, n, eligible in [
        ("lower", 5, 5),
        ("add", 5, 9),
        ("trim", 5, 9),
        ("repeat_lower", 0, 5),
    ]:
        row = next(x for x in snap.trends if x.topic == topic)
        assert (row.count, row.eligible) == (n, eligible)
        assert not row.comparable
    future = bp.build(idx, T + timedelta(days=6))
    assert future == snap and len(idx.profiles) == 1
    future.trends.clear()
    assert len(bp.build(idx, T).trends) == 8
    first = bp.build(idx, idx.dates[-1])
    assert first.closed == 8 and first.key != snap.key
    for spec in (BUY, TRIM, CLOSE):
        p = ah.profile(idx, chain(spec), "OTHER", False)
        assert p.baseline == snap
    # A different ledger with the same counts must not reuse this profile.
    assert bp.build(setup_history([CLOSE] * 9), T).key != snap.key


def test_link_counts_the_same_add_immediately_before_the_first_comparable_sale():
    other = BUY + [(1360, -10, 39)]
    extra = BUY + [(980, 1, 29), (1360, -5, 39), (1820, -6, 42)]
    idx = setup_history([CLOSE] * 2 + [other, extra])
    a = ah.profile(idx, chain(TRIM), "ALT", False)
    x = a.path
    assert x.same == 3 and x.prior.same == 4 and x.repeat and x.prior.repeat
    assert x.linked.count == 2 and x.linked.eligible == 3 and not x.linked.recurrent
    assert x.linked.losses == 0
    assert ah.profile(idx, chain(CLOSE), "ALT", False).path.linked is None
    assert ah.profile(idx, chain(BUY), "ALT", False).path.linked is None
    assert ah.profile(setup_history([CLOSE] * 4), chain(TRIM), "ALT", False).path.linked.recurrent


def test_profile_groups_splits_and_requires_both_observation_windows():
    with_split = [(0, 6, 40), (30, 4, 39.99), (840, -10, 35)]
    idx = setup_history(([with_split] * 4 + [CLOSE] * 4 + [[(0, 1, 20), (590, -1, 22)]] * 4) * 6)
    base = bp.build(idx, T)
    adds = next(x for x in base.trends if x.topic == "add")
    assert adds.comparable and adds.recent_eligible == 30 and adds.previous_eligible == 42
    assert adds.count == 48 and adds.grouped_count == 24
    assert adds.losses == 24 and adds.eligible == adds.grouped_eligible == 72
    prof = ah.profile(idx, chain(with_split), "ALT", False)
    assert not prof.path.linked
    assert prof.path.prior.action == "possible_split"


def pair():
    history = [CLOSE] * 3 + [BUY + [(1360, -10, 39)], BUY + [(1200, -10, 30)]]
    s, pack = example_scene()
    rows = chain(TRIM)
    s.window.sequence = rr.timeline(rows)
    s.window.account = ah.profile(setup_history(history), rows, "OTHER", False)
    s.cut = rows[-1].first_at
    s.trace = rt.build(s.window, pack, rt.ReviewSettings())
    preview, blocked = review.prepare(s, pack)
    assert not blocked
    h = preview["personal_history"]
    b = example_reply()
    b.update(behavior_id=h["id"], evidence_ids=[1], retained_pct=60)
    for k in ("execution", "retention", "behavior", "earlier_review"):
        b.pop(k)
    b["zh"].update(
        habit="过去较低价加仓有5/5，减回首次股数是3/4。你可能想收回新增风险，也可能是按计划止盈，事前的目标股数可以区分。",
        counter="相反价格环境中也有0/1，样本太少。",
        mistake="同样操作不代表重复犯错，缺少证据确认违反计划。",
    )
    b["en"].update(
        habit="Lower adds occurred in 5/5, and a return to initial size in 3/4. It might be cutting added risk or a planned trim. Check the original size limit.",
        counter="The opposite state had 0/1, too little to infer intent.",
        mistake="No evidence of a repeated error or plan breach.",
    )
    return preview, b


def test_bilingual_contract_preserves_selected_action_and_aggregates_only():
    p, b = pair()
    original = deepcopy(p)
    h = p["personal_history"]
    assert h["path"]["opposite"] == [0, 1] and "below cost" in h["path"]["same_action_when"]
    assert h["same_round_pair"]["count"] == 3
    assert dp.binding(h)["n"] == [3, 1]
    assert all(
        v not in json.dumps(h)
        for v in ("CASE", "symbol", "decision_id", "trigger_id", "note", "entry_price")
    )
    m = review.parse(packed(b), p, T)
    assert m.version == "decision-9"
    assert m.judgment["execution"]["cost"] == b["en"]["alternative"]
    assert not review.findings(m, p)
    assert p == original
    for invalid in [dict(behavior_id="other"), dict(retention=None), dict(cost="invented")]:
        with pytest.raises(dm.ReplyProblem):
            review.parse(packed({**b, **invalid}), p, T)
    with pytest.raises(dm.ReplyProblem):
        review.parse(packed(example_reply()), p, T)


def test_failed_original_checked_even_without_a_parsable_memo():
    p, b = pair()
    b["zh"].update(
        strength="good",
        habit="path.same 3/4，反向买入0/1。",
        mistake="无。",
        alternative="按计划减仓，原因是restore_size。",
        reconsider="下一步是reduce。",
        why="平仓次数多说明波动大。",
    )
    b["next_condition"].update(reference="none", move="hold_remaining")
    b["en"]["habit"] = "Actual ratio 3/4, opposite 0/1."
    original = packed(b)
    with pytest.raises(dm.ReplyProblem):
        review.parse(original, p, T)
    parts = review.readable(original)
    assert parts["zh"].habit == b["zh"]["habit"]
    found = review_audit.audit(parts, p, review.bind_response(b, p))
    codes = {x.code for x in found}
    assert {
        "move_conflict",
        "prior_frequency",
        "opposite_action",
        "plan_assumed",
        "frequency_as_volatility",
        "rating_only",
        "mixed_language",
        "internal_label",
    } <= codes
    assert "opposite_missing" not in codes


def test_repeated_pattern_and_causal_error_are_independent():
    p, b = pair()
    p["personal_history"]["same_round_pair"].update(recurrent=False, eligible=0, count=0)
    b["zh"].update(
        habit="你一贯加仓后清仓，是稳定模式。",
        mistake="你又犯了同样的错误。",
        alternative="当时不在第2步加仓。",
    )
    observed = {x.code for x in review.findings(review.parse(packed(b), p, T), p)}
    assert {
        "wrong_decision",
        "unlinked",
        "error_assumed",
        "tradeoff_missing",
        "prior_frequency",
    } <= observed


def test_legacy_checks_preserve_denominators_and_source():
    p, b = pair()
    p["personal_history"] = {"topic": "trim", "counter": {"method": "paired", "gap_pp": -0.31}}
    b["cost"] = "Gave back the entire 166.67% pre-sale gain. Sells 40% of entry shares."
    b["zh"]["counter"] = "配对显示卖出相对继续持有差 0.31 个百分点。"
    codes = {x.code for x in review_audit.audit(review.readable(packed(b)), p, b)}
    assert {"size_as_gain", "sale_base", "holding_control"} <= codes


@pytest.mark.parametrize("spec", [[BUY[0]], BUY, TRIM, CLOSE])
def test_pre_entry_freeze_survives_future_orders_and_unrelated_tickers(spec):
    pairs = setup_history([CLOSE] * 4)
    extra = setup_history([])
    later = chain([(s + 3600, q, v) for s, q, v in CLOSE])
    extra_rows = rh.rounds([("FUTURE", r) for r in later], T + timedelta(days=1))
    other = rh.Index(
        extra.orders, (*pairs.dates, extra_rows[0].at), (*pairs.completed, *extra_rows)
    )
    selected = chain(spec)
    a = ah.profile(pairs, selected, "ALPHA", False)
    b = ah.profile(other, selected, "BETA", False)
    assert a.baseline == b.baseline
    assert dp.evidence(a, len(spec)) == dp.evidence(b, len(spec))


def test_same_situation_outcomes_have_their_own_denominator_and_time_boundary():
    low = BUY + [(1360, -10, 47)]
    high = [(0, 6, 40), (740, 4, 43), (1360, -10, 36)]
    split = [(0, 6, 40), (58, 4, 39.99), (1360, -10, 36)]
    current = chain(BUY)
    idx = setup_history([low] * 5 + [high] * 4 + [split])
    a = ah.profile(idx, current, "EDGE", False)
    x = a.path
    assert (x.situations, x.same, x.losses) == (10, 5, 0)
    assert (x.contrast.other, x.contrast.other_losses) == (4, 4)
    assert x.contrast.state == "lower"
    assert dp.evidence(a, 2)["path"]["peer_round_losses"] == "4/4"
    assert ah.profile(idx, chain(high[:2]), "EDGE", False).path.contrast.state == "higher"
    assert ah.profile(idx, chain(split[:2]), "EDGE", False).path.contrast.state == "sensitive"
    assert (
        ah.profile(setup_history([low, high]), current, "EDGE", False).path.contrast.state
        == "limited"
    )


def test_actionable_advice_cannot_be_a_vague_or_unrelated_command():
    p, b = pair()
    b["en"].update(alternative="I would sell part and keep the rest.", mistake="None.")
    m = review.parse(packed(b), p, T)
    assert {"tradeoff_missing", "no_error_review"} <= {x.code for x in review.findings(m, p)}
