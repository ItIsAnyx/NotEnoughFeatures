"""Private schema for explicit cloud snapshots and future user preferences."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKeyConstraint, String, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.engine import Engine, URL, make_url
from sqlalchemy.exc import ArgumentError
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from ..config import settings
from .connection import postgres_engine

CLOUD_SCHEMA = "nef_cloud"


class CloudBase(DeclarativeBase):
    pass


class UserProfile(CloudBase):
    __tablename__ = "user_profiles"
    __table_args__ = {"schema": CLOUD_SCHEMA}

    owner_id: Mapped[UUID] = mapped_column(primary_key=True)
    display_name: Mapped[str] = mapped_column(String(120))
    preferences: Mapped[dict] = mapped_column(JSONB, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class CloudWorkflow(CloudBase):
    __tablename__ = "workflows"
    __table_args__ = (
        CheckConstraint("revision >= 0", name="cloud_workflow_revision_nonnegative"),
        {"schema": CLOUD_SCHEMA},
    )

    owner_id: Mapped[UUID] = mapped_column(primary_key=True)
    workflow_id: Mapped[UUID] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    revision: Mapped[int]
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CloudWorkflowVersion(CloudBase):
    __tablename__ = "workflow_versions"
    __table_args__ = (
        ForeignKeyConstraint(("owner_id", "workflow_id"), (f"{CLOUD_SCHEMA}.workflows.owner_id",
                             f"{CLOUD_SCHEMA}.workflows.workflow_id"), ondelete="CASCADE"),
        CheckConstraint("revision >= 1", name="cloud_workflow_version_positive"),
        {"schema": CLOUD_SCHEMA},
    )

    owner_id: Mapped[UUID] = mapped_column(primary_key=True)
    workflow_id: Mapped[UUID] = mapped_column(primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    document: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


def cloud_database_url(*, admin: bool = False) -> URL | None:
    if admin:
        secret_file = settings.NEF_CLOUD_ADMIN_DATABASE_URL_FILE
        explicit_url = settings.NEF_CLOUD_ADMIN_DATABASE_URL
        username, password = settings.NEF_CLOUD_ADMIN_USER, settings.NEF_CLOUD_ADMIN_PASSWORD
    else:
        secret_file = settings.NEF_CLOUD_DATABASE_URL_FILE
        explicit_url = settings.NEF_CLOUD_DATABASE_URL
        username, password = settings.NEF_CLOUD_USER, settings.NEF_CLOUD_PASSWORD

    if secret_file is not None:
        raw_url = secret_file.read_text(encoding="utf-8-sig").strip()
        if not raw_url:
            raise ValueError("The cloud PostgreSQL connection file is empty")
    else:
        raw_url = explicit_url.get_secret_value() if explicit_url is not None else None

    if raw_url is not None:
        try:
            url = make_url(raw_url)
        except (ArgumentError, ValueError):
            raise ValueError("The cloud PostgreSQL connection string is invalid") from None
    else:
        if not settings.NEF_CLOUD_HOST or password is None:
            return None
        url = URL.create("postgresql+psycopg", username=username, password=password.get_secret_value(),
                         host=settings.NEF_CLOUD_HOST, port=settings.NEF_CLOUD_PORT, database=settings.NEF_CLOUD_DB)

    if url.query.get("sslmode", "verify-full") != "verify-full":
        raise ValueError("Cloud connections must verify the database hostname with sslmode=verify-full")
    options = {"sslmode": "verify-full"}
    if cert := settings.NEF_CLOUD_SSL_ROOT_CERT or settings.NEF_SUPABASE_CA_FILE:
        options["sslrootcert"] = str(cert)
    return url.update_query_dict(options)


def create_cloud_engine(*, admin: bool = False) -> Engine | None:
    url = cloud_database_url(admin=admin)
    return postgres_engine(url) if url else None
