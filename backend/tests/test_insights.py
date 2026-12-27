"""Replay arithmetic and provider contract. Never starts an external call."""

import json
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.errors import Problem
from app.models import Receipt
from app.services import deepseek, replay, vault


def leg(side, qty, balance, amount, price):
    return SimpleNamespace(
        side=side,
        shares=str(qty),
        balance=str(balance),
        amount=str(amount),
        price=str(price),
        decision=uuid4(),
        at=0,
    )


def test_same_shares_is_not_realized_pnl():
    buys = [leg("BUY", 2, 2, 20, 10), leg("BUY", 1, 3, 7, 7)]
    sale = leg("SELL", 1, 2, 11, 11)
    future = leg("SELL", 2, 0, 20, 10)
    book = SimpleNamespace(
        fills={uuid4(): buys + [sale, future]}, trips=[], mode="statement", excluded=0, missing=0
    )
    now = replay.trade(book, sale.decision, False)
    assert (now["cash_change"], now["basis_change"], now["sale_realized"]) == (
        "4.00",
        "-2.00",
        "2.00",
    )
    assert "later_closed" not in now
    assert replay.trade(book, sale.decision, True)["later_closed"] == "4.00"
    buy = replay.trade(book, buys[1].decision, False)
    assert "cash_change" not in buy
    assert buy["risk_increase_pct"] == "50.00"


def test_partial_sales_remain_proportional_after_omitted_buys():
    series = [
        leg("BUY", 2, 2, 20, 10),
        leg("SELL", 1, 1, 11, 11),
        leg("BUY", 1, 2, 8, 8),
        leg("BUY", 2, 4, 12, 6),
        leg("SELL", 2, 2, 10, 5),
        leg("SELL", 2, 0, 14, 7),
    ]
    assert replay.cap_buys(series, 2) == (-5, 28)
    with pytest.raises(ValueError):
        replay.cap_buys(series[:-1], 2)
    trip = SimpleNamespace(buys=3, id=uuid4(), net="-5", spent="40")
    metrics = replay.equal_budget(SimpleNamespace(trips=[trip], fills={trip.id: series}))
    assert metrics["same_spend"] == "-3.50"
    assert metrics["size_effect"] == "1.50" and metrics["mix_effect"] == "-1.50"
    assert metrics["negative_at_third"] == "1" and metrics["better_below"] == "0"


def test_provider_boundary(monkeypatch):
    key = uuid4().hex
    private = uuid4().hex
    facts = {
        "buys": "2",
        "cycle_realized": "-12345.67",
        "notes": private,
        "example_name": private,
        "counter": private,
        "account": private,
    }
    response = dict(
        verdict="Separate additional risk from timing.",
        explanation="Scaling and timing may offset each other.",
        challenge="A smaller sample could reverse this effect.",
        experiment="Compare additional exposure and realized results.",
        evidence=["cycle_realized", "buys"],
    )

    def send(secret, payload):
        assert secret == key
        req = json.loads(payload)
        assert req["thinking"] == {"type": "disabled"} and not req["stream"]
        assert req["model"] == "deepseek-flash"
        assert json.loads(req["messages"][-1]["content"]) == {
            "buys": "2",
            "cycle_realized": "negative",
        }
        for forbidden in (private, key, "12345.67"):
            assert forbidden not in payload.decode()
        return json.dumps(
            {"choices": [dict(finish_reason="stop", message={"content": json.dumps(response)})]}
        ).encode()

    monkeypatch.setattr(deepseek, "transport", send)
    assert deepseek.interpret(key, facts, "en").verdict == response["verdict"]
    with pytest.raises(Problem):
        deepseek.interpret(key, facts, "zh")
    response["evidence"] = ["buys", "not_in_record"]
    with pytest.raises(Problem):
        deepseek.interpret(key, facts, "en")
    response["evidence"] = ["buys", "cycle_realized"]
    response["verdict"] = "This produced a guaranteed 70 percent profit."
    with pytest.raises(Problem):
        deepseek.interpret(key, facts, "en")
    monkeypatch.setattr(deepseek, "transport", lambda *a: b" ")
    with pytest.raises(Problem):
        deepseek.interpret(key, facts, "en")


def test_storage_and_generation_require_explicit_request(api, monkeypatch):
    def offline(*args):
        pytest.fail("Unexpected model request")

    monkeypatch.setattr(deepseek, "transport", offline)
    assert vault.location(Settings()) is None
    root = f"/api/v1/portfolios/{api.create()}/insights"
    credential = "sk-" + uuid4().hex

    def configure(origin, key):
        return api.c.post(root + "/session", headers={"Origin": origin}, json={"key": key})

    origin = "http://127.0.0.1:8100"
    assert configure("https://example.org", credential).status_code == 403
    invalid = configure(origin, credential + " bad")
    assert invalid.status_code == 422 and credential not in invalid.text
    ok = configure(origin, credential)
    assert ok.status_code == 200 and credential not in ok.text
    with Session(api.engine) as db:
        assert db.scalar(select(Receipt).filter_by(path=root + "/session")) is None
    view = {"day": api.now.date().isoformat(), "lang": "zh"}
    res = api.c.get(root, params=view)
    assert res.status_code == 200 and credential not in res.text
    data = res.json()["data"]
    assert data["configured"] and data["saved"] is None
    body = {"focus": view, "signature": data["signature"], "consent": False}
    headers = {"Idempotency-Key": str(uuid4()), "Origin": origin}
    assert api.c.post(root + "/generate", json=body, headers=headers).status_code == 422
    body["consent"] = True
    assert api.c.post(root + "/generate", json=body, headers=headers).status_code == 409
    assert configure(origin, None).json()["data"]["configured"] is False
