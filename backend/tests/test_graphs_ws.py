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


def test_3d_graph_websocket_sync_and_permissions(client: TestClient) -> None:
    edu_id, edu_token = _register_user(
        client,
        name="Prof. Riemann",
        email="riemann@mathclass.edu",
        role="EDUCATOR",
    )
    stu1_id, stu1_token = _register_user(
        client,
        name="Student Alpha",
        email="g3d_stu1@mathclass.edu",
        role="STUDENT",
    )
    stu2_id, stu2_token = _register_user(
        client,
        name="Student Beta",
        email="g3d_stu2@mathclass.edu",
        role="STUDENT",
    )

    room = client.post(
        "/rooms",
        json={"name": "Multivariable 3D Lab", "subject": "Calculus III"},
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
            snap = _receive_until_type(stu1_ws, "BOARD_SNAPSHOT")
            assert snap["payload"]["graphs"] == []
            _receive_until_type(edu_ws, "USER_PRESENCE")

            # Read-only student cannot create or transform 3D graphs
            stu1_ws.send_json(
                {
                    "type": "GRAPH_3D_CREATED",
                    "roomId": room_code,
                    "senderId": stu1_id,
                    "payload": {
                        "graph": {
                            "id": "graph_denied",
                            "equation": "x^2 + y^2",
                        }
                    },
                }
            )
            err = _receive_until_type(stu1_ws, "ERROR")
            assert err["payload"]["code"] == "FORBIDDEN_WRITE"

            stu1_ws.send_json(
                {
                    "type": "GRAPH_TRANSFORM",
                    "roomId": room_code,
                    "senderId": stu1_id,
                    "payload": {"graphId": "graph_001", "scale": 1.5},
                }
            )
            err_tf = _receive_until_type(stu1_ws, "ERROR")
            assert err_tf["payload"]["code"] == "FORBIDDEN_WRITE"

            # Educator creates valid 3D graph
            edu_ws.send_json(
                {
                    "type": "GRAPH_3D_CREATED",
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": {
                        "graph": {
                            "id": "graph_001",
                            "equation": "z = x^2 + y^2",
                            "domain": {"xMin": -4, "xMax": 4, "yMin": -4, "yMax": 4},
                            "scale": 1.2,
                            "showTangentPlane": True,
                            "selectedPoint": {"x": 1, "y": 1},
                        }
                    },
                }
            )
            created_evt = _receive_until_type(stu1_ws, "GRAPH_3D_CREATED")
            created_graph = created_evt["payload"]["graph"]
            assert created_graph["id"] == "graph_001"
            assert created_graph["equation"] == "x^2 + y^2"
            assert created_graph["scale"] == 1.2
            assert created_graph["showTangentPlane"] is True

            # Educator transforms graph rotation/scale/camera
            edu_ws.send_json(
                {
                    "type": "GRAPH_TRANSFORM",
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": {
                        "graphId": "graph_001",
                        "rotation": {"x": 0.4, "y": 1.2, "z": 0},
                        "scale": 1.3,
                        "showGradient": True,
                        "camera": {
                            "position": {"x": 6.0, "y": 5.0, "z": 7.0},
                            "target": {"x": 0.0, "y": 0.5, "z": 0.0},
                        },
                    },
                }
            )
            tf_evt = _receive_until_type(stu1_ws, "GRAPH_TRANSFORM")
            assert tf_evt["payload"]["graphId"] == "graph_001"
            assert tf_evt["payload"]["scale"] == 1.3
            assert tf_evt["payload"]["rotation"]["y"] == 1.2
            assert tf_evt["payload"]["showGradient"] is True
            assert tf_evt["payload"]["camera"]["position"]["x"] == 6.0

            # Invalid equation in GRAPH_TRANSFORM is rejected cleanly
            edu_ws.send_json(
                {
                    "type": "GRAPH_TRANSFORM",
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": {
                        "graphId": "graph_001",
                        "equation": "__import__('os')",
                    },
                }
            )
            err_invalid = _receive_until_type(edu_ws, "ERROR")
            assert err_invalid["payload"]["code"] == "INVALID_GRAPH"

            # Late joiner receives persisted 3D graph in BOARD_SNAPSHOT
            with client.websocket_connect(
                f"/ws/rooms/{room_code}?token={stu2_token}"
            ) as stu2_ws:
                stu2_snap = _receive_until_type(stu2_ws, "BOARD_SNAPSHOT")
                graphs = stu2_snap["payload"]["graphs"]
                assert len(graphs) == 1
                assert graphs[0]["id"] == "graph_001"
                assert graphs[0]["scale"] == 1.3
                assert graphs[0]["showGradient"] is True

            # Grant write access to student 1 -> can delete 3D graph
            perm_res = client.patch(
                f"/rooms/{room_code}/members/{stu1_id}/permissions",
                json={"can_write": True},
                headers={"Authorization": f"Bearer {edu_token}"},
            )
            assert perm_res.status_code == 200

            stu1_ws.send_json(
                {
                    "type": "GRAPH_3D_DELETED",
                    "roomId": room_code,
                    "senderId": stu1_id,
                    "payload": {"graphId": "graph_001"},
                }
            )
            del_evt = _receive_until_type(edu_ws, "GRAPH_3D_DELETED")
            assert del_evt["payload"] == {"graphId": "graph_001"}
