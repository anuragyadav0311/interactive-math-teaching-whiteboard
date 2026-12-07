"""Milestone 2 integration tests: the security boundaries exercised together.

Each test walks a real user journey across several controls rather than checking
one unit in isolation, so a regression in any layer shows up here.
"""

import logging

from fastapi.testclient import TestClient
import pytest

from app.core.config import REJECTED_LEGACY_SECRETS, ConfigurationError, load_settings
from app.core import limits
from app.websocket.manager import room_manager

from api_helpers import (
    PASSWORD,
    auth_headers,
    create_room,
    invite,
    join_with_invite,
    register_account,
)
from ws_helpers import issue_ticket, room_socket, receive_json_within


def _teacher(client: TestClient, name: str, email: str) -> dict:
    return register_account(client, name=name, email=email, role="EDUCATOR")


def _student(client: TestClient, name: str, email: str) -> dict:
    return register_account(client, name=name, email=email)


def _until(ws, target: str, tries: int = 15) -> dict:
    for _ in range(tries):
        message = receive_json_within(ws)
        if message.get("type") == target:
            return message
    raise AssertionError(f"did not receive {target}")


# ---------------------------------------------------------------------------
# 1. Fail-closed configuration and forged legacy tokens
# ---------------------------------------------------------------------------


def test_missing_secret_fails_closed_and_legacy_tokens_are_rejected(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("JWT_SECRET_KEY", raising=False)
    with pytest.raises(ConfigurationError):
        load_settings()

    monkeypatch.undo()

    teacher = _teacher(client, "Forgery Victim", "forgeryvictim@mathclass.edu")
    legacy = sorted(REJECTED_LEGACY_SECRETS)[0]
    import jwt as pyjwt
    from datetime import datetime, timedelta, timezone

    now = datetime.now(timezone.utc)
    forged = pyjwt.encode(
        {
            "sub": teacher["user"]["id"],
            "role": "EDUCATOR",
            "ver": 0,
            "iat": int(now.timestamp()),
            "exp": int((now + timedelta(hours=1)).timestamp()),
        },
        legacy,
        algorithm="HS256",
    )
    assert client.get("/auth/me", headers=auth_headers(forged)).status_code == 401


# ---------------------------------------------------------------------------
# 2. Invitation-gated entry, waiting-room isolation, then admission
# ---------------------------------------------------------------------------


def test_invited_student_is_isolated_until_admitted(client: TestClient) -> None:
    teacher = _teacher(client, "Flow Teacher", "flowteacher@mathclass.edu")
    student = _student(client, "Flow Student", "flowstudent@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    join = join_with_invite(client, code, teacher["access_token"], student["access_token"])
    assert join.status_code == 200
    assert join.json()["members"][0]["admission_status"] == "WAITING"

    # A waiting socket is confined to the waiting room.
    with room_socket(client, code, student["access_token"]) as ws:
        assert _until(ws, "WAITING_STATUS")["payload"]["status"] == "WAITING"
        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        assert _until(ws, "ERROR")["payload"]["code"] == "WAITING_ADMISSION"

    # The owner admits, and only then does board data flow.
    admit = client.post(
        f"/rooms/{code}/members/{student['user']['id']}/admit",
        headers=auth_headers(teacher["access_token"]),
    )
    assert admit.status_code == 200

    with room_socket(client, code, student["access_token"]) as ws:
        snapshot = _until(ws, "BOARD_SNAPSHOT")
        assert snapshot["payload"]["authority"] == "server"


# ---------------------------------------------------------------------------
# 3. Socket credential handling
# ---------------------------------------------------------------------------


def test_socket_uses_a_single_use_ticket_and_never_a_url_token(
    client: TestClient,
) -> None:
    teacher = _teacher(client, "Ticket Teacher", "ticketteacher@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    ticket = issue_ticket(client, teacher["access_token"])
    with client.websocket_connect(f"/ws/rooms/{code}") as ws:
        ws.send_json({"type": "AUTH", "ticket": ticket})
        assert _until(ws, "BOARD_SNAPSHOT")["payload"]["authority"] == "server"

    # Replay fails.
    from starlette.websockets import WebSocketDisconnect

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{code}") as ws:
            ws.send_json({"type": "AUTH", "ticket": ticket})
            receive_json_within(ws)


# ---------------------------------------------------------------------------
# 4. Protocol abuse cannot corrupt state or presence
# ---------------------------------------------------------------------------


def test_protocol_abuse_is_rejected_without_state_damage(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "BOARD_UPDATE_MAX_BYTES", 4_000)
    teacher = _teacher(client, "Abuse Teacher", "abuseteacher@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    with room_socket(client, code, teacher["access_token"]) as ws:
        _until(ws, "BOARD_SNAPSHOT")

        ws.send_text("{not json")
        assert _until(ws, "ERROR")["payload"]["code"] == "INVALID_MESSAGE"

        ws.send_json({"type": "NOPE"})
        assert _until(ws, "ERROR")["payload"]["code"] == "UNSUPPORTED_EVENT"

        fat = [{"id": f"e{i}", "type": "rectangle"} for i in range(200)]
        ws.send_json({"type": "BOARD_UPDATE", "payload": {"elements": fat}})
        assert _until(ws, "ERROR")["payload"]["code"] == "BOARD_LIMIT_EXCEEDED"

        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        assert _until(ws, "BOARD_SNAPSHOT")["payload"]["elements"] == []


# ---------------------------------------------------------------------------
# 5. Snapshot authority after a simulated restart
# ---------------------------------------------------------------------------


def test_restart_reports_state_loss_instead_of_silent_emptiness(
    client: TestClient,
) -> None:
    teacher = _teacher(client, "Restart Teacher", "restartteacher@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    with room_socket(client, code, teacher["access_token"]) as ws:
        _until(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {"type": "BOARD_UPDATE", "payload": {"elements": [{"id": "x1", "type": "text"}]}}
        )
        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        assert len(_until(ws, "BOARD_SNAPSHOT")["payload"]["elements"]) == 1

    room_manager.clear_room(room["id"])

    with room_socket(client, code, teacher["access_token"]) as ws:
        snapshot = _until(ws, "BOARD_SNAPSHOT")
        assert snapshot["payload"]["elements"] == []
        assert snapshot["payload"]["stateLost"] is True


# ---------------------------------------------------------------------------
# 6. Logout, headers, and redaction together
# ---------------------------------------------------------------------------


def test_logout_revokes_and_headers_stay_clean(client: TestClient, caplog) -> None:
    teacher = _teacher(client, "Logout Teacher", "logoutteacher@mathclass.edu")
    token = teacher["access_token"]

    with caplog.at_level(logging.INFO):
        res = client.get("/auth/me", headers=auth_headers(token))
        assert res.status_code == 200
        assert res.headers["X-Content-Type-Options"] == "nosniff"
        assert "default-src 'none'" in res.headers["Content-Security-Policy"]

        assert client.post("/auth/logout", headers=auth_headers(token)).status_code == 200
        assert client.get("/auth/me", headers=auth_headers(token)).status_code == 401

    assert token not in caplog.text
