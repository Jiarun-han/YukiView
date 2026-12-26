import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import assert_database
from app.main import create_app


def test_g02_liveness_does_not_open_database():
    def unavailable():
        raise OSError("private connection details")

    with TestClient(create_app(Settings(), probe=unavailable)) as c:
        assert c.get("/health").json() == {"status": "ok"}
        r = c.get("/ready")
        assert r.status_code == 503 and r.json() == {"status": "unavailable"}
        assert c.get("/health", headers={"Host": "external.invalid"}).status_code == 400
        assert c.get("/health", headers={"Origin": "http://external.invalid"}).status_code == 403


def test_g02_fail_closed(monkeypatch):
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("PGDATABASE", "yukiview_dev")
    with pytest.raises(ValueError):
        Settings()
    for db, admin in [("yukiview_dev", False), ("yukiview_test", True)]:
        with pytest.raises(RuntimeError):
            assert_database("test", db, admin)
