"""Only disposable portfolios. Exercise the real HTTP transaction and worker lease."""

from datetime import timedelta
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session
from sqlalchemy.schema import CreateSchema, DropSchema

from app.models import Portfolio
from app.models.memory import Job
from app.services import pipeline
from app.worker import claim, tick


@pytest.fixture
def root(api, monkeypatch):
    monkeypatch.setattr(pipeline, "PYTHON", Path(__file__))
    return "/" + api.create() + "/pipeline"


def test_active_run_reuse_and_conflicts(api, root):
    key = uuid4()
    active = api.send("POST", root, json={}, key=key, expect=202)
    assert active["full"] is True
    assert api.send("POST", root, json={}, key=key, expect=202) == active
    assert api.send("POST", root, json={}, expect=202) == active
    assert api.send("POST", root, json={"since": "2099-12-01"}, expect=422) == "future_date"
    assert (
        api.send("POST", root, json={"since": "2026-03-01"}, expect=409) == "pipeline_in_progress"
    )
    assert len(api.send("GET", root)["runs"]) == 1


def test_status_is_scoped_and_contains_no_report(api, root):
    active = api.send("POST", root, json={"full": True}, expect=202)
    jid = UUID(active["id"])
    path = f"/runs/{jid}"
    assert api.send("GET", root + path) == active
    assert api.send("GET", "/" + api.create("B") + "/pipeline" + path, expect=404) == "not_found"
    with Session(api.engine) as db, db.begin():
        job = db.get_one(Job, jid)
        job.payload = {**job.payload, "result": {"checksum": "valid", "days": ["internal"]}}
        job.status = "succeeded"
        job.finished_at = api.now
    result = api.send("GET", root + path)
    assert result["checksum"] == "valid" and result["status"] == "succeeded"
    assert set(result) == set(active)
    assert "internal" not in str(result)
    with Session(api.engine) as db, db.begin():
        db.get_one(Job, jid).kind = "review"
    assert api.send("GET", root + path, expect=404) == "not_found"


def test_ledger_change_before_publication(api, root, monkeypatch):
    jid = UUID(api.send("POST", root, json={}, expect=202)["id"])

    def change_during_build(engine, pid, *args):
        with Session(engine) as db, db.begin():
            db.get_one(Portfolio, pid).data_version += 1
        return {"checksum": "outdated"}

    monkeypatch.setattr(pipeline, "compute", change_during_build)
    assert tick(api.engine, api.app.state.settings, api.now, target=jid)
    view = api.send("GET", root)
    assert view["published"] is None and view["report"] is None
    assert view["runs"][0]["error"] == "source_changed"
    assert view["runs"][0]["checksum"] is None
    assert not tick(api.engine, api.app.state.settings, api.now, target=jid)


def test_late_worker_cannot_overwrite_reclaimed_run(api, root, monkeypatch):
    jid = UUID(api.send("POST", root, json={}, expect=202)["id"])
    later = api.now + timedelta(seconds=271)

    def reclaim_during_build(engine, *args):
        with Session(engine) as db, db.begin():
            assert claim(db, later, jid) is not None
        return {"checksum": "obsolete"}

    monkeypatch.setattr(pipeline, "compute", reclaim_during_build)
    assert tick(api.engine, api.app.state.settings, api.now, target=jid)
    with Session(api.engine) as db:
        j = db.get_one(Job, jid)
        assert j.status == "running" and j.attempts == 2
        assert j.lease_token and "result" not in j.payload


@pytest.mark.parametrize("reuse", [False, True])
def test_rejected_build_cleans_only_its_own_candidate(api, root, monkeypatch, reuse):
    """Simulate both a newly built schema and a reused published one."""
    job = api.send("POST", root, json={}, expect=202)
    jid = UUID(job["id"])
    prior = "wh_" + uuid4().hex
    attempted = []

    def interrupted(engine, pid, lid, params, now, candidate):
        name = "wh_" + candidate.hex
        attempted.append(name)
        with Session(engine) as db, db.begin():
            if not reuse:
                db.execute(CreateSchema(name))
            db.get_one(Portfolio, pid).data_version += 1
        return {"schema": prior if reuse else name}

    with api.engine.begin() as conn:
        conn.execute(CreateSchema(prior))
    try:
        monkeypatch.setattr(pipeline, "compute", interrupted)
        assert tick(api.engine, api.app.state.settings, api.now, target=jid)
        with api.engine.connect() as conn:
            assert len(attempted) == 1
            exists = text("select to_regnamespace(:name) is not null")
            assert conn.scalar(exists, {"name": prior})
            assert not conn.scalar(exists, {"name": attempted[0]})
    finally:
        with api.engine.begin() as conn:
            for name in [prior, *attempted]:
                conn.execute(DropSchema(name, if_exists=True))
