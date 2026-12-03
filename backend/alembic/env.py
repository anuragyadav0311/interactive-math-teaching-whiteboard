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
from sqlalchemy import pool

from app.database.models import Base  # noqa: F401  (imports every model)
from app.database.session import build_engine

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata


def _database_url() -> str:
    # Programmatic callers set it; the CLI falls back to the application settings.
    injected = config.get_main_option("sqlalchemy.url")
    if injected:
        return injected
    from app.core.config import settings

    return settings.database_url


def run_migrations_offline() -> None:
    context.configure(
        url=_database_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    engine = build_engine(_database_url())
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
                context.run_migrations()
    finally:
        engine.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
