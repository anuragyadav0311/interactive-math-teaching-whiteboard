from fastapi.testclient import TestClient


def _register_user(
    client: TestClient,
    *,
    name: str,
    email: str,
    role: str,
) -> tuple[str, str]:
    res = client.post(
        "/auth/register",
        json={
            "name": name,
            "email": email,
            "password": "StrongPassword123!",
            "role": role,
        },
    )
    assert res.status_code == 201
    data = res.json()
    return data["user"]["id"], data["access_token"]


def _receive_until_type(ws, target_type: str) -> dict:
    for _ in range(12):
        msg = ws.receive_json()
        if msg.get("type") == target_type:
            return msg
    raise AssertionError(f"Did not receive event of type {target_type}")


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
        client.post(
            f"/rooms/{room_code}/join",
            headers={"Authorization": f"Bearer {stu_token}"},
        ).status_code
        == 200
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

    with client.websocket_connect(f"/ws/rooms/{room_code}?token={edu_token}") as edu_ws:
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

        with client.websocket_connect(
            f"/ws/rooms/{room_code}?token={stu_token}"
        ) as stu_ws:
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
