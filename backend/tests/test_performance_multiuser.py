from contextlib import ExitStack
import time

from fastapi.testclient import TestClient
import pytest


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
    assert res.status_code == 201, res.text
    data = res.json()
    return data["user"]["id"], data["access_token"]


def _receive_until_type(ws, target_type: str, max_frames: int = 80) -> dict:
    for _ in range(max_frames):
        msg = ws.receive_json()
        if msg.get("type") == target_type:
            return msg
    raise AssertionError(f"Did not receive event of type {target_type} within {max_frames} frames")


def _run_classroom_scale_benchmark(client: TestClient, student_count: int) -> dict[str, float]:
    edu_id, edu_token = _register_user(
        client,
        name="Prof. Stress",
        email=f"stress_edu_{student_count}@mathclass.edu",
        role="EDUCATOR",
    )
    room = client.post(
        "/rooms",
        json={"name": f"Scale Test {student_count}", "subject": "Calculus III"},
        headers={"Authorization": f"Bearer {edu_token}"},
    ).json()
    room_code = room["room_code"]

    students: list[tuple[str, str]] = []
    for idx in range(student_count):
        sid, stoken = _register_user(
            client,
            name=f"Student {idx + 1}",
            email=f"stress_stu_{student_count}_{idx}@mathclass.edu",
            role="STUDENT",
        )
        assert (
            client.post(
                f"/rooms/{room_code}/join",
                headers={"Authorization": f"Bearer {stoken}"},
            ).status_code
            == 200
        )
        students.append((sid, stoken))

    # Admit all students at once
    assert (
        client.post(
            f"/rooms/{room_code}/waiting/admit-all",
            headers={"Authorization": f"Bearer {edu_token}"},
        ).status_code
        == 200
    )

    with ExitStack() as stack:
        edu_ws = stack.enter_context(
            client.websocket_connect(f"/ws/rooms/{room_code}?token={edu_token}")
        )
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")

        student_sockets = []
        for _, stoken in students:
            sws = stack.enter_context(
                client.websocket_connect(f"/ws/rooms/{room_code}?token={stoken}")
            )
            _receive_until_type(sws, "BOARD_SNAPSHOT")
            student_sockets.append(sws)

        # 1. Measure BOARD_UPDATE fan-out latency across all students
        t0 = time.perf_counter()
        edu_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room_code,
                "senderId": edu_id,
                "payload": {
                    "elements": [{"id": "stroke_1", "type": "freedraw", "x": 10, "y": 20}]
                },
            }
        )
        for sws in student_sockets:
            evt = _receive_until_type(sws, "BOARD_UPDATE")
            assert evt["payload"]["elements"][0]["id"] == "stroke_1"
        board_fanout_ms = (time.perf_counter() - t0) * 1000.0

        # 2. Measure 3D GRAPH_3D_CREATED + GRAPH_TRANSFORM fan-out
        t1 = time.perf_counter()
        edu_ws.send_json(
            {
                "type": "GRAPH_3D_CREATED",
                "roomId": room_code,
                "senderId": edu_id,
                "payload": {
                    "graph": {
                        "id": "graph_001",
                        "equation": "x^2 + y^2",
                        "scale": 1.0,
                    }
                },
            }
        )
        for sws in student_sockets:
            evt = _receive_until_type(sws, "GRAPH_3D_CREATED")
            assert evt["payload"]["graph"]["equation"] == "x^2 + y^2"

        edu_ws.send_json(
            {
                "type": "GRAPH_TRANSFORM",
                "roomId": room_code,
                "senderId": edu_id,
                "payload": {
                    "graphId": "graph_001",
                    "rotation": {"x": 0.4, "y": 1.1, "z": 0},
                    "scale": 1.35,
                },
            }
        )
        for sws in student_sockets:
            evt = _receive_until_type(sws, "GRAPH_TRANSFORM")
            assert evt["payload"]["scale"] == 1.35
        graph_fanout_ms = (time.perf_counter() - t1) * 1000.0

        # 3. Student highlight isolation & unauthorized write rejection under load
        first_stu_id, first_stu_token = students[0]
        first_sws = student_sockets[0]

        first_sws.send_json(
            {
                "type": "HIGHLIGHT_UPDATE",
                "roomId": room_code,
                "senderId": first_stu_id,
                "payload": {
                    "strokes": [
                        {
                            "id": "hl_1",
                            "color": "#f59e0b",
                            "width": 12,
                            "points": [{"x": 5, "y": 5}, {"x": 25, "y": 30}],
                        }
                    ]
                },
            }
        )
        hl_evt = _receive_until_type(edu_ws, "HIGHLIGHT_UPDATE")
        assert hl_evt["payload"]["userId"] == first_stu_id

        first_sws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room_code,
                "senderId": first_stu_id,
                "payload": {"elements": [{"id": "unauthorized"}]},
            }
        )
        err_evt = _receive_until_type(first_sws, "ERROR")
        assert err_evt["payload"]["code"] == "FORBIDDEN_WRITE"

    # 4. Reconnect recovery check: reconnecting student gets full snapshot (board + 3D graph + highlights)
    _, reconnect_token = students[0]
    with client.websocket_connect(
        f"/ws/rooms/{room_code}?token={reconnect_token}"
    ) as recon_ws:
        snap = _receive_until_type(recon_ws, "BOARD_SNAPSHOT")
        assert snap["payload"]["elements"][0]["id"] == "stroke_1"
        assert snap["payload"]["graphs"][0]["scale"] == 1.35
        assert first_stu_id in snap["payload"]["highlights"]

    return {
        "students": float(student_count),
        "board_fanout_ms": round(board_fanout_ms, 2),
        "graph_fanout_ms": round(graph_fanout_ms, 2),
    }


@pytest.mark.parametrize("student_count", [5, 10, 25])
def test_multiuser_scale_5_10_25_students(
    client: TestClient, student_count: int
) -> None:
    metrics = _run_classroom_scale_benchmark(client, student_count)
    assert metrics["board_fanout_ms"] < 2000.0
    assert metrics["graph_fanout_ms"] < 3000.0
    print(f"\nMulti-user WebSocket benchmark ({student_count} students):", metrics)
