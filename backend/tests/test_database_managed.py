"""Managed PostgreSQL configuration: TLS, pooling and schema readiness.

The deployment this batch prepares for is a hosted PostgreSQL. Three things about
that are easy to get wrong and expensive to discover in production: a URL that
quietly permits plaintext, a connection pool that fights the provider's pooler,
and a process that starts serving against a schema it does not match.
"""

from __future__ import annotations

from dataclasses import replace

from sqlalchemy import text
import pytest

from app.core.config import ConfigurationError, load_settings
from app.database import session as db_session
from app.database.migrations import current_revision
from app.database.migrations import ensure_current
from app.database.session import (
    build_engine,
    postgres_connect_args,
    redacted_database_url,
    schema_state,
)

POSTGRES_URL = "postgresql+psycopg://app:secret@db.example.com:5432/lessons"


@pytest.fixture(autouse=True)
def _clean_pool_env(monkeypatch: pytest.MonkeyPatch):
    for name in (
        "DB_POOL_SIZE",
        "DB_MAX_OVERFLOW",
        "DB_POOL_TIMEOUT_SECONDS",
        "DB_POOL_RECYCLE_SECONDS",
        "DB_CONNECT_TIMEOUT_SECONDS",
        "DB_STATEMENT_TIMEOUT_MS",
        "DB_PREPARE_STATEMENTS",
        "DB_APPLICATION_NAME",
    ):
        monkeypatch.delenv(name, raising=False)
    yield


# ---------------------------------------------------------------------------
# TLS
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("sslmode", ["disable", "allow", "prefer"])
def test_production_refuses_a_url_that_permits_plaintext(sslmode: str) -> None:
    with pytest.raises(ConfigurationError) as error:
        build_engine(f"{POSTGRES_URL}?sslmode={sslmode}", app_env="production")
    assert "sslmode" in str(error.value)


@pytest.mark.parametrize("sslmode", ["require", "verify-ca", "verify-full"])
def test_production_accepts_a_tls_mode(sslmode: str) -> None:
    engine = build_engine(f"{POSTGRES_URL}?sslmode={sslmode}", app_env="production")
    engine.dispose()


def test_production_accepts_a_url_without_sslmode() -> None:
    """libpq's default negotiates TLS; a provider that requires it refuses plaintext.

    The rule refuses an explicit downgrade, not an omission the server will
    settle on its own.
    """
    engine = build_engine(POSTGRES_URL, app_env="production")
    engine.dispose()


def test_development_may_point_at_a_local_database_without_tls() -> None:
    engine = build_engine(f"{POSTGRES_URL}?sslmode=disable", app_env="development")
    engine.dispose()


# ---------------------------------------------------------------------------
# Pooling
# ---------------------------------------------------------------------------


def test_the_pool_is_bounded_and_recycles_before_a_pooler_drops_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DB_POOL_SIZE", "3")
    monkeypatch.setenv("DB_MAX_OVERFLOW", "2")
    monkeypatch.setenv("DB_POOL_RECYCLE_SECONDS", "600")
    engine = build_engine(POSTGRES_URL, app_env="development")
    try:
        assert engine.pool.size() == 3
        assert engine.pool._max_overflow == 2
        assert engine.pool._recycle == 600
        assert engine.pool._pre_ping is True
    finally:
        engine.dispose()


def test_prepared_statements_can_be_turned_off_for_a_transaction_pooler() -> None:
    """psycopg3 prepares automatically; a transaction-mode pooler cannot hold that.

    Each transaction may land on a different server connection, so a statement
    prepared on one is missing on the next. `prepare_threshold=None` is how the
    driver is told to stop preparing.
    """
    from sqlalchemy.engine import make_url

    url = make_url(POSTGRES_URL)
    assert "prepare_threshold" not in postgres_connect_args(url)

    import os

    os.environ["DB_PREPARE_STATEMENTS"] = "false"
    try:
        assert postgres_connect_args(url)["prepare_threshold"] is None
    finally:
        os.environ.pop("DB_PREPARE_STATEMENTS", None)


def test_sessions_identify_themselves_in_the_server_log() -> None:
    from sqlalchemy.engine import make_url

    assert postgres_connect_args(make_url(POSTGRES_URL))["application_name"] == "mathclass"


def test_the_statement_timeout_reaches_the_server() -> None:
    """A query that runs forever holds a connection a pooler cannot reuse."""
    from sqlalchemy.engine import make_url

    args = postgres_connect_args(make_url(POSTGRES_URL))
    assert "statement_timeout=30000" in str(args["options"])


# ---------------------------------------------------------------------------
# Diagnostics
# ---------------------------------------------------------------------------


def test_a_redacted_url_never_carries_the_password() -> None:
    rendered = redacted_database_url(f"{POSTGRES_URL}?sslmode=require")
    assert "secret" not in rendered
    assert "db.example.com" in rendered
    assert "sslmode=require" in rendered


def test_sqlite_stays_a_supported_local_option() -> None:
    engine = build_engine("sqlite:///./example.db", app_env="production")
    try:
        assert engine.dialect.name == "sqlite"
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# Migration execution strategy
# ---------------------------------------------------------------------------


def test_production_does_not_migrate_on_startup(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_PUBLIC_BASE_URL", "https://math.example.edu")
    monkeypatch.delenv("DB_AUTO_MIGRATE", raising=False)
    assert load_settings().db_auto_migrate is False


def test_development_still_migrates_on_startup(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.delenv("DB_AUTO_MIGRATE", raising=False)
    assert load_settings().db_auto_migrate is True


def test_startup_refuses_an_outdated_schema_instead_of_migrating_it(
    db_engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A replica that migrates is a replica racing every other replica."""
    ensure_current(db_engine)
    monkeypatch.setattr(
        db_session, "settings", replace(db_session.settings, db_auto_migrate=False)
    )
    with db_engine.begin() as connection:
        connection.execute(text("DELETE FROM alembic_version"))

    with pytest.raises(RuntimeError) as error:
        db_session.init_db(db_engine)
    assert "app.cli migrate" in str(error.value)
    # It refused; it did not quietly create the schema it wanted.
    assert current_revision(db_engine) is None


def test_schema_state_is_read_only_and_reports_both_revisions(db_engine) -> None:
    ensure_current(db_engine)
    state = schema_state(db_engine)
    assert state.ready is True
    assert state.current == state.head


def test_readiness_endpoint_is_green_at_head(client) -> None:
    response = client.get("/health/ready")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ready"
    assert body["database"] == "reachable"


def test_readiness_endpoint_reports_an_outdated_schema(client, db_engine) -> None:
    with db_engine.begin() as connection:
        connection.execute(text("DELETE FROM alembic_version"))
    response = client.get("/health/ready")
    assert response.status_code == 503
    body = response.json()
    assert body["status"] == "unavailable"
    assert body["database"] == "reachable"
    assert "migrate" in body["detail"]
