from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class LocalBase(DeclarativeBase):
    pass


class WorkflowRecord(LocalBase):
    __tablename__ = "workflows"
    __table_args__ = (CheckConstraint("revision >= 1", name="workflow_revision_positive"),)

    id: Mapped[UUID] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    revision: Mapped[int] = mapped_column(default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class WorkflowVersionRecord(LocalBase):
    __tablename__ = "workflow_versions"
    __table_args__ = (
        UniqueConstraint("workflow_id", "revision"),
        CheckConstraint("revision >= 1", name="workflow_version_revision_positive"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    workflow_id: Mapped[UUID] = mapped_column(ForeignKey("workflows.id", ondelete="CASCADE"))
    revision: Mapped[int]
    document: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class WorkflowDraftRecord(LocalBase):
    __tablename__ = "workflow_drafts"

    id: Mapped[UUID] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    document: Mapped[dict] = mapped_column(JSONB)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ExperimentRecord(LocalBase):
    __tablename__ = "experiment_runs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workflow_id", "revision"], ["workflow_versions.workflow_id", "workflow_versions.revision"],
            name="experiment_workflow_version_fk", ondelete="RESTRICT",
        ),
        CheckConstraint("status IN ('running', 'done', 'stopped', 'failed')", name="experiment_status_valid"),
        CheckConstraint("total_trials >= 0 AND completed_trials BETWEEN 0 AND total_trials",
                        name="experiment_trials_valid"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    workflow_id: Mapped[UUID] = mapped_column(index=True)
    revision: Mapped[int]
    status: Mapped[str] = mapped_column(String(12))
    total_trials: Mapped[int]
    completed_trials: Mapped[int]
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
