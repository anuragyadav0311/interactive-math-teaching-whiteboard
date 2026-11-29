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


def init_db() -> None:
    from app.database import models as _models  # noqa: F401

    Base.metadata.create_all(bind=engine)
    inspector = inspect(engine)
    if inspector.has_table("room_members"):
        cols = {col["name"] for col in inspector.get_columns("room_members")}
        if "admission_status" not in cols:
            with engine.begin() as conn:
                conn.execute(
                    text(
                        "ALTER TABLE room_members "
                        "ADD COLUMN admission_status VARCHAR(20) NOT NULL DEFAULT 'ADMITTED'"
                    )
                )


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
