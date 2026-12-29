"""Versioned readback and decision-grounding tests on independent, invented orders."""

import json
from copy import deepcopy
from types import SimpleNamespace

import pytest

from app.api import trade_briefs as tb
from app.domain.csv_import import digest
from app.services import decision_memo as dm
from app.services import decision_review as review
from app.services import deepseek as ds
from app.services import public_context as pc
from app.services import review_timeline as rt
from tests.test_review_context import window
from tests.test_review_reasoning import T, example_scene
from tests.test_review_v7 import codes, example_reply, prepared


def packed(body):
    return json.dumps(
        {"input": 300, "output": 400, "content": json.dumps(body, ensure_ascii=False)},
        ensure_ascii=False,
    )


def test_broken_metadata_preserves_each_language_and_never_promotes_original(monkeypatch):
    s, pack = example_scene()
    s.trace = rt.build(s.window, pack, rt.ReviewSettings())
    payload, _ = review.prepare(s, pack)
    body = example_reply()
    body["zh"]["strength"] = "一般"
    body["zh"]["verdict"] = "应保留约37%仓位。"
    body["zh"]["reconsider"] = "再次跌破买入价后重新评估。"
    body["zh"]["mistake"] = "把板块回撤当成唯一依据，忽略了潜在的利好。"
    body["execution"]["choice"] = "Confirm as filled"
    body["next_condition"]["move"] = "A sentence instead of a valid action"
    original = packed(body)
    with pytest.raises(dm.ReplyProblem):
        review.parse(original, payload, T)
    row = SimpleNamespace(
        context=pack.model_dump(mode="json"),
        reports={
            "saved": original,
            "snapshot": payload,
            "at": T.isoformat(),
            "version": "decision-7",
            "issue": "sections",
            "attempt_id": "local",
            "input_tokens": 300,
            "output_tokens": 400,
        },
    )

    def denied(*a, **kw):
        raise AssertionError("offline")

    monkeypatch.setattr(ds, "transport", denied)
    monkeypatch.setattr(pc, "collect", denied)
    request = SimpleNamespace(
        app=SimpleNamespace(
            state=SimpleNamespace(deepseek_key="", settings=SimpleNamespace(env="test"))
        )
    )
    before = digest(row.reports)
    seen = tb.view(request, s, row)
    assert not seen.memo and seen.old_version and seen.changed and not seen.can_recheck
    assert seen.issue == "sections" and seen.raw == json.loads(original)["content"]
    assert seen.dispatch.actions == [] and digest(row.reports) == before
    assert json.loads(seen.previous_preview_json) == payload
    assert {"rating_only", "invented_size", "no_next_action", "motive_claim", "sector_unknown"} <= {
        e.code for e in seen.findings
    }
    for lang in ("zh", "en"):
        assert seen.partial[lang].model_dump() == body[lang]
    # Even losing another field must not hide a legitimate sentence or leak invalid content.
    body["zh"]["habit"] = {"unsupported": "fragment"}
    body["en"]["counter"] = "<script>"
    recovered = review.readable(packed(body))
    assert not recovered["zh"].habit and not recovered["en"].counter
    assert recovered["zh"].verdict == body["zh"]["verdict"]
    assert not review.readable('{"content":"[]"}')


def example_profile():
    p = prepared()
    p["personal_history"] = {
        "id": "ref",
        "n": [18, 30],
        "topic": "trim",
        "groups": "partial sale vs single exit",
        "step": 3,
        "path": {
            "action": "trim",
            "same": 4,
            "situations": 15,
            "repeat": True,
            "stocks": 2,
            "same_flipped_cost_buy": [2, 9],
            "prior_add": {"action": "add_lower", "step": 2, "same": 8, "situations": 19},
        },
    }
    b = example_reply()
    b["zh"]["habit"] = (
        "加仓后这类减仓出现 4/15，反向情境为 2/9。可能为了锁定收益，也可能是按计划收回风险，之前的仓位上限能区分。"
    )
    b["en"]["habit"] = (
        "After an add you trimmed in 4/15 similar rounds versus 2/9 in the opposite state. This could protect gains or follow a prior plan. Check the original size limit."
    )
    b["behavior_id"] = "ref"
    b.pop("behavior")
    b.pop("earlier_review")
    q = b.pop("execution")
    b.update(cost=q["cost"], evidence_ids=q["evidence_ids"])
    return p, b


def test_grounding_is_bound_by_an_explicit_reference_and_the_actual_words():
    p, b = example_profile()
    orig = deepcopy(b)
    assert not codes(b, p)
    assert b == orig
    m = review.parse(packed(b), p, T)
    assert m.version == "decision-8" and m.judgment["behavior"]["n"] == [18, 30]
    assert m.judgment["execution"]["choice"] == b["action"]
    for kw in [
        {"behavior_id": "wrong"},
        {"behavior_id": None},
        {"execution": {}},
        {"behavior": {"n": 18}},
        {"action": "do the same"},
    ]:
        with pytest.raises(dm.ReplyProblem):
            review.parse(packed({**b, **kw}), p, T)
    b["zh"]["habit"] = "这可能是一个计划，无法证明。"
    assert {"path_missing", "intent_test"} <= codes(b, p)
    b["zh"]["habit"] = orig["zh"]["habit"].replace("4/15", "15/4")
    assert "path_missing" in codes(b, p)
    b["zh"]["habit"] = orig["zh"]["habit"].replace("2/9", "2/900")
    assert "path_counts" in codes(b, p)
    b["zh"]["habit"] = orig["zh"]["habit"]
    b["zh"]["reconsider"] = "如果出现新消息就重新评估。"
    assert "no_next_action" in codes(b, p)
    b["zh"]["alternative"] = "我会卖出一部分，保留其余敞口，代价是错过部分反弹。"
    assert "invented_size" not in codes(b, p)


def test_a_percent_elsewhere_is_not_approval_for_an_arbitrary_position():
    p, b = example_profile()
    p["decision_path"]["rows"][-1][3] = "+12.00%"
    p["decision_path"]["rows"][-1][5] = None
    b["zh"]["why"] = "板块上涨12%，市场预期改善。"
    b["zh"]["verdict"] = "我会保留约12%仓位。"
    assert {"invented_size", "stock_not_sector"} <= codes(b, p)
    b["zh"]["why"] = "没有板块数据，个股上涨12%不能推断行业表现。"
    b["zh"]["verdict"] = "实际保留60%，这笔减仓有理由。"
    assert not {"invented_size", "stock_not_sector", "sector_unknown"} & codes(b, p)
    b["zh"]["strength"] = "中等：证据不足。"
    assert "rating_only" in codes(b, p)


@pytest.mark.parametrize(
    "spec",
    [
        [(0, 2, 30)],
        [(0, 2, 30), (700, 5, 20)],
        [(0, 2, 30), (840, 2, 27), (1040, -2, 32)],
        [(0, 2, 30), (65, 2, 29.99), (87000, 3, 23), (88800, -7, 22)],
    ],
)
def test_path_is_from_selected_order_not_a_security_name(spec):
    s, pack = example_scene()
    s.window = window(spec)
    s.kind = s.window.sequence[-1].kind
    s.trace = rt.build(s.window, pack, rt.ReviewSettings())
    p, err = review.prepare(s, pack)
    assert not err and p["personal_history"]["path"]["step"] == len(spec)
    assert p["decision_frame"]["selected"] == len(spec)
    assert all(
        value not in json.dumps(p)
        for value in (
            "CASE_",
            "STOCK_",
            "decision_id",
            "account_id",
            "quantity",
            "supporting",
            "against",
        )
    )
    s.symbol = "FICTIONAL"
    assert review.prepare(s, pack)[0]["personal_history"] == p["personal_history"]


def test_recall_compression_preserves_the_original_intent_and_all_positions(monkeypatch):
    s, pack = example_scene()
    items = [
        rt.Recollection(step=i, intent=v, weight_pct=0.5 * i, limit_pct=4)
        for i, v in enumerate(["new_position", "new_risk", "reduce_risk"], 1)
    ]
    s.trace = rt.build(s.window, pack, rt.ReviewSettings(entries=items))
    cost = review.rd.ceiling
    monkeypatch.setattr(
        review.rd,
        "ceiling",
        lambda prompt, p: cost(prompt, p) if p["intent"].get("columns") else 5000,
    )
    payload, blocked = review.prepare(s, pack)
    assert not blocked
    r = payload["intent"]
    assert [dict(zip(r["columns"].split(","), row, strict=True)) for row in r["recalled"]] == [
        i.model_dump() for i in items
    ]
