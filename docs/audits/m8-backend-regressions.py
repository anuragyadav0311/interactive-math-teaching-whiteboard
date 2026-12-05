"""Check production validation and resend behavior using synthetic fixtures only.

Run from the repository root with the backend environment's Python:
    backend/.venv/bin/python docs/audits/m8-backend-regressions.py
"""

import os
from pathlib import Path
import secrets
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit


BACKEND = Path(__file__).resolve().parents[2] / "backend"
sys.path[:0] = [str(BACKEND), str(BACKEND / "tests")]


def run(directory: str) -> int:
    os.environ["APP_ENV"] = "development"
    os.environ["EMAIL_DELIVERY_MODE"] = "console"
    os.environ["JWT_SECRET_KEY"] = secrets.token_urlsafe(48)
    os.environ["DATABASE_URL"] = f"sqlite:///{directory}/audit.db"

    from fastapi.testclient import TestClient
    from app.email import delivery
    from app.main import app
    from test_scene3d_specs import codes, surface, with_objects

    failures = 0

    def check(label: str, passed: bool, detail: object) -> None:
        nonlocal failures
        failures += int(not passed)
        print(f"{'PASS' if passed else 'FAIL'} {label} — {detail}")

    box = {"x": {"min": -1, "max": 1}, "y": {"min": -1, "max": 1}}
    plane = surface(domain=box, kind="plane", expression="x^2")
    del plane["resolution"]
    plane_errors = codes(with_objects(plane))
    check("server rejects nonlinear plane", bool(plane_errors), plane_errors)

    narrow = surface(
        domain=box,
        expression="sqrt(0.0001-(x-0.125)^2)",
        resolution=129,
    )
    narrow_errors = codes(with_objects(narrow))
    check("server accepts narrow band visible to the renderer", not narrow_errors, narrow_errors)

    smtp = {
        "EMAIL_DELIVERY_MODE": "smtp",
        "SMTP_HOST": "relay.example.com",
        "SMTP_FROM": "noreply@example.com",
    }
    for label, overrides in [
        ("production rejects unencrypted SMTP", {"SMTP_USE_TLS": "false", "SMTP_USE_STARTTLS": "false"}),
        ("production rejects partial SMTP credentials", {"SMTP_USERNAME": "audit-fixture"}),
    ]:
        with patch.dict(os.environ, {**smtp, **overrides}, clear=True):
            try:
                delivery.load_delivery_config("production")
            except delivery.EmailConfigurationError:
                check(label, True, "configuration rejected")
            else:
                check(label, False, "configuration accepted")

    with TestClient(app) as client:
        registration = client.post("/auth/register", json={
            "name": "Audit Mailbox",
            "email": "audit@example.com",
            "password": "LocalFixturePassword123!",
        })
        registration.raise_for_status()
        headers = {"Authorization": f"Bearer {registration.json()['access_token']}"}
        with patch.object(delivery, "send_verification_email") as fake_relay:
            response = client.post("/auth/email/verification", headers=headers)
            response.raise_for_status()
            issued_url = fake_relay.call_args.kwargs["verify_url"]
            token = parse_qs(urlsplit(issued_url).query)["token"][0]
            fake_relay.side_effect = delivery.EmailDeliveryError("synthetic relay failure")
            failure = client.post("/auth/email/verification", headers=headers)
        failure_expected = failure.status_code == 503
        redemption = client.post("/auth/email/verify", json={"token": token})
        redemption.raise_for_status()
        status = redemption.json()["status"]
        check("failed resend preserves previously delivered link",
              failure_expected and status == "verified",
              {"resend_status": failure.status_code, "original_link": status})

    return int(failures > 0)


if __name__ == "__main__":
    with TemporaryDirectory(prefix="m8-backend-audit-") as temporary:
        raise SystemExit(run(temporary))
