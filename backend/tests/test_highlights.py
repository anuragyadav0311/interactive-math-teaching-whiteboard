from fastapi.testclient import TestClient

from api_helpers import join_with_invite, register_account
from ws_helpers import room_socket, receive_until_type as _receive_until_type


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


def test_student_highlight_layer_isolation_and_permissions(client: TestClient) -> None:
    edu_id, edu_token = _register_user(
        client,
        name="Dr. Nair",
        email="hl_edu@mathclass.edu",
        role="EDUCATOR",
    )
    stu_id, stu_token = _register_user(
        client,
        name="Aarav Patel",
        email="hl_stu@mathclass.edu",
        role="STUDENT",
    )

    room = client.post(
        "/rooms",
        json={"name": "Highlight Isolation", "subject": "Calculus"},
        headers={"Authorization": f"Bearer {edu_token}"},
    ).json()
    room_code = room["room_code"]

    assert (
        join_with_invite(client, room_code, edu_token, stu_token).status_code == 200
    )
    assert (
        client.post(
            f"/rooms/{room_code}/members/{stu_id}/admit",
            headers={"Authorization": f"Bearer {edu_token}"},
        ).status_code
        == 200
    )

    teacher_elements = [{"id": "eq_box_1", "type": "rectangle", "x": 25, "y": 40}]
    student_strokes = [
        {
            "id": "hl_1",
            "color": "#f59e0b",
            "width": 14,
            "points": [{"x": 30, "y": 50}, {"x": 120, "y": 55}],
        }
    ]

    with room_socket(client, room_code, edu_token) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        _receive_until_type(edu_ws, "USER_PRESENCE")

        edu_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room_code,
                "senderId": edu_id,
                "payload": {"elements": teacher_elements},
            }
        )

        with room_socket(client, room_code, stu_token) as stu_ws:
            stu_snap = _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            assert stu_snap["payload"]["elements"] == teacher_elements
            assert stu_snap["payload"]["highlights"] == {}

            # Read-only student sends Layer 2 HIGHLIGHT_UPDATE
            stu_ws.send_json(
                {
                    "type": "HIGHLIGHT_UPDATE",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {"strokes": student_strokes},
                }
            )
            hl_event = _receive_until_type(edu_ws, "HIGHLIGHT_UPDATE")
            assert hl_event["payload"]["userId"] == stu_id
            assert hl_event["payload"]["strokes"] == student_strokes

            # Layer 1 teacher board remains completely unchanged
            edu_ws.send_json(
                {
                    "type": "BOARD_REQUEST",
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": {},
                }
            )
            check_snap = _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
            assert check_snap["payload"]["elements"] == teacher_elements
            assert check_snap["payload"]["highlights"][stu_id]["strokes"] == student_strokes

            # Student cannot clear all class highlights
            stu_ws.send_json(
                {
                    "type": "HIGHLIGHT_CLEAR_ALL",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {},
                }
            )
            clear_err = _receive_until_type(stu_ws, "ERROR")
            assert clear_err["payload"]["code"] == "FORBIDDEN_ACTION"

            # Educator clears all highlights
            edu_ws.send_json(
                {
                    "type": "HIGHLIGHT_CLEAR_ALL",
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": {},
                }
            )
            assert _receive_until_type(stu_ws, "HIGHLIGHT_CLEAR_ALL")["type"] == "HIGHLIGHT_CLEAR_ALL"

            # Educator disables student highlight permission -> rejected
            patch_res = client.patch(
                f"/rooms/{room_code}/members/{stu_id}/permissions",
                json={"can_highlight": False},
                headers={"Authorization": f"Bearer {edu_token}"},
            )
            assert patch_res.status_code == 200
            _receive_until_type(stu_ws, "PERMISSION_CHANGED")

            stu_ws.send_json(
                {
                    "type": "HIGHLIGHT_UPDATE",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {"strokes": student_strokes},
                }
            )
            hl_err = _receive_until_type(stu_ws, "ERROR")
            assert hl_err["payload"]["code"] == "FORBIDDEN_HIGHLIGHT"


def test_host_removes_another_participants_highlight(client: TestClient) -> None:
    _edu_id, edu_token = _register_user(
        client,
        name="Dr. Iyer",
        email="hl_rm_edu@mathclass.edu",
        role="EDUCATOR",
    )
    stu_id, stu_token = _register_user(
        client,
        name="Meera Rao",
        email="hl_rm_stu@mathclass.edu",
        role="STUDENT",
    )

    room = client.post(
        "/rooms",
        json={"name": "Highlight Moderation", "subject": "Algebra"},
        headers={"Authorization": f"Bearer {edu_token}"},
    ).json()
    room_code = room["room_code"]
    assert join_with_invite(client, room_code, edu_token, stu_token).status_code == 200
    assert (
        client.post(
            f"/rooms/{room_code}/members/{stu_id}/admit",
            headers={"Authorization": f"Bearer {edu_token}"},
        ).status_code
        == 200
    )

    strokes = [
        {
            "id": "hl_rm_1",
            "color": "#10b981",
            "width": 12,
            "points": [{"x": 10, "y": 20}, {"x": 60, "y": 70}],
        },
        {
            "id": "hl_rm_2",
            "color": "#3b82f6",
            "width": 12,
            "points": [{"x": 80, "y": 90}, {"x": 140, "y": 120}],
        },
    ]

    with room_socket(client, room_code, edu_token) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        _receive_until_type(edu_ws, "USER_PRESENCE")

        with room_socket(client, room_code, stu_token) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")

            stu_ws.send_json(
                {
                    "type": "HIGHLIGHT_UPDATE",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {"strokes": strokes},
                }
            )
            added = _receive_until_type(edu_ws, "HIGHLIGHT_UPDATE")
            assert added["payload"]["userId"] == stu_id
            assert added["payload"]["strokes"] == strokes

            # A student cannot use the host moderation channel, not even on their
            # own highlights.
            stu_ws.send_json(
                {
                    "type": "HIGHLIGHT_REMOVE",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {"userId": stu_id, "strokeId": "hl_rm_1"},
                }
            )
            forbidden = _receive_until_type(stu_ws, "ERROR")
            assert forbidden["payload"]["code"] == "FORBIDDEN_ACTION"

            # The educator removes one stroke; the layer keeps the other stroke.
            edu_ws.send_json(
                {
                    "type": "HIGHLIGHT_REMOVE",
                    "roomId": room_code,
                    "senderId": _edu_id,
                    "payload": {"userId": stu_id, "strokeId": "hl_rm_1"},
                }
            )
            removed = _receive_until_type(stu_ws, "HIGHLIGHT_REMOVE")
            assert removed["payload"] == {
                "userId": stu_id,
                "userName": "Meera Rao",
                "strokeId": "hl_rm_1",
                "strokes": [strokes[1]],
            }

            # The snapshot reflects the removal, not just the broadcast.
            edu_ws.send_json(
                {
                    "type": "BOARD_REQUEST",
                    "roomId": room_code,
                    "senderId": _edu_id,
                    "payload": {},
                }
            )
            snapshot = _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
            assert snapshot["payload"]["highlights"][stu_id]["strokes"] == [strokes[1]]

            # Removing the final stroke drops the empty layer from the snapshot.
            edu_ws.send_json(
                {
                    "type": "HIGHLIGHT_REMOVE",
                    "roomId": room_code,
                    "senderId": _edu_id,
                    "payload": {"userId": stu_id, "strokeId": "hl_rm_2"},
                }
            )
            removed_last = _receive_until_type(edu_ws, "HIGHLIGHT_REMOVE")
            assert removed_last["payload"]["strokes"] == []
            edu_ws.send_json(
                {
                    "type": "BOARD_REQUEST",
                    "roomId": room_code,
                    "senderId": _edu_id,
                    "payload": {},
                }
            )
            after_snapshot = _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
            assert stu_id not in after_snapshot["payload"]["highlights"]

            # Malformed remove payloads are rejected.
            edu_ws.send_json(
                {
                    "type": "HIGHLIGHT_REMOVE",
                    "roomId": room_code,
                    "senderId": _edu_id,
                    "payload": {"userId": stu_id},
                }
            )
            invalid = _receive_until_type(edu_ws, "ERROR")
            assert invalid["payload"]["code"] == "FORBIDDEN_ACTION"
