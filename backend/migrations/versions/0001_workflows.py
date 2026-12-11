"""Create workflows and their immutable snapshots."""

import re

import sqlalchemy as sa
from alembic import op
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy.dialects.postgresql import JSONB

revision = "0001_workflows"
down_revision = None
branch_labels = None
depends_on = None


def baseline():
    # Freeze the initial schema here. Future ORM edits must not change this revision.
    metadata = sa.MetaData()
    sa.Table(
        "workflows", metadata,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("revision >= 1", name="workflow_revision_positive"),
    )
    sa.Table(
        "workflow_versions", metadata,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("workflow_id", sa.Uuid(), sa.ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("document", JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("workflow_id", "revision"),
        sa.CheckConstraint("revision >= 1", name="workflow_version_revision_positive"),
    )
    return metadata


def verify_existing_schema(connection, metadata):
    def included(obj, name, kind, reflected, compare_to):
        return kind != "table" or name in metadata.tables

    comparison = MigrationContext.configure(connection, opts={
        "include_object": included, "compare_type": True, "compare_server_default": True,
    })
    differences = compare_metadata(comparison, metadata)
    inspector = sa.inspect(connection)
    for table in metadata.tables.values():
        pk = inspector.get_pk_constraint(table.name)["constrained_columns"]
        enforced_checks = {item["name"]: re.sub(r"[()\s]", "", item["sqltext"])
                           for item in inspector.get_check_constraints(table.name)}
        for constraint in table.constraints:
            if isinstance(constraint, sa.CheckConstraint) and enforced_checks.get(constraint.name) != "revision>=1":
                differences.append(("check_constraint", table.name, constraint.name))
        if pk != ["id"]:
            differences.append(("primary_key", table.name, pk))
    if differences:
        raise RuntimeError(f"Existing local workflow tables differ from the Alembic baseline: {differences!r}")


def upgrade() -> None:
    metadata = baseline()
    if not op.get_context().as_sql:
        inspector = sa.inspect(op.get_bind())
        if any(inspector.has_table(name) for name in metadata.tables):
            verify_existing_schema(op.get_bind(), metadata)
            return
    for table in metadata.sorted_tables:
        op.execute(sa.schema.CreateTable(table))


def downgrade() -> None:
    op.drop_table("workflow_versions")
    op.drop_table("workflows")
