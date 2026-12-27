"""Store a selected trade's time-limited context and its optional reviews."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "010"
down_revision = "009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "trade_brief",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("portfolio_id", sa.Uuid(), nullable=False),
        sa.Column("ledger_id", sa.Uuid(), nullable=False),
        sa.Column("decision_id", sa.Uuid(), nullable=False),
        sa.Column("fingerprint", sa.String(), nullable=False),
        sa.Column("context", JSONB(), nullable=False),
        sa.Column("reports", JSONB(), nullable=False),
        sa.ForeignKeyConstraint(
            ["portfolio_id", "ledger_id"], ["ledger.portfolio_id", "ledger.id"]
        ),
        sa.ForeignKeyConstraint(
            ["portfolio_id", "ledger_id", "decision_id"],
            ["decision_event.portfolio_id", "decision_event.ledger_id", "decision_event.id"],
        ),
        sa.UniqueConstraint("portfolio_id", "ledger_id", "id"),
        sa.UniqueConstraint("ledger_id", "decision_id", "fingerprint"),
    )


def downgrade() -> None:
    op.drop_table("trade_brief")
