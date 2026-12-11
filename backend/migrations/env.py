from alembic import context
from sqlalchemy import text

from app.db.connection import local_database_url, postgres_engine
from app.db.models import LocalBase


def migrate_online(engine):
    with engine.connect() as connection:
        context.configure(connection=connection, target_metadata=LocalBase.metadata, compare_type=True)
        with context.begin_transaction():
            # Serialize startup and CLI upgrades of the same PostgreSQL database.
            connection.execute(text("SELECT pg_advisory_xact_lock(218393648755103)"))
            context.run_migrations()


if context.is_offline_mode():
    context.configure(dialect_name="postgresql", target_metadata=LocalBase.metadata)
    with context.begin_transaction():
        context.run_migrations()
elif "engine" in context.config.attributes:
    migrate_online(context.config.attributes["engine"])
else:
    url = local_database_url()
    if url is None:
        raise RuntimeError("Set NEF_DATABASE_URL or POSTGRES_HOST before running Alembic")
    engine = postgres_engine(url)
    try:
        migrate_online(engine)
    finally:
        engine.dispose()
