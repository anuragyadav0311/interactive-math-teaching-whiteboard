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
    for _ in range(10):
        msg = ws.receive_json()
        if msg.get("type") == target_type:
            return msg
    raise AssertionError(f"Did not receive event of type {target_type}")


def test_waiting_room_admission_removal_and_rejoin_cycle(client: TestClient) -> None:
    edu_id, edu_token = _register_user(
        client,
        name="Dr. Nair",
        email="wait_edu@mathclass.edu",
        role="EDUCATOR",
    )
    stu_id, stu_token = _register_user(
        client,
        name="Aarav Patel",
        email="wait_stu@mathclass.edu",
        role="STUDENT",
    )

    edu_headers = {"Authorization": f"Bearer {edu_token}"}
    stu_headers = {"Authorization": f"Bearer {stu_token}"}

    room = client.post(
        "/rooms",
        json={"name": "Waiting Room Math", "subject": "Calculus"},
        headers=edu_headers,
    ).json()
    room_code = room["room_code"]

    # Student joins -> enters WAITING state and cannot inspect class roster
    join_res = client.post(f"/rooms/{room_code}/join", headers=stu_headers)
    assert join_res.status_code == 200
    join_data = join_res.json()
    assert len(join_data["members"]) == 1
    assert join_data["members"][0]["user_id"] == stu_id
    assert join_data["members"][0]["admission_status"] == "WAITING"

    assert client.get(f"/rooms/{room_code}/members", headers=stu_headers).status_code == 403
    assert (
        client.post(
            f"/rooms/{room_code}/members/{stu_id}/admit",
            headers=stu_headers,
        ).status_code
        == 403
    )

    # Waiting student's WebSocket is quarantined in waiting bucket (no BOARD_SNAPSHOT)
    with client.websocket_connect(f"/ws/rooms/{room_code}?token={stu_token}") as wait_ws:
        waiting_msg = wait_ws.receive_json()
        assert waiting_msg["type"] == "WAITING_STATUS"
        assert waiting_msg["payload"]["status"] == "WAITING"

        wait_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room_code,
                "senderId": stu_id,
                "payload": {"elements": [{"id": "bad"}]},
            }
        )
        err_msg = wait_ws.receive_json()
        assert err_msg["type"] == "ERROR"
        assert err_msg["payload"]["code"] == "WAITING_ADMISSION"

        # Host admits student -> waiting socket receives ADMISSION_DECISION live
        admit_res = client.post(
            f"/rooms/{room_code}/members/{stu_id}/admit",
            headers=edu_headers,
        )
        assert admit_res.status_code == 200
        assert admit_res.json()["admission_status"] == "ADMITTED"

        decision = _receive_until_type(wait_ws, "ADMISSION_DECISION")
        assert decision["payload"]["status"] == "ADMITTED"

    # Now admitted, student connects to live room and sees roster
    assert client.get(f"/rooms/{room_code}/members", headers=stu_headers).status_code == 200
    with client.websocket_connect(f"/ws/rooms/{room_code}?token={stu_token}") as live_ws:
        snap = _receive_until_type(live_ws, "BOARD_SNAPSHOT")
        assert edu_id or stu_id in snap["payload"]["onlineUserIds"]

        # Host removes student from the meeting -> live socket receives MEMBER_REMOVED
        del_res = client.delete(
            f"/rooms/{room_code}/members/{stu_id}",
            headers=edu_headers,
        )
        assert del_res.status_code == 204
        removed_msg = _receive_until_type(live_ws, "MEMBER_REMOVED")
        assert removed_msg["payload"]["userId"] == stu_id

    # Removed student can join again, and enters WAITING again (not auto-admitted)
    rejoin_res = client.post(f"/rooms/{room_code}/join", headers=stu_headers)
    assert rejoin_res.status_code == 200
    rejoin_data = rejoin_res.json()
    assert len(rejoin_data["members"]) == 1
    assert rejoin_data["members"][0]["user_id"] == stu_id
    assert rejoin_data["members"][0]["admission_status"] == "WAITING"
    assert client.get(f"/rooms/{room_code}/members", headers=stu_headers).status_code == 403
