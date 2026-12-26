from alembic import context

import app.models.agent  # noqa: F401
import app.models.bench  # noqa: F401
import app.models.imports  # noqa: F401
import app.models.memory  # noqa: F401
import app.models.positions  # noqa: F401
import app.models.quality  # noqa: F401
import app.models.valuation  # noqa: F401
from app.config import Settings
from app.db import build_engine
from app.models import Base


def migrate() -> None:
    if context.is_offline_mode():
        raise RuntimeError("An inspected database connection is required")
    settings = Settings()
    if settings.env != "test":
        # CLI downgrades must not be used to reset the developer's ledger.
        cmd = getattr(context.config.cmd_opts, "cmd", None)
        if cmd and cmd[0].__name__ == "downgrade":
            raise RuntimeError("Downgrade requires the isolated test database")
    engine = build_engine(settings)
    try:
        with engine.connect() as connection:
            context.configure(
                connection=connection, target_metadata=Base.metadata, compare_type=True
            )
            with context.begin_transaction():
                context.run_migrations()
    finally:
        engine.dispose()


migrate()
