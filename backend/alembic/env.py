"""Alembic environment.

The database URL comes from the application settings (``DATABASE_URL``), never
from ``alembic.ini``, so the CLI, the app's startup check and the tests all
migrate the same place with the same rules.

Two entry points use this module:

- the ``alembic`` CLI (``alembic upgrade head``), and
- :func:`app.database.migrations.ensure_current`, which the API calls on start.
"""

from logging.config import fileConfig

from alembic import context
from alembic.ddl.postgresql import PostgresqlImpl
from alembic.operations import Operations
from sqlalchemy import String, inspect
from sqlalchemy.engine import URL, make_url

from app.database.migrations import VERSION_ID_CAPACITY, validate_revision_ids
from app.database.models import Base  # noqa: F401  (imports every model)
from app.database.session import build_engine

config = context.config

if config.config_file_name is not None and config.attributes.get("configure_logger", True):
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata
VERSION_TABLE = "alembic_version"


class MathclassPostgresqlImpl(PostgresqlImpl):
    __dialect__ = "postgresql"

    def version_table_impl(self, **kwargs):
        # Alembic's supported hook for the table it creates, including offline SQL.
        table = super().version_table_impl(**kwargs)
        table.c.version_num.type = String(VERSION_ID_CAPACITY)
        return table


def _widen_legacy_version_table(connection) -> None:
    inspector = inspect(connection)
    if not inspector.has_table(VERSION_TABLE):
        return
    column_type = next(
        column["type"] for column in inspector.get_columns(VERSION_TABLE)
        if column["name"] == "version_num"
    )
    if isinstance(column_type, String) and column_type.length is not None:
        if column_type.length < VERSION_ID_CAPACITY:
            Operations(context.get_context()).alter_column(
                VERSION_TABLE, "version_num", type_=String(VERSION_ID_CAPACITY),
            )


def _database_url() -> str | URL:
    # Programmatic callers set it; the CLI falls back to the application settings.
    injected = config.attributes.get("database_url") or config.get_main_option("sqlalchemy.url")
    if injected:
        return injected
    from app.core.config import settings

    return settings.database_url


def run_migrations_offline() -> None:
    context.configure(
        url=make_url(_database_url()),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    supplied = config.attributes.get("engine")
    engine = supplied if supplied is not None else build_engine(_database_url())
    try:
        with engine.connect() as connection:
            context.configure(
                connection=connection,
                target_metadata=target_metadata,
                compare_type=True,
                # SQLite cannot ALTER most things in place; batch mode makes the
                # migrations portable instead of hand-rolling table copies.
                render_as_batch=connection.dialect.name == "sqlite",
            )
            with context.begin_transaction():
                if connection.dialect.name == "postgresql":
                    _widen_legacy_version_table(connection)
                context.run_migrations()
    finally:
        if supplied is None:
            engine.dispose()


validate_revision_ids(config)
if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
