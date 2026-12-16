"""Startup and legacy version-table regressions on the selected real engine."""

import os
import subprocess
import sys

import pytest
from sqlalchemy import Engine, inspect, text

from app.database.migrations import ALEMBIC_INI, current_revision
from app.database.session import init_db

HEAD = "0008_room_lifecycle_and_file_commit"


def run_alembic(engine: Engine, *args: str) -> None:
    env = {**os.environ, "DATABASE_URL": engine.url.render_as_string(hide_password=False)}
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), *args],
        cwd=ALEMBIC_INI.parent,
        env=env,
        capture_output=True,
        text=True,
        timeout=45,
    )
    assert result.returncode == 0, result.stderr


def test_alembic_cli_fresh_to_head(db_engine: Engine) -> None:
    run_alembic(db_engine, "upgrade", "head")
    assert current_revision(db_engine) == HEAD
    run_alembic(db_engine, "upgrade", "head")


def test_init_db_on_authenticated_connection(db_engine: Engine) -> None:
    init_db(db_engine)
    assert current_revision(db_engine) == HEAD


@pytest.mark.parametrize("entrypoint", ["startup", "cli"])
def test_upgrade_legacy_postgres_version_table(db_engine: Engine, entrypoint: str) -> None:
    if db_engine.dialect.name != "postgresql":
        pytest.skip("SQLite does not enforce the VARCHAR length")

    run_alembic(db_engine, "upgrade", "0004_role_neutral_accounts")
    with db_engine.begin() as connection:
        connection.execute(text("ALTER TABLE alembic_version ALTER COLUMN version_num TYPE varchar(32)"))

    if entrypoint == "startup":
        init_db(db_engine)
    else:
        run_alembic(db_engine, "upgrade", "head")
    assert current_revision(db_engine) == HEAD
    assert inspect(db_engine).get_columns("alembic_version")[0]["type"].length >= 39


def test_resume_with_empty_version_table(db_engine: Engine) -> None:
    with db_engine.begin() as connection:
        connection.execute(text("CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY)"))
    init_db(db_engine)
    assert current_revision(db_engine) == HEAD


def test_revision_capacity_guard(tmp_path) -> None:
    from alembic.config import Config

    from app.database.migrations import VERSION_ID_CAPACITY, validate_revision_ids

    versions = tmp_path / "versions"
    versions.mkdir()
    revision = "a" * (VERSION_ID_CAPACITY + 1)
    (versions / f"{revision}.py").write_text(
        f"revision = {revision!r}\ndown_revision = None\n"
    )
    config = Config()
    config.set_main_option("script_location", str(tmp_path))
    with pytest.raises(ValueError, match="version-table capacity"):
        validate_revision_ids(config)


def test_postgres_recovers_after_pooled_connection_is_terminated(
    db_engine: Engine, postgres_engine: Engine | None,
) -> None:
    if postgres_engine is None:
        pytest.skip("PostgreSQL server-side connection termination is dialect-specific")
    init_db(db_engine)
    with db_engine.connect() as connection:
        old_pid = connection.scalar(text("SELECT pg_backend_pid()"))
        assert connection.scalar(text("SHOW statement_timeout")) == "30s"
    with postgres_engine.begin() as connection:
        assert connection.scalar(text("SELECT pg_terminate_backend(:pid, 5000)"), {"pid": old_pid})
    with db_engine.connect() as connection:
        assert connection.scalar(text("SELECT pg_backend_pid()")) != old_pid
        assert connection.scalar(text("SELECT COUNT(*) FROM users")) == 0
