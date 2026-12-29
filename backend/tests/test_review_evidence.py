import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal as D
from uuid import uuid4

import pytest

from app.models.positions import Revision
from app.services import decision_memo as dm
from app.services import deepseek as ds
from app.services import order_window as ow
from app.services import public_context as pc
from app.services import review_history as rh

T = datetime(2026, 1, 1, 15, tzinfo=UTC)


def test_previous_failures_have_corrective_evidence():
    w = ow.OrderWindow(
        complete=True,
        quantity_after="0",
        earlier_buy="20",
        recent_buy="18",
        first_loss_share=67,
        prior_count=12,
        lower_adds=3,
        additions_seen=4,
    )
    scene = dm.Scene(
        symbol="UNIT",
        cut=T,
        price=D(15),
        kind="close",
        previous="buy",
        recent_price="lower",
        identity="secret",
        change_pct="-100%",
        window=w,
    )
    facts = dm.preview(scene, pc.Evidence(checked=T))
    assert facts["personal_history"]["prior_orders"] == 12
    assert facts["personal_history"]["lower_adds"] == 3
    assert facts["verified_trade_facts"]["last_add_vs_previous_buy"] == "lower"
    assert facts["verified_trade_facts"]["original_buy_proportion_of_gross_loss_at_sale"] == "67%"
    assert ow.cautions(w, {"verdict": "纠正上次追高加仓"}, {}) == ["add_direction"]
    assert ow.cautions(w, {"verdict": "取消全清并保留底仓"}, {}) == ["unknown_risk_budget"]
    assert not ow.cautions(w, {"verdict": "不能把这次加仓说成追高，也无法认定不该清仓。"}, {})
    scene.symbol = "ELSE"
    assert dm.preview(scene, pc.Evidence(checked=T)) == facts


def test_only_completed_cycles_with_a_real_control():
    def order(minutes, before, after, price, cycle):
        at = T + timedelta(minutes=minutes)
        return (
            "UNIT",
            Revision(
                decision_id=uuid4(),
                cycle_id=cycle,
                first_at=at,
                last_at=at,
                before_quantity=D(before),
                after_quantity=D(after),
                avg_price=D(price),
                filled_quantity=D(abs(after - before)),
            ),
        )

    a, b, c, d, e = (uuid4() for _ in range(5))
    rows = [
        order(-62, 0, 1, 10, a),
        order(-58, 1, 2, 8, a),
        order(-52, 2, 0, 8, a),
        order(-43, 0, 1, 10, b),
        order(-42, 1, 2, 12, b),
        order(-24, 2, 0, 12, b),
        order(-22, 0, 1, 14, c),
        order(0, 1, 0, 20, c),
        order(-1800, 1, 0, 20, d),
        order(-18, 0, 1, 10, e),
        order(-12, 1, 0, 13, e),
    ]
    rows[-1][1].sequence_uncertain = True
    examples = rh.rounds(rows, T)
    assert len(examples) == 2 and "reopen" in examples[0].tags
    assert examples[0].change == 9.0909 and examples[1].change == -11.1111
    assert rh.rounds(rows[:6], T)[0] == examples[0]
    assert rh.rounds(rows[:6], T)[1].reentry_known is False
    assert rh.rounds(rows[:7], T) == rh.rounds(rows[:8], T)
    assert examples[0].triggers["reopen"].decision == rows[3][1].decision_id
    assert examples[1].triggers["lower"].decision == rows[1][1].decision_id
    assert examples[1].triggers["quick"].decision == rows[2][1].decision_id
    for topic in ["quick", "lower"]:
        more = examples + [examples[1].model_copy(update={"tags": ["overnight"]})]
        g = rh.compare(more, topic)
        assert g.matches.count == g.matches.losses == 1
        assert g.others.count == g.others.wins == 1
    assert rh.group([*examples, examples[0]]).contrary_pct == -11.1111


@pytest.mark.parametrize("reply", ["good", "timeout", "empty", "unsupported", "scale"])
def test_coach_charge_scope_and_reuse(api, monkeypatch, reply):
    pid = api.create()
    uri = "/api/v1/portfolios/" + str(pid) + "/coach/focus"
    key = uuid4().hex
    api.app.state.deepseek_key = key
    calls = []
    examples = [
        rh.Example(decision=uuid4(), symbol="UNIT", at=T, minutes=12, change=-2, tags=["quick"]),
        rh.Example(decision=uuid4(), symbol="OTHER", at=T, minutes=35, change=3, tags=[]),
    ]

    def focus(db, ledger, cut):
        return rh.Focus(
            through=cut,
            orders=4,
            examples=examples,
            groups=[rh.compare(examples, "quick")],
            latest=examples[0].decision,
            symbol="UNIT",
        )

    def transport(secret, payload):
        calls.append(payload)
        if reply == "timeout":
            raise TimeoutError
        body = {
            "topic": "quick" if reply != "unsupported" else "lower",
            "zh": {
                "decision": "不能单靠持续时间决定离场。",
                "evidence": "两组各一轮，不能据此锁定时长。",
                "exception": "短单也可能有退出理由。",
                "action": "下一次入场前列明令理由失效的信号。",
            },
            "en": {
                "decision": "Avoid a clock-only exit.",
                "evidence": "A single round each is too little to set a timer.",
                "exception": "Quick exits may be justified.",
                "action": "Define the invalidation signal before entry.",
            },
        }
        if reply == "scale":
            body["en"]["evidence"] = "The typical gain was 300% in the other group."
        text = json.dumps(body) if reply != "empty" else ""
        return json.dumps(
            {
                "choices": [{"finish_reason": "stop", "message": {"content": text}}],
                "usage": {"prompt_tokens": 88, "completion_tokens": 120},
            }
        ).encode()

    monkeypatch.setattr(rh, "focus", focus)
    monkeypatch.setattr(ds, "transport", transport)

    def post(signature, ok=True, **kw):
        return api.c.post(
            uri + "/analyze",
            json={"signature": signature, "consent": ok, **kw},
            headers={"Idempotency-Key": str(uuid4()), "Origin": "http://127.0.0.1:8100"},
        )

    a = api.c.get(uri).json()["data"]
    sig = a["signature"]
    assert a["report"] is None and a["eligible"]
    assert post(sig, False).status_code == 422
    assert post("stale").status_code == 409 and calls == []
    assert post(sig).status_code == 409 and calls == []
    b = post(sig, intent="generate", confirmation_id=a["dispatch"]["confirmation_id"]).json()[
        "data"
    ]
    assert len(calls) == 1
    q = json.loads(calls[0])
    assert q["thinking"] == {"type": "disabled"} and not q["stream"]
    assert not any(
        token in str(q) for token in ("UNIT", "OTHER", key, str(pid), str(examples[0].decision))
    )
    assert json.loads(a["preview_json"]) == json.loads(q["messages"][1]["content"])
    assert post(sig).json()["data"] == b
    assert api.c.get(uri).json()["data"]["report"] == b and len(calls) == 1
    if reply == "good":
        assert b["report"]["topic"] == "quick" and b["input_tokens"] == 88
    else:
        assert b["report"] is None and b["issue"] == (
            "uncertain" if reply == "timeout" else "invalid"
        )
    if reply == "empty":
        after = api.c.get(uri).json()["data"]
        auth = {
            "intent": "regenerate",
            "confirmation_id": after["dispatch"]["confirmation_id"],
            "previous_attempt": b["attempt"],
        }
        assert post(sig, **auth).status_code == 200
        assert post(sig, **auth).status_code == 409 and len(calls) == 2
        return
    examples[0].change = -6
    assert post(sig).status_code == 409 and len(calls) == 1
    assert api.c.get(uri).json()["data"]["report"] is None


def test_cutoff_provenance_pricing_and_meaningful_news(monkeypatch):
    s = dm.Scene(
        symbol="UNIT",
        cut=T,
        price=D(19),
        kind="trim",
        change_pct="-50%",
        previous="buy",
        recent_price="higher",
        identity="untold",
        window=ow.OrderWindow(
            complete=True,
            quantity_after="9",
            opening_shares="12",
            cost="17",
            gross_basis="16",
            fill_result_pct="+1.11%",
        ),
    )

    def source(kind, extract, provider="Independent"):
        return pc.Source(
            kind=kind,
            extract=extract,
            provider=provider,
            published=T - timedelta(days=1),
            title="Example",
            url="https://example.org",
        )

    equity = source("market", "Prior session -1.30%. Execution vs prior close +2.12%.")
    index = source("benchmark", "Prior session -0.10%.")
    rumor = source("news", "Unverified headline only.", "Google News")
    pack = pc.Evidence(sources=[equity, index, rumor], checked=T)
    view = dm.preview(s, pack)
    assert view["market_facts"] == {
        "execution_vs_prior_close": "above",
        "stock_vs_market_prior_session": "weaker",
    }
    assert view["verified_trade_facts"]["shares_after_vs_entry_multiple"] == "0.75"
    assert view["verified_trade_facts"]["sold_part_only_result_pct"] == "+1.11%"
    assert len(view["sources"]) == 2 and "verified news" in view["unavailable"]
    for sentence, reason in [
        ("前一交易日个股跑赢大盘", "market"),
        ("The fill was below the previous close", "market"),
        ("这次减仓后已空仓", "exposure"),
        ("财报将在三天发布", "calendar"),
    ]:
        with pytest.raises(dm.ReplyProblem) as ex:
            dm.verify_claims(sentence, view, "opaque")
        assert ex.value.reason == reason
    index.extract = "Prior session -3.50%."
    changed = dm.preview(s, pack)
    assert changed["market_facts"]["stock_vs_market_prior_session"] == "stronger"
    dm.verify_claims("前一交易日个股跑赢大盘", changed, "opaque")
    # Future news and syndicated duplicates do not become evidence.
    old = source("news", "Actual update")
    new = old.model_copy(update={"published": T, "title": "Later news"})
    other = old.model_copy(update={"url": "https://other.example.org"})
    monkeypatch.setattr(pc, "issuer_host", lambda symbol: ("example.org", "q4"))
    monkeypatch.setattr(pc, "issuer", lambda *a: [new, old, other])
    monkeypatch.setattr(pc, "filing", lambda *a: [source("earnings", "Filed results")])
    monkeypatch.setattr(pc, "headlines", lambda *a: [])
    result = pc.collect("UNIT", T, s.price, pack)
    assert [r.title for r in result.sources if r.kind == "news"] == ["Example"]
    assert dm.preview(s, result)["sources"][-1]["type"] == "earnings"


def test_model_judgment_is_preserved_and_inconsistent_answers_do_not_pass():
    zh = {
        "verdict": "我会保留这次减仓。",
        "strength": "部分卖出降低了敞口。",
        "mistake": "加仓前没有新的需求证据。",
        "why": "当时的披露没有解释复购率变化。",
        "habit": "同股样本太少，不能据此调整持仓。",
        "counter": "个股强于大盘，但不足以验证复购率。",
        "alternative": "先减回原规模，等复购率披露后再评估增加风险。",
        "lesson": "下一次扩仓前先核对续费率是否改善。",
    }
    en = {
        "verdict": "I would keep this trade.",
        "strength": "The partial sale reduced exposure.",
        "mistake": "The add had no new evidence of demand.",
        "why": "The disclosure did not clarify repeat demand.",
        "habit": "The same-stock comparison is too thin to change this decision.",
        "counter": "Relative strength cannot confirm repeat demand.",
        "alternative": "Restore the initial exposure and reassess on the next renewal report.",
        "lesson": "Check for improved renewals before expanding exposure.",
    }
    facts = {
        "decision": "trim",
        "personal_history": {"prior_orders": 0},
        "verified_trade_facts": {"last_add_vs_previous_buy": "lower"},
        "sources": [{"id": 1, "type": "market"}, {"id": 3, "type": "earnings"}],
    }

    def read_report(cn, us, ids):
        text = json.dumps({"action": "keep", "zh": {**zh, **cn}, "en": {**en, **us}, "cited": ids})
        return dm.parse_saved(json.dumps({"content": text}), facts, T)

    report = read_report({}, {}, [1, 3])
    assert report.zh.model_dump() == zh and report.en.model_dump() == en
    assert dm.checked(report, pc.Evidence(checked=T)).zh.why == zh["why"]
    for change, us, refs, issue in [
        ({"habit": ""}, {}, [1, 3], "history"),
        ({"habit": "你经常加仓，值得保持。"}, {}, [1, 3], "history"),
        ({"alternative": "下次你是否会加仓？"}, {}, [1, 3], "vague"),
        ({}, {"lesson": "Manage your risk."}, [1, 3], "vague"),
        ({}, {"verdict": "I would skip this trade."}, [1, 3], "disagree"),
        ({"why": "这次加仓价高于上次，动量不足。"}, {}, [1, 3], "direction"),
        ({"counter": "后来股价反弹说明应该保留原仓。"}, {}, [1, 3], "hindsight"),
        ({}, {}, [3], "citations"),
    ]:
        with pytest.raises(dm.ReplyProblem) as ex:
            read_report(change, us, refs)
        assert ex.value.reason == issue
    w = ow.OrderWindow(earlier_buy="21", recent_buy="17", quantity_after="0")
    assert not ow.cautions(w, {"lesson": "不要追高。"}, {"lesson": "Avoid chasing the rally."})
    assert not ow.cautions(w, {}, {"lesson": "You should have kept a record of the decision."})
    assert ow.cautions(w, {}, {"verdict": "You should have kept the original position."}) == [
        "unknown_risk_budget"
    ]
