"""Regression tests for the security audit trail (Batch 2.4).

These assert two things: host actions are recorded in a greppable form, and
credentials never reach the log.
"""

import logging

from fastapi.testclient import TestClient

from app.core.logging import AUDIT_LOGGER_NAME

from api_helpers import join_with_invite, register_account
from ws_helpers import auth_headers

PASSWORD = "StrongPassword123!"


def _register(client: TestClient, *, name: str, email: str, role: str = "EDUCATOR") -> dict:
    # Registration always yields a STUDENT; teachers go through provisioning.
    return register_account(client, name=name, email=email, role=role, password=PASSWORD)


def _create_room(client: TestClient, token: str) -> str:
    res = client.post(
        "/rooms", json={"name": "Audit Room", "subject": "Mathematics"}, headers=auth_headers(token)
    )
    assert res.status_code == 201, res.text
    return res.json()["room_code"]


def _audit_messages(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.name == AUDIT_LOGGER_NAME]


def test_admission_is_audited(client: TestClient, caplog) -> None:
    owner = _register(client, name="Audit Owner", email="auditowner@mathclass.edu")
    owner_token = owner["access_token"]
    room_code = _create_room(client, owner_token)

    student = _register(
        client, name="Audit Student", email="auditstudent@mathclass.edu", role="STUDENT"
    )
    student_token = student["access_token"]
    join_with_invite(client, room_code, owner_token, student_token)

    with caplog.at_level(logging.INFO, logger=AUDIT_LOGGER_NAME):
        res = client.post(
            f"/rooms/{room_code}/members/{student['user']['id']}/admit",
            headers=auth_headers(owner_token),
        )
    assert res.status_code == 200

    messages = _audit_messages(caplog)
    admission = next(m for m in messages if m.startswith("action=member_admitted"))
    assert f"target_id={student['user']['id']}" in admission
    assert f"actor_id={owner['user']['id']}" in admission


def test_permission_change_is_audited(client: TestClient, caplog) -> None:
    owner = _register(client, name="Perm Owner", email="permowner@mathclass.edu")
    owner_token = owner["access_token"]
    room_code = _create_room(client, owner_token)

    student = _register(
        client, name="Perm Student", email="permstudent@mathclass.edu", role="STUDENT"
    )
    student_token = student["access_token"]
    join_with_invite(client, room_code, owner_token, student_token)
    client.post(
        f"/rooms/{room_code}/members/{student['user']['id']}/admit",
        headers=auth_headers(owner_token),
    )

    with caplog.at_level(logging.INFO, logger=AUDIT_LOGGER_NAME):
        res = client.patch(
            f"/rooms/{room_code}/members/{student['user']['id']}/permissions",
            json={"can_write": True},
            headers=auth_headers(owner_token),
        )
    assert res.status_code == 200

    message = next(m for m in _audit_messages(caplog) if m.startswith("action=permissions_changed"))
    assert "can_write=true" in message


def test_removal_and_end_are_audited(client: TestClient, caplog) -> None:
    owner = _register(client, name="End Owner", email="endowner@mathclass.edu")
    owner_token = owner["access_token"]
    room_code = _create_room(client, owner_token)

    student = _register(
        client, name="End Student", email="endstudent@mathclass.edu", role="STUDENT"
    )
    student_token = student["access_token"]
    join_with_invite(client, room_code, owner_token, student_token)

    with caplog.at_level(logging.INFO, logger=AUDIT_LOGGER_NAME):
        client.delete(
            f"/rooms/{room_code}/members/{student['user']['id']}",
            headers=auth_headers(owner_token),
        )
        client.post(f"/rooms/{room_code}/end", headers=auth_headers(owner_token))

    messages = _audit_messages(caplog)
    assert any(m.startswith("action=member_removed") for m in messages)
    assert any(m.startswith("action=meeting_ended") for m in messages)


def test_failed_login_never_logs_the_password(client: TestClient, caplog) -> None:
    distinctive = "SuperSecretPassword-9f3a2b"
    with caplog.at_level(logging.INFO, logger=AUDIT_LOGGER_NAME):
        res = client.post(
            "/auth/login",
            json={"email": "nobody-here@mathclass.edu", "password": distinctive},
        )
    assert res.status_code == 401
    assert distinctive not in caplog.text
    assert any(m.startswith("action=login_failed") for m in _audit_messages(caplog))


def test_bearer_token_never_reaches_the_log(client: TestClient, caplog) -> None:
    owner = _register(client, name="Token Log", email="tokenlog@mathclass.edu")
    token = owner["access_token"]

    with caplog.at_level(logging.INFO):
        client.post(
            "/rooms",
            json={"name": "Token Log Room", "subject": "Mathematics"},
            headers=auth_headers(token),
        )
        client.get("/auth/me", headers=auth_headers(token))

    assert token not in caplog.text
