from collections.abc import Generator
import os

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine, URL, make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import ConfigurationError, settings


class Base(DeclarativeBase):
    pass


def _postgres_int(name: str, default: int, minimum: int = 1) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except ValueError:
        raise ConfigurationError(f"{name} must be an integer") from None
    if value < minimum:
        raise ConfigurationError(f"{name} must be at least {minimum}")
    return value


def build_engine(database_url: str | URL) -> Engine:
    url = make_url(database_url)
    if url.get_backend_name() == "postgresql":
        timeout = _postgres_int("DB_STATEMENT_TIMEOUT_MS", 30_000)
        options = f"{url.query.get('options', '')} -c statement_timeout={timeout}".strip()
        return create_engine(
            url,
            pool_pre_ping=True,
            pool_size=_postgres_int("DB_POOL_SIZE", 5),
            max_overflow=_postgres_int("DB_MAX_OVERFLOW", 5, minimum=0),
            pool_timeout=_postgres_int("DB_POOL_TIMEOUT_SECONDS", 5),
            connect_args={
                "connect_timeout": _postgres_int("DB_CONNECT_TIMEOUT_SECONDS", 5),
                "options": options,
            },
        )

    if url.get_backend_name() != "sqlite":
        return create_engine(url)

    eng = create_engine(url, connect_args={"check_same_thread": False})

    @event.listens_for(eng, "connect")
    def _enable_sqlite_fks(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    return eng


engine = build_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def init_db(bind: Engine | None = None) -> None:
    """Bring the configured database to the latest schema revision.

    Alembic owns the schema (``app/database/migrations.py``); this is the hook the
    API calls on start. ``bind`` exists so a test can migrate a throwaway engine
    instead of the configured one.
    """
    from app.database import models as _models  # noqa: F401
    from app.database.migrations import ensure_current

    try:
        ensure_current(bind if bind is not None else engine)
    except OperationalError:
        raise RuntimeError(
            "Database startup failed. Check database availability, credentials, and migration logs."
        ) from None


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
