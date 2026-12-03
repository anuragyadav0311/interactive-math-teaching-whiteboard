import os
import secrets
from collections.abc import Generator
from pathlib import Path

# The application refuses to start without a signing secret, so the test session
# generates a throwaway one *before* any application module is imported. It is
# random per run and never reused outside the test process.
os.environ.setdefault("JWT_SECRET_KEY", secrets.token_urlsafe(48))

# The application migrates its configured database on start. Point that at a
# throwaway file so running the suite never touches the developer's database.
import tempfile  # noqa: E402

os.environ.setdefault(
    "DATABASE_URL",
    f"sqlite:///{Path(tempfile.gettempdir()) / 'mathclass-test-engine.db'}",
)

from fastapi.testclient import TestClient  # noqa: E402
import pytest  # noqa: E402
from sqlalchemy.orm import Session, sessionmaker  # noqa: E402

from app.auth.ws_tickets import ticket_store  # noqa: E402
from app.core.limits import limiter  # noqa: E402
from app.database.session import Base, build_engine, get_db  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(autouse=True)
def _reset_shared_state() -> Generator[None, None, None]:
    """Isolate per-process state: single-use tickets and rate-limit buckets."""
    ticket_store.clear()
    limiter.reset()
    yield
    ticket_store.clear()
    limiter.reset()


@pytest.fixture()
def client(tmp_path: Path) -> Generator[TestClient, None, None]:
    db_file = tmp_path / "test_mathclass.db"
    test_engine = build_engine(f"sqlite:///{db_file}")
    TestingSessionLocal = sessionmaker(
        bind=test_engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )
    Base.metadata.create_all(bind=test_engine)

    def override_get_db() -> Generator[Session, None, None]:
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    # Tests need a controlled way to provision teachers, mirroring the CLI.
    # Exposed on app.state so helpers can promote an account in the test database.
    app.state.testing_session_factory = TestingSessionLocal
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
    app.state.testing_session_factory = None
    Base.metadata.drop_all(bind=test_engine)
    test_engine.dispose()
