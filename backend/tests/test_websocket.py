from fastapi.testclient import TestClient
import pytest
from starlette.websockets import WebSocketDisconnect

from api_helpers import join_with_invite, register_account
from ws_helpers import issue_ticket, room_socket


def _register_user(
    client: TestClient,
    *,
    name: str,
    email: str,
    role: str,
) -> tuple[str, str]:
    # Public registration yields a STUDENT; teachers are provisioned separately.
    data = register_account(client, name=name, email=email, role=role)
    return data["user"]["id"], data["access_token"]


def _receive_until_type(ws, target_type: str) -> dict:
    for _ in range(10):
        msg = ws.receive_json()
        if msg.get("type") == target_type:
            return msg
    raise AssertionError(f"Did not receive event of type {target_type}")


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
            ws.receive_json()

    # A valid ticket for a non-member is rejected just the same.
    outsider_ticket = issue_ticket(client, outsider_token)
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/ws/rooms/{room_code}") as ws:
            ws.send_json({"type": "AUTH", "ticket": outsider_ticket})
            ws.receive_json()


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
        initial_presence = _receive_until_type(edu_ws, "USER_PRESENCE")
        assert initial_presence["payload"]["onlineUserIds"] == [edu_id]

        with room_socket(client, room_code, stu_token) as stu_ws:
            stu_snapshot = _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            assert stu_id in stu_snapshot["payload"]["onlineUserIds"]
            assert edu_id in stu_snapshot["payload"]["onlineUserIds"]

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
            assert edu_update["payload"]["elements"] == student_elements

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
