"""Record runtime failures separately from user cancellation."""

from alembic import op

revision = "0003_run_failure"
down_revision = "0002_drafts_and_runs"
branch_labels = None
depends_on = None


def upgrade():
    op.drop_constraint("experiment_status_valid", "experiment_runs", type_="check")
    op.create_check_constraint("experiment_status_valid", "experiment_runs",
                               "status IN ('running', 'done', 'stopped', 'failed')")


def downgrade():
    op.execute("UPDATE experiment_runs SET status = 'stopped' WHERE status = 'failed'")
    op.drop_constraint("experiment_status_valid", "experiment_runs", type_="check")
    op.create_check_constraint("experiment_status_valid", "experiment_runs",
                               "status IN ('running', 'done', 'stopped')")
