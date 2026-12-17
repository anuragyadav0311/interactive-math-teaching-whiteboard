from fastapi.testclient import TestClient
import pytest
from starlette.websockets import WebSocketDisconnect

from api_helpers import join_with_invite, register_account
from ws_helpers import issue_ticket, room_socket, receive_until_type as _receive_until_type, receive_json_within


def _expect_disconnect(websocket, *, limit: int = 30) -> None:
    try:
        for _ in range(limit):
            receive_json_within(websocket)
    except WebSocketDisconnect:
        return
    raise AssertionError("socket delivered more frames instead of closing")


def _register_user(
    client: TestClient,
    *,
    name: str,
    email: str,
    role: str,
) -> tuple[str, str]:
    # Accounts carry no role: whoever creates a room hosts it. ``role`` is kept
    # in the signature so the existing call sites read naturally, and
    # ``register_account`` ignores it.
    data = register_account(client, name=name, email=email, role=role)
    return data["user"]["id"], data["access_token"]


def test_websocket_rejects_unauthenticated_and_non_members(client: TestClient) -> None:
    _, edu_token = _register_user(
        client,
        name="Dr. Nair",
        email="ws_edu@mathclass.edu",
        role="EDUCATOR",
    )
    _, outsider_token = _register_user(
        client,
        name="Outsider",
        email="ws_out@mathclass.edu",
        role="STUDENT",
    )

    room = client.post(
        "/rooms",
        json={"name": "WS Auth Room", "subject": "Calculus"},
        headers={"Authorization": f"Bearer {edu_token}"},
    ).json()
    room_code = room["room_code"]

    # No valid credential: the socket is accepted, then closed as soon as the
    # handshake fails.
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_code}") as ws:
            ws.send_json({"type": "AUTH", "ticket": "not-a-real-ticket"})
            receive_json_within(ws)

    # A valid ticket for a non-member is rejected just the same.
    outsider_ticket = issue_ticket(client, outsider_token)
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_code}") as ws:
            ws.send_json({"type": "AUTH", "ticket": outsider_ticket})
            receive_json_within(ws)


def test_realtime_board_sync_presence_and_permission_enforcement(
    client: TestClient,
) -> None:
    edu_id, edu_token = _register_user(
        client,
        name="Dr. Nair",
        email="sync_edu@mathclass.edu",
        role="EDUCATOR",
    )
    stu_id, stu_token = _register_user(
        client,
        name="Aarav",
        email="sync_stu@mathclass.edu",
        role="STUDENT",
    )

    room = client.post(
        "/rooms",
        json={"name": "Live Board Sync", "subject": "Multivariable Calculus"},
        headers={"Authorization": f"Bearer {edu_token}"},
    ).json()
    room_code = room["room_code"]

    join_res = join_with_invite(client, room_code, edu_token, stu_token)
    assert join_res.status_code == 200
    admit_res = client.post(
        f"/rooms/{room_code}/members/{stu_id}/admit",
        headers={"Authorization": f"Bearer {edu_token}"},
    )
    assert admit_res.status_code == 200

    sample_elements = [{"id": "el_1", "type": "rectangle", "x": 10, "y": 20}]
    forged_elements = [{"id": "el_bad", "type": "ellipse", "x": 99, "y": 99}]
    student_elements = [{"id": "el_stu", "type": "freedraw", "x": 40, "y": 50}]

    with room_socket(client, room_code, edu_token) as edu_ws:
        snapshot = _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        assert snapshot["payload"]["elements"] == []
        assert edu_id in snapshot["payload"]["onlineUserIds"]
        # The snapshot states the caller's own standing, ownership included.
        assert snapshot["payload"]["viewer"] == {
            "userId": edu_id,
            "isHost": True,
            "canWrite": True,
            "canHighlight": True,
        }
        initial_presence = _receive_until_type(edu_ws, "USER_PRESENCE")
        assert initial_presence["payload"]["onlineUserIds"] == [edu_id]

        with room_socket(client, room_code, stu_token) as stu_ws:
            stu_snapshot = _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            assert stu_id in stu_snapshot["payload"]["onlineUserIds"]
            assert edu_id in stu_snapshot["payload"]["onlineUserIds"]
            # Admitted participants get the laser and not the pen by default.
            assert stu_snapshot["payload"]["viewer"] == {
                "userId": stu_id,
                "isHost": False,
                "canWrite": False,
                "canHighlight": True,
            }

            edu_presence = _receive_until_type(edu_ws, "USER_PRESENCE")
            assert set(edu_presence["payload"]["onlineUserIds"]) == {edu_id, stu_id}

            # Educator draws -> Student receives BOARD_UPDATE
            edu_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": {"elements": sample_elements},
                }
            )
            stu_update = _receive_until_type(stu_ws, "BOARD_UPDATE")
            assert stu_update["payload"]["elements"] == sample_elements

            # Unauthorized student sends forged BOARD_UPDATE -> backend rejects with ERROR
            stu_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {"elements": forged_elements},
                }
            )
            err = _receive_until_type(stu_ws, "ERROR")
            assert err["payload"]["code"] == "FORBIDDEN_WRITE"

            # Verify forged update did NOT corrupt the room snapshot
            edu_ws.send_json(
                {
                    "type": "BOARD_REQUEST",
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": {},
                }
            )
            check_snapshot = _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
            assert check_snapshot["payload"]["elements"] == sample_elements

            # Educator grants write permission -> both receive PERMISSION_CHANGED
            grant = client.patch(
                f"/rooms/{room_code}/members/{stu_id}/permissions",
                json={"can_write": True},
                headers={"Authorization": f"Bearer {edu_token}"},
            )
            assert grant.status_code == 200
            stu_perm = _receive_until_type(stu_ws, "PERMISSION_CHANGED")
            assert stu_perm["payload"]["userId"] == stu_id
            assert stu_perm["payload"]["canWrite"] is True

            # Now authorized student sends BOARD_UPDATE -> educator receives it
            stu_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {"elements": student_elements},
                }
            )
            edu_update = _receive_until_type(edu_ws, "BOARD_UPDATE")
            # C-01: an ordinary update merges per element instead of replacing
            # the board, so the educator's element stays and the student's is added.
            assert edu_update["payload"]["elements"] == sample_elements + student_elements

            # Educator revokes write -> subsequent student BOARD_UPDATE is rejected again
            revoke = client.patch(
                f"/rooms/{room_code}/members/{stu_id}/permissions",
                json={"can_write": False},
                headers={"Authorization": f"Bearer {edu_token}"},
            )
            assert revoke.status_code == 200
            stu_revoked = _receive_until_type(stu_ws, "PERMISSION_CHANGED")
            assert stu_revoked["payload"]["canWrite"] is False

            stu_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {"elements": forged_elements},
                }
            )
            err_after_revoke = _receive_until_type(stu_ws, "ERROR")
            assert err_after_revoke["payload"]["code"] == "FORBIDDEN_WRITE"


def test_reconnect_snapshot_recovers_a_permission_granted_while_offline(
    client: TestClient,
) -> None:
    """A permission change made while a participant had no socket must not be lost.

    The real sequence: the participant is admitted, the server closes their
    waiting socket, and the browser reconnects a moment later. A host who grants
    writing inside that gap broadcasts to a room that no longer contains them, so
    the frame is simply never delivered. The next snapshot has to carry the
    answer, otherwise the participant sits on a stale "view only" badge until
    some unrelated presence frame happens to refresh the roster.
    """
    host_id, host_token = _register_user(
        client, name="Hana Host", email="ws_gap_host@example.com", role=""
    )
    guest_id, guest_token = _register_user(
        client, name="Gus Guest", email="ws_gap_guest@example.com", role=""
    )

    room = client.post(
        "/rooms",
        json={"name": "Gap Room", "subject": "Algebra"},
        headers={"Authorization": f"Bearer {host_token}"},
    ).json()
    room_code = room["room_code"]
    assert join_with_invite(client, room_code, host_token, guest_token).status_code == 200
    admit = client.post(
        f"/rooms/{room_code}/members/{guest_id}/admit",
        headers={"Authorization": f"Bearer {host_token}"},
    )
    assert admit.status_code == 200

    # No participant socket is open at this point: this is the gap.
    grant = client.patch(
        f"/rooms/{room_code}/members/{guest_id}/permissions",
        json={"can_write": True},
        headers={"Authorization": f"Bearer {host_token}"},
    )
    assert grant.status_code == 200

    # The host connects first so the participant's later write has somewhere to
    # land; the host's own standing is asserted from this snapshot.
    with room_socket(client, room_code, host_token) as host_ws:
        host_snapshot = _receive_until_type(host_ws, "BOARD_SNAPSHOT")
        # Ownership, not the member row, decides the host's standing, so it can
        # never be downgraded.
        assert host_snapshot["payload"]["viewer"] == {
            "userId": host_id,
            "isHost": True,
            "canWrite": True,
            "canHighlight": True,
        }

        with room_socket(client, room_code, guest_token) as guest_ws:
            snapshot = _receive_until_type(guest_ws, "BOARD_SNAPSHOT")
            # The grant made while nobody was listening is in the snapshot.
            assert snapshot["payload"]["viewer"] == {
                "userId": guest_id,
                "isHost": False,
                "canWrite": True,
                "canHighlight": True,
            }

            # And it is a real permission, not just a label on the snapshot.
            guest_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": room_code,
                    "senderId": guest_id,
                    "payload": {"elements": [{"id": "el_after", "type": "freedraw"}]},
                }
            )
            update = _receive_until_type(host_ws, "BOARD_UPDATE")
            assert update["payload"]["elements"] == [
                {"id": "el_after", "type": "freedraw"}
            ]


def test_logout_revokes_established_admitted_waiting_and_unused_tickets(client: TestClient) -> None:
    host_id, host_token = _register_user(
        client, name="Revoke Host", email="revoke_host@mathclass.edu", role="EDUCATOR"
    )
    admitted_id, admitted_token = _register_user(
        client, name="Admitted", email="revoke_admitted@mathclass.edu", role="STUDENT"
    )
    waiting_id, waiting_token = _register_user(
        client, name="Waiting", email="revoke_waiting@mathclass.edu", role="STUDENT"
    )
    host_headers = {"Authorization": f"Bearer {host_token}"}
    admitted_headers = {"Authorization": f"Bearer {admitted_token}"}
    waiting_headers = {"Authorization": f"Bearer {waiting_token}"}

    room = client.post(
        "/rooms", json={"name": "Revocation Room", "subject": "Algebra"}, headers=host_headers
    ).json()
    room_code = room["room_code"]
    assert join_with_invite(client, room_code, host_headers, admitted_headers).status_code == 200
    assert client.post(
        f"/rooms/{room_code}/members/{admitted_id}/admit", headers=host_headers
    ).status_code == 200
    assert join_with_invite(client, room_code, host_headers, waiting_headers).status_code == 200
    unused_ticket = issue_ticket(client, admitted_token)

    with room_socket(client, room_code, host_token) as host_ws:
        _receive_until_type(host_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room_code, admitted_token) as admitted_ws:
            _receive_until_type(admitted_ws, "BOARD_SNAPSHOT")
            with room_socket(client, room_code, waiting_token) as waiting_ws:
                assert receive_json_within(waiting_ws)["type"] == "WAITING_STATUS"

                logout = client.post("/auth/logout", headers=admitted_headers)
                assert logout.status_code == 200
                # The server closes the established socket; the client is not
                # trusted to leave voluntarily.
                _expect_disconnect(admitted_ws)
                # Other members remain connected: the host's socket still
                # answers heartbeats after the guest's logout.
                host_ws.send_json({"type": "PING", "roomId": room_code, "payload": {}})
                assert _receive_until_type(host_ws, "PONG")["type"] == "PONG"
                assert client.get("/rooms", headers=admitted_headers).status_code == 401

                # Waiting sockets are revoked too.
                assert client.post("/auth/logout", headers=waiting_headers).status_code == 200
                _expect_disconnect(waiting_ws)
                assert admitted_id and waiting_id

    # A ticket issued before logout cannot authenticate afterwards.
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_code}") as ws:
            ws.send_json({"type": "AUTH", "ticket": unused_ticket})
            receive_json_within(ws)


def test_established_socket_revalidates_token_version_without_logout(client: TestClient, db_engine) -> None:
    from sqlalchemy import update
    from sqlalchemy.orm import Session

    from app.database.models import User

    host_id, host_token = _register_user(
        client, name="Version Host", email="version_host@mathclass.edu", role="EDUCATOR"
    )
    room = client.post(
        "/rooms",
        json={"name": "Version Room", "subject": "Geometry"},
        headers={"Authorization": f"Bearer {host_token}"},
    ).json()
    room_code = room["room_code"]

    with room_socket(client, room_code, host_token) as host_ws:
        _receive_until_type(host_ws, "BOARD_SNAPSHOT")
        with Session(db_engine) as db:
            db.execute(
                update(User).where(User.id == host_id).values(token_version=User.token_version + 1)
            )
            db.commit()
        host_ws.send_json({"type": "PING", "roomId": room_code, "payload": {}})
        _expect_disconnect(host_ws)


def test_established_socket_closes_when_jwt_expires(client: TestClient) -> None:
    import math
    import time
    from datetime import datetime, timedelta, timezone

    import jwt

    from app.core.config import settings

    host_id, host_token = _register_user(
        client, name="Expiry Host", email="expiry_host@mathclass.edu", role="EDUCATOR"
    )
    room = client.post(
        "/rooms",
        json={"name": "Expiry Room", "subject": "Geometry"},
        headers={"Authorization": f"Bearer {host_token}"},
    ).json()
    room_code = room["room_code"]

    now = datetime.now(timezone.utc)
    short_token = jwt.encode(
        {
            "sub": host_id,
            "ver": 0,
            "iat": int(now.timestamp()),
            "exp": math.ceil((now + timedelta(seconds=2)).timestamp()),
        },
        settings.jwt_secret_key,
        algorithm=settings.jwt_algorithm,
    )

    with room_socket(client, room_code, short_token) as host_ws:
        _receive_until_type(host_ws, "BOARD_SNAPSHOT")
        time.sleep(3.2)
        _expect_disconnect(host_ws)
