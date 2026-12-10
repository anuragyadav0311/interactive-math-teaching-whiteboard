from collections.abc import Generator
from dataclasses import dataclass
import ipaddress
import os

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine, URL, make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import ConfigurationError, settings


class Base(DeclarativeBase):
    pass


def _postgres_int(name: str, default: int, minimum: int = 1) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except ValueError:
        raise ConfigurationError(f"{name} must be an integer") from None
    if value < minimum:
        raise ConfigurationError(f"{name} must be at least {minimum}")
    return value


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


# libpq sslmode values that permit a plaintext connection. A managed provider
# requires TLS, and a URL that says one of these would silently downgrade the
# link that carries every credential and every lesson.
INSECURE_SSLMODES = frozenset({"disable", "allow", "prefer"})

# Set DB_ALLOW_LOCAL_PLAINTEXT=1 to run a production-mode application against a
# loopback or private-address PostgreSQL without TLS (a container sidecar, a
# same-host replica). This is the only transport exception, it must be written
# down in the environment, and it never applies to a public host.
LOCAL_PLAINTEXT_FLAG = "DB_ALLOW_LOCAL_PLAINTEXT"

# RFC 1918 plus loopback-adjacent ranges: the addresses a private deployment
# actually uses. Documentation ranges (RFC 5737/3849) are excluded.
_SHARED_ADDRESS_SPACE = frozenset(
    ipaddress.ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
)


def _is_local_transport(host: str) -> bool:
    """True for hosts a plaintext exception may cover: localhost and private literals.

    A DNS name other than ``localhost`` is deliberately treated as remote even if
    it resolves into a private range: classification by resolution would make the
    exception depend on the network it runs in, which is exactly what a written
    configuration is supposed to avoid.
    """
    if host.strip().lower() in {"localhost"}:
        return True
    try:
        address = ipaddress.ip_address(host.strip().strip("[]"))
    except ValueError:
        return False
    # `is_private` alone is too wide: it matches the documentation ranges
    # (RFC 5737, e.g. 203.0.113.7) that every configuration example uses.
    # Only genuinely unrouteable-by-design spaces may travel in the clear.
    return address.is_loopback or any(address in net for net in _SHARED_ADDRESS_SPACE)


def _validate_postgres_url(url: URL, app_env: str) -> None:
    """Refuse a production URL that would travel in the clear.

    Provider-specific hostnames are deliberately not inspected: any managed
    PostgreSQL is configured the same way, and hard-coding a vendor's domain
    would make this check true for one provider and false for the next.

    Measured driver behaviour (M8.U6, libpq through psycopg 3): with ``sslmode``
    omitted libpq still sends an SSLRequest first and only falls back to
    plaintext when the server refuses TLS. Omitting the parameter therefore
    *permits* a plaintext connection to a server that offers none, which is why
    a remote production URL must name its TLS mode explicitly.
    ``verify-full`` is preferred: it also checks the server certificate and the
    host name. ``require`` encrypts but trusts any certificate.

    A loopback or private-address database may skip TLS only with
    ``DB_ALLOW_LOCAL_PLAINTEXT=1`` in the environment.
    """
    if app_env != "production":
        return
    sslmode = (url.query.get("sslmode") or "").strip().lower()
    if sslmode in INSECURE_SSLMODES:
        raise ConfigurationError(
            f"DATABASE_URL sets sslmode={sslmode}, which permits a plaintext "
            "connection. A managed PostgreSQL deployment must use sslmode=require "
            "or sslmode=verify-full."
        )
    if sslmode:
        return
    host = url.host or ""
    if _is_local_transport(host) and _env_bool(LOCAL_PLAINTEXT_FLAG, default=False):
        return
    raise ConfigurationError(
        "DATABASE_URL does not set sslmode, and the driver's default (prefer) "
        f"may fall back to a plaintext connection to {host or 'the server'}. "
        "Set sslmode=verify-full (preferred: certificate and hostname "
        "verification) or sslmode=require. For a loopback or private-address "
        f"database, set {LOCAL_PLAINTEXT_FLAG}=1 instead."
    )


def redacted_database_url(url: str | URL) -> str:
    """A URL safe to log: host, port, database and TLS mode, never a password."""
    parsed = make_url(url)
    host = parsed.host or "local"
    query = f"?sslmode={parsed.query['sslmode']}" if "sslmode" in parsed.query else ""
    return f"{parsed.get_backend_name()}://{host}:{parsed.port or ''}/{parsed.database or ''}{query}"


def postgres_connect_args(url: URL) -> dict[str, object]:
    """Driver-level arguments for a PostgreSQL connection.

    Separated from :func:`build_engine` so the rules are inspectable without a
    live server: the pool settings and the driver arguments are the two places a
    managed deployment goes wrong, and both are decided here.
    """
    timeout = _postgres_int("DB_STATEMENT_TIMEOUT_MS", 30_000)
    options = f"{url.query.get('options', '')} -c statement_timeout={timeout}".strip()
    args: dict[str, object] = {
        "connect_timeout": _postgres_int("DB_CONNECT_TIMEOUT_SECONDS", 5),
        "options": options,
        # Names this application's sessions in `pg_stat_activity`, so an operator
        # can tell the API's connections from a migration's.
        "application_name": os.getenv("DB_APPLICATION_NAME", "mathclass"),
    }
    if not _env_bool("DB_PREPARE_STATEMENTS", True):
        # A transaction-mode pooler (PgBouncer, and the pooled endpoint most
        # managed providers offer) hands each transaction a different server
        # connection, so a statement prepared on one is not there for the next.
        # psycopg3 prepares automatically; `None` turns that off.
        args["prepare_threshold"] = None
    return args


def build_engine(database_url: str | URL, *, app_env: str | None = None) -> Engine:
    url = make_url(database_url)
    if url.get_backend_name() == "postgresql":
        _validate_postgres_url(url, app_env or settings.app_env)
        connect_args = postgres_connect_args(url)
        return create_engine(
            url,
            pool_pre_ping=True,
            pool_size=_postgres_int("DB_POOL_SIZE", 5),
            max_overflow=_postgres_int("DB_MAX_OVERFLOW", 5, minimum=0),
            pool_timeout=_postgres_int("DB_POOL_TIMEOUT_SECONDS", 5),
            # A pooled endpoint — and a provider that suspends an idle database —
            # will drop a connection that looks fine in the pool. Recycling well
            # inside that window costs one reconnect and avoids a failed request.
            pool_recycle=_postgres_int("DB_POOL_RECYCLE_SECONDS", 1800),
            connect_args=connect_args,
        )

    if url.get_backend_name() != "sqlite":
        return create_engine(url)

    eng = create_engine(url, connect_args={"check_same_thread": False})

    @event.listens_for(eng, "connect")
    def _enable_sqlite_fks(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    return eng


engine = build_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def init_db(bind: Engine | None = None) -> None:
    """Bring the configured database to the latest schema revision.

    Alembic owns the schema (``app/database/migrations.py``); this is the hook the
    API calls on start. ``bind`` exists so a test can migrate a throwaway engine
    instead of the configured one.

    Whether startup *migrates* is a deployment decision, not an implementation
    detail. In production it does not: several replicas booting at once would
    race through the same migration, and a schema change is not something that
    should happen as a side effect of a process starting. There the process
    checks the revision and refuses to serve an outdated schema, and the operator
    runs ``python -m app.cli migrate`` once.
    """
    from app.database import models as _models  # noqa: F401
    from app.database.migrations import ensure_current

    target = bind if bind is not None else engine
    try:
        if settings.db_auto_migrate:
            ensure_current(target)
            return
        state = schema_state(target)
        if not state.ready:
            raise RuntimeError(
                "The database schema is not at the revision this build expects "
                f"(database {state.current or 'unstamped'}, application {state.head}). "
                "Run `python -m app.cli migrate` before starting the API."
            )
    except OperationalError:
        raise RuntimeError(
            "Database startup failed. Check database availability, credentials, and migration logs."
        ) from None


@dataclass(frozen=True)
class SchemaState:
    """Where the database is, where this build expects it to be, and whether they agree."""

    current: str | None
    head: str
    ready: bool


def schema_state(bind: Engine | None = None) -> SchemaState:
    """Compare the recorded revision with the one this build ships.

    Read-only: it never stamps, repairs or migrates. A readiness check that can
    change the schema is not a readiness check.
    """
    from app.database.migrations import config_for, current_revision, head_revision

    target = bind if bind is not None else engine
    head = head_revision(config_for(target.url))
    current = current_revision(target)
    return SchemaState(current=current, head=head, ready=current == head)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
