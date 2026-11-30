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


def test_security_headers_and_spoofed_sender_protection(client: TestClient) -> None:
    health = client.get("/health")
    assert health.status_code == 200
    assert health.headers["x-content-type-options"] == "nosniff"
    assert health.headers["x-frame-options"] == "DENY"
    assert health.headers["referrer-policy"] == "strict-origin-when-cross-origin"

    edu_id, edu_token = _register_user(
        client, name="Dr. Secure", email="sec_edu@mathclass.edu", role="EDUCATOR"
    )
    stu_id, stu_token = _register_user(
        client, name="Mallory", email="sec_stu@mathclass.edu", role="STUDENT"
    )

    room = client.post(
        "/rooms",
        json={"name": "Security Audit Room", "subject": "Mathematics"},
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

    # Student cannot self-escalate permissions via REST
    escalate = client.patch(
        f"/rooms/{room_code}/members/{stu_id}/permissions",
        json={"can_write": True},
        headers={"Authorization": f"Bearer {stu_token}"},
    )
    assert escalate.status_code == 403

    with client.websocket_connect(f"/ws/rooms/{room_code}?token={stu_token}") as stu_ws:
        _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
        _receive_until_type(stu_ws, "USER_PRESENCE")

        # Spoofed senderId claiming to be the educator is ignored & rejected
        for evt_type, payload in (
            ("BOARD_UPDATE", {"elements": [{"id": "spoof"}]}),
            ("EQUATION_CREATED", {"equation": {"id": "eq", "latex": "x=1"}}),
            ("GRAPH_3D_CREATED", {"graph": {"id": "g1", "equation": "x^2+y^2"}}),
            ("GRAPH_TRANSFORM", {"graphId": "g1", "scale": 2.0}),
        ):
            stu_ws.send_json(
                {
                    "type": evt_type,
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": payload,
                }
            )
            err = _receive_until_type(stu_ws, "ERROR")
            assert err["payload"]["code"] == "FORBIDDEN_WRITE"

        # Spoofed educator-only highlight clear is rejected
        stu_ws.send_json(
            {
                "type": "HIGHLIGHT_CLEAR_ALL",
                "roomId": room_code,
                "senderId": edu_id,
                "payload": {},
            }
        )
        err_clear = _receive_until_type(stu_ws, "ERROR")
        assert err_clear["payload"]["code"] == "FORBIDDEN_ACTION"


def test_sympy_sandbox_and_rate_limiting(client: TestClient) -> None:
    _, token = _register_user(
        client, name="Sandbox Tester", email="sandbox@mathclass.edu", role="EDUCATOR"
    )
    headers = {"Authorization": f"Bearer {token}"}

    payloads = [
        "__import__('os').system('ls')",
        "[x for x in range(10)]",
        "x.__class__.__base__",
        "open('/etc/passwd')",
        "x**(x**x)",
        "2**(2**5)",
        "x^99",
    ]
    for expr in payloads:
        res = client.post("/graphs/generate", json={"equation": expr}, headers=headers)
        assert res.status_code == 422, f"Expected 422 for {expr!r}, got {res.status_code}"

        calc = client.post(
            "/calculus/differentiate", json={"equation": expr}, headers=headers
        )
        assert calc.status_code == 422

    # Auth endpoint rate limit (30 req/min per IP)
    saw_429 = False
    for i in range(35):
        r = client.post(
            "/auth/login",
            json={"email": f"nobody{i}@mathclass.edu", "password": "wrongpassword"},
        )
        if r.status_code == 429:
            saw_429 = True
            assert "retry-after" in r.headers
            break
    assert saw_429 is True
