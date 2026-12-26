"""Run a real isolated FastAPI server for Playwright. No development data or reusable ports."""

import os
import socket
import subprocess
import sys
from pathlib import Path
from threading import Thread
from time import monotonic, sleep
from uuid import uuid4

import uvicorn
from alembic import command
from alembic.config import Config
from sqlalchemy.schema import CreateSchema, DropSchema

from app.config import Settings
from app.db import build_engine
from app.main import create_app


def run() -> None:
    settings = Settings()
    if settings.env != "test" or settings.db_schema != "public":
        raise RuntimeError("Only yukiview_test is allowed")
    engine = build_engine(settings)
    schema = "test_" + uuid4().hex
    with engine.begin() as conn:
        conn.execute(CreateSchema(schema))
    os.environ.update(YUKIVIEW_TEST_SCHEMA=schema, API_PORT="8100", WEB_PORT="5174")
    try:
        command.upgrade(Config("alembic.ini"), "head")
        web = Path(__file__).resolve().parents[2] / "web"
        server = uvicorn.Server(
            uvicorn.Config(
                create_app(start_worker=True),
                host="127.0.0.1",
                port=8100,
                log_level="error",
                access_log=False,
            )
        )
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 8100))
            thread = Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
            thread.start()
            try:
                until = monotonic() + 10
                while not server.started and thread.is_alive() and monotonic() < until:
                    sleep(0.05)
                if not server.started:
                    raise RuntimeError("Test API is not ready")
                subprocess.run(
                    ["node", "node_modules/@playwright/test/cli.js", "test", *sys.argv[1:]],
                    cwd=web,
                    check=True,
                )
            finally:
                server.should_exit = True
                thread.join(10)
    finally:
        with engine.begin() as conn:
            conn.execute(DropSchema(schema, cascade=True))
        engine.dispose()


if __name__ == "__main__":
    run()
