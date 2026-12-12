"""Merge local drafts into the revision history without renumbering run snapshots."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0004_working_versions"
down_revision = "0003_run_failure"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("workflows", sa.Column("editable", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.execute("""
        INSERT INTO workflows (id, name, revision, created_at, updated_at, editable)
        SELECT id, name, 1, updated_at, updated_at, true FROM workflow_drafts
        ON CONFLICT (id) DO NOTHING
    """)
    # Keep distinct older drafts recoverable. If a launch was newer, restore its
    # document to the tip after importing the older edit.
    op.execute("""
        INSERT INTO workflow_versions (id, workflow_id, revision, document, created_at)
        SELECT gen_random_uuid(), w.id, w.revision + (CASE WHEN w.editable THEN 0 ELSE 1 END),
               d.document, d.updated_at
        FROM workflow_drafts d JOIN workflows w ON d.id = w.id
        LEFT JOIN workflow_versions v ON v.workflow_id = w.id AND v.revision = w.revision
        WHERE v.document IS DISTINCT FROM d.document
    """)
    op.execute("""
        INSERT INTO workflow_versions (id, workflow_id, revision, document, created_at)
        SELECT gen_random_uuid(), w.id, w.revision + 2, v.document, v.created_at
        FROM workflows w
        JOIN workflow_versions v ON v.workflow_id = w.id AND v.revision = w.revision
        JOIN workflow_versions d ON d.workflow_id = w.id AND d.revision = w.revision + 1
        WHERE d.created_at < w.updated_at
    """)
    op.execute("""
        UPDATE workflows w SET
            revision = w.revision + CASE WHEN d.updated_at < w.updated_at THEN 2 ELSE 1 END,
            name = CASE WHEN d.updated_at < w.updated_at THEN w.name ELSE d.name END,
            editable = d.updated_at >= w.updated_at,
            updated_at = greatest(d.updated_at, w.updated_at)
        FROM workflow_drafts d WHERE w.id = d.id AND EXISTS (
            SELECT 1 FROM workflow_versions v WHERE v.workflow_id = w.id AND v.revision = w.revision + 1
        )
    """)
    op.drop_table("workflow_drafts")


def downgrade():
    op.create_table(
        "workflow_drafts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("document", JSONB(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.execute("""
        INSERT INTO workflow_drafts (id, name, document, updated_at)
        SELECT w.id, w.name, v.document, w.updated_at FROM workflows w
        JOIN workflow_versions v ON v.workflow_id = w.id AND v.revision = w.revision
        WHERE w.editable
    """)
    op.drop_column("workflows", "editable")
