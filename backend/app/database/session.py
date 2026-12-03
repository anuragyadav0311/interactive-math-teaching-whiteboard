from collections.abc import Generator
from typing import Any

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import settings


class Base(DeclarativeBase):
    pass


def build_engine(database_url: str):
    is_sqlite = database_url.startswith("sqlite")
    connect_args: dict[str, Any] = {"check_same_thread": False} if is_sqlite else {}
    eng = create_engine(database_url, connect_args=connect_args, future=True)

    if is_sqlite:

        @event.listens_for(eng, "connect")
        def _enable_sqlite_fks(dbapi_connection, _connection_record) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return eng


engine = build_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


# Columns added after the initial schema. This project has no migration
# framework yet, so startup applies idempotent additive migrations instead.
_ADDITIVE_COLUMNS: tuple[tuple[str, str, str], ...] = (
    (
        "room_members",
        "admission_status",
        "ALTER TABLE room_members ADD COLUMN admission_status "
        "VARCHAR(20) NOT NULL DEFAULT 'ADMITTED'",
    ),
    (
        "users",
        "token_version",
        "ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0",
    ),
    (
        "rooms",
        "board_had_content",
        "ALTER TABLE rooms ADD COLUMN board_had_content BOOLEAN NOT NULL DEFAULT 0",
    ),
    # M6: durable lessons. `DEFAULT FALSE` rather than `DEFAULT 0` because a bare
    # integer default is invalid for a BOOLEAN column on PostgreSQL, and these
    # ALTERs must run on both engines.
    (
        "lessons",
        "schema_version",
        "ALTER TABLE lessons ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1",
    ),
    (
        "lessons",
        "revision",
        "ALTER TABLE lessons ADD COLUMN revision INTEGER NOT NULL DEFAULT 0",
    ),
    (
        "lessons",
        "archived",
        "ALTER TABLE lessons ADD COLUMN archived BOOLEAN NOT NULL DEFAULT FALSE",
    ),
    # Nullable: SQLite refuses a non-constant default on ADD COLUMN, and the table
    # may already hold rows. The ORM sets it on every write.
    (
        "lessons",
        "updated_at",
        "ALTER TABLE lessons ADD COLUMN updated_at TIMESTAMP",
    ),
)

# Indexes added after the initial schema. `IF NOT EXISTS` makes these idempotent
# on both SQLite and PostgreSQL, so no inspector round-trip is needed.
_ADDITIVE_INDEXES: tuple[str, ...] = (
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_lessons_room ON lessons (room_id)",
)


def init_db(bind=None) -> None:
    """Create missing tables, then apply the additive migrations.

    ``bind`` exists so a test can run the exact production migration against a
    throwaway database instead of the configured one.
    """
    from app.database import models as _models  # noqa: F401

    target = bind if bind is not None else engine
    Base.metadata.create_all(bind=target)

    inspector = inspect(target)
    for table, column, ddl in _ADDITIVE_COLUMNS:
        if not inspector.has_table(table):
            continue
        existing = {col["name"] for col in inspector.get_columns(table)}
        if column in existing:
            continue
        with target.begin() as conn:
            conn.execute(text(ddl))

    for ddl in _ADDITIVE_INDEXES:
        with target.begin() as conn:
            conn.execute(text(ddl))


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
