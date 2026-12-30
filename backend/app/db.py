from pathlib import Path

import psycopg
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import Engine, create_engine, event, text

from app.accelerator import attach
from app.config import DATABASES, Settings


def assert_database(mode: str, actual: str, superuser: bool) -> None:
    if superuser or actual not in DATABASES.get(mode, ()):
        raise RuntimeError("Unsafe database connection")


def build_engine(settings: Settings) -> Engine:
    engine = create_engine(
        "postgresql+psycopg://",
        pool_pre_ping=True,
        hide_parameters=True,
        connect_args={
            "dbname": settings.database,
            "connect_timeout": 3,
            "options": f"-csearch_path={settings.db_schema}",
        },
    )

    @event.listens_for(engine, "connect")
    def guard(dbapi: psycopg.Connection[tuple[object, ...]], record: object) -> None:
        try:
            row = dbapi.execute(
                "SELECT current_database(), current_setting('is_superuser'), current_schema()"
            ).fetchone()
            if not row or row[2] != settings.db_schema:
                raise RuntimeError("Unsafe database schema")
            assert_database(settings.env, str(row[0]), row[1] != "off")
        finally:
            dbapi.rollback()

    attach(engine, settings)
    return engine


def probe_database(engine: Engine) -> None:
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    heads = ScriptDirectory.from_config(config).get_heads()
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
        if not heads or set(MigrationContext.configure(conn).get_current_heads()) != set(heads):
            raise RuntimeError("Migrations required")
