"""Cross-symbol checks on invented orders. No provider or production ledger."""

import json
from copy import deepcopy
from datetime import UTC, datetime, timedelta
from decimal import Decimal as D
from types import SimpleNamespace as NS
from uuid import uuid4

from app.api.trade_briefs import view
from app.models.positions import Revision
from app.services import decision_memo as dm
from app.services import order_window as ow
from app.services import public_context as pc
from app.services import review_history as rh
from app.services import review_reasoning as rr

T = datetime(2025, 3, 14, 16, tzinfo=UTC)


def chain(spec):
    cycle = uuid4()
    before = 0
    rows = []
    for seconds, quantity, price in spec:
        stamp = T + timedelta(seconds=seconds)
        rows.append(
            Revision(
                id=uuid4(),
                decision_id=uuid4(),
                cycle_id=cycle,
                first_at=stamp,
                last_at=stamp,
                before_quantity=D(before),
                after_quantity=D(before + quantity),
                filled_quantity=D(abs(quantity)),
                avg_price=D(str(price)),
                interleaved=False,
                sequence_uncertain=False,
            )
        )
        before += quantity
    return rows


def test_contributions_respect_prior_trims_and_offsets():
    # One quarter was sold before increasing exposure again.
    rows = chain([(0, 8, 50), (66, -2, 55), (180, 2, 30), (800, -4, 40)])
    steps = rr.timeline(rows)
    assert [r.gap_seconds for r in steps] == [None, 66, 114, 620]
    assert steps[0].gross_pnl == "-30.00"
    assert steps[2].gross_pnl == "10.00"
    assert steps[0].share_of_side == "100.00%" and steps[2].share_of_side == "100.00%"
    assert steps[1].gross_pnl is None
    assert sum(D(x.gross_pnl or "0") for x in steps) == -20
    assert steps[3].kind == "trim"
    assert steps[3].sale_gross == "-20.00"
    assert steps[2].kind == "add"
    assert steps[3].vs_last_buy == "+33.33%"
    assert steps[0].kind == "start"
    assert steps[0].sold_weight == "75.00%"
    assert steps[2].sold_weight == "25.00%"
    # Adding future fills must not change the selected sale's allocation.
    assert steps == rr.timeline(rows[:])
    assert not any(x.gross_pnl for x in rr.timeline(rows[:3]))


def test_split_orders_are_not_independent_bets_or_causes():
    rows = chain([(0, 7, 30), (39, 1, 29.8), (77000, 2, 24), (77680, -10, 21)])
    facts = rr.timeline(rows)
    assert [x.share_of_side for x in facts] == ["80.98%", "11.31%", "7.71%", None]
    assert facts[1].gap_seconds == 39
    assert facts[2].new_session is True
    payload = rr.for_model(facts)
    assert len(payload["steps"]) == 4
    assert payload["steps"][-1]["vs_last_buy"] == "-12.50%"
    assert payload["steps"][0]["loss_share"] == "80.98%"
    assert payload["steps"][1]["gap_seconds"] == 39
    assert "gross_pnl" not in str(payload)
    assert not any(str(r.decision_id) in str(payload) for r in rows)
    assert rr.timeline(rows[:-1])[-1].share_of_side is None


def test_history_rates_are_tagged_as_percentage_points():
    w = ow.OrderWindow(
        comparison=rh.Comparison(
            topic="trim",
            matches=rh.Group(count=0),
            others=rh.Group(count=6, typical_pct=0.2468, contrary_pct=-1.24),
        )
    )
    hist = dm.personal_history(w)
    assert hist["closed"]["others"]["typical_pct"] == "+0.2468%"
    assert hist["closed"]["others"]["contrary_pct"] == "-1.24%"
    assert hist["closed"]["matches"]["typical_pct"] is None
    assert hist["closed"]["comparable"] is False


def example_scene():
    steps = rr.timeline(chain([(0, 2, 20), (1800, 3, 18), (6000, -2, 19)]))
    scene = dm.Scene(
        symbol="UNIT",
        cut=steps[-1].at,
        price=D("19"),
        kind="trim",
        change_pct="-40%",
        previous="buy",
        recent_price="higher",
        identity="example",
        window=ow.OrderWindow(
            complete=True,
            sequence=steps,
            comparison=rh.Comparison(
                topic="trim",
                matches=rh.Group(count=0),
                others=rh.Group(count=6, typical_pct=0.2468),
            ),
        ),
    )
    pack = pc.Evidence(
        checked=T,
        sources=[
            pc.Source(
                kind="market",
                provider="feed",
                published=T - timedelta(days=1),
                title="Example",
                extract="Prior session +2.20%. Execution vs prior close -4.15%.",
                url="https://example.org",
            ),
            pc.Source(
                kind="news",
                provider="issuer",
                published=T + timedelta(seconds=1799),
                title="Released",
                extract="New product launch.",
                url="https://example.org/news",
            ),
            pc.Source(
                kind="calendar",
                provider="issuer",
                published=T + timedelta(seconds=1800),
                title="Date",
                event=T.date() + timedelta(days=4),
                extract="Scheduled",
                url="https://example.org/date",
            ),
        ],
    )
    return scene, pack


def test_new_context_respects_the_cutoff_of_each_decision():
    scene, pack = example_scene()
    payload = dm.preview(scene, pack)
    assert [r["available_from_step"] for r in payload["sources"]] == [3, 2, 3]
    assert payload["reference_states"]["last_buy"] == "above"
    assert payload["reference_states"]["entry"] == "below"
    assert "open_vs_prior_close" not in payload["market_facts"]
    assert rr.reference_states(
        {"decision": "start", "order_sequence": {"steps": [{"vs_entry": "+0.00%"}]}}
    ) == {"prior_close": "unknown"}
    assert not rr.assess(
        {"why": "没有数据证明高开。"},
        {"why": "A prior gain of 2.2% cannot establish intraday leadership."},
        payload,
    )
    assert not rr.assess({"habit": "同股的收益中位数为0.25%，样本不足。"}, {}, payload)
    faults = rr.assess(
        {
            "habit": "同股的中位毛收益为24.68%。",
            "why": "当日高开。盘中强于大盘。",
            "lesson": "等价格站上加仓价。",
            "counter": "等待意味着承担财报风险。",
        },
        {"strength": "This trim returned 68.3%."},
        payload,
    )
    assert {q.code for q in faults} == {
        "median",
        "opening",
        "intraday",
        "percentage",
        "condition_met",
        "event_risk",
    }
    assert next(q.verified for q in faults if q.code == "median") == "+0.2468%"
    assert next(q.language for q in faults if q.code == "percentage") == "en"
    assert next(q.language for q in faults if q.code == "opening") == "zh"
    assert (
        rr.assess({"why": "个股当日高开。"}, {"why": "The stock opened higher."}, payload)[
            0
        ].language
        == "both"
    )
    assert not rr.assess(
        {"why": "无法判断高开。", "counter": "持有至财报公布才会承担该事件的风险。"}, {}, payload
    )
    assert not rr.assess(
        {"why": "当日低开。"}, {}, {**payload, "market_facts": {"open_vs_prior_close": "below"}}
    )
    assert (
        rr.assess(
            {"why": "当日高开。"}, {}, {**payload, "market_facts": {"open_vs_prior_close": "below"}}
        )[0].code
        == "opening"
    )


def test_reconsider_changes_with_facts_not_the_security():
    scene, pack = example_scene()
    payload = dm.preview(scene, pack)
    above = rr.TestCondition(reference="entry", relation="above")
    below = rr.TestCondition(reference="entry", relation="below")
    assert not rr.assess({}, {}, payload, above, 2)
    assert rr.assess({}, {}, payload, below, 2)[0].code == "condition_met"
    payload["order_sequence"]["steps"][-1]["vs_entry"] = "+1.99%"
    assert rr.assess({}, {}, payload, above, 2)[0].code == "condition_met"
    assert not rr.assess({}, {}, payload, below, 2)
    assert (
        rr.assess({}, {}, payload, rr.TestCondition(reference="average", relation="above"))[0].code
        == "unverified_trigger"
    )
    assert rr.assess({}, {}, payload, focus=8)[0].code == "unknown_step"
    assert not rr.assess({}, {}, payload, rr.TestCondition(reference="non_price", relation="none"))
    assert not rr.agrees("99", D("0.99"))
    assert rr.metric("NaN") is None


def test_before_open_at_open_and_split_do_not_use_current_bar(monkeypatch):
    stamp = T.replace(hour=13, minute=30)
    ticks = [int((stamp - timedelta(days=k)).timestamp()) for k in (2, 1, 0)]
    quote = {"open": [11, 11, 11], "close": [9, 10, 912], "volume": [111, 222, 8735]}
    feed = {
        "meta": {"symbol": "UNIT", "currency": "USD"},
        "indicators": {"quote": [quote]},
        "timestamp": ticks,
    }
    monkeypatch.setattr(pc, "get", lambda url: {"chart": {"result": [feed]}})
    for cutoff in (stamp - timedelta(minutes=1), stamp):
        assert pc.market("UNIT", cutoff, D("10"))[0].opening_at is None
    src = pc.market("UNIT", stamp + timedelta(seconds=1), D("10"))[0]
    assert src.opening_gap == "+10.00%" and src.opening_at == stamp
    assert "912" not in str(src) and "8735" not in str(src)
    quote["close"][-1] = 418
    quote["volume"][-1] = 7411
    assert pc.market("UNIT", stamp + timedelta(seconds=1), D("10"))[0] == src
    assert not pc.market("UNIT", T, None)[0].opening_gap
    feed["events"] = {"splits": {"0": {}}}
    assert pc.market("UNIT", T, D("10"))[0].opening_gap is None


def test_long_round_keeps_drivers_and_latest_step_without_exporting_ledger():
    rows = chain(
        [(i * 400, 1, (140 if i == 4 else 20 if i == 7 else 90)) for i in range(18)]
        + [(10000, -18, 88)]
    )
    data = rr.for_model(rr.timeline(rows))
    assert 0 < len(data["steps"]) <= 12 and data["omitted"] == 19 - len(data["steps"])
    assert {1, 5, 8, 19} <= {s["ordinal"] for s in data["steps"]}
    assert all(
        not {"at", "quantity", "fill", "gross_pnl", "decision_id"}.intersection(s)
        for s in data["steps"]
    )


def old_answer():
    return dict(
        action="keep",
        cited=[1, 2, 3],
        zh=dict(
            verdict="我会保留减仓。",
            strength="减少波动影响。",
            mistake="加仓的动机无法核实。",
            why="该股高开，公告没有确认收入。",
            alternative="保留原来的仓位规模。",
            lesson="只有确认新订单后才考虑增加风险。",
            habit="缺少同类历史，无法比较。",
            counter="新品发布有利，但仍没有销售数字。",
        ),
        en=dict(
            verdict="I would keep this trim. "
            + "Exposure falls while participation continues. " * 6,
            strength="The sale reduced exposure.",
            mistake="The plan was not documented. "
            + "It may have been part of an existing plan. " * 11,
            why="The product launch does not confirm demand.",
            alternative="Retain the original exposure.",
            lesson="Require disclosed orders before adding risk.",
            habit="No reliable comparison.",
            counter="A new product is encouraging but demand is unknown.",
        ),
    )


def test_long_bilingual_archive_reread_is_offline_and_immutable(monkeypatch):
    scene, pack = example_scene()
    snapshot = dm.preview(scene, pack)
    snapshot.pop("order_sequence")
    for item in snapshot["sources"]:
        item.pop("available_from_step")
    msg = old_answer()
    raw = json.dumps({"content": json.dumps(msg), "input": 1, "output": 2})
    row = NS(
        context=pack.model_dump(mode="json"),
        reports={"snapshot": snapshot, "issue": "sections", "at": T.isoformat(), "saved": raw},
    )
    before = deepcopy(row)
    req = NS(app=NS(state=NS(deepseek_key="", settings=NS(env="test"))))

    def forbidden(*args, **kwargs):
        raise AssertionError("read-only recovery performed external I/O")

    monkeypatch.setattr(dm.deepseek, "transport", forbidden)
    monkeypatch.setattr(pc, "fetch", forbidden)
    result = view(req, scene, row)
    assert result.issue == "quality" and result.recovered and not result.can_recheck
    assert result.memo.en.verdict == msg["en"]["verdict"].strip()
    assert result.memo.en.mistake == msg["en"]["mistake"].strip()
    assert result.memo.zh.model_dump() == msg["zh"]
    assert [a.code for a in result.findings] == ["opening"]
    assert json.loads(result.previous_preview_json) == snapshot
    assert "order_sequence" in json.loads(result.preview_json)
    assert row == before


def test_diagnostic_can_only_show_valid_languages_and_checked_references():
    scene, pack = example_scene()
    payload = dm.preview(scene, pack)
    msg = old_answer()

    def read():
        return dm.readable_parts(json.dumps({"content": json.dumps(msg)}), payload)

    assert set(read()) == {"zh", "en"}
    msg["en"]["lesson"] = ""
    assert set(read()) == {"zh"}
    msg["cited"] = [5]
    assert not read()
    msg["cited"] = [1, 2, 3]
    msg["zh"]["why"] = "https://example.org"
    assert not read()


def test_sale_total_uses_exact_fractions_before_display_rounding():
    steps = rr.timeline(chain([(0, 1, 18), (42, 1, 18), (78, -1, 18.01)]))
    assert steps[-1].sale_gross == "0.01"
    assert [s.gross_pnl for s in steps[:2]] == ["0.01", "0.01"]
    assert "sale_gross" not in str(rr.for_model(steps))
