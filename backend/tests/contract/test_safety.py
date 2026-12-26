from uuid import uuid4

import pytest

from app.config import Settings
from tests.conftest import ROOT


def test_g02_external_modes_disabled(monkeypatch):
    monkeypatch.setenv("ALLOW_CLOUD", "true")
    with pytest.raises(ValueError):
        Settings()


def test_g04_replay_request_metadata(api):
    headers = {"Idempotency-Key": str(uuid4())}
    body = dict(name="One", broker="Test", ledger_code="TEST", mode="live")
    a, b = [api.c.post(ROOT, headers=headers, json=body) for _ in range(2)]
    assert a.json()["data"] == b.json()["data"]
    assert a.headers["X-Request-ID"] != b.headers["X-Request-ID"]
    for response in (a, b):
        assert response.headers["X-Request-ID"] == response.json()["meta"]["request_id"]
    pid = a.json()["data"]["id"]
    for invalid in [0, 1, False, "true"]:
        assert (
            api.send("PATCH", f"/{pid}", json={"archive": invalid, "version": 1}, expect=422)
            == "invalid_input"
        )


def test_g03_no_raw_text_in_errors(api):
    r = api.c.post(
        ROOT, json={"name": "SENSITIVE-MARKER"}, headers={"Idempotency-Key": str(uuid4())}
    )
    assert r.status_code == 422
    assert "SENSITIVE-MARKER" not in r.text
    assert r.json()["error"]["fields"]
