"""An order is evidence of execution, not of motive. All cases generated locally."""

import json
from datetime import timedelta
from decimal import Decimal as D

import pytest

from app.services import account_habits as ah
from app.services import order_window as ow
from app.services import public_context as pc
from app.services import review_episodes as ep
from app.services import review_history as rh
from app.services import review_reasoning as rr
from app.services import review_timeline as rt
from tests.test_account_habits import index, large_history
from tests.test_review_reasoning import T, chain, example_scene


def window(spec):
    orders = chain(spec)
    return ow.OrderWindow(
        complete=True,
        sequence=rr.timeline(orders),
        account=ah.profile(index(large_history()), orders, "UNRELATED", False),
    )


@pytest.mark.parametrize(
    "gap,price,merge",
    [
        (300, 99.5, True),
        (301, 99.9, False),
        (1, 99.49, False),
        (0, 100, False),
        (90, 100.51, False),
    ],
)
def test_split_boundaries(gap, price, merge):
    entries = chain([(0, 2, 100), (gap, 3, price)])
    assert bool(ep.interpret(entries, False).bundles) == merge
    assert len(ep.legs(entries, False)) == 2


def test_time_anchor_intervening_sale_and_new_session():
    rows = chain([(0, 5, 100), (210, 1, 99.8), (400, 1, 99.7), (405, -1, 96), (408, 1, 99.8)])
    assert [x.last for x in ep.legs(rows, True)] == [2, 3, 4, 5]
    assert not ep.interpret(chain([(43199, 2, 42), (43220, 1, 42)]), False).bundles


def test_ambiguous_decisions_keep_competing_habits_and_private_sizes():
    w = window([(0, 3, 120), (68, 2, 119.7), (86400, 1, 103), (86600, -1, 108), (86880, -5, 107)])
    a = w.account
    x = ah.for_model(a)
    assert x["interpretation"]["raw_lower"] == 2
    assert x["interpretation"]["grouped_lower"] == 1
    assert x["interpretation"]["status"] == "sensitive"
    signals = x["matches_here"]
    assert len(signals) == len(a.signals) > 3
    assert len({q["step"] for q in signals}) < len(signals)
    assert all("paired" in q for q in signals)
    assert all(
        word not in json.dumps(x)
        for word in ("UNRELATED", "STOCK_", "decision_id", "notional", "_baseline")
    )
    trace = rt.build(w, None, rt.ReviewSettings())
    assert trace.steps[1].role == "possible_split"
    assert trace.steps[2].role == "lower_add" and trace.steps[2].rebound_after
    assert trace.steps[3].role == "restore_size"
    assert trace.steps[4].budget == "unknown"
    assert trace.partial


def test_same_instrument_and_time_matching_never_selects_by_outcome():
    idx = index(large_history())
    items = idx.before(T)
    m = rh.match(items, "lower")
    assert m.supported and m.pairs == 30 and m.symbols == 5
    for row in items:
        row.change = -row.change
    assert rh.match(items, "lower").median_gap_pp == -m.median_gap_pp
    one = rh.match([x for x in items if x.symbol == items[0].symbol], "lower")
    assert one.pairs == 6 and one.median_gap_pp is None
    assert rh.match(items[:1], "lower").pairs == 0


def test_historical_reclassification_changes_both_denominators():
    spec = [(-4800, 3, 20), (-4690, 1, 19.92), (-3000, 1, 19), (-2000, -5, 21)]
    other = [(-7000, 3, 20), (-6990, 1, 19.96), (-6500, -4, 19)]
    rows = index([("ONE", x) for x in chain(spec)] + [("TWO", x) for x in chain(other)]).before(T)
    group = rh.sensitivity(rows)
    assert (group.changed, group.raw.matches.count, group.raw.others.count) == (2, 1, 1)
    assert (group.grouped.matches.count, group.grouped.others.count) == (0, 1)
    assert group.matched.pairs == 0


def test_market_as_of_each_order_and_no_future_surprises():
    scene, pack = example_scene()
    w = scene.window
    w.prior_note_steps = [1]
    src = pack.sources[0]
    day = T.date()
    src.sessions = [
        pc.SessionBar(day=day - timedelta(days=1), close=D("50"), move="+1.23%"),
        pc.SessionBar(day=day, close=882, move="+47.52%", open_at=T, opening_gap="-2.34%"),
    ]
    market = src.model_copy(deep=True)
    market.kind = "benchmark"
    market.sessions[0].move = "-0.44%"
    pack.sources.append(market)
    pack.sector_symbol = "XLF"
    pack.sector = market.model_copy(deep=True)
    pack.sector.sessions[0].move = "+0.66%"
    trace = rt.build(w, pack, rt.ReviewSettings(sector="XLF"))
    first, second, third = trace.steps
    assert first.open_gap is None and third.open_gap == "-2.34%"
    assert first.stock == "+1.23%" and first.market == "-0.44%" and first.sector == "+0.66%"
    assert first.sources == [] and second.sources == [2] and third.sources == [2, 3]
    assert third.earnings_in == 4 and not first.earnings_in
    assert first.note_before and not second.note_before
    result = json.dumps(rt.for_model(trace, rr.for_model(w.sequence)))
    assert not any(
        word in result for word in ("47.52", "882", "note_before", "2025-", "quantity", "fill")
    )
    pack.sector.sessions[0].day -= timedelta(days=1)
    assert rt.build(w, pack, trace.settings).steps[0].sector is None


def test_legacy_pair_before_close_never_uses_future_return():
    src = pc.Source(
        kind="market",
        provider="Yahoo Finance",
        title="STOCK · 48.5 → 53.35 USD",
        published=T + timedelta(hours=4),
        extract="Prior session +10.00%. Execution vs prior close -20.00%.",
        url="https://example.org",
    )
    day = T.date() + timedelta(days=1)
    assert rt.bar(src, T, day) == (None, None, D("48.5"), None)
    assert rt.bar(src, T + timedelta(days=1), day)[1:3] == ("+10.00%", D("53.35"))
    src.extract = "Prior session +10.00%. Fill comparison omitted (large gap or split)."
    assert rt.bar(src, T, day)[2] is None


def test_clarifications_bound_to_step_no_shadow_budget():
    w = window([(0, 2, 10), (120, 3, 11), (400, -5, 11)])
    x = rt.Recollection(step=2, intent="new_risk", weight_pct=16, limit_pct=12)
    settings = rt.ReviewSettings(entries=[x], style="swing")
    assert rt.validate(settings, w)
    assert not rt.validate(rt.ReviewSettings(entries=[x, x]), w)
    assert not rt.validate(rt.ReviewSettings(entries=[x.model_copy(update={"step": 3})]), w)
    trace = rt.build(w, None, settings)
    assert [m.budget for m in trace.steps] == ["unknown", "exceeded", "unknown"]
    data = rt.for_model(trace, rr.for_model(w.sequence))
    assert data["by_step"][1]["recollection"]["intent"] == "new_risk"
    assert "recollection" not in data["by_step"][2]
    with pytest.raises(ValueError):
        rt.ReviewSettings.model_validate({"style": "swing", "notes": "private"})
    with pytest.raises(ValueError):
        rt.ReviewSettings.model_validate({"sector": "https://example.org"})


def test_composite_triggers_and_early_step_not_confused_with_live_price():
    scene, pack = example_scene()
    from app.services.decision_memo import preview

    p = preview(scene, pack)
    cond = rr.TestCondition(reference="last_buy", relation="above", move="hold_remaining")
    cn = {
        "alternative": "第1步先等待站上加仓价。",
        "reconsider": "需收复加仓价且有新公告才维持余仓。",
    }
    findings = {x.code for x in rr.assess(cn, {}, p, cond)}
    assert {"wrong_decision", "compound_missing"} <= findings
    assert "condition_met" not in findings
    cond.event = "disclosure"
    assert not rr.assess({"reconsider": cn["reconsider"]}, {}, p, cond)
    cond.event = "none"
    assert "condition_met" in {
        x.code for x in rr.assess({"reconsider": "站上加仓价时再评估。"}, {}, p, cond)
    }


def test_hypotheses_vs_claims_and_missing_coverage():
    p = {
        "order_sequence": rr.for_model(rr.timeline(chain([(0, 4, 10), (20, 3, 10)]))),
        "decision": "add",
    }
    assert not rr.assess(
        {
            "why": "没有证据说公司没有新消息。",
            "mistake": "须考虑另一种情况。",
            "habit": "可能是分批买入。",
        },
        {
            "mistake": "Consider another possibility.",
            "habit": "A planned staged build is plausible.",
        },
        p,
    )
    issues = {
        x.code
        for x in rr.assess(
            {"why": "该操作属于情绪驱动。公司没有新消息。", "verdict": "相对开盘显著走弱。"}, {}, p
        )
    }
    assert {"motive_claim", "coverage", "opening_unknown"} <= issues


def test_all_earlier_triggers_and_tiered_attribution():
    w = window([(0, 3, 200), (130, 1, 199.5), (380, 1, 185), (460, -5, 190)])
    a = ah.for_model(w.account)
    repeated = next(item for item in a["matches_here"] if item["behavior"].startswith("at least"))
    assert repeated["evidence"] == "depends_on_grouping"
    assert any(item["steps"] == [2, 3] for item in a["matches_here"])
    s = next(x for x in w.account.signals if x.comparison.topic == "lower")
    s.consistency = "higher"
    s.matched = rh.MatchedCheck(pairs=9, symbols=3, supported=True, eligible=21, median_gap_pp=-1)
    assert ah.attribution(s, w.account) == "pairing_changes_direction"
    s.matched.median_gap_pp = 2
    assert ah.attribution(s, w.account) == "consistent_association"
    s.matched.supported = False
    assert ah.attribution(s, w.account) == "insufficient_pairs"


def test_missing_benchmark_and_budget_checked_at_the_referenced_step():
    p = {
        "decision": "add",
        "order_sequence": {"selected_step": 2, "steps": []},
        "decision_path": {
            "by_step": [
                {"step": 1},
                {
                    "step": 2,
                    "sector": "+1.33%",
                    "stock": "-1.10%",
                    "budget": "exceeded",
                    "market": "+0.52%",
                    "recollection": {"limit_pct": 12},
                },
            ]
        },
    }
    text = "超过了仓位上限，且弱于板块。"
    assert not rr.assess({"why": "第2步" + text + "上限为12%。"}, {}, p)
    assert {q.code for q in rr.assess({"why": "第1步" + text + "上个交易日跑输大盘。"}, {}, p)} == {
        "sector_unknown",
        "unverified_limit",
        "previous_unknown",
    }


def test_explicit_sector_refresh_uses_one_cached_chart_and_prior_only(monkeypatch):
    _, pack = example_scene()
    calls = []

    def chart(symbol, cut, price):
        calls.append(symbol)
        src = pack.sources[0].model_copy(deep=True)
        src.kind = "benchmark"
        src.sessions = [pc.SessionBar(day=T.date() - timedelta(days=1), move="+1.24%")]
        return [src]

    monkeypatch.setattr(pc, "market", chart)
    for _ in range(2):
        pc.extend_sessions(pack, "FICT", T, D("10"), "XLF")
    assert calls == ["XLF"] and pack.sector_symbol == "XLF"
    pc.extend_sessions(pack, "FICT", T, D("10"), None)
    assert pack.sector is None and pack.sector_symbol is None


def test_long_position_restores_early_bars_with_a_single_wider_request(monkeypatch):
    earlier = T - timedelta(days=140)
    days = pc.chart_days(earlier, T)
    assert days == 196 and pc.chart_days(T, T) == 49
    _, pack = example_scene()
    src = pack.sources[0]
    src.provider = "Yahoo Finance"
    src.sessions = [pc.SessionBar(day=(T - timedelta(days=2)).date())]
    seen = []

    def chart(symbol, cut, price, *, days):
        seen.append((symbol, days))
        updated = src.model_copy(deep=True)
        updated.sessions.insert(
            0, pc.SessionBar(day=(earlier - timedelta(days=1)).date(), move="-1.50%")
        )
        return [updated]

    monkeypatch.setattr(pc, "market", chart)
    for _ in range(2):
        pc.extend_sessions(pack, "FICT", T, D("10"), None, days=days, refresh_before=earlier.date())
    assert seen == [("FICT", 196)]
    assert rt.bar(pack.sources[0], earlier, T.date())[1] == "-1.50%"
