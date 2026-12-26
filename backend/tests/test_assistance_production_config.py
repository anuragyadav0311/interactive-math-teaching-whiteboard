"""S13 production practice opt-in must reach the existing private capability.

Render the canonical Compose with synthetic values and an explicitly empty
environment file, never start a service or use any real deployment settings.
A static assertion remains in every backend test run even if Compose is not
installed; the rendered gate records an explicit skip in that environment.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess

import pytest
import yaml

from app.assistance.practice_jobs import enabled


ROOT = Path(__file__).resolve().parents[2]
COMPOSE = ROOT / "docker-compose.prod.yml"
FLAGS = (
    "CORE", "EXACT", "CHECKED", "PLOT", "RECHECK", "PLACE",
    "HOSTED", "IMAGE", "INK", "TIDY", "PRACTICE",
)


def test_production_practice_explicit_default_off():
    environment = yaml.safe_load(COMPOSE.read_text())["services"]["backend"]["environment"]
    assert environment["ASSISTANCE_PRACTICE"] == "${ASSISTANCE_PRACTICE:-0}"


def _compose_command(env):
    # Existing standalone V2/OrbStack binary works without a user Docker
    # configuration. A system-installed Docker CLI plugin is the other route.
    standalone = shutil.which("docker-compose")
    docker = shutil.which("docker")
    candidates = ([standalone] if standalone else [], [docker, "compose"] if docker else [])
    for cmd in candidates:
        if cmd and subprocess.run(
            [*cmd, "version"], env=env, cwd=ROOT, capture_output=True, timeout=10,
        ).returncode == 0:
            return cmd
    pytest.skip("Docker Compose CLI unavailable in the sterile test environment; static guard still runs.")


@pytest.mark.parametrize(
    "practice,core,exact,checked,expected",
    [
        (None, None, None, None, False),
        (None, "1", "1", "1", False),
        ("", "1", "1", "1", False),
        ("0", "1", "1", "1", False),
        ("1", "1", "1", "1", True),
        ("1", "0", "1", "1", False),
        ("1", "1", "0", "1", False),
        ("1", "1", "1", "0", False),
    ],
)
def test_rendered_private_practice_passthrough(tmp_path, monkeypatch, practice, core, exact, checked, expected):
    env = {
        "PATH": os.defpath,
        "HOME": str(tmp_path),
        "DOCKER_CONFIG": str(tmp_path),
        "POSTGRES_PASSWORD": "synthetic_config_only_not_a_real_password",
        "JWT_SECRET_KEY": "synthetic_config_only_not_a_real_signing_key_1234567890",
        "APP_PUBLIC_BASE_URL": "https://inkplot-test.invalid",
        "CORS_ORIGINS": "https://inkplot-test.invalid",
    }
    selected = {"PRACTICE": practice, "CORE": core, "EXACT": exact, "CHECKED": checked}
    env.update({"ASSISTANCE_" + name: value for name, value in selected.items() if value is not None})
    cmd = _compose_command(env)
    result = subprocess.run(
        [*cmd, "--env-file", os.devnull, "-f", str(COMPOSE), "config", "--format", "json"],
        env=env, cwd=ROOT, capture_output=True, text=True, check=True, timeout=20,
    )
    rendered = json.loads(result.stdout)["services"]["backend"]["environment"]
    assert rendered["ASSISTANCE_PRACTICE"] == (practice or "0")
    for name in ("CORE", "EXACT", "CHECKED"):
        assert rendered["ASSISTANCE_" + name] == (selected[name] or "0")
    # Apply only the exact rendered feature flags to the actual existing
    # private-practice runtime predicate. Never carry real service variables.
    for name in FLAGS:
        key = "ASSISTANCE_" + name
        monkeypatch.delenv(key, raising=False)
        if key in rendered:
            monkeypatch.setenv(key, rendered[key])
    assert enabled() is expected
