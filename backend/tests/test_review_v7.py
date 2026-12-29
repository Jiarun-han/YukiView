"""Synthetic replay at decision time. No brokerage files, model or public feeds."""

import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal as D
from uuid import uuid4

import pytest

from app.services import account_habits as ah
from app.services import coach_focus as cf
from app.services import decision_checks as dc
from app.services import decision_review as v7
from app.services import deepseek as ds
from app.services import order_window as ow
from app.services import public_context as pc
from app.services import review_dispatch as rd
from app.services import review_episodes as ep
from app.services import review_history as rh
from app.services import review_timeline as rt
from tests.test_review_context import window
from tests.test_review_reasoning import T, chain, example_scene
from tests.test_trade_briefs import example_api


def test_b03_sentinel_and_broken_chains():
    rows = chain([(i, 1, 10) for i in range(102)])
    assert ow.chain_issue(rows[:101]) is None
    assert ow.chain_issue(rows) == "history_limit"
    assert ow.chain_issue(rows[1:3]) == "unknown_opening"
    assert ow.chain_issue([rows[0], rows[2]]) == "quantity_gap"
    rows[0].last_at = rows[1].first_at
    assert ow.chain_issue(rows[:2]) == "overlap"
    rows[0].last_at = None
    assert ow.chain_issue(rows[:2]) == "invalid_time"


@pytest.mark.parametrize("price,direction", [(125, "up"), (120, "flat"), (90, "down")])
def test_d03_cost_and_previous_buy_are_independent(price, direction):
    w = window([(0, 2, 100), (500, 2, 140), (1000, 1, price)])
    point = rt.build(w, None, rt.ReviewSettings()).steps[-1]
    assert point.role == "lower_add" and point.mean_direction == direction
    assert point.relative_change == "+25.00%"


def source(kind="earnings", delta=-1, **updates):
    return pc.Source.model_validate(
        dict(
            {
                "kind": kind,
                "provider": "issuer",
                "title": "q",
                "url": "https://example.org",
                "extract": "Revenue grew 3%",
                "published": T + timedelta(seconds=delta),
            },
            **updates,
        )
    )


def test_b01_b02_step_clock_conflicts_and_unverified_stories():
    w = window([(0, 2, 120), (800, 1, 150)])
    rows = [
        source(),
        source(delta=0, extract="Revenue fell 2%"),
        source(delta=800),
        source("news", precision="date"),
        source("news", provider="Google News"),
        source("market", -86400, extract="Prior session +2.00%."),
        source("benchmark", -172800, extract="Prior session +4.00%."),
    ]
    a, b = rt.build(w, pc.Evidence(sources=rows, checked=T), rt.ReviewSettings()).steps
    assert a.sources == [1] and b.sources == []
    assert b.evidence_state["1"] == "conflict" and b.evidence_state["5"] == "unverified"
    assert a.market is None and a.stock == "+2.00%" and b.stock_age_days == 1
    assert a.evidence_state["2"] == "not_yet_public"
    assert b.evidence_state["3"] == "not_yet_public"


def test_d04_d05_sale_matched_to_exit_not_previous_add():
    for last, side in [(-4, "matches"), (-12, "others")]:
        w = window([(0, 8, 90), (400, 4, 80), (800, last, 95)])
        frame = w.sequence[-1].frame
        assert frame.retained_of_pre_sale == ("66.67%" if last == -4 else "0.00%")
        assert frame.after_vs_entry == ("100.00%" if last == -4 else "0.00%")
        # No usable exit sample is preferable to a comparison about buying.
        result = ah.selected(w.account, 3)
        assert result.get("topic") in (None, "trim")
        if "id" in result:
            assert result["side"] == side and result["step"] == 3
            assert result["id"] != result.get("counter", {}).get("id")
        assert "UNRELATED" not in json.dumps(result)


def example_reply():
    return dict(
        selected_step=3,
        kind="trim",
        action="keep",
        execution={"step": 3, "choice": "keep", "cost": "Give up some upside", "evidence_ids": [1]},
        retention={
            "basis": "pre_sale",
            "percent": 60,
            "reason": "Keep exposure while reducing incremental risk",
        },
        earlier_review=None,
        behavior=None,
        next_condition={
            "event": "disclosure",
            "reference": "non_price",
            "relation": "none",
            "move": "reduce",
            "after_reset": False,
        },
        zh=dict(
            verdict="这次减仓合理。",
            strength="减少了新增风险。",
            mistake="没有明显错误，无法确认比例最优。",
            why="上一日反弹不能证明需求持续。",
            habit="缺少匹配历史，无法确认当时的动机。",
            counter="新品可能带来需求。",
            alternative="我会卖出一部分，保留其余敞口，代价是错过部分反弹。",
            reconsider="下次披露若确认订单下降，重新评估并减少剩余仓位。",
            lesson="追加前先写下退出条件。",
        ),
        en=dict(
            verdict="This trim was reasonable.",
            strength="It reduced incremental exposure.",
            mistake="No clear error. Optimal size is unknown.",
            why="The prior bounce cannot establish sustained demand.",
            habit="No comparable history to infer intent.",
            counter="A new product could support demand.",
            alternative="I would sell part and keep the rest at the cost of missing some upside.",
            reconsider="Reduce the remainder if the next release confirms fewer orders.",
            lesson="Define an exit trigger before adding.",
        ),
    )


def prepared():
    s, p = example_scene()
    s.trace = rt.build(s.window, p, rt.ReviewSettings())
    payload, why = v7.prepare(s, p)
    assert why is None
    return payload


def codes(body, payload=None):
    p = payload or prepared()
    m = v7.parse(json.dumps({"content": json.dumps(body)}), p, T)
    return {f.code for f in v7.findings(m, p)}


@pytest.mark.parametrize(
    "language,text",
    [
        ("zh", "若当时执行第二步，应先确认预算。"),
        ("zh", "应等预算确认再加仓。"),
        ("en", "If executing step 2, review the budget before adding."),
        ("en", "I would skip the earlier purchase."),
    ],
)
def test_d06_wrong_remedy_even_when_heading_is_correct(language, text):
    body = example_reply()
    assert not codes(body)
    body[language]["alternative"] = text
    assert "wrong_decision" in codes(body)
    assert dc.off_target(text, 3, "trim")
    body[language]["alternative"] = example_reply()[language]["alternative"] + " " + text
    assert "wrong_decision" not in codes(body)


def test_d01_d02_d04_d05_empty_history_and_position_states():
    s, pack = example_scene()
    for reopened in (False, True):
        w = window([(0, 2, 10)])
        w.account = ah.profile(rh.Index((), (), ()), chain([(0, 2, 10)]), "EXAMPLE", reopened)
        s.kind = "start"
        s.window = w
        w.pattern = "reentry" if reopened else "start"
        s.cut = T
        s.trace = rt.build(w, pack, rt.ReviewSettings())
        p, reason = v7.prepare(s, pack)
        assert not reason and "id" not in p["personal_history"]
        assert p["decision_path"]["rows"][0][1] == ("reentry" if reopened else "entry")
        assert p["intent"]["recalled"] == [] and "retained_of_pre_sale" not in p["decision_frame"]
    body = example_reply()
    body["retention"]["percent"] = 150
    assert "sections" == invalid(body)
    body["retention"]["percent"] = 50
    assert "retention_basis" in codes(body)
    body["retention"]["percent"] = 60
    body["earlier_review"] = {
        "step": 1,
        "evidence_ids": [2],
        "alternative": "Wait for market confirmation",
    }
    assert "source_scope" in codes(body)
    body["earlier_review"]["step"] = 3
    assert "wrong_decision" in codes(body)
    body = example_reply()
    body["kind"] = "close"
    body["retention"]["percent"] = 0
    p = prepared()
    p["decision_frame"].update(
        kind="close", retained_of_pre_sale="0.00%", possible_next_moves=["stay_flat", "reenter"]
    )
    assert "invalid_move" in codes(body, p)
    body["next_condition"]["move"] = "stay_flat"
    assert "invalid_move" not in codes(body, p)


def invalid(body):
    with pytest.raises(v7.dm.ReplyProblem) as ex:
        v7.parse(json.dumps({"content": json.dumps(body)}), prepared(), T)
    return ex.value.reason


def test_b02_b06_source_denial_budget_and_language_conflict(monkeypatch):
    s, p = example_scene()
    p.sources = [
        source("news", verified=False),
        source("benchmark", -86400, extract="Prior session +1.00%."),
    ]
    s.trace = rt.build(s.window, p, rt.ReviewSettings())
    assert v7.prepare(s, p)[1] == "stock_or_earnings"
    p.sources.extend([source(), source(extract="decline")])
    s.trace = rt.build(s.window, p, rt.ReviewSettings())
    assert v7.prepare(s, p)[1] == "stock_or_earnings"
    p.sources.append(source("market", -86400, extract="Prior session -1.00%."))
    s.trace = rt.build(s.window, p, rt.ReviewSettings())
    assert [r["type"] for r in v7.prepare(s, p)[0]["sources"]] == ["benchmark", "market"]
    body = example_reply()
    body["en"]["alternative"] = "I would skip this trim and keep the entire position."
    assert "language_conflict" in codes(body)
    body = example_reply()
    body["zh"]["why"] = "当天没有公告。"
    assert "coverage" in codes(body)
    for k, (limit, _) in rd.LIMITS.items():
        payload = {"x": ""}
        payload["x"] = "a" * (limit - rd.ceiling("prompt", payload))
        assert not rd.plan(k, "test", "prompt", payload, True).blocked
        payload["x"] += "b"
        assert rd.plan(k, "test", "prompt", payload, True).blocked == "over_budget"
    monkeypatch.setattr(rd, "ceiling", lambda *a: 4001)
    assert v7.prepare(s, p)[1] == "over_budget"
    monkeypatch.setattr(rd, "ceiling", lambda *a: None)
    assert v7.prepare(s, p)[1] == "estimate_unavailable"


def test_h05_no_cross_topic_or_denominator_reuse():
    body = example_reply()
    p = prepared()
    h = {"step": 3, "id": "scope1", "topic": "trim", "n": [10, 20]}
    body["behavior"] = dict(h)
    p["personal_history"] = {
        **h,
        "counter": {"id": "scope2", "method": "paired", "gap_pp": 1.2, "pairs": 7},
    }
    assert not codes(body, p)
    for k, v in [("id", "scope2"), ("topic", "add"), ("step", 1), ("n", [20, 10])]:
        body["behavior"] = {**h, k: v}
        assert "control_scope" in codes(body, p)
    body["behavior"] = dict(h)
    body["zh"]["habit"] = "可能来自配对，差值为 1.1 个百分点。"
    assert "control_scope" in codes(body, p)
    body["zh"]["habit"] = "可能只是历史关联，配对差值为 1.2 个百分点。"
    assert "control_scope" not in codes(body, p)


@pytest.mark.parametrize("mode", ["timeout", "crash", "malformed"])
def test_b04_b05_authorization_recheck_and_committed_reservation(api, monkeypatch, mode):
    path = example_api(api)
    api.app.state.deepseek_key = uuid4().hex
    calls = []

    def mock(key, data):
        calls.append(1)
        if mode == "timeout":
            raise TimeoutError
        return json.dumps(
            {
                "choices": [{"finish_reason": "stop", "message": {"content": "{}"}}],
                "usage": {"prompt_tokens": 12, "completion_tokens": 2},
            }
        ).encode()

    monkeypatch.setattr(ds, "transport", mock)
    monkeypatch.setattr(
        pc,
        "collect",
        lambda sym, cut, *a: pc.Evidence(
            checked=cut,
            sources=[
                source("market", published=cut - timedelta(days=1), extract="Prior session +1.00%.")
            ],
        ),
    )

    def send(action, obj):
        return api.c.post(
            path + "/" + action,
            json=obj,
            headers={"Idempotency-Key": str(uuid4()), "Origin": "http://127.0.0.1:8100"},
        )

    def get():
        return api.c.get(path).json()["data"]

    view = send("sources", dict(signature=get()["signature"], consent=True)).json()["data"]
    body = dict(
        signature=view["signature"],
        intent="generate",
        consent=True,
        confirmation_id=view["dispatch"]["confirmation_id"],
    )
    if mode == "crash":
        # Simulate termination *after* reservation by failing the enclosing transaction.
        def rollback(*a):
            calls.append(1)
            raise RuntimeError("interrupted outer transaction")

        monkeypatch.setattr(v7.dm, "completion", rollback)
        try:
            assert send("analyze", body).status_code >= 500
        except RuntimeError:
            pass
    else:
        assert send("analyze", body).status_code == 200
    view = get()
    if mode == "malformed":
        assert view["can_recheck"] and view["reply_input"] == 12
        req = {
            "consent": True,
            "intent": "read_saved",
            "signature": view["signature"],
            "previous_attempt": view["dispatch"]["attempt"],
        }
        assert send("analyze", req).status_code == 200
        assert get()["raw"] == view["raw"]
    else:
        assert view["dispatch"]["status"] in ("unknown", "processing")
        assert view["dispatch"]["may_be_charged"]
    assert send("analyze", body).status_code == 409
    assert calls == [1]


@pytest.mark.parametrize(
    "pairs,symbols,days,scale,gap,allowed",
    [
        (4, 2, 180, 2, 3, False),
        (5, 1, 180, 2, 3, False),
        (5, 2, 180, 2, 3, True),
        (5, 2, 181, 2, 3, False),
        (5, 2, 180, 2.01, 3, False),
        (5, 2, 180, 2, 3.01, False),
    ],
)
def test_h04_paired_median_boundaries(pairs, symbols, days, scale, gap, allowed):
    examples = []
    for i in range(pairs):
        for same in (True, False):
            x = rh.Example(
                decision=uuid4(),
                symbol="B" + str(i % symbols),
                at=T,
                change=2 if same else -1,
                minutes=20,
                tags=["add", "lower"],
            )
            x._baseline = ep.Baseline(
                T if same else T - timedelta(days=days),
                D(str(scale)) if same else D(1),
                True,
                2 if same else 1,
                False,
                True,
                -1 - gap if same else -1,
            )
            examples.append(x)
    check = rh.match(examples, "repeat_lower")
    assert check.supported == allowed
    assert check.median_gap_pp == (3 if allowed else None)


@pytest.mark.parametrize("return_price", [75, 125])
def test_h03_d02_reentry_does_not_depend_on_loss(return_price):
    legs = chain([(0, 2, 100), (800, -2, return_price)]) + chain([(801, 1, 103), (1701, -1, 102)])
    current, earlier = rh.rounds([("EXAMPLE", x) for x in legs], T + timedelta(days=1))
    assert "reopen" in current.tags and not earlier.reentry_known
    assert "quick" not in current.tags and "quick" in earlier.tags
    assert rh.split([current, earlier], "reopen") == ([current], [])
    assert rh.split([current, earlier], "quick") == ([earlier], [current])
    assert ow.pattern(legs[2], legs[1]) == "reentry"


def test_h03_scoped_coach_has_no_silent_fallback():
    rows = [
        rh.Example(decision=uuid4(), symbol="A", at=T, minutes=10, change=i + 1, tags=tags)
        for i, tags in enumerate([[], ["add"], ["trim"], ["add", "trim"]])
    ]
    data = rh.Focus(
        through=T,
        orders=9,
        latest=None,
        symbol=None,
        examples=rows,
        groups=[rh.compare(rows, k) for k in rh.TOPICS],
    )
    all_view = cf.prepare(data, "ledger", True)
    one = cf.prepare(data, "ledger", True, "trim")
    missing = cf.prepare(data, "ledger", True, "repeat_lower")
    assert not all_view.dispatch.blocked and not one.dispatch.blocked
    assert set(json.loads(one.preview_json)["groups"]) == {"trim"}
    assert (
        all_view.signature != one.signature
        and missing.dispatch.blocked == "no_control"
        and not missing.eligible
    )


def test_b01_date_precision_dst_and_inapplicable_earlier_source():
    stamp = datetime(2025, 3, 10, 3, 59, tzinfo=UTC)
    date_only = source("news", precision="date", published=datetime(2025, 3, 9, 5, tzinfo=UTC))
    assert rt.status(date_only, [date_only], stamp) == "not_yet_public"
    assert rt.status(date_only, [date_only], stamp + timedelta(minutes=1)) == "usable"
    body = example_reply()
    body["zh"]["lesson"] = "注意风险。"
    assert "missing_judgment" in codes(body)
    body = example_reply()
    body["en"]["alternative"] += " At step 2."
    body["zh"]["alternative"] += " 这是第3步。"
    assert "language_conflict" in codes(body)


def test_b04_expired_or_replaced_confirmation_has_no_dispatch(api, monkeypatch):
    path = example_api(api)
    api.app.state.deepseek_key = uuid4().hex
    monkeypatch.setattr(ds, "transport", lambda *a: pytest.fail("unexpected paid request"))
    monkeypatch.setattr(
        pc,
        "collect",
        lambda sym, cut, *a: pc.Evidence(
            checked=cut,
            sources=[
                source("market", published=cut - timedelta(days=1), extract="Prior session +1.00%.")
            ],
        ),
    )

    def send(action, obj):
        return api.c.post(
            path + "/" + action,
            json=obj,
            headers={"Idempotency-Key": str(uuid4()), "Origin": "http://127.0.0.1:8100"},
        )

    first = api.c.get(path).json()["data"]
    view = send("sources", dict(signature=first["signature"], consent=True)).json()["data"]
    body = dict(
        signature=view["signature"],
        intent="generate",
        consent=True,
        confirmation_id=view["dispatch"]["confirmation_id"],
    )
    clock = api.app.state.clock
    try:
        api.app.state.clock = lambda: clock() + timedelta(minutes=11)
        assert send("analyze", body).status_code == 409
    finally:
        api.app.state.clock = clock
    edited = send("settings", {"signature": view["signature"], "settings": {"style": "swing"}})
    assert edited.status_code == 200
    assert send("analyze", body).status_code == 409
    assert api.c.get(path).json()["data"]["attempts"] == 0
