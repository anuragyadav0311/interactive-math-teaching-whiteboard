from contextlib import asynccontextmanager, suppress
import asyncio
import logging
import os
import secrets
import time

from fastapi import Cookie, FastAPI, HTTPException, Request, Response, status
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware

from app.core.env_file import load_local_env

load_local_env()

from app.assistance.flags import load_assistance_flags
from app.assistance.provider_config import operator_provider_state
from app.assistance.provider_accounting import AccountingDenied, ProviderAccounting, load_provider_limits
from app.assistance.hosted_visual import operator_hosted_visual_runtime
from app.assistance.same_host_visual import operator_same_host_runtime
from app.assistance.executor import SymbolicExecutor
from app.assistance.router import router as assistance_router
from app.assistance.practice_router import router as practice_router
from app.assistance.practice_jobs import PracticeStore
from app.assistance.state import assistance_store, CLEANUP_INTERVAL_SECONDS
from app.auth.router import router as auth_router
from app.core.config import settings
from app.core.http_hardening import SecurityHeadersMiddleware
from app.core.logging import configure_logging
from app.core.frontend import FRONTEND_DIST, mount_frontend
from app.core.validation import sanitized_errors
from app.database.session import init_db
from app.equations.router import router as equations_router
from app.graphs.router import router as graphs_router
from app.lessons.router import router as lessons_router
from app.rooms.router import router as rooms_router
from app.websocket.router import router as websocket_router

logger = logging.getLogger(__name__)

# Relay-probe cache: one outbound SMTP attempt per window, process-local. It is
# deliberately in-memory — the probe is diagnostic, its result must not survive
# a restart, and the default deployment runs one process.
_EMAIL_PROBE_CACHE_SECONDS = 60.0
_email_probe_cache: dict[str, object] = {"at": 0.0, "state": "unknown", "detail": ""}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    configure_logging()
    init_db()
    # One startup line so an operator can see which delivery path is live without
    # reading the environment. Redacted by construction: no username, no password.
    from app.email import delivery as email_delivery

    logger.info("email delivery: %s", email_delivery.health_report()["detail"])
    # Empty/default-off: no private sweep task, provider or external access.
    # On a configured process the bounded sweep removes even idle expired jobs.
    assistance_store.clear()
    _app.state.assistance_store = assistance_store
    _app.state.symbolic_executor = SymbolicExecutor()
    _app.state.practice_store = PracticeStore()
    # Offline S5 fixture is never configured by startup or environment.
    # Only explicit synthetic in-process test injection can install it.
    _app.state.assistance_fixture_executor = None
    # Declaration-only and startup-owned: does not resolve endpoints, keys,
    # models, or install an executor. Invalid config remains disconnected.
    _app.state.assistance_provider_state = operator_provider_state(os.getenv("ASSISTANCE_PROVIDER_CONFIG_JSON"))
    accounting=None
    flags=load_assistance_flags()
    if flags.hosted_visual or flags.same_host_ollama:
        from app.database import session as database_session
        try:accounting=ProviderAccounting(database_session.engine,load_provider_limits(os.getenv('ASSISTANCE_PROVIDER_ACCOUNTING_JSON')))
        except AccountingDenied:pass  # Fail closed for provider routes only; ordinary/typed tools remain.
    _app.state.assistance_provider_accounting=accounting
    _app.state.assistance_hosted_visual_runtime = operator_hosted_visual_runtime(os.getenv("ASSISTANCE_HOSTED_VISUAL_CONFIG_JSON"),accounting) if flags.hosted_visual else None
    _app.state.assistance_same_host_runtime=operator_same_host_runtime(os.getenv("ASSISTANCE_SAME_HOST_OLLAMA_CONFIG_JSON"),accounting) if flags.same_host_ollama else None
    async def sweep_private_drafts():
        while True:
            await asyncio.sleep(CLEANUP_INTERVAL_SECONDS)
            assistance_store.cleanup()
            _app.state.practice_store.cleanup()
    sweep = asyncio.create_task(sweep_private_drafts()) if load_assistance_flags().core else None
    try:
        yield
    finally:
        hosted=getattr(_app.state,"assistance_hosted_visual_runtime",None)
        if hosted is not None:hosted.close()
        same_host=getattr(_app.state,"assistance_same_host_runtime",None)
        if same_host is not None:same_host.close()
        fixture=getattr(_app.state,"assistance_fixture_executor",None)
        if fixture is not None:await fixture.close()
        await _app.state.practice_store.close()
        await _app.state.symbolic_executor.close()
        if sweep is not None:
            sweep.cancel()
            with suppress(asyncio.CancelledError):
                await sweep
        assistance_store.clear()


# Interactive docs are a development convenience and an information leak in
# production, so they are gated by configuration rather than always on.
_docs_enabled = settings.docs_enabled

app = FastAPI(
    title="Interactive Mathematics Teaching Whiteboard API",
    version="0.1.0",
    lifespan=lifespan,
    docs_url="/docs" if _docs_enabled else None,
    redoc_url="/redoc" if _docs_enabled else None,
    openapi_url="/openapi.json" if _docs_enabled else None,
)

# Added first so CORS ends up outermost and still answers preflight requests.
app.add_middleware(SecurityHeadersMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(rooms_router)
app.include_router(equations_router)
app.include_router(graphs_router)
app.include_router(lessons_router)
app.include_router(assistance_router)
app.include_router(practice_router)
app.include_router(websocket_router)


@app.exception_handler(RequestValidationError)
async def _validation_error_handler(request: Request, exc: RequestValidationError):
    """Answer 422 even when the offending input cannot be serialised.

    A body containing ``NaN`` is rejected by the model, but the default handler
    echoes that value back and the JSON encoder raises — turning a clean
    rejection into a 500.
    """
    return await request_validation_exception_handler(
        request, RequestValidationError(sanitized_errors(exc))
    )


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/health/ready")
def readiness(response: Response) -> dict[str, str]:
    """Whether this process can serve traffic: database reachable, schema current.

    Separate from ``/health`` on purpose. ``/health`` answers "is the process
    alive", which a load balancer needs; this answers "should it receive
    requests", which is a different question and can be false for a process that
    is running perfectly well against a database it cannot use.

    Read-only: it never migrates. A readiness probe that repairs the schema would
    turn every failed rollout into a migration.
    """
    from sqlalchemy import text
    from sqlalchemy.exc import SQLAlchemyError

    from app.database.session import engine, schema_state

    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        state = schema_state(engine)
    except (SQLAlchemyError, RuntimeError) as exc:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "unavailable", "database": "unreachable", "detail": type(exc).__name__}

    if not state.ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {
            "status": "unavailable",
            "database": "reachable",
            "schema": f"{state.current or 'unstamped'} != {state.head}",
            "detail": "run `python -m app.cli migrate`",
        }
    return {"status": "ready", "database": "reachable", "schema": state.head}


@app.get("/health/email")
def email_health(
    response: Response,
    request: Request,
    probe: bool = False,
    ops_token: str | None = Cookie(default=None, alias="email_probe_token"),
) -> dict[str, str]:
    """Delivery configuration, and optionally one bounded relay probe.

    Never reports a credential, a hostname of internal infrastructure, or an SMTP
    banner. The default answer is free and safe to poll.

    ``probe=true`` is an operator diagnostic, not something monitoring may call:
    it dials the relay, so it requires ``EMAIL_PROBE_TOKEN`` to be set and the
    matching ``email_probe_token`` cookie to be presented, is rate-limited per
    caller, and is cached briefly so repeated polls cannot turn this application
    into a participant in someone else's load test.
    """
    from app.core.limits import client_key, enforce_http_limit
    from app.email import delivery as email_delivery

    report = email_delivery.health_report(probe=False)
    if not probe:
        return report

    expected = os.getenv("EMAIL_PROBE_TOKEN", "").strip()
    if not expected:
        report["state"] = "probe_unavailable"
        report["detail"] = "relay probes are disabled; set EMAIL_PROBE_TOKEN to enable them"
        return report
    if not ops_token or not secrets.compare_digest(ops_token, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="A valid EMAIL_PROBE_TOKEN cookie is required for relay probes.",
        )
    enforce_http_limit(client_key(request, "email-probe"), capacity=4, window_seconds=60)
    now = time.monotonic()
    if now - _email_probe_cache["at"] < _EMAIL_PROBE_CACHE_SECONDS:
        report["state"] = _email_probe_cache["state"]
        report["detail"] = _email_probe_cache["detail"]
        report["probe"] = "cached"
        return report
    outcome = email_delivery.health_report(probe=True)
    _email_probe_cache.update({"at": now, "state": outcome["state"], "detail": outcome["detail"]})
    return outcome



# Registered last so every API route above matches first. Serving the built app
# from this process lets the managed preview and single-origin deployments open
# the UI on the same origin as the API.
mount_frontend(app, FRONTEND_DIST)
