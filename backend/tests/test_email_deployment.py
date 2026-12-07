"""The configuration an operator is told about is the configuration that arrives.

Three places can disagree: the README table, `.env.example`, and the container
that actually runs the API. A variable documented in one and missing from the
compose environment is a deployment that silently uses a default — the exact
class of bug where mail "works" locally and does not in production.

These tests read the files rather than the running process, because the failure
they guard against happens before the process starts.
"""

from __future__ import annotations

from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
COMPOSE = REPO_ROOT / "docker-compose.yml"
ENV_EXAMPLE = REPO_ROOT / ".env.example"
README = REPO_ROOT / "README.md"

# Every variable the SMTP deployment path depends on, including the one that
# gates production safety. A new setting must be added here deliberately.
SMTP_VARIABLES = (
    "EMAIL_DELIVERY_MODE",
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_USERNAME",
    "SMTP_PASSWORD",
    "SMTP_FROM",
    "SMTP_USE_TLS",
    "SMTP_USE_STARTTLS",
    "SMTP_TIMEOUT_SECONDS",
    "SMTP_ALLOW_PLAINTEXT",
    "APP_PUBLIC_BASE_URL",
    "APP_ENV",
)


def test_the_container_forwards_every_documented_mail_variable() -> None:
    compose = yaml.safe_load(COMPOSE.read_text())
    environment = compose["services"]["backend"]["environment"]
    missing = [name for name in SMTP_VARIABLES if name not in environment]
    assert missing == [], f"docker-compose does not forward: {', '.join(missing)}"


def test_the_example_environment_lists_every_variable() -> None:
    example = ENV_EXAMPLE.read_text()
    missing = [name for name in SMTP_VARIABLES if f"{name}=" not in example]
    assert missing == [], f".env.example is missing: {', '.join(missing)}"


def test_the_readme_documents_every_variable() -> None:
    readme = README.read_text()
    missing = [name for name in SMTP_VARIABLES if name not in readme]
    assert missing == [], f"README is missing: {', '.join(missing)}"


def test_no_secret_is_committed_in_a_deployment_file() -> None:
    """The example files must be empty where a real secret goes."""
    example = ENV_EXAMPLE.read_text()
    for name in ("SMTP_PASSWORD", "JWT_SECRET_KEY"):
        for line in example.splitlines():
            if line.startswith(f"{name}="):
                assert line.strip() == f"{name}=", f"{name} carries a value in .env.example"

    compose = yaml.safe_load(COMPOSE.read_text())
    environment = compose["services"]["backend"]["environment"]
    # Interpolation is fine; a literal credential is not.
    assert "SMTP_PASSWORD" not in compose["services"]["backend"].get("env_file", [])
    for name in ("SMTP_PASSWORD", "JWT_SECRET_KEY"):
        value = str(environment.get(name, ""))
        assert value == "" or "${" in value, f"{name} is hard-coded in docker-compose.yml"
