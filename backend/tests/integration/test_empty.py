from uuid import uuid4

from tests.conftest import client


def test_no_seed_data_or_prebuilt_suite(api):
    assert api.send("GET")["items"] == []
    path = "/" + api.create(mode="paper")
    assert api.send("GET", path + "/summary")["positions"] == []
    assert api.send("GET", path + "/decisions")["items"] == []
    assert api.send("GET", path + "/imports")["items"] == []
    report = api.send("GET", path + "/pipeline")
    assert report["published"] is None and report["runs"] == []
    quality = api.send("GET", path + "/evaluations")
    assert quality["tickets"] == quality["suites"] == []
    assert quality["runs"] == 0


def test_other_workspace_cannot_read_or_change_a_ledger(api):
    path = "/" + api.create()
    with client() as other:
        assert other.send("GET")["items"] == []
        for suffix in ("summary", "imports", "decisions", "evaluations", "pipeline"):
            assert other.send("GET", path + "/" + suffix, expect=404) == "not_found"
        assert (
            other.send("PATCH", path, json={"name": "Renamed", "version": 1}, expect=404)
            == "not_found"
        )


def test_invalid_ranges_and_unknown_suites(api):
    path = "/" + api.create()
    assert (
        api.send("GET", path + "/decisions?from=2025-01-01&to=2025-01-01", expect=422)
        == "invalid_range"
    )
    api.send("GET", path + "/evaluations/suites/" + str(uuid4()), expect=404)
