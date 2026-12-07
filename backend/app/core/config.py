import os
from dataclasses import dataclass

MIN_JWT_SECRET_LENGTH = 32

# Values that were previously published as built-in defaults. They are part of
# the public history of this repository, so they must never be accepted as a
# signing key even if someone sets them explicitly.
REJECTED_LEGACY_SECRETS = frozenset(
    {
        "dev-only-secret-change-in-production-32chars",
        "dev-local-secret-change-in-production",
        "change-this-in-production-to-a-long-random-secret",
    }
)

_SECRET_HINT = (
    'Generate one with: python3 -c "import secrets; print(secrets.token_urlsafe(48))"'
)

DEFAULT_JWT_EXPIRE_MINUTES = 480


def _env_flag(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


class ConfigurationError(RuntimeError):
    """Raised when required configuration is missing or unsafe."""


def _load_jwt_secret_key() -> str:
    raw = os.getenv("JWT_SECRET_KEY")
    if raw is None or not raw.strip():
        raise ConfigurationError(
            "JWT_SECRET_KEY is required but was not set. The application refuses to "
            "start without a signing secret. " + _SECRET_HINT
        )

    secret = raw.strip()

    if secret in REJECTED_LEGACY_SECRETS:
        raise ConfigurationError(
            "JWT_SECRET_KEY matches a default value that was previously published in "
            "this repository. Those values are public and must not be used. "
            + _SECRET_HINT
        )

    if len(secret) < MIN_JWT_SECRET_LENGTH:
        raise ConfigurationError(
            f"JWT_SECRET_KEY must be at least {MIN_JWT_SECRET_LENGTH} characters long "
            f"(received {len(secret)}). Length is a minimum bar, not a guarantee of "
            "entropy: use a cryptographically random value. " + _SECRET_HINT
        )

    return secret


def _load_jwt_expire_minutes() -> int:
    raw = os.getenv("JWT_EXPIRE_MINUTES")
    if raw is None or not raw.strip():
        return DEFAULT_JWT_EXPIRE_MINUTES
    try:
        value = int(raw)
    except ValueError as exc:
        raise ConfigurationError(
            f"JWT_EXPIRE_MINUTES must be an integer (received {raw!r})."
        ) from exc
    if value <= 0:
        raise ConfigurationError("JWT_EXPIRE_MINUTES must be greater than zero.")
    return value


@dataclass(frozen=True)
class Settings:
    database_url: str
    jwt_secret_key: str
    jwt_algorithm: str
    jwt_expire_minutes: int
    cors_origins: tuple[str, ...]
    app_env: str
    docs_enabled: bool
    hsts_enabled: bool
    # Absolute origin used to build links that leave the application, such as the
    # email-verification link. Derived from the first allowed CORS origin when it
    # is not set explicitly, because that is already the origin the browser uses.
    public_base_url: str
    # Whether starting the API may run migrations. False in production, where a
    # schema change is an explicit deployment step rather than a side effect of
    # a process booting — several replicas would otherwise race through it.
    db_auto_migrate: bool


def load_settings() -> Settings:
    raw_origins = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173",
    )
    origins = tuple(o.strip() for o in raw_origins.split(",") if o.strip())
    app_env = os.getenv("APP_ENV", "development").strip().lower() or "development"
    public_base_url = (
        (os.getenv("APP_PUBLIC_BASE_URL") or "").strip().rstrip("/")
        or (origins[0] if origins else "http://localhost:5173")
    )
    # A verification link is a credential that leaves the application. In
    # production it must be an https origin a recipient can actually open; a
    # loopback or plain-http link would silently lock real users out, so this is
    # a startup failure rather than a warning nobody reads.
    from app.email.delivery import validate_public_base_url

    public_base_url = validate_public_base_url(public_base_url, app_env)
    return Settings(
        database_url=os.getenv(
            "DATABASE_URL",
            "sqlite:///./mathclass_dev.db",
        ),
        jwt_secret_key=_load_jwt_secret_key(),
        jwt_algorithm="HS256",
        jwt_expire_minutes=_load_jwt_expire_minutes(),
        cors_origins=origins,
        app_env=app_env,
        # Interactive docs are convenient locally and an information leak in
        # production, so production requires an explicit opt-in.
        docs_enabled=_env_flag(
            "ENABLE_API_DOCS",
            default=app_env != "production",
        ),
        # HSTS is only meaningful over TLS; enable it when TLS terminates here
        # or the proxy is known to force HTTPS.
        hsts_enabled=_env_flag("ENABLE_HSTS", default=False),
        public_base_url=public_base_url,
        db_auto_migrate=_env_flag("DB_AUTO_MIGRATE", default=app_env != "production"),
    )

settings = load_settings()
