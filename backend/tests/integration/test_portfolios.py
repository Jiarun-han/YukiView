from uuid import uuid4

from tests.conftest import ROOT, client


def test_g04_versions_archives_and_replay(api):
    body = {"name": "New", "broker": "Test", "ledger_code": "L", "mode": "live"}
    key = uuid4()
    p = api.send("POST", json=body, key=key, expect=201)
    pid = p["id"]
    assert p["version"] == p["data_version"] == 1
    assert api.send("POST", json=body, key=key, expect=201) == p
    assert api.send("POST", json={**body, "name": "Other"}, key=key, expect=409) == "key_reused"
    assert api.send("POST", json=body, expect=409) == "ledger_bound"
    assert api.send("POST", json={**body, "owner_id": str(uuid4())}, expect=422) == "invalid_input"
    assert api.c.post(ROOT, json=body).status_code == 422
    assert api.send("GET", f"/{pid}/imports")["items"] == []

    def change(version, expect=200, **fields):
        return api.send("PATCH", f"/{pid}", json={"version": version, **fields}, expect=expect)

    assert change(1, name="Renamed")["version"] == 2
    assert change(1, name="No", expect=409) == "version_conflict"
    assert change(2, name=None, expect=422) == "invalid_input"
    archived = change(2, archive=True)
    assert archived["archived_at"] and archived["data_version"] == 1
    assert change(3, name="Bad", expect=409) == "archived"
    assert api.send("GET")["items"] == []
    assert api.send("GET", "?include_archived=true")["items"] == [archived]
    assert api.send("POST", json=body, expect=409) == "ledger_bound"


def test_g04_portfolio_pages(api):
    api.create("A")
    second = api.create("B", "paper")
    assert api.send("GET", "?mode=paper")["items"][0]["id"] == second
    cursor = api.send("GET", "?limit=1")["next_cursor"]
    assert api.send("GET", "?cursor=" + cursor)["items"][0]["id"] == second
    assert api.send("GET", "?cursor=" + cursor + "&mode=paper", expect=409) == "stale_cursor"
    api.create("C")
    assert api.send("GET", "?cursor=" + cursor, expect=409) == "stale_cursor"


def test_g04_wrong_identity_and_ledger(api):
    p = api.create()
    s = api.create("S", "paper")
    assert api.send("GET", f"/{s}/imports")["items"] == []
    with client() as other:
        assert not other.send("GET")["items"]
        assert other.create() != p
        assert other.send("GET", f"/{p}/imports", expect=404) == "not_found"
        assert (
            other.send("PATCH", f"/{p}", json={"name": "Hidden", "version": 1}, expect=404)
            == "not_found"
        )
