"""The explicit migration step production uses.

Two properties matter and are easy to lose: the command is safe to repeat, and
it does not let two processes run the same migration at once. The second is
proven by looking at the lock the server actually holds, not by hoping a race
does not happen.
"""

from __future__ import annotations

import threading
import time

from sqlalchemy import text
import pytest

from app import cli
from app.database import session as db_session
from app.database.migrations import (
    config_for,
    current_revision,
    ensure_current,
    head_revision,
    migration_lock,
)


@pytest.fixture()
def bound_engine(db_engine, monkeypatch: pytest.MonkeyPatch):
    """Point the CLI at the test engine instead of the configured one."""
    monkeypatch.setattr(db_session, "engine", db_engine)
    return db_engine


def test_migrate_reaches_head_and_is_safe_to_repeat(bound_engine, capsys) -> None:
    assert cli.migrate() == 0
    first = capsys.readouterr().out
    assert "unstamped ->" in first
    assert current_revision(bound_engine) == head_revision(config_for(bound_engine.url))

    assert cli.migrate() == 0
    second = capsys.readouterr().out
    # The second run has nothing to do, and says so rather than pretending.
    assert "0008_room_lifecycle_and_file_commit -> 0008_room_lifecycle_and_file_commit" in second


def test_migrate_never_prints_a_credential(bound_engine, capsys, monkeypatch) -> None:
    cli.migrate()
    output = capsys.readouterr().out
    assert "secret" not in output


def test_check_schema_reports_outdated_then_current(bound_engine, capsys) -> None:
    assert cli.check_schema() == 1
    assert "OUTDATED" in capsys.readouterr().out

    ensure_current(bound_engine)
    assert cli.check_schema() == 0
    assert "schema: ready" in capsys.readouterr().out


def test_check_schema_does_not_migrate(bound_engine) -> None:
    """A readiness check that repairs the schema is not a readiness check."""
    cli.check_schema()
    assert current_revision(bound_engine) is None


def test_the_advisory_lock_is_actually_held(db_engine) -> None:
    """Proven against the server's own lock table, on PostgreSQL only."""
    if db_engine.dialect.name != "postgresql":
        pytest.skip("advisory locks are a PostgreSQL feature")

    inside = threading.Event()
    release = threading.Event()

    def hold() -> None:
        with migration_lock(db_engine):
            inside.set()
            release.wait(timeout=10)

    worker = threading.Thread(target=hold)
    worker.start()
    try:
        assert inside.wait(timeout=10)
        with db_engine.connect() as observer:
            held = observer.execute(text(
                "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND granted"
            )).scalar_one()
        assert held >= 1
    finally:
        release.set()
        worker.join(timeout=10)

    with db_engine.connect() as observer:
        released = observer.execute(text(
            "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND granted"
        )).scalar_one()
    assert released == 0


def test_two_migrations_at_once_do_not_collide(db_engine) -> None:
    """The second caller waits, then finds the work already done."""
    if db_engine.dialect.name != "postgresql":
        pytest.skip("the lock this protects is a PostgreSQL feature")

    results: list[str] = []

    def run() -> None:
        with migration_lock(db_engine):
            results.append(ensure_current(db_engine))

    threads = [threading.Thread(target=run) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
        assert not thread.is_alive()

    assert results == [head_revision_for(db_engine)] * 2
    time.sleep(0)
    assert current_revision(db_engine) == head_revision_for(db_engine)


def head_revision_for(engine) -> str:
    return head_revision(config_for(engine.url))
