"""Local DeepSeek review traces and isolated, versioned TraceDance cases."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "009"
down_revision = "008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for name in ("eval_coach_trace", "eval_coach_case", "eval_coach_vote"):
        common = [
            sa.Column("portfolio_id", sa.Uuid(), nullable=False),
            sa.Column("ledger_id", sa.Uuid(), nullable=False),
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.text("now()"),
            ),
            sa.ForeignKeyConstraint(
                ["portfolio_id", "ledger_id"], ["ledger.portfolio_id", "ledger.id"]
            ),
            sa.UniqueConstraint("portfolio_id", "ledger_id", "id"),
        ]
        if name == "eval_coach_trace":
            op.create_table(
                name,
                *common,
                *(
                    sa.Column(field, sa.String(), nullable=False)
                    for field in ("fingerprint", "version", "origin", "signature")
                ),
                sa.Column("prompt_hash", sa.String()),
                sa.Column("data_version", sa.Integer(), nullable=False),
                *(
                    sa.Column(field, JSONB(), nullable=False)
                    for field in ("focus", "public_input", "grade")
                ),
                sa.Column("answer", JSONB()),
                sa.Column("round_id", sa.Uuid()),
                sa.UniqueConstraint("ledger_id", "round_id", "origin"),
            )
            continue
        link = "source_id" if name.endswith("_case") else "trace_id"
        common.extend(
            [
                sa.Column(link, sa.Uuid(), nullable=False),
                sa.ForeignKeyConstraint(
                    ["portfolio_id", "ledger_id", link],
                    [
                        "eval_coach_trace.portfolio_id",
                        "eval_coach_trace.ledger_id",
                        "eval_coach_trace.id",
                    ],
                ),
            ]
        )
        if name.endswith("_case"):
            op.create_table(
                name,
                *common,
                sa.Column("fingerprint", sa.String(), nullable=False),
                sa.Column("manifest", JSONB(), nullable=False),
                sa.Column("manifest_hash", sa.String(), nullable=False),
                sa.UniqueConstraint("ledger_id", "fingerprint"),
            )
        else:
            op.create_table(name, *common, sa.Column("judgement", sa.String(), nullable=False))


def downgrade() -> None:
    for name in ("eval_coach_vote", "eval_coach_case", "eval_coach_trace"):
        op.drop_table(name)
