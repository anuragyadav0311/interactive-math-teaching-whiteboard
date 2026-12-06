import os
import secrets
from collections.abc import Generator
from pathlib import Path
from uuid import uuid4

# Tests choose their own connection even if a developer exports DATABASE_URL.
os.environ["DATABASE_URL"] = "sqlite://"
os.environ.setdefault("JWT_SECRET_KEY", secrets.token_urlsafe(48))

from fastapi.testclient import TestClient  # noqa: E402
import pytest  # noqa: E402
from sqlalchemy import text  # noqa: E402
from sqlalchemy.engine import Engine, make_url  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.schema import CreateSchema, DropSchema  # noqa: E402

from app.auth.ws_tickets import ticket_store  # noqa: E402
from app.core.limits import limiter  # noqa: E402
from app.database import session  # noqa: E402
from app.main import app  # noqa: E402


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption("--db-engine", choices=("sqlite", "postgresql"), default="sqlite")


def pytest_report_header(config: pytest.Config) -> str:
    return f"Backend database mode: {config.getoption('--db-engine')}"


@pytest.fixture(scope="session")
def db_dialect(pytestconfig: pytest.Config) -> str:
    return pytestconfig.getoption("--db-engine")


@pytest.fixture(scope="session")
def postgres_engine(db_dialect: str) -> Generator[Engine | None, None, None]:
    if db_dialect == "sqlite":
        yield None
        return

    raw_url = os.environ.get("MATHCLASS_TEST_POSTGRES_URL")
    if not raw_url:
        pytest.fail("--db-engine=postgresql requires MATHCLASS_TEST_POSTGRES_URL")
    url = make_url(raw_url)
    if (
        url.drivername != "postgresql+psycopg"
        or url.host not in {"127.0.0.1", "localhost", "::1"}
        or url.database != "mathclass_test"
        or not url.username
        or not url.password
        or url.query
    ):
        pytest.fail("Use a disposable loopback PostgreSQL database named mathclass_test with password authentication")
    engine = session.build_engine(url)
    try:
        with engine.connect() as connection:
            assert connection.dialect.name == "postgresql"
            assert connection.scalar(text("SELECT current_database()")) == "mathclass_test"
            assert connection.scalar(text("SHOW server_version_num")).startswith("16")
        yield engine
    finally:
        engine.dispose()


@pytest.fixture()
def db_engine(
    tmp_path: Path, db_dialect: str, postgres_engine: Engine | None,
) -> Generator[Engine, None, None]:
    if postgres_engine is None:
        engine = session.build_engine(f"sqlite:///{tmp_path / 'test.db'}")
        try:
            with engine.connect() as connection:
                assert connection.dialect.name == db_dialect
            yield engine
        finally:
            engine.dispose()
        return

    # Every test and every pytest worker gets an independently generated schema.
    schema = f"test_{uuid4().hex}"
    with postgres_engine.begin() as connection:
        connection.execute(CreateSchema(schema))
    url = postgres_engine.url.update_query_dict({"options": f"-c search_path={schema}"})
    engine = session.build_engine(url)
    try:
        with engine.connect() as connection:
            assert connection.dialect.name == db_dialect
            assert connection.scalar(text("SELECT current_schema()")) == schema
        yield engine
    finally:
        engine.dispose()
        with postgres_engine.begin() as connection:
            connection.execute(DropSchema(schema, cascade=True))


@pytest.fixture(autouse=True)
def _reset_shared_state() -> Generator[None, None, None]:
    """Isolate per-process state: single-use tickets and rate-limit buckets."""
    ticket_store.clear()
    limiter.reset()
    yield
    ticket_store.clear()
    limiter.reset()


@pytest.fixture()
def client(db_engine: Engine) -> Generator[TestClient, None, None]:
    factory = sessionmaker(bind=db_engine, autoflush=False, expire_on_commit=False)
    # A test may undo its own monkeypatches without changing database bindings.
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(session, "engine", db_engine)
        patch.setattr(session, "SessionLocal", factory)
        patch.setattr(app.state, "testing_session_factory", factory, raising=False)
        # Lifespan, REST and WebSocket dependencies all use this engine.
        with TestClient(app) as test_client:
            yield test_client
