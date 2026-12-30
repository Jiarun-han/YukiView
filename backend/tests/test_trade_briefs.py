"""Synthetic fixtures only. No live market or model calls."""

import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal as D
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import Problem
from app.models import Ledger
from app.models.positions import Decision, Revision
from app.services import decision_memo as dm
from app.services import deepseek as ds
from app.services import issuer_archive as archive
from app.services import order_window as ow
from app.services import public_context as pc
from app.services.history import scope

AT = datetime(2025, 5, 20, 15, 0, tzinfo=UTC)


def test_ir_filters_later_releases_and_unknown_same_day_times():
    records = [
        dict(PressReleaseDate=stamp, Headline=name, Body=desc)
        for stamp, name, desc in [
            (
                "05/01/2025 08:00:00",
                "Firm schedules call for Q1 results",
                "Earnings on May 23, 2025 at eight.",
            ),
            ("05/20/2025 12:15:00", "Later news", "Never visible."),
            ("05/20/2025 00:00:00", "Unknown time", "Not precise."),
            ("05/20/2025 11:00:00", "Same instant", "Not visible."),
            ("05/20/2025 09:00:00", "New product", "A launch."),
            ("05/23/2025 08:00:00", "Firm reports results for Q1", "Future earnings."),
            (
                "02/15/2025 08:00:00",
                "Firm reports fourth quarter results",
                "Revenue increased 12 percent over the year.",
            ),
        ]
    ]
    sources = pc.parse_releases(records, "example.org", AT)
    assert [s.kind for s in sources] == ["earnings", "calendar", "news"]
    assert sources[1].event.isoformat() == "2025-05-23"
    assert sources[2].title == "New product"
    assert sources[0].title == "Firm reports fourth quarter results"


def test_no_same_day_close_or_price_enters_preview(monkeypatch):
    x = {
        "meta": {"symbol": "TEST", "currency": "USD"},
        "timestamp": [int((AT - timedelta(days=d)).timestamp()) for d in (4, 1, 0)],
        "indicators": {"quote": [{"close": [25, 20, 800], "volume": [1, 2, 3]}]},
    }
    monkeypatch.setattr(pc, "get", lambda u: {"chart": {"result": [x]}})
    bar = pc.market("TEST", AT, D(21))[0]
    assert "-20.00%" in bar.extract and "+5.00%" in bar.extract and "800" not in bar.title
    scene = dm.Scene(
        symbol="TEST",
        cut=AT,
        price=D(21),
        kind="add",
        previous="buy",
        recent_price="higher",
        identity="private-key",
        change_pct="+11.0%",
    )
    pack = pc.Evidence(sources=[bar], checked=AT)
    preview = json.dumps(dm.preview(scene, pack))
    assert "private-key" not in preview and "TEST" not in preview and '"price"' not in preview
    bar.published = AT
    with pytest.raises(Problem):
        dm.preview(scene, pack)


def test_filings_select_the_filing_known_at_time(monkeypatch):
    def get(url):
        if "tickers" in url:
            return {"0": {"ticker": "TEST", "cik_str": 1}}
        if "submissions" in url:
            return {
                "filings": {
                    "recent": {
                        "form": ["10-Q", "10-K"],
                        "acceptanceDateTime": ["2025-05-21T09:00:00Z", "2025-02-20T09:00:00Z"],
                        "reportDate": ["2025-03-31", "2024-12-31"],
                        "accessionNumber": ["new", "old"],
                        "primaryDocument": ["new.htm", "old.htm"],
                    }
                }
            }
        return {
            "facts": {
                "us-gaap": {
                    "Revenues": {
                        "units": {
                            "USD": [
                                {
                                    "start": "2024-01-01",
                                    "end": "2024-12-31",
                                    "accn": key,
                                    "val": val,
                                }
                                for key, val in [("new", 678), ("old", 345)]
                            ]
                        }
                    }
                }
            }
        }

    monkeypatch.setattr(pc, "get", get)
    report = pc.filing("TEST", AT)[0]
    assert (
        "345" in report.extract and "678" not in report.extract and report.url.endswith("old.htm")
    )


def example_api(api):
    pid = api.create()
    with Session(api.engine) as db, db.begin():
        ledger = db.scalar(select(Ledger).filter_by(portfolio_id=pid))
        decision = Decision(
            **scope(ledger), symbol="TEST", trade_date=AT.date(), side="BUY", grouping_key="test"
        )
        db.add(decision)
        db.flush()
        did = decision.id
        db.add(
            Revision(
                **scope(ledger),
                decision_id=did,
                version=1,
                data_version=1,
                first_at=AT,
                last_at=AT,
                before_quantity=D(0),
                after_quantity=D(7),
                filled_quantity=D(7),
                avg_price=D("73.44"),
                sequence_uncertain=False,
                interleaved=False,
                signature="private",
            )
        )
    return f"/api/v1/portfolios/{pid}/decisions/{did}/brief"


@pytest.mark.parametrize("bad_reference", [False, True])
def test_per_decision_cache_no_paid_replay_or_portfolio_scan(api, monkeypatch, bad_reference):
    base = example_api(api)
    listing = base.rsplit("/", 2)[0]

    def record():
        page = api.c.get(listing).json()["data"]["items"]
        entry = next(row for row in page if row["id"] == base.split("/")[-2])
        assert not {"reports", "memo", "raw", "saved", "context"}.intersection(entry)
        return entry["review_record"]

    assert record() == "none"
    requests = []

    def collect(symbol, cut, price, existing):
        requests.append("public")
        return pc.Evidence(
            checked=AT,
            sources=[
                pc.Source(
                    kind="market",
                    provider="source",
                    published=AT - timedelta(days=1),
                    title="Example",
                    extract="Prior session +1.25%.",
                    url="https://example.org",
                )
            ],
            flags=["news"],
        )

    def transport(secret, payload):
        requests.append("model")
        q = json.loads(payload)
        assert q["thinking"] == {"type": "disabled"} and not q["stream"]
        assert "73.44" not in str(q) and "TEST" not in str(q)
        en = {
            "verdict": "Defer the entry",
            "strength": "The stock recovered some ground.",
            "mistake": "Demand is unconfirmed.",
            "why": "The previous bounce is not enough.",
            "alternative": "Wait for confirmed demand at the cost of a possible rebound.",
            "lesson": "Recheck the thesis first.",
        }
        zh = {
            "verdict": "暂缓入场",
            "strength": "抓到了部分回升。",
            "mistake": "需求还没有得到确认。",
            "why": "这次反弹不足以证明需求已经恢复。",
            "alternative": "等待需求确认再入场，代价是可能错过反弹。",
            "lesson": "先验证核心假设。",
        }
        zh.update(
            habit="无同股历史，不能以往绩支持入场。", counter="反弹虽然有利，但仍缺少需求证据。"
        )
        en.update(
            habit="No comparable history to support entry.",
            counter="The bounce is encouraging but does not confirm demand.",
        )
        context = json.loads(q["messages"][1]["content"])
        assert "personal_history" in context and context["decision_frame"]["selected"] == 1
        assert "intraday_benchmark" in context["unavailable"]
        assert q["max_tokens"] == 1800 and "quantity" not in str(context)
        zh.update(reconsider="若公司在后续财报披露新增订单，重新考虑入场。")
        en.update(reconsider="Revisit entry on new orders in the next disclosure.")
        msg = {
            "content": json.dumps(
                {
                    "zh": zh,
                    "en": en,
                    "action": "defer",
                    "selected_step": 1,
                    "kind": "start",
                    "evidence_ids": [99 if bad_reference else 1],
                    "behavior_id": None,
                    "retained_pct": None,
                    "next_condition": {
                        "reference": "non_price",
                        "relation": "none",
                        "event": "earnings",
                        "move": "add",
                    },
                }
            )
        }
        return json.dumps({"choices": [{"finish_reason": "stop", "message": msg}]}).encode()

    monkeypatch.setattr(pc, "collect", collect)
    monkeypatch.setattr(ds, "transport", transport)
    api.app.state.deepseek_key = uuid4().hex

    def post(path, signature, approved=True, **kw):
        return api.c.post(
            base + "/" + path,
            json={"signature": signature, "consent": approved, **kw},
            headers={"Idempotency-Key": str(uuid4()), "Origin": "http://127.0.0.1:8100"},
        )

    a = api.c.get(base).json()["data"]
    assert not requests
    assert post("sources", a["signature"], False).status_code == 422
    b = post("sources", a["signature"]).json()["data"]
    assert post("analyze", a["signature"]).status_code == 409
    assert requests == ["public"]
    assert post("analyze", b["signature"]).status_code == 409
    ticket = b["dispatch"]["confirmation_id"]
    assert ticket and b["dispatch"]["actions"] == ["generate"]
    assert (
        post("analyze", b["signature"], intent="generate", confirmation_id="wrong").status_code
        == 409
    )
    first_signature = b["signature"]
    for i in range(2):
        r = post(
            "analyze",
            b["signature"],
            **({"intent": "generate", "confirmation_id": ticket} if i == 0 else {}),
        )
        assert r.status_code == 200, r.text[:160]
        b = r.json()["data"]
        assert b["report_version"] == "decision-9"
        if bad_reference:
            assert b["issue"] == "quality" and not b["can_recheck"] and b["memo"]
            assert "Defer the entry" in b["raw"] and b["findings"][0]["code"] == "source_scope"
    assert (
        post("analyze", first_signature, intent="generate", confirmation_id=ticket).status_code
        == 409
    )
    assert requests == ["public", "model"]
    # Even rejected responses must be locatable without implying they passed review.
    assert record() == "saved"
    from app import accelerator
    from app.api import trade_briefs

    first = api.c.get(base).json()["data"]
    if store := accelerator.configured(api.app.state.settings):
        names = list(store.client.scan_iter(store.prefix + "review:*"))
        assert len(names) == 1 and 0 < store.client.ttl(names[0]) <= 600
        payload = store.client.get(names[0])
        assert first["raw"].encode() not in payload
        assert api.app.state.deepseek_key.encode() not in payload
        assert b"confirmation_id" not in payload
        assert json.loads(store.get(names[0].decode()))["dispatch"]["confirmation_id"] is None
        with monkeypatch.context() as branch:
            branch.setattr(trade_briefs, "view", lambda *a: pytest.fail("expected cache hit"))
            assert first == api.c.get(base).json()["data"]
            api.now += timedelta(seconds=5)
            later = api.c.get(base).json()["data"]
            assert first["dispatch"]["confirmation_id"] != later["dispatch"]["confirmation_id"]
            assert first["memo"] == later["memo"]
            api.now -= timedelta(seconds=5)
        store.client.set(names[0], b"bad record", ex=5)
        assert api.c.get(base).json()["data"] == first
    assert requests == ["public", "model"]
    if bad_reference:
        assert api.c.get(base).json()["data"]["issue"] == "quality"
        assert requests == ["public", "model"]
        return
    assert api.c.get(base).json()["data"]["memo"]["en"]["verdict"] == "Defer the entry"
    recent = api.c.get(base.split("/decisions/")[0] + "/trade-briefs").json()["data"]["items"]
    assert not b["issue"], (b["issue"], b["findings"])
    assert recent[0]["zh"]["verdict"] == "暂缓入场"
    assert recent[0]["en"]["mistake"] == "Demand is unconfirmed."
    assert b["used_decision_path"]
    edited = api.c.post(
        base + "/settings",
        json={"signature": b["signature"], "settings": {"style": "swing"}},
        headers={"Idempotency-Key": str(uuid4()), "Origin": "http://127.0.0.1:8100"},
    ).json()["data"]
    assert edited["issue"] == "outdated" and not edited["used_decision_path"]
    assert edited["memo"] == b["memo"] and edited["attempts"] == b["attempts"]
    assert json.loads(edited["previous_preview_json"]) == json.loads(b["preview_json"])
    assert json.loads(edited["preview_json"])["intent"]["style"] == "swing"
    assert post("analyze", b["signature"]).status_code == 409
    assert post("analyze", edited["signature"]).json()["data"]["attempts"] == b["attempts"]
    assert requests == ["public", "model"]
    other = api.create("other")
    assert (
        api.c.get(
            "/api/v1/portfolios/" + other + "/decisions/" + base.split("/")[-2] + "/brief"
        ).status_code
        == 404
    )


def test_same_session_benchmark_and_retry_do_not_replace_history(monkeypatch):
    prior = pc.Source(
        kind="market",
        provider="provider",
        title="Issuer",
        extract="Report",
        url="https://example.org",
        published=AT - timedelta(days=1),
    )
    pack = pc.Evidence(sources=[prior], checked=AT)
    calls = []

    def index(symbol, cut, fill):
        calls.append((symbol, fill))
        return [prior.model_copy(update={"kind": "benchmark", "published": AT - timedelta(days=2)})]

    monkeypatch.setattr(pc, "market", index)
    monkeypatch.setattr(pc, "issuer_host", lambda s: None)
    monkeypatch.setattr(pc, "filing", lambda *a: [])
    monkeypatch.setattr(pc, "historical_eps", lambda *a: [])
    monkeypatch.setattr(pc, "headlines", lambda *a: [])
    result = pc.collect("TEST", AT, D(22), pack)
    assert calls == [("SPY", None)]
    assert result.sources == [prior] and "benchmark" in result.flags


def test_missing_sections_and_duplicate_advice_rejected_without_retry(monkeypatch):
    example = {
        "verdict": "Wait until the next report.",
        "why": "Demand is uncertain.",
        "alternative": "Wait until the next report.",
        "lesson": "Verify the result.",
    }
    body = {"zh": example, "en": example, "cited": [1]}
    calls = []

    def transport(secret, payload):
        calls.append(1)
        return json.dumps(
            {"choices": [{"finish_reason": "stop", "message": {"content": json.dumps(body)}}]}
        ).encode()

    monkeypatch.setattr(ds, "transport", transport)
    with pytest.raises(Problem, match="deepseek_invalid"):
        dm.analyze(uuid4().hex, {"sources": [{"id": 1, "type": "market"}]}, AT)
    assert len(calls) == 1


def test_verified_price_paragraph_replaces_conflicting_model_claims():
    from app.services.brief_checks import reasoning

    market = pc.Source(
        kind="market",
        provider="test",
        published=AT - timedelta(days=1),
        title="Example",
        url="https://example.org",
        extract="Prior session -4.00%. Execution vs prior close +2.00%.",
    )
    index = market.model_copy(
        update={"kind": "benchmark", "extract": "Broad US market (SPY). Prior session -0.75%."}
    )
    pack = pc.Evidence(sources=[market, index], checked=AT)
    en, changed = reasoning(
        "The price was above the prior close but below it. Margins fell.", pack, False
    )
    assert (
        changed
        and "2.00% above" in en
        and "below" not in en
        and "recovering only part" in en
        and "Margins fell." in en
    )
    zh, changed = reasoning("高于前收但依然低于前收。利润率下降。", pack, True)
    assert (
        changed
        and "低于" not in zh
        and "高于前收 2.00%" in zh
        and "弱于大盘" in zh
        and "利润率下降" in zh
    )
    market.extract = "Prior session +4.00%. Execution vs prior close -5.00%."
    en, _ = reasoning("Margins weakened.", pack, False)
    assert "erasing" in en and "5.00% below" in en
    market.extract = "Prior session -4.00%. Fill comparison omitted (large gap or split)."
    zh, _ = reasoning("情绪回暖，需求未证实。", pack, True)
    assert "前收" not in zh and "需求" in zh


def test_archive_has_no_future_or_unknown_intraday_releases():
    released = (AT - timedelta(days=8)).date()
    text = "May 12, 2025. Results May 27, 2025. Conference June 10, 2025."
    assert archive.fiscal_event(text, released, AT.date()) == (AT + timedelta(days=7)).date()
    assert archive.fiscal_event(text, released, (AT + timedelta(days=10)).date()) is None
    doc = "(TEST) - Earnings History" + "".join(
        f"<tr><td>2025-05-{day}</td><td>Q</td><td>est</td><td>{day}</td></tr>"
        for day in [21, 20, 19, 18]
    )
    row = archive.eps_table(doc, "TEST", AT)
    assert row and row[1] == "19" and row[0] < AT
    assert not archive.eps_table(doc, "ELSE", AT)
    assert not pc.relevant_headline("TEST250502C00990000 Quote & History")
    assert not pc.relevant_headline("Example Stock Price, News & History")
    assert pc.relevant_headline("Example announces quarterly results")


@pytest.mark.parametrize(
    ("finish", "content", "reason"),
    [
        ("length", "fragment", "truncated"),
        ("stop", "  ", "empty"),
        ("stop", "not json", "malformed"),
        ("stop", "{}", "sections"),
        ("stop", "secret echoed", "unsafe"),
    ],
)
def test_rejected_answer_has_specific_reason_and_no_secret(finish, content, reason):
    raw = json.dumps(
        {"choices": [{"finish_reason": finish, "message": {"content": content}}]}
    ).encode()
    with pytest.raises(dm.ReplyProblem) as failure:
        dm.parse_response("secret", raw, {}, AT)
    assert failure.value.reason == reason
    assert "secret" not in failure.value.saved


def test_direction_and_budget_warnings_are_order_specific():
    w = ow.OrderWindow(recent_buy="8", earlier_buy="12", quantity_after="2")
    assert ow.cautions(w, {"verdict": "纠正上次追高加仓"}, {}) == ["add_direction"]
    assert not ow.cautions(w, {"verdict": "买入价低于上笔"}, {})
    assert not ow.cautions(w, {}, {"verdict": "The full exit was wrong."})
    w.quantity_after = "0"
    assert ow.cautions(w, {}, {"verdict": "The full exit was wrong."}) == ["unknown_risk_budget"]
    assert ow.cautions(w, {"verdict": "恐慌性抛售"}, {}) == ["motive"]
