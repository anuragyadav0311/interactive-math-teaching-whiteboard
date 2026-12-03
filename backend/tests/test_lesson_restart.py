"""Persistence must survive a real process restart, and the schema must migrate.

These two tests deliberately avoid the in-memory TestClient fixture for the
storage assertion: the write happens in one interpreter and the read in another,
sharing only a SQLite file on disk.
"""

import json
import os
from pathlib import Path
import secrets
import subprocess
import sys

from sqlalchemy import inspect, text

from app.database.session import build_engine, init_db

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROBE = Path(__file__).resolve().parent / "lesson_probe.py"


def _run_probe(mode: str, database_url: str) -> dict:
    env = {
        **os.environ,
        "DATABASE_URL": database_url,
        # The app refuses to start without a signing secret.
        "JWT_SECRET_KEY": secrets.token_urlsafe(48),
        "APP_ENV": "development",
    }
    result = subprocess.run(
        [sys.executable, str(PROBE), mode, database_url],
        cwd=str(BACKEND_DIR),
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, f"probe {mode} failed:\n{result.stdout}\n{result.stderr}"
    line = [row for row in result.stdout.splitlines() if row.strip().startswith("{")]
    assert line, f"probe {mode} printed no JSON:\n{result.stdout}\n{result.stderr}"
    payload = json.loads(line[-1])
    assert "error" not in payload, payload
    return payload


def test_lesson_survives_a_fresh_process(tmp_path: Path) -> None:
    db_file = tmp_path / "restart.db"
    url = f"sqlite:///{db_file}"

    saved = _run_probe("save", url)
    assert saved["status"] == 200, saved
    assert saved["revision"] == 1

    # The first process is gone by now. A brand-new interpreter reads the board
    # back from the file alone.
    loaded = _run_probe("load", url)
    assert loaded["status"] == 200, loaded
    assert loaded["revision"] == 1
    assert [element["id"] for element in loaded["elements"]] == ["rect-1", "text-1"]
    assert loaded["elements"][1]["text"] == "f(x) = x^2"


def test_migration_upgrades_an_existing_lessons_table(tmp_path: Path) -> None:
    """The pre-M6 table must gain the new columns without losing its rows."""
    db_file = tmp_path / "legacy.db"
    engine = build_engine(f"sqlite:///{db_file}")

    with engine.begin() as conn:
        # The exact pre-M6 shape: no schema_version / revision / archived /
        # updated_at, and no unique index.
        conn.execute(
            text(
                """
                CREATE TABLE lessons (
                    id VARCHAR(36) NOT NULL PRIMARY KEY,
                    room_id VARCHAR(36) NOT NULL,
                    title VARCHAR(160) NOT NULL,
                    created_by VARCHAR(36) NOT NULL,
                    board_state_json TEXT NOT NULL,
                    equations_json TEXT NOT NULL,
                    graphs_json TEXT NOT NULL,
                    notes TEXT NOT NULL,
                    created_at DATETIME NOT NULL
                )
                """
            )
        )
        conn.execute(
            text(
                """
                INSERT INTO lessons (id, room_id, title, created_by, board_state_json,
                                     equations_json, graphs_json, notes, created_at)
                VALUES ('lesson-1', 'room-1', 'Legacy', 'user-1', '[{"id":"a"}]', '[]', '[]', '', '2026-01-01 00:00:00')
                """
            )
        )

    init_db(bind=engine)

    columns = {column["name"] for column in inspect(engine).get_columns("lessons")}
    for expected in ("schema_version", "revision", "archived", "updated_at"):
        assert expected in columns, f"{expected} missing after migration"

    with engine.connect() as conn:
        row = conn.execute(
            text(
                "SELECT title, board_state_json, schema_version, revision, archived "
                "FROM lessons WHERE id = 'lesson-1'"
            )
        ).one()
    assert row.title == "Legacy"
    assert row.board_state_json == '[{"id":"a"}]'
    assert row.schema_version == 1
    assert row.revision == 0
    assert bool(row.archived) is False

    indexes = {index["name"] for index in inspect(engine).get_indexes("lessons")}
    assert "uq_lessons_room" in indexes

    # Running it again must be a no-op, not an error.
    init_db(bind=engine)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM lessons")).scalar() == 1
