"""Install the private schema explicitly with an administrator DSN."""

import re

from sqlalchemy import text
from sqlalchemy.schema import CreateSchema

from ..config import settings
from .cloud import CLOUD_SCHEMA, CloudBase, create_cloud_engine


def install(engine, role: str):
    if not re.fullmatch(r"[a-z][a-z0-9_]{0,62}", role):
        raise ValueError("Use a lowercase PostgreSQL identifier for the cloud application role")
    with engine.begin() as connection:
        permitted = connection.scalar(text(
            "SELECT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole "
            "AND rolname <> current_user FROM pg_roles WHERE rolname = :role"
        ), {"role": role})
        if not permitted:
            raise RuntimeError("Create a separate cloud login role without administrative or RLS-bypass privileges")

        connection.execute(CreateSchema(CLOUD_SCHEMA, if_not_exists=True))
        CloudBase.metadata.create_all(connection)
        connection.execute(text(f'REVOKE ALL ON SCHEMA {CLOUD_SCHEMA} FROM PUBLIC'))
        connection.execute(text(f'GRANT USAGE ON SCHEMA {CLOUD_SCHEMA} TO "{role}"'))
        privileges = {
            "workflows": "SELECT, INSERT, UPDATE, DELETE",
            "workflow_versions": "SELECT, INSERT",
            "user_profiles": "SELECT",
        }
        for table, allowed in privileges.items():
            qualified = f"{CLOUD_SCHEMA}.{table}"
            connection.execute(text(f"REVOKE ALL ON TABLE {qualified} FROM PUBLIC"))
            connection.execute(text(f'REVOKE ALL ON TABLE {qualified} FROM "{role}"'))
            connection.execute(text(f"ALTER TABLE {qualified} ENABLE ROW LEVEL SECURITY"))
            connection.execute(text(f"ALTER TABLE {qualified} FORCE ROW LEVEL SECURITY"))
            connection.execute(text(f"DROP POLICY IF EXISTS nef_owner ON {qualified}"))
            owns_row = "owner_id = NULLIF(current_setting('nef.owner_id', true), '')::uuid"
            connection.execute(text(f'CREATE POLICY nef_owner ON {qualified} TO "{role}" '
                                    f'USING ({owns_row}) WITH CHECK ({owns_row})'))
            connection.execute(text(f'GRANT {allowed} ON TABLE {qualified} TO "{role}"'))


def main():
    engine = create_cloud_engine(admin=True)
    if engine is None:
        raise SystemExit("Set NEF_CLOUD_ADMIN_PASSWORD or NEF_CLOUD_ADMIN_DATABASE_URL in the root .env")
    try:
        install(engine, settings.NEF_CLOUD_RUNTIME_ROLE)
    finally:
        engine.dispose()
    print("Private cloud schema installed")


if __name__ == "__main__":
    main()
