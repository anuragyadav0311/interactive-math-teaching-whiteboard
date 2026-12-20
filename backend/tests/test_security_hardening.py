"""Operational hardening tests (Batch 2.7): headers, docs gating, redaction."""

import os
import importlib
import logging

from fastapi.testclient import TestClient
import pytest

from app.core.config import load_settings
from app.core.http_hardening import DOCS_CSP, API_CSP, redact
from app.main import app

from api_helpers import (
    PASSWORD,
    auth_headers,
    create_room,
    join_with_invite,
    register_account,
)


def _teacher(client: TestClient, name: str, email: str) -> dict:
    return register_account(client, name=name, email=email, role="EDUCATOR")


def _student(client: TestClient, name: str, email: str) -> dict:
    return register_account(client, name=name, email=email)


# ---------------------------------------------------------------------------
# Security headers
# ---------------------------------------------------------------------------


def test_api_responses_carry_security_headers(client: TestClient) -> None:
    res = client.get("/health")

    assert res.headers["X-Content-Type-Options"] == "nosniff"
    assert res.headers["X-Frame-Options"] == "DENY"
    assert res.headers["Referrer-Policy"] == "no-referrer"
    assert res.headers["Cross-Origin-Opener-Policy"] == "same-origin"
    assert res.headers["Content-Security-Policy"] == API_CSP
    assert res.headers["X-Request-ID"]


def test_permissions_policy_denies_camera_and_microphone(client: TestClient) -> None:
    """Both device-media features are denied, and no other directive is weakened.

    M3 deleted the audio/video feature, so `microphone` must be closed the same
    way `camera` already was. The exact-string assertion is deliberate: it fails
    if a directive is dropped *or* relaxed to allow an origin.
    """
    policy = client.get("/health").headers["Permissions-Policy"]

    assert policy == "camera=(), microphone=(), geolocation=(), payment=()"
    # Belt and braces: an empty allowlist denies everyone, including self.
    assert "camera=()" in policy
    assert "microphone=()" in policy
    assert "self" not in policy
    assert "*" not in policy


def test_api_csp_forbids_frames_and_scripts(client: TestClient) -> None:
    csp = client.get("/health").headers["Content-Security-Policy"]
    assert "default-src 'none'" in csp
    assert "frame-ancestors 'none'" in csp
    assert "unsafe-inline" not in csp
    assert "unsafe-eval" not in csp


def test_docs_get_a_relaxed_but_scoped_csp(client: TestClient) -> None:
    res = client.get("/docs")
    assert res.status_code == 200
    csp = res.headers["Content-Security-Policy"]
    assert csp == DOCS_CSP
    # Relaxed only where the documentation UI needs it.
    assert "cdn.jsdelivr.net" in csp
    assert "frame-ancestors 'none'" in csp


def test_hsts_is_off_unless_explicitly_enabled(client: TestClient) -> None:
    assert "Strict-Transport-Security" not in client.get("/health").headers


def test_request_id_is_echoed(client: TestClient) -> None:
    res = client.get("/health", headers={"X-Request-ID": "abc123"})
    assert res.headers["X-Request-ID"] == "abc123"


# ---------------------------------------------------------------------------
# Documentation gating
# ---------------------------------------------------------------------------


def test_docs_enabled_in_development(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.delenv("ENABLE_API_DOCS", raising=False)
    assert load_settings().docs_enabled is True


def test_docs_disabled_by_default_in_production(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_PUBLIC_BASE_URL", "https://math.example.edu")
    monkeypatch.delenv("ENABLE_API_DOCS", raising=False)
    assert load_settings().docs_enabled is False


def test_docs_can_be_forced_on_in_production(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_PUBLIC_BASE_URL", "https://math.example.edu")
    monkeypatch.setenv("ENABLE_API_DOCS", "true")
    assert load_settings().docs_enabled is True


def test_production_app_does_not_serve_docs(monkeypatch: pytest.MonkeyPatch) -> None:
    """Reload config and app under production settings, then inspect the routes."""
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("APP_PUBLIC_BASE_URL", "https://math.example.edu")
    monkeypatch.delenv("ENABLE_API_DOCS", raising=False)

    import app.core.config as config_module
    import app.main as main_module

    try:
        # config must be reloaded first: main re-imports `settings` from it.
        importlib.reload(config_module)
        importlib.reload(main_module)

        assert main_module.app.docs_url is None
        assert main_module.app.redoc_url is None
        assert main_module.app.openapi_url is None
    finally:
        monkeypatch.undo()
        importlib.reload(config_module)
        importlib.reload(main_module)


# ---------------------------------------------------------------------------
# Log redaction
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw",
    [
        "Authorization: Bearer abc.def.ghi",
        "connecting with eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N",
        "GET /ws/rooms/MATH-1?token=supersecrettokenvalue",
        '{"password": "hunter2", "token": "abc123"}',
        "ticket=abcdef123456",
    ],
)
def test_redaction_removes_credentials(raw: str) -> None:
    cleaned = redact(raw)
    assert "hunter2" not in cleaned
    assert "supersecrettokenvalue" not in cleaned
    assert "abc.def.ghi" not in cleaned
    assert "abcdef123456" not in cleaned
    assert "REDACTED" in cleaned


def test_request_logging_never_includes_the_query_string(
    client: TestClient, caplog
) -> None:
    with caplog.at_level(logging.INFO, logger="mathclass.request"):
        client.get("/health?token=should-not-be-logged")

    # Only our own access records matter here; the test HTTP client logs its own
    # full URL, which is not part of the application's logging.
    ours = [
        record.getMessage()
        for record in caplog.records
        if record.name == "mathclass.request"
    ]
    assert ours, "expected an application access log line"
    assert all("should-not-be-logged" not in line for line in ours)
    assert any("/health" in line for line in ours)


def test_redaction_filter_scrubs_records() -> None:
    from app.core.http_hardening import RedactionFilter

    record = logging.LogRecord(
        name="test",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="login attempt password=%s token=%s",
        args=("hunter2", "abc123"),
        exc_info=None,
    )
    RedactionFilter().filter(record)

    rendered = record.getMessage()
    assert "hunter2" not in rendered
    assert "abc123" not in rendered


# ---------------------------------------------------------------------------
# Denial audit
# ---------------------------------------------------------------------------


def test_owner_can_deny_a_waiting_student(client: TestClient, caplog) -> None:
    teacher = _teacher(client, "Deny Owner", "denyowner@mathclass.edu")
    student = _student(client, "Deny Student", "denystudent@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    join_with_invite(client, code, teacher["access_token"], student["access_token"])

    with caplog.at_level(logging.INFO, logger="mathclass.audit"):
        res = client.post(
            f"/rooms/{code}/members/{student['user']['id']}/deny",
            headers=auth_headers(teacher["access_token"]),
        )
    assert res.status_code == 204

    assert any(
        "action=member_denied" in r.getMessage() for r in caplog.records
    )

    members = client.get(
        f"/rooms/{code}/members", headers=auth_headers(teacher["access_token"])
    ).json()
    assert all(m["user_id"] != student["user"]["id"] for m in members)


def test_non_owner_cannot_deny(client: TestClient) -> None:
    teacher = _teacher(client, "Deny Owner Two", "denyowner2@mathclass.edu")
    first = _student(client, "Deny Student Two", "denystudent2@mathclass.edu")
    second = _student(client, "Deny Student Three", "denystudent3@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    join_with_invite(client, code, teacher["access_token"], first["access_token"])
    join_with_invite(client, code, teacher["access_token"], second["access_token"])

    res = client.post(
        f"/rooms/{code}/members/{second['user']['id']}/deny",
        headers=auth_headers(first["access_token"]),
    )
    assert res.status_code == 403


def test_session_creation_is_audited(client: TestClient, caplog) -> None:
    teacher = _teacher(client, "Audit Creator", "auditcreator@mathclass.edu")
    with caplog.at_level(logging.INFO, logger="mathclass.audit"):
        create_room(client, teacher["access_token"], "Audited Room")

    assert any(
        "action=session_created" in r.getMessage() for r in caplog.records
    )


# ---------------------------------------------------------------------------
# Milestone 1 positive controls still hold
# ---------------------------------------------------------------------------


def test_passwords_are_salted_scrypt_hashes(client: TestClient) -> None:
    from app.database.models import User

    account = register_account(client, name="Hash Check", email="hashcheck@mathclass.edu")

    with app.state.testing_session_factory() as db:
        user = db.get(User, account["user"]["id"])
        assert user is not None
        stored = user.password_hash
        assert stored != PASSWORD
        assert stored.startswith("scrypt$")
        parts = stored.split("$")
        assert len(parts) == 3
        # 16-byte salt and the 64-byte scrypt output, both hex encoded
        assert len(parts[1]) == 32
        assert len(parts[2]) == 128


def test_roster_is_hidden_from_waiting_students(client: TestClient) -> None:
    teacher = _teacher(client, "Roster Owner", "rosterowner@mathclass.edu")
    student = _student(client, "Roster Student", "rosterstudent@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    join = join_with_invite(client, code, teacher["access_token"], student["access_token"])
    assert len(join.json()["members"]) == 1

    res = client.get(f"/rooms/{code}/members", headers=auth_headers(student["access_token"]))
    assert res.status_code == 403


def test_built_frontend_mounts_and_api_routes_keep_precedence(tmp_path) -> None:
    from pathlib import Path

    from fastapi import FastAPI, HTTPException

    from app.core.frontend import (
        FRONTEND_DIST,
        mount_frontend,
        resolve_frontend_dist,
    )

    repo_root = Path(__file__).resolve().parents[2]
    assert FRONTEND_DIST == repo_root / "frontend" / "dist"

    checkout_dist = tmp_path / "checkout" / "frontend" / "dist"
    checkout_dist.mkdir(parents=True)
    (checkout_dist / "index.html").write_text("checkout shell", encoding="utf-8")
    checkout_file = tmp_path / "checkout" / "backend" / "app" / "core" / "frontend.py"
    checkout_file.parent.mkdir(parents=True)
    checkout_file.write_text("", encoding="utf-8")
    assert resolve_frontend_dist(checkout_file) == checkout_dist

    container_dist = tmp_path / "container" / "frontend" / "dist"
    container_dist.mkdir(parents=True)
    (container_dist / "index.html").write_text("container shell", encoding="utf-8")
    container_file = tmp_path / "container" / "app" / "core" / "frontend.py"
    container_file.parent.mkdir(parents=True)
    container_file.write_text("", encoding="utf-8")
    assert resolve_frontend_dist(container_file) == container_dist

    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><div id=root>InkPlot shell</div>", encoding="utf-8")
    (dist / "404.html").write_text("<!doctype html><div id=root>InkPlot fallback</div>", encoding="utf-8")

    probe = FastAPI()

    @probe.get("/health")
    def health() -> dict:
        return {"status": "ok"}

    @probe.get("/rooms/{code}")
    def room(code: str) -> dict:
        raise HTTPException(status_code=404, detail="room not found")

    assert mount_frontend(probe, dist) is True
    with TestClient(probe) as local_client:
        shell = local_client.get("/", headers={"Accept": "text/html"})
        assert shell.status_code == 200
        assert "InkPlot shell" in shell.text
        fallback = local_client.get("/join/ABC", headers={"Accept": "text/html"})
        assert "InkPlot fallback" in fallback.text
        missing_asset = local_client.get("/assets/missing-workspace.js", headers={"Accept": "*/*"})
        assert missing_asset.status_code == 404
        assert missing_asset.json()["detail"] == "Not Found"
        direct = local_client.get("/classroom/ABCD", headers={"Accept": "text/html"})
        assert direct.status_code == 200
        assert "InkPlot fallback" in direct.text
        assert local_client.get("/health").json() == {"status": "ok"}
        missing = local_client.get("/rooms/ABC", headers={"Accept": "text/html"})
        assert missing.status_code == 404
        assert missing.json() == {"detail": "room not found"}


def test_static_frontend_keeps_its_content_policy_on_conditional_loads(tmp_path) -> None:
    from fastapi import FastAPI, HTTPException

    from app.core.frontend import mount_frontend
    from app.core.http_hardening import SecurityHeadersMiddleware, frontend_csp

    (tmp_path / "index.html").write_text("<div>home</div>", encoding="utf-8")
    (tmp_path / "404.html").write_text("<div>app shell</div>", encoding="utf-8")
    (tmp_path / "login").mkdir()
    (tmp_path / "login" / "index.html").write_text("<div>sign in</div>", encoding="utf-8")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "index.js").write_text("export {};", encoding="utf-8")
    app = FastAPI()
    app.add_middleware(SecurityHeadersMiddleware)

    @app.get("/rooms/not-a-room")
    def missing_room() -> None:
        raise HTTPException(status_code=404, detail="room not found")

    assert mount_frontend(app, tmp_path)
    accept = {"Accept": "text/html"}
    origin = "https://inkplot.test"
    expected = frontend_csp(origin)
    with TestClient(app, base_url=origin) as browser:
        for path in ("/", "/login/", "/classroom/ordinary-room", "/join/fixture"):
            cold = browser.get(path, headers=accept)
            assert cold.status_code == 200
            assert cold.headers["content-security-policy"] == expected
            conditional = {**accept, "If-None-Match": cold.headers["etag"]}
            for method in (browser.get, browser.head):
                cached = method(path, headers=conditional)
                assert cached.status_code == 304, path
                assert cached.content == b""
                assert cached.headers["etag"] == cold.headers["etag"]
                assert cached.headers["content-security-policy"] == expected, path
                assert cached.headers["x-content-type-options"] == "nosniff"
                assert cached.headers["x-frame-options"] == "DENY"

        # A cache validator or an HTML Accept preference must not put the
        # document policy on a script, on JSON, or on an unknown route.
        script = browser.get("/assets/index.js", headers=accept)
        assert script.status_code == 200
        assert script.headers["content-security-policy"] == API_CSP
        cached_script = browser.get(
            "/assets/index.js", headers={**accept, "If-None-Match": script.headers["etag"]}
        )
        assert cached_script.status_code == 304
        assert cached_script.headers["content-security-policy"] == API_CSP
        for path in ("/rooms/not-a-room", "/not-a-product-page", "/assets/missing.js"):
            missing = browser.get(path, headers={**accept, "If-None-Match": cold.headers["etag"]})
            assert missing.status_code == 404
            assert missing.headers["content-type"] == "application/json"
            assert missing.headers["content-security-policy"] == API_CSP
        non_document = browser.get("/join/fixture", headers={"Accept": "application/json"})
        assert non_document.status_code == 404
        assert non_document.headers["content-security-policy"] == API_CSP


def test_local_environment_cannot_change_process_mode(tmp_path, monkeypatch) -> None:
    from app.core.env_file import load_local_env

    local = tmp_path / "fixture.env"
    local.write_text("APP_ENV=development\nINKPLOT_ENV_TEST_MARKER=loaded\n")
    monkeypatch.delenv("INKPLOT_ENV_TEST_MARKER", raising=False)
    for mode in ("production", "test"):
        monkeypatch.setenv("APP_ENV", mode)
        load_local_env(local)
        assert os.environ["APP_ENV"] == mode
        assert "INKPLOT_ENV_TEST_MARKER" not in os.environ
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("INKPLOT_SKIP_LOCAL_ENV", "1")
    load_local_env(local)
    assert "INKPLOT_ENV_TEST_MARKER" not in os.environ
    monkeypatch.delenv("INKPLOT_SKIP_LOCAL_ENV")
    monkeypatch.setenv("INKPLOT_ENV_TEST_MARKER", "operator override")
    load_local_env(local)
    assert os.environ["INKPLOT_ENV_TEST_MARKER"] == "operator override"
