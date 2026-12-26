from contextlib import contextmanager
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy.schema import CreateSchema, DropSchema

from app.config import Settings
from app.db import build_engine
from app.main import create_app

ROOT = "/api/v1/portfolios"


@pytest.fixture(scope="session")
def isolated():
    settings = Settings()
    if settings.env != "test" or settings.db_schema != "public":
        pytest.fail("Set APP_ENV=test and PGDATABASE=yukiview_test in a separate terminal")
    bootstrap = build_engine(settings)
    schema = "test_" + uuid4().hex
    with bootstrap.begin() as conn:
        conn.execute(CreateSchema(schema))
    try:
        with pytest.MonkeyPatch.context() as m:
            m.setenv("YUKIVIEW_TEST_SCHEMA", schema)
            cfg = Config("alembic.ini")
            command.upgrade(cfg, "001")
            with TestClient(create_app()) as c:
                assert c.get("/ready").status_code == 503
            command.upgrade(cfg, "head")
            command.downgrade(cfg, "001")
            command.upgrade(cfg, "head")
            command.check(cfg)
            yield schema
    finally:
        with bootstrap.begin() as conn:
            conn.execute(DropSchema(schema, cascade=True))
        bootstrap.dispose()


class API:
    def __init__(self):
        self.now = datetime(2026, 3, 10, 20, 0, tzinfo=UTC)
        self.app = create_app(Settings(owner_id=uuid4()), clock=lambda: self.now)
        self.engine = self.app.state.engine

    def send(self, method, path="", *, key=None, expect=200, **opts):
        headers = {} if method == "GET" else {"Idempotency-Key": str(key or uuid4())}
        response = self.c.request(method, ROOT + path, headers=headers, **opts)
        assert response.status_code == expect, response.text[:500]
        body = response.json()
        if expect >= 400:
            return body["error"]["code"]
        assert body["meta"]["request_id"]
        return body["data"]

    def create(self, code="L", mode="live"):
        return self.send(
            "POST",
            json={"name": code, "mode": mode, "broker": "Demo", "ledger_code": code},
            expect=201,
        )["id"]


@contextmanager
def client():
    api = API()
    with TestClient(api.app) as c:
        api.c = c
        yield api


@pytest.fixture
def api(isolated):
    with client() as api:
        yield api
