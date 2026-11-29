import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    database_url: str
    jwt_secret_key: str
    jwt_algorithm: str
    jwt_expire_minutes: int
    cors_origins: tuple[str, ...]


def load_settings() -> Settings:
    raw_origins = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173",
    )
    origins = tuple(o.strip() for o in raw_origins.split(",") if o.strip())
    return Settings(
        database_url=os.getenv(
            "DATABASE_URL",
            "sqlite:///./mathclass_dev.db",
        ),
        jwt_secret_key=os.getenv(
            "JWT_SECRET_KEY",
            "dev-only-secret-change-in-production-32chars",
        ),
        jwt_algorithm="HS256",
        jwt_expire_minutes=int(os.getenv("JWT_EXPIRE_MINUTES", "1440")),
        cors_origins=origins,
    )


settings = load_settings()
