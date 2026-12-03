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
    assert [element["id"] for element in loaded["elements"]] == ["rect-1", "text-1", "img-1"]
    assert loaded["elements"][1]["text"] == "f(x) = x^2"
    assert loaded["elements"][2]["fileId"] == "probe-file"

    # The image bytes came back too, from a process that never saw the upload.
    assert loaded["file_status"] == 200
    assert loaded["file_bytes"] == 70  # the 1x1 PNG the probe uploaded
    assert loaded["file_mime"] == "image/png"


def test_migration_upgrades_an_existing_lessons_table(tmp_path: Path) -> None:
    """The pre-M6 table must gain the new columns without losing its rows.

    Alembic owns this now; the migration suite covers the full matrix. This test
    keeps the original assertion next to the restart test it belongs to.
    """
    from alembic import command
    from sqlalchemy import text

    from app.database.migrations import config_for, ensure_current

    db_file = tmp_path / "legacy.db"
    engine = build_engine(f"sqlite:///{db_file}")
    command.upgrade(config_for(str(engine.url)), "0001_pre_m6")

    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id,name,email,password_hash,role,token_version,created_at)"
                " VALUES ('u1','T','t@example.edu','h','EDUCATOR',0,'2026-01-01 00:00:00')"
            )
        )
        conn.execute(
            text(
                "INSERT INTO rooms (id,room_code,name,subject,owner_id,active,"
                "board_had_content,created_at)"
                " VALUES ('r1','MATH-OLD','Legacy','Mathematics','u1',1,0,"
                "'2026-01-01 00:00:00')"
            )
        )
        conn.execute(
            text(
                "INSERT INTO lessons (id,room_id,title,created_by,board_state_json,"
                "equations_json,graphs_json,notes,created_at)"
                " VALUES ('l1','r1','Legacy','u1','[{\"id\":\"a\"}]','[]','[]','',"
                "'2026-01-01 00:00:00')"
            )
        )

    ensure_current(engine)

    columns = {column["name"] for column in inspect(engine).get_columns("lessons")}
    for expected in ("schema_version", "revision", "archived", "updated_at"):
        assert expected in columns, f"{expected} missing after migration"

    with engine.connect() as conn:
        row = conn.execute(
            text(
                "SELECT title, board_state_json, schema_version, revision, archived "
                "FROM lessons WHERE id = 'l1'"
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
    ensure_current(engine)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM lessons")).scalar() == 1
