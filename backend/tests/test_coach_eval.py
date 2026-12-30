"""Contract tests. All model calls are offline stubs with generated inputs."""

import json
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Receipt
from app.models.bench import CoachCase, CoachTrace
from app.services import deepseek as ds
from app.services import replay
from app.services.coach_regression import safe
from app.services.coach_scoring import grade

ROOT = "/api/v1/portfolios/"
F = {
    "basis": "gross",
    "rounds": "5",
    "replayed": "3",
    "actual_per_1k": "-2",
    "capped_per_1k": "-4",
    "actual": "-450.23",
    "capped": "-323.26",
    "difference": "126.97",
    "max_benefit": "93",
    "example_name": "private",
}
IDEA = ds.Interpretation(
    verdict="Test exposure separately from third entry timing.",
    explanation="A smaller position may reduce the loss even with worse timing.",
    challenge="Only closed cycles enter this purchase comparison, so the loss pattern may change.",
    experiment="Before the third purchase log profit and rationale, then at exit compare return per unit for actual and first two purchases. If actual is higher, reject the timing penalty.",
    evidence=["actual_per_1k", "capped_per_1k"],
)
VAGUE = IDEA.model_copy(update={"experiment": "Stay patient and keep a trading journal."})


def test_quality_is_not_word_count_or_just_a_citation():
    f = ds.outbound(F)
    assert safe(f) and not safe({**f, "actual": "-104.22"})
    assert not safe({"reason": "free text"}) and not safe({"buys": "personal text"})
    assert grade(f, IDEA).status == "ready"
    assert grade(f, VAGUE).status == "incomplete"
    wrong = IDEA.model_copy(update={"explanation": "Fewer purchases improved capital efficiency."})
    assert grade(f, wrong).reason == "efficiency"
    invalid = IDEA.model_copy(update={"experiment": "If a purchase improves, compare the price."})
    assert not grade(f, invalid).checks["reject"]
    weak = IDEA.model_copy(update={"experiment": IDEA.experiment.replace("per unit ", "")})
    assert not grade(f, weak).checks["design"]
    assert grade({**f, "capped_per_1k": "3"}, wrong).reason is None
    review = IDEA.model_copy(update={"explanation": "这一轮已清仓，盈利确定。"})
    assert grade({"state": "open"}, review).reason == "open"
    assert grade({"state": "open", "later_closed": "positive"}, review).reason is None
    assert (
        grade(
            {"state": "open"}, review.model_copy(update={"explanation": "不能认为这一轮已清仓。"})
        ).reason
        is None
    )
    f2 = {"cash_change": "positive", "state": "open"}
    assert (
        grade(f2, IDEA.model_copy(update={"explanation": "现金来自记账方法。"})).reason == "basis"
    )
    assert (
        grade(
            f2, IDEA.model_copy(update={"explanation": "The remaining extra shares are risky."})
        ).reason
        == "extra"
    )
    assert (
        grade(f2, IDEA.model_copy(update={"experiment": "You should buy the next dip."})).reason
        == "orders"
    )


def send(api, path, body, idempotency=None, expected=200):
    response = api.c.post(
        path,
        json=body,
        headers={"Origin": "http://127.0.0.1:8100", "Idempotency-Key": str(idempotency or uuid4())},
    )
    assert response.status_code == expected, response.text[:300]
    return response.json().get("data")


def test_review_freeze_replay_feedback_and_isolation(api, monkeypatch):
    track = "/evaluations/deepseek"
    pid = api.create()
    root = ROOT + pid
    url = root + track
    other = ROOT + api.create("other") + track
    token = uuid4().hex
    api.app.state.deepseek_key = token
    calls = []

    def backend(key, payload):
        assert key == token
        req = json.loads(payload)
        assert req["thinking"] == {"type": "disabled"}
        assert json.loads(req["messages"][-1]["content"]) == ds.outbound(F)
        assert all(
            x not in payload.decode()
            for x in (pid, token, "private", "-450.23", "Stay patient", "vague", "coach-1")
        )
        calls.append(req["messages"][0]["content"])
        text = IDEA if ds.PRACTICE in calls[-1] else VAGUE
        return json.dumps(
            {"choices": [dict(finish_reason="stop", message={"content": text.model_dump_json()})]}
        ).encode()

    monkeypatch.setattr(ds, "transport", backend)
    monkeypatch.setattr(replay, "portfolio", lambda _: F)

    def read():
        return api.c.get(url).json()["data"]

    assert read()["exercises"] == []
    view = {"day": api.now.date().isoformat(), "lang": "en"}
    ins = root + "/insights"
    sig = api.c.get(ins, params=view).json()["data"]["signature"]
    body = {"focus": view, "signature": sig, "consent": True}
    out = send(api, ins + "/generate", body)
    same = send(api, ins + "/generate", body)
    assert len(calls) == 2 and same["trace_id"] != out["trace_id"]
    assert len(read()["exercises"]) == 1
    ex = read()["exercises"][0]
    assert len(ex["entries"]) == 2 and ex["source_id"] == out["trace_id"]
    assert ex["fields"] == ds.outbound(F)
    assert read()["pending"] == 0 and ex["seal"]
    assert api.c.get(other).json()["data"]["exercises"] == []
    vote = dict(trace_id=out["trace_id"], judgement="vague")
    send(api, other + "/feedback", vote, expected=404)
    send(api, url + "/feedback", vote)
    assert any(r["vote"] == "vague" for r in read()["exercises"][0]["entries"])
    pay = dict(case_id=ex["case_id"], seal=ex["seal"], consent=True)
    send(api, url + "/play", {**pay, "consent": False}, expected=422)
    send(api, url + "/play", {**pay, "seal": "0" * 64}, expected=409)
    send(api, other + "/play", pay, expected=404)
    assert (
        api.c.post(url + "/play", json=pay, headers={"Idempotency-Key": str(uuid4())}).status_code
        == 403
    )
    assert len(calls) == 2
    monkeypatch.setattr(replay, "portfolio", lambda _: (_ for _ in ()).throw(AssertionError()))
    once = uuid4()
    run = send(api, url + "/play", pay, once)
    assert run == send(api, url + "/play", pay, once)
    assert len(calls) == 4 and calls[0] in calls[2:] and len(set(calls)) == 2
    data = read()
    assert token not in json.dumps(data)
    pair = [r for r in data["exercises"][0]["entries"] if r["round_id"] == run["round_id"]]
    assert {r["origin"]: r["grade"]["status"] for r in pair} == {"A": "incomplete", "B": "ready"}
    assert pair[0]["prompt_hash"] != pair[1]["prompt_hash"]
    send(api, url + "/feedback", {"trace_id": pair[0]["id"], "judgement": "incorrect"})
    assert len(read()["exercises"]) == 1
    monkeypatch.setattr(ds, "transport", lambda *a: b"")
    next_pair = send(api, url + "/play", pay)
    results = read()["exercises"][0]["entries"]
    failed = [x for x in results if x["round_id"] == next_pair["round_id"]]
    assert len(failed) == 2 and all(
        r["grade"]["status"] == "error" and not r["answer"] for r in failed
    )
    # Already used two individual calls and two pairs, including unsuccessful responses.
    monkeypatch.setattr(ds, "transport", lambda *a: pytest.fail("over-budget call"))
    blocked = api.c.post(
        url + "/play",
        json=pay,
        headers={"Origin": "http://127.0.0.1:8100", "Idempotency-Key": str(uuid4())},
    )
    assert blocked.status_code == 429 and blocked.headers["Retry-After"] == "60"
    assert blocked.json()["error"]["code"] == "ai_rate_limit"
    assert run == send(api, url + "/play", pay, once)
    with Session(api.engine) as db, db.begin():
        case = db.get(CoachCase, UUID(ex["case_id"]))
        case.manifest = {**case.manifest, "inputs": {"buys": "free text"}}
    send(api, url + "/play", pay, expected=409)


def test_positive_control_negative_feedback_and_verified_recovery(api, monkeypatch):
    path = ROOT + api.create()
    ins = path + "/insights"
    url = path + "/evaluations/deepseek"
    monkeypatch.setattr(replay, "portfolio", lambda _: F)
    api.app.state.deepseek_key = uuid4().hex
    monkeypatch.setattr(ds, "interpret", lambda *a: IDEA)
    focus = {"day": api.now.date().isoformat(), "lang": "en"}
    sig = api.c.get(ins, params=focus).json()["data"]["signature"]
    body = {"focus": focus, "signature": sig, "consent": True}
    out = send(api, ins + "/generate", body)

    def read():
        return api.c.get(url).json()["data"]

    assert read()["exercises"][0]["case_id"] is None
    with Session(api.engine) as db, db.begin():
        db.delete(db.get(CoachTrace, UUID(out["trace_id"])))
        receipt = db.scalar(select(Receipt).filter_by(path=ins + "/generate"))
        data = dict(receipt.response["data"])
        data.pop("trace_id")
        receipt.response = {**receipt.response, "data": data}
    assert read()["pending"] == 1
    monkeypatch.setattr(replay, "portfolio", lambda _: {**F, "rounds": "10"})
    assert send(api, url + "/scan", {})["unmatched"] == 1
    monkeypatch.setattr(replay, "portfolio", lambda _: F)
    assert send(api, url + "/scan", {})["restored"] == 1
    assert send(api, url + "/scan", {})["restored"] == 0
    assert read()["exercises"][0]["entries"][0]["origin"] == "restored"
    for v in ("helpful", "clear", "irrelevant"):
        send(api, url + "/feedback", {"trace_id": out["trace_id"], "judgement": v})
        assert bool(read()["exercises"][0]["case_id"]) == (v == "irrelevant")


def test_extra_audit_keeps_unparsed_or_negated_claims_open():
    from app.services.coach_scoring import direction

    cash = {"cash_change": "negative"}
    example = "底仓复核，若判断变化且没有新证据，就推翻干扰的假设。"
    assert direction(cash, example) == "reversed"
    assert direction(cash, example.replace("变化", "不变")) == "aligned"
    assert direction(cash, example.replace("没有", "存在")) == "unknown"
    assert direction(cash, example.replace("就推翻", "不能推翻")) == "unknown"
    assert (
        direction(
            cash,
            "Check the core thesis. If the rationale differs without new evidence, reject interference.",
        )
        == "reversed"
    )
    assert direction(cash, "Next time take notes about your original plan.") == "unknown"
    proposal = "核对实际与前两次的单位投入盈亏，若实际优于模拟则否定限制次数带来改善。"
    assert direction(F, proposal) == "aligned"
    assert direction(F, proposal.replace("优于", "低于")) == "reversed"
    assert direction(F, proposal.replace("单位投入", "总")) == "unknown"
    assert direction(F, "If the experiment does not work, reject the idea.") == "unknown"
