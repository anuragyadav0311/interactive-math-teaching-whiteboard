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
    for _ in range(15):
        msg = ws.receive_json()
        if msg.get("type") == target_type:
            return msg
    raise AssertionError(f"Did not receive event of type {target_type}")


def test_validate_equation_endpoint(client: TestClient) -> None:
    unauth = client.post("/equations/validate", json={"latex": "x^2 + 1 = 0"})
    assert unauth.status_code in (401, 403)

    _, token = _register_user(
        client,
        name="Prof. Euler",
        email="euler@mathclass.edu",
        role="EDUCATOR",
    )
    headers = {"Authorization": f"Bearer {token}"}

    ok = client.post(
        "/equations/validate",
        json={"latex": "   \\int_0^{\\pi}   \\sin(x)\\,dx   =   2  "},
        headers=headers,
    )
    assert ok.status_code == 200
    assert ok.json() == {
        "valid": True,
        "normalized_latex": "\\int_0^{\\pi} \\sin(x)\\,dx = 2",
        "error": None,
    }

    empty = client.post("/equations/validate", json={"latex": "   "}, headers=headers)
    assert empty.status_code == 200
    assert empty.json()["valid"] is False
    assert empty.json()["error"] is not None

    unbalanced = client.post(
        "/equations/validate",
        json={"latex": "\\frac{a}{b"},
        headers=headers,
    )
    assert unbalanced.status_code == 200
    assert unbalanced.json()["valid"] is False
    assert "brace" in (unbalanced.json()["error"] or "").lower()

    forbidden = client.post(
        "/equations/validate",
        json={"latex": "\\href{https://example.com}{click}"},
        headers=headers,
    )
    assert forbidden.status_code == 200
    assert forbidden.json()["valid"] is False


def test_equation_realtime_sync_and_write_permissions(client: TestClient) -> None:
    edu_id, edu_token = _register_user(
        client,
        name="Prof. Noether",
        email="noether@mathclass.edu",
        role="EDUCATOR",
    )
    stu1_id, stu1_token = _register_user(
        client,
        name="Student One",
        email="eq_stu1@mathclass.edu",
        role="STUDENT",
    )
    stu2_id, stu2_token = _register_user(
        client,
        name="Student Two",
        email="eq_stu2@mathclass.edu",
        role="STUDENT",
    )

    room = client.post(
        "/rooms",
        json={"name": "Algebra Equations", "subject": "Algebra"},
        headers={"Authorization": f"Bearer {edu_token}"},
    ).json()
    room_code = room["room_code"]

    for sid, stoken in ((stu1_id, stu1_token), (stu2_id, stu2_token)):
        assert (
            client.post(
                f"/rooms/{room_code}/join",
                headers={"Authorization": f"Bearer {stoken}"},
            ).status_code
            == 200
        )
        assert (
            client.post(
                f"/rooms/{room_code}/members/{sid}/admit",
                headers={"Authorization": f"Bearer {edu_token}"},
            ).status_code
            == 200
        )

    with client.websocket_connect(f"/ws/rooms/{room_code}?token={edu_token}") as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        _receive_until_type(edu_ws, "USER_PRESENCE")

        with client.websocket_connect(
            f"/ws/rooms/{room_code}?token={stu1_token}"
        ) as stu1_ws:
            stu1_snap = _receive_until_type(stu1_ws, "BOARD_SNAPSHOT")
            assert stu1_snap["payload"]["equations"] == []
            _receive_until_type(edu_ws, "USER_PRESENCE")

            # Read-only student cannot create, move, or delete equations
            stu1_ws.send_json(
                {
                    "type": "EQUATION_CREATED",
                    "roomId": room_code,
                    "senderId": stu1_id,
                    "payload": {
                        "equation": {
                            "id": "eq-denied",
                            "latex": "x + 1 = 2",
                            "x": 100,
                            "y": 120,
                        }
                    },
                }
            )
            err_create = _receive_until_type(stu1_ws, "ERROR")
            assert err_create["payload"]["code"] == "FORBIDDEN_WRITE"

            stu1_ws.send_json(
                {
                    "type": "OBJECT_MOVED",
                    "roomId": room_code,
                    "senderId": stu1_id,
                    "payload": {"id": "eq-denied", "x": 150, "y": 150},
                }
            )
            err_move = _receive_until_type(stu1_ws, "ERROR")
            assert err_move["payload"]["code"] == "FORBIDDEN_WRITE"

            stu1_ws.send_json(
                {
                    "type": "OBJECT_DELETED",
                    "roomId": room_code,
                    "senderId": stu1_id,
                    "payload": {"id": "eq-denied"},
                }
            )
            err_del = _receive_until_type(stu1_ws, "ERROR")
            assert err_del["payload"]["code"] == "FORBIDDEN_WRITE"

            # Invalid LaTeX is rejected even for educator
            edu_ws.send_json(
                {
                    "type": "EQUATION_CREATED",
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": {
                        "equation": {
                            "id": "eq-bad",
                            "latex": "\\input{bad}",
                            "x": 100,
                            "y": 100,
                        }
                    },
                }
            )
            err_invalid = _receive_until_type(edu_ws, "ERROR")
            assert err_invalid["payload"]["code"] == "INVALID_EQUATION"

            # Educator creates valid equation
            edu_ws.send_json(
                {
                    "type": "EQUATION_CREATED",
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": {
                        "equation": {
                            "id": "eq-1",
                            "latex": "  a^2   + b^2 = c^2  ",
                            "x": 240,
                            "y": 180,
                            "scale": 1.2,
                            "rotation": 0,
                        }
                    },
                }
            )
            created_evt = _receive_until_type(stu1_ws, "EQUATION_CREATED")
            assert created_evt["payload"]["equation"] == {
                "id": "eq-1",
                "type": "equation",
                "latex": "a^2 + b^2 = c^2",
                "x": 240.0,
                "y": 180.0,
                "scale": 1.2,
                "rotation": 0.0,
            }

            # Educator moves, scales, and updates equation text
            edu_ws.send_json(
                {
                    "type": "OBJECT_MOVED",
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": {
                        "id": "eq-1",
                        "x": 360,
                        "y": 220,
                        "scale": 5.0,
                        "latex": "E = mc^2",
                    },
                }
            )
            moved_evt = _receive_until_type(stu1_ws, "OBJECT_MOVED")
            assert moved_evt["payload"]["id"] == "eq-1"
            assert moved_evt["payload"]["x"] == 360.0
            assert moved_evt["payload"]["y"] == 220.0
            assert moved_evt["payload"]["scale"] == 3.0
            assert moved_evt["payload"]["latex"] == "E = mc^2"

            # Late joiner receives persisted equation in BOARD_SNAPSHOT
            with client.websocket_connect(
                f"/ws/rooms/{room_code}?token={stu2_token}"
            ) as stu2_ws:
                stu2_snap = _receive_until_type(stu2_ws, "BOARD_SNAPSHOT")
                assert len(stu2_snap["payload"]["equations"]) == 1
                assert stu2_snap["payload"]["equations"][0]["latex"] == "E = mc^2"

            # Grant write access to student 1 so they can delete the equation
            perm_res = client.patch(
                f"/rooms/{room_code}/members/{stu1_id}/permissions",
                json={"can_write": True},
                headers={"Authorization": f"Bearer {edu_token}"},
            )
            assert perm_res.status_code == 200

            stu1_ws.send_json(
                {
                    "type": "OBJECT_DELETED",
                    "roomId": room_code,
                    "senderId": stu1_id,
                    "payload": {"id": "eq-1"},
                }
            )
            deleted_evt = _receive_until_type(edu_ws, "OBJECT_DELETED")
            assert deleted_evt["payload"] == {"id": "eq-1"}
