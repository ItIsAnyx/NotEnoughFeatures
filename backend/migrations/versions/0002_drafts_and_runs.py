"""Store working drafts and link demo runs to immutable workflow versions."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0002_drafts_and_runs"
down_revision = "0001_workflows"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "workflow_drafts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("document", JSONB(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_table(
        "experiment_runs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("workflow_id", sa.Uuid(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("total_trials", sa.Integer(), nullable=False),
        sa.Column("completed_trials", sa.Integer(), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["workflow_id", "revision"], ["workflow_versions.workflow_id", "workflow_versions.revision"],
            name="experiment_workflow_version_fk", ondelete="RESTRICT",
        ),
        sa.CheckConstraint("status IN ('running', 'done', 'stopped')", name="experiment_status_valid"),
        sa.CheckConstraint("total_trials >= 0 AND completed_trials BETWEEN 0 AND total_trials",
                           name="experiment_trials_valid"),
    )
    op.create_index("ix_experiment_runs_workflow_id", "experiment_runs", ["workflow_id"])


def downgrade() -> None:
    op.drop_table("experiment_runs")
    op.drop_table("workflow_drafts")
