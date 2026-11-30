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
    for _ in range(20):
        msg = ws.receive_json()
        if msg.get("type") == target_type:
            return msg
    raise AssertionError(f"Did not receive event of type {target_type}")


def test_lesson_save_fetch_load_and_permissions(client: TestClient) -> None:
    _, edu_token = _register_user(
        client,
        name="Prof. Euler",
        email="lesson_edu@mathclass.edu",
        role="EDUCATOR",
    )
    stu_id, stu_token = _register_user(
        client,
        name="Student One",
        email="lesson_stu@mathclass.edu",
        role="STUDENT",
    )
    _, outsider_token = _register_user(
        client,
        name="Outsider",
        email="lesson_outsider@mathclass.edu",
        role="STUDENT",
    )

    room = client.post(
        "/rooms",
        json={"name": "Partial Derivatives — Class 12", "subject": "Calculus III"},
        headers={"Authorization": f"Bearer {edu_token}"},
    ).json()
    room_code = room["room_code"]

    # Student joins (WAITING initially)
    assert (
        client.post(
            f"/rooms/{room_code}/join",
            headers={"Authorization": f"Bearer {stu_token}"},
        ).status_code
        == 200
    )

    # Educator saves a full lesson
    lesson_payload = {
        "room_id": room_code,
        "title": "Partial Derivatives — Class 12",
        "board_state": [{"id": "rect_1", "type": "rectangle", "x": 100, "y": 100}],
        "equations": [
            {
                "id": "eq_1",
                "type": "equation",
                "latex": "f(x,y) = x^2 + y^2",
                "x": 200,
                "y": 160,
                "scale": 1.2,
                "rotation": 0,
            }
        ],
        "graphs": [
            {
                "id": "graph_001",
                "equation": "x^2 + y^2",
                "domain": {"xMin": -5, "xMax": 5, "yMin": -5, "yMax": 5},
                "scale": 1.0,
                "position": {"x": 0, "y": 0, "z": 0},
                "rotation": {"x": 0, "y": 0, "z": 0},
                "visible": True,
                "showTangentPlane": True,
                "selectedPoint": {"x": 1, "y": 1},
            }
        ],
        "notes": "Focus on fx = 2x and fy = 2y at (1, 1).",
    }

    save_res = client.post(
        "/lessons",
        json=lesson_payload,
        headers={"Authorization": f"Bearer {edu_token}"},
    )
    assert save_res.status_code == 201, save_res.text
    saved = save_res.json()
    lesson_id = saved["id"]
    assert saved["title"] == "Partial Derivatives — Class 12"
    assert saved["room_code"] == room_code
    assert len(saved["board_state"]) == 1
    assert len(saved["equations"]) == 1
    assert len(saved["graphs"]) == 1
    assert saved["notes"] == "Focus on fx = 2x and fy = 2y at (1, 1)."

    # Outsider and waiting student cannot read lesson
    assert (
        client.get(
            f"/lessons/{lesson_id}",
            headers={"Authorization": f"Bearer {outsider_token}"},
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/lessons/{lesson_id}",
            headers={"Authorization": f"Bearer {stu_token}"},
        ).status_code
        == 403
    )

    # Admit student -> can read lesson & list room lessons, but read-only cannot save or load
    assert (
        client.post(
            f"/rooms/{room_code}/members/{stu_id}/admit",
            headers={"Authorization": f"Bearer {edu_token}"},
        ).status_code
        == 200
    )

    get_res = client.get(
        f"/lessons/{lesson_id}",
        headers={"Authorization": f"Bearer {stu_token}"},
    )
    assert get_res.status_code == 200
    assert get_res.json()["id"] == lesson_id

    list_res = client.get(
        f"/rooms/{room_code}/lessons",
        headers={"Authorization": f"Bearer {stu_token}"},
    )
    assert list_res.status_code == 200
    assert len(list_res.json()) == 1
    assert list_res.json()[0]["graph_count"] == 1

    denied_save = client.post(
        "/lessons",
        json={"room_id": room_code, "title": "Unauthorized Save"},
        headers={"Authorization": f"Bearer {stu_token}"},
    )
    assert denied_save.status_code == 403

    denied_load = client.post(
        f"/lessons/{lesson_id}/load",
        headers={"Authorization": f"Bearer {stu_token}"},
    )
    assert denied_load.status_code == 403

    # Educator loads lesson into live WebSocket room -> connected student receives BOARD_SNAPSHOT
    with client.websocket_connect(f"/ws/rooms/{room_code}?token={stu_token}") as stu_ws:
        _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
        _receive_until_type(stu_ws, "USER_PRESENCE")

        load_res = client.post(
            f"/lessons/{lesson_id}/load",
            headers={"Authorization": f"Bearer {edu_token}"},
        )
        assert load_res.status_code == 200

        reloaded_snap = _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
        assert len(reloaded_snap["payload"]["elements"]) == 1
        assert reloaded_snap["payload"]["equations"][0]["latex"] == "f(x,y) = x^2 + y^2"
        assert reloaded_snap["payload"]["graphs"][0]["equation"] == "x^2 + y^2"
