"""Backup and restore, rehearsed on disposable databases.

The question this answers is not "does pg_dump run" but "if the database were
lost now, would the lessons come back". So the rehearsal dumps a populated
schema, restores it into a *separate* database, and then compares the two with
the same counts and digests the transfer uses — including the lesson JSON and the
file bytes.

Nothing here touches a real database: the source is a generated schema inside the
test database, and the restored copy is a database created and dropped by the
test. Restoring over a live database is an operator decision with its own
authorisation, and is deliberately not something a test can do.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
from uuid import uuid4

import pytest
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import sessionmaker
from sqlalchemy.schema import CreateSchema, DropSchema

from app.database import session as db_session
from app.database.models import Lesson, LessonFile, Room, RoomMember, User
from app.database.transfer import measure

@pytest.fixture(autouse=True)
def _postgres_only(db_dialect: str) -> None:
    """The destination of this tool is PostgreSQL by definition.

    Skipping is honest here: a SQLite-to-SQLite copy would not exercise the
    conversions that make the real migration work.
    """
    if db_dialect != "postgresql":
        pytest.skip("requires --db-engine=postgresql")


def _require_binaries() -> None:
    missing = [name for name in ("pg_dump", "psql", "createdb", "dropdb")
               if shutil.which(name) is None]
    if missing:
        pytest.skip(f"PostgreSQL client tools are not installed: {', '.join(missing)}")


def _base_url():
    raw = os.environ.get("MATHCLASS_TEST_POSTGRES_URL")
    if not raw:
        pytest.skip("MATHCLASS_TEST_POSTGRES_URL is not set")
    return make_url(raw)


def _psql_env() -> dict[str, str]:
    url = _base_url()
    return {**os.environ, "PGPASSWORD": url.password or "", "PGSSLMODE": "prefer"}


def _conn_args() -> list[str]:
    url = _base_url()
    return ["--host", url.host or "127.0.0.1", "--port", str(url.port or 5432),
            "--username", url.username or ""]


def _run(args: list[str], *, timeout: int = 60) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, env=_psql_env(), capture_output=True, text=True, timeout=timeout)


# A client newer than the server emits settings the server has never heard of.
# PostgreSQL 17's pg_dump writes `SET transaction_timeout = 0;`, which a 16
# server rejects. That is a property of the runner's client tools, not of the
# backup, so the rehearsal drops exactly those lines and nothing else — a dump
# that is genuinely broken still fails, because psql runs with ON_ERROR_STOP.
_NEWER_CLIENT_SETTINGS = ("SET transaction_timeout",)


def _strip_client_only_settings(path: Path) -> int:
    kept: list[str] = []
    dropped = 0
    for line in path.read_text().splitlines(keepends=True):
        if any(line.startswith(prefix) for prefix in _NEWER_CLIENT_SETTINGS):
            dropped += 1
            continue
        kept.append(line)
    path.write_text("".join(kept))
    return dropped


def _dump(database: str, schema: str, path: Path) -> None:
    """A plain-SQL dump, which restores with psql and fails loudly on error."""
    result = _run(["pg_dump", *_conn_args(), "--schema", schema, "--no-owner",
                   "--format=plain", "--file", str(path), database])
    assert result.returncode == 0, result.stderr
    assert path.exists() and path.stat().st_size > 0
    _strip_client_only_settings(path)


def _restore(database: str, path: Path) -> subprocess.CompletedProcess[str]:
    return _run(["psql", *_conn_args(), "--dbname", database, "--set", "ON_ERROR_STOP=1",
                 "--quiet", "--file", str(path)])


def _schema_engine(schema: str) -> Engine:
    url = _base_url().update_query_dict({"options": f"-c search_path={schema}"})
    return db_session.build_engine(url)


def _populate(engine: Engine) -> None:
    from datetime import datetime, timezone

    now = datetime.now(timezone.utc).replace(microsecond=0)
    with sessionmaker(bind=engine)() as db:
        user = User(name="Host", email="host@example.edu", password_hash="x" * 60)
        db.add(user)
        db.flush()
        room = Room(room_code="MATH-9001", name="Recovery", subject="Algebra",
                    owner_id=user.id, created_at=now)
        db.add(room)
        db.flush()
        db.add(RoomMember(room_id=room.id, user_id=user.id, admission_status="ADMITTED",
                          can_write=True, joined_at=now))
        lesson = Lesson(room_id=room.id, title="Backups", created_by=user.id, revision=4,
                        board_state_json=json.dumps([{"id": "r1", "type": "rectangle"}]),
                        graphs_json=json.dumps([{"id": "g1"}]), updated_at=now)
        db.add(lesson)
        db.flush()
        db.add(LessonFile(lesson_id=lesson.id, file_id="f1", mime_type="image/png",
                          byte_size=3, content=b"abc"))
        db.commit()


@pytest.fixture()
def populated_schema():
    """A migrated, populated schema inside the disposable test database."""
    from app.database.migrations import ensure_current

    _require_binaries()
    schema = f"backup_{uuid4().hex}"
    bootstrap = db_session.build_engine(_base_url())
    with bootstrap.begin() as connection:
        connection.execute(CreateSchema(schema))
    engine = _schema_engine(schema)
    try:
        ensure_current(engine)
        _populate(engine)
        yield schema, engine
    finally:
        engine.dispose()
        with bootstrap.begin() as connection:
            connection.execute(DropSchema(schema, cascade=True))
        bootstrap.dispose()


def test_a_logical_backup_restores_into_a_separate_database(populated_schema, tmp_path: Path) -> None:
    schema, source = populated_schema
    url = _base_url()
    target_db = f"restore_{uuid4().hex[:12]}"
    dump_file = tmp_path / "backup.dump"

    _dump(url.database, schema, dump_file)

    created = _run(["createdb", *_conn_args(), target_db])
    if created.returncode != 0:
        pytest.skip(f"the test role cannot create databases: {created.stderr.strip()}")
    try:
        restore = _restore(target_db, dump_file)
        assert restore.returncode == 0, restore.stderr

        restored_url = url.set(database=target_db).update_query_dict(
            {"options": f"-c search_path={schema}"}
        )
        restored = db_session.build_engine(restored_url)
        try:
            before = {table.table: table for table in measure(source)}
            after = {table.table: table for table in measure(restored)}
            assert set(before) == set(after)
            for name, expected in before.items():
                assert after[name].rows == expected.rows, name
                assert after[name].digest == expected.digest, name

            with sessionmaker(bind=restored)() as db:
                lesson = db.query(Lesson).one()
                assert lesson.revision == 4
                assert json.loads(lesson.board_state_json)[0]["id"] == "r1"
                assert db.query(LessonFile).one().content == b"abc"
        finally:
            restored.dispose()
    finally:
        _run(["dropdb", *_conn_args(), "--if-exists", target_db])


def test_the_source_is_untouched_by_the_rehearsal(populated_schema, tmp_path: Path) -> None:
    """A backup that changes what it backs up is not a backup."""
    schema, source = populated_schema
    before = {table.table: table for table in measure(source)}

    url = _base_url()
    dump_file = tmp_path / "backup.sql"
    _dump(url.database, schema, dump_file)

    after = {table.table: table for table in measure(source)}
    assert {name: (table.rows, table.digest) for name, table in before.items()} == {
        name: (table.rows, table.digest) for name, table in after.items()
    }


def test_restoring_a_truncated_dump_fails_loudly(populated_schema, tmp_path: Path) -> None:
    """A corrupt backup must be an error, not a smaller database that looks fine."""
    schema, _source = populated_schema
    url = _base_url()
    dump_file = tmp_path / "truncated.sql"
    _dump(url.database, schema, dump_file)
    # Cut inside a COPY block, not at an arbitrary byte: half a dump that happens
    # to end on a statement boundary is a valid dump of fewer rows, which is
    # exactly the silent partial restore this test exists to rule out.
    data = dump_file.read_text()
    start = data.rindex("COPY ")
    end = data.index("\n\\.\n", start)
    dump_file.write_text(data[: (start + end) // 2])

    target_db = f"restore_{uuid4().hex[:12]}"
    created = _run(["createdb", *_conn_args(), target_db])
    if created.returncode != 0:
        pytest.skip(f"the test role cannot create databases: {created.stderr.strip()}")
    try:
        restore = _restore(target_db, dump_file)
        assert restore.returncode != 0
    finally:
        _run(["dropdb", *_conn_args(), "--if-exists", target_db])
