from sqlalchemy import URL, create_engine, make_url
from sqlalchemy.engine import Engine

from ..config import settings


def local_database_url() -> URL | None:
    if settings.NEF_DATABASE_URL is not None:
        return make_url(settings.NEF_DATABASE_URL.get_secret_value())

    if not settings.POSTGRES_HOST:
        return None

    password = settings.POSTGRES_PASSWORD
    return URL.create(
        "postgresql+psycopg",
        username=settings.POSTGRES_USER,
        password=password.get_secret_value() if password is not None else None,
        host=settings.POSTGRES_HOST,
        port=settings.POSTGRES_PORT,
        database=settings.POSTGRES_DB,
    )


def postgres_engine(url: URL) -> Engine:
    if url.get_backend_name() not in ("postgresql", "postgres"):
        raise ValueError("NotEnoughFeatures requires a PostgreSQL database URL")
    return create_engine(
        url.set(drivername="postgresql+psycopg"),
        pool_pre_ping=True,
        connect_args={"connect_timeout": 5},
    )
