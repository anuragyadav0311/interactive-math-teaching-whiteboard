from fastapi.testclient import TestClient
from pytest import MonkeyPatch

from app.websocket import highlight_validation
from app.websocket.manager import room_manager

from api_helpers import join_with_invite, register_account
from graph_helpers import graph_spec
from test_scene3d_events import scene_spec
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
    # This fixture exercises an expressly granted teaching tool, not admission.
    assert client.patch(
        f"/rooms/{room_code}/members/{stu_id}/permissions", json={"can_highlight": True},
        headers={"Authorization": f"Bearer {edu_token}"},
    ).status_code == 200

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
    # This fixture exercises an expressly granted teaching tool, not admission.
    assert client.patch(
        f"/rooms/{room_code}/members/{stu_id}/permissions", json={"can_highlight": True},
        headers={"Authorization": f"Bearer {edu_token}"},
    ).status_code == 200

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

            # M8.S3: a participant may erase a stroke from their own layer
            # (self-service erase), but the author identity comes from the
            # authenticated socket, so spoofing another user is still refused.
            stu_ws.send_json(
                {
                    "type": "HIGHLIGHT_REMOVE",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {"userId": stu_id, "strokeId": "hl_rm_1"},
                }
            )
            self_removed = _receive_until_type(stu_ws, "HIGHLIGHT_REMOVE")
            assert self_removed["payload"] == {
                "userId": stu_id,
                "userName": "Meera Rao",
                "strokeId": "hl_rm_1",
                "strokes": [strokes[1]],
            }
            assert _receive_until_type(edu_ws, "HIGHLIGHT_REMOVE") == self_removed

            # The educator removes the remaining stroke.
            edu_ws.send_json(
                {
                    "type": "HIGHLIGHT_REMOVE",
                    "roomId": room_code,
                    "senderId": _edu_id,
                    "payload": {"userId": stu_id, "strokeId": "hl_rm_2"},
                }
            )
            removed = _receive_until_type(stu_ws, "HIGHLIGHT_REMOVE")
            assert removed["payload"] == {
                "userId": stu_id,
                "userName": "Meera Rao",
                "strokeId": "hl_rm_2",
                "strokes": [],
            }
            assert _receive_until_type(edu_ws, "HIGHLIGHT_REMOVE") == removed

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
            assert stu_id not in snapshot["payload"]["highlights"]

            # Re-add one stroke to verify a host can remove the final stroke.
            stu_ws.send_json(
                {
                    "type": "HIGHLIGHT_UPDATE",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {"strokes": [strokes[1]]},
                }
            )
            readded = _receive_until_type(edu_ws, "HIGHLIGHT_UPDATE")
            assert readded["payload"]["strokes"] == [strokes[1]]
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


def _highlight_room(client: TestClient, prefix: str) -> tuple[str, str, str, str, str]:
    edu_id, edu_token = _register_user(
        client, name="Dr. S3", email=f"{prefix}_edu@mathclass.edu", role="EDUCATOR"
    )
    stu_id, stu_token = _register_user(
        client, name="S3 Student", email=f"{prefix}_stu@mathclass.edu", role="STUDENT"
    )
    room = client.post(
        "/rooms",
        json={"name": f"S3 {prefix}", "subject": "Algebra"},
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
    # This fixture exercises an expressly granted teaching tool, not admission.
    assert client.patch(
        f"/rooms/{room_code}/members/{stu_id}/permissions", json={"can_highlight": True},
        headers={"Authorization": f"Bearer {edu_token}"},
    ).status_code == 200
    return edu_id, edu_token, stu_id, stu_token, room_code


def test_highlight_payload_validation_rejects_atomically(client: TestClient) -> None:
    edu_id, edu_token, stu_id, stu_token, room_code = _highlight_room(client, "hl_val")

    with room_socket(client, room_code, edu_token) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        _receive_until_type(edu_ws, "USER_PRESENCE")
        with room_socket(client, room_code, stu_token) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            _receive_until_type(stu_ws, "USER_PRESENCE")

            # Duplicate ids: the whole mutation must be rejected, not trimmed.
            stu_ws.send_json(
                {
                    "type": "HIGHLIGHT_UPDATE",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {
                        "strokes": [
                            {"id": "dup", "color": "#f59e0b", "width": 14,
                             "points": [{"x": 1, "y": 2}]},
                            {"id": "dup", "color": "#f59e0b", "width": 14,
                             "points": [{"x": 3, "y": 4}]},
                        ]
                    },
                }
            )
            err = _receive_until_type(stu_ws, "ERROR")
            assert err["payload"]["code"] == "INVALID_PAYLOAD"

            # Unknown graph identity is refused.
            stu_ws.send_json(
                {
                    "type": "HIGHLIGHT_STROKE_ADD",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {
                        "stroke": {"id": "ghost", "color": "#f59e0b", "width": 14,
                                   "points": [{"x": 1, "y": 2}], "graphId": "does_not_exist"}
                    },
                }
            )
            err = _receive_until_type(stu_ws, "ERROR")
            assert err["payload"]["code"] == "INVALID_PAYLOAD"

            # Out-of-range coordinates and bad colour are refused.
            stu_ws.send_json(
                {
                    "type": "HIGHLIGHT_STROKE_ADD",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {
                        "stroke": {"id": "bad", "color": "red", "width": 14,
                                   "points": [{"x": 1e9, "y": 2}]}
                    },
                }
            )
            err = _receive_until_type(stu_ws, "ERROR")
            assert err["payload"]["code"] == "INVALID_PAYLOAD"

            # A participant cannot address another participant's layer.
            stu_ws.send_json(
                {
                    "type": "HIGHLIGHT_REMOVE",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {"userId": edu_id, "strokeId": "any"},
                }
            )
            err = _receive_until_type(stu_ws, "ERROR")
            assert err["payload"]["code"] == "FORBIDDEN_ACTION"

            # The rejected mutations left the room layer untouched.
            edu_ws.send_json(
                {"type": "BOARD_REQUEST", "roomId": room_code, "senderId": edu_id, "payload": {}}
            )
            snap = _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
            assert stu_id not in snap["payload"]["highlights"]


def test_highlight_stroke_add_is_operation_based(
    client: TestClient, monkeypatch: MonkeyPatch
) -> None:
    _edu_id, edu_token, stu_id, stu_token, room_code = _highlight_room(client, "hl_op")

    first = {
        "id": "op_1",
        "color": "#10b981",
        "width": 14,
        "points": [{"x": 5, "y": 6}, {"x": 70, "y": 80}],
        "createdAt": 1_700_000_000_000,
    }
    second = {
        "id": "op_2",
        "color": "#10b981",
        "width": 14,
        "points": [{"x": 90, "y": 91}, {"x": 150, "y": 160}],
    }

    with room_socket(client, room_code, edu_token) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        _receive_until_type(edu_ws, "USER_PRESENCE")
        with room_socket(client, room_code, stu_token) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            _receive_until_type(stu_ws, "USER_PRESENCE")

            for stroke in (first, second):
                stu_ws.send_json(
                    {
                        "type": "HIGHLIGHT_STROKE_ADD",
                        "roomId": room_code,
                        "senderId": stu_id,
                        "payload": {"stroke": stroke},
                    }
                )
                added = _receive_until_type(edu_ws, "HIGHLIGHT_STROKE_ADD")
                assert added["payload"]["userId"] == stu_id
                assert added["payload"]["stroke"]["id"] == stroke["id"]

            # Rapid consecutive strokes all survive; none replaced the earlier one.
            edu_ws.send_json(
                {"type": "BOARD_REQUEST", "roomId": room_code, "senderId": _edu_id, "payload": {}}
            )
            snap = _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
            ids = [s["id"] for s in snap["payload"]["highlights"][stu_id]["strokes"]]
            assert ids == ["op_1", "op_2"]
            assert snap["payload"]["highlights"][stu_id]["strokes"][0]["createdAt"] == first["createdAt"]

            # An add or replacement must also honor the aggregate point budget.
            for budget in ("MAX_TOTAL_POINTS_PER_USER", "MAX_ROOM_POINTS"):
                with monkeypatch.context() as patch:
                    patch.setattr(highlight_validation, budget, 4)
                    for stroke in (
                        {**second, "id": "op_3"},
                        {**second, "points": [*second["points"], {"x": 5, "y": 6}]},
                    ):
                        stu_ws.send_json(
                            {"type": "HIGHLIGHT_STROKE_ADD", "roomId": room_code,
                             "senderId": stu_id, "payload": {"stroke": stroke}}
                        )
                        error = _receive_until_type(stu_ws, "ERROR")
                        assert error["payload"]["code"] == "ROOM_STATE_LIMIT_EXCEEDED"

            edu_ws.send_json(
                {"type": "BOARD_REQUEST", "roomId": room_code, "senderId": _edu_id, "payload": {}}
            )
            unchanged = _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
            assert unchanged["payload"]["highlights"][stu_id]["strokes"] == [first, second]


def test_laser_points_are_relayed_validated_and_rate_limited(
    client: TestClient, monkeypatch: MonkeyPatch
) -> None:
    edu_id, edu_token, stu_id, stu_token, room_code = _highlight_room(client, "laser")
    allow_batch = room_manager.allow_laser_batch

    # Keep the real batch limit, with a window long enough for slower CI workers.
    def allow_in_test_window(room_id: str, user_id: str) -> bool:
        return allow_batch(room_id, user_id, window_seconds=60)

    monkeypatch.setattr(room_manager, "allow_laser_batch", allow_in_test_window)

    with room_socket(client, room_code, edu_token) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        _receive_until_type(edu_ws, "USER_PRESENCE")
        with room_socket(client, room_code, stu_token) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            _receive_until_type(stu_ws, "USER_PRESENCE")

            # Author is server-derived: the socket identity wins even if the
            # frame's senderId tries to name someone else.
            stu_ws.send_json(
                {
                    "type": "LASER_POINTS",
                    "roomId": room_code,
                    "senderId": edu_id,
                    "payload": {
                        "space": "board",
                        "gestureId": "gesture_1",
                        "points": [[10, 20], [30, 40]],
                        "ended": False,
                    },
                }
            )
            relayed = _receive_until_type(edu_ws, "LASER_POINTS")
            assert relayed["senderId"] == stu_id
            assert relayed["payload"]["gestureId"] == "gesture_1"
            assert relayed["payload"]["points"] == [[10.0, 20.0], [30.0, 40.0]]
            assert relayed["payload"]["ended"] is False

            # Identity fields are not accepted from the client at all.
            stu_ws.send_json(
                {
                    "type": "LASER_POINTS",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {
                        "gestureId": "g_spoof",
                        "points": [[1, 2]],
                        "userId": edu_id,
                    },
                }
            )
            err = _receive_until_type(stu_ws, "ERROR")
            assert err["payload"]["code"] == "INVALID_PAYLOAD"

            # Batch bounds: more than 64 points is refused.
            stu_ws.send_json(
                {
                    "type": "LASER_POINTS",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {
                        "gestureId": "g_big",
                        "points": [[i, i] for i in range(65)],
                    },
                }
            )
            err = _receive_until_type(stu_ws, "ERROR")
            assert err["payload"]["code"] == "INVALID_PAYLOAD"

            # Rate limit: flooding batches yields RATE_LIMITED, never storage.
            # Three batches have been counted, including the two invalid ones.
            # Send exactly 37 accepted batches followed by one rejected batch so
            # no unread rate-limit errors can mask the permission response.
            for index in range(38):
                stu_ws.send_json(
                    {
                        "type": "LASER_POINTS",
                        "roomId": room_code,
                        "senderId": stu_id,
                        "payload": {
                            "gestureId": f"flood_{index}",
                            "points": [[index, index]],
                            "ended": True,
                        },
                    }
                )
            limited = _receive_until_type(stu_ws, "ERROR")
            assert limited["payload"]["code"] == "RATE_LIMITED"

            # Revoking highlight permission stops further transmission.
            assert (
                client.patch(
                    f"/rooms/{room_code}/members/{stu_id}/permissions",
                    json={"can_highlight": False},
                    headers={"Authorization": f"Bearer {edu_token}"},
                ).status_code
                == 200
            )
            stu_ws.send_json(
                {
                    "type": "LASER_POINTS",
                    "roomId": room_code,
                    "senderId": stu_id,
                    "payload": {"gestureId": "after_revoke", "points": [[1, 1]]},
                }
            )
            revoked = _receive_until_type(stu_ws, "ERROR")
            assert revoked["payload"]["code"] == "FORBIDDEN_HIGHLIGHT"


def test_graph_local_laser_and_session_highlight_spaces(client: TestClient) -> None:
    edu_id, edu_token, stu_id, stu_token, room_code = _highlight_room(client, "hl_spaces")
    graph = graph_spec()
    scene = scene_spec()
    with room_socket(client, room_code, edu_token) as host:
        _receive_until_type(host, "BOARD_SNAPSHOT")
        with room_socket(client, room_code, stu_token) as student:
            _receive_until_type(student, "BOARD_SNAPSHOT")
            for spec in (graph, scene):
                host.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
                assert _receive_until_type(student, "GRAPH_CREATED")["payload"]["graph"]["id"] == spec["id"]
            for index, (space, graph_id, points) in enumerate((
                ("graph-data", graph["id"], [[-4, 2], [5, -2]]),
                ("scene-view", scene["id"], [[0.1, 0.2], [0.8, 0.6]]),
            )):
                payload = {"space": space, "graphId": graph_id, "gestureId": f"valid_{index}", "points": points}
                student.send_json({"type": "LASER_POINTS", "payload": payload})
                received = _receive_until_type(host, "LASER_POINTS")
                assert received["senderId"] == stu_id
                assert received["payload"] == {**payload, "ended": False}
            for payload in (
                {"space": "graph-data", "graphId": scene["id"], "points": [[1, 2]]},
                {"space": "scene-view", "graphId": graph["id"], "points": [[0.1, 0.2]]},
                {"space": "scene-view", "graphId": scene["id"], "points": [[1.1, 0.2]]},
                {"space": "board", "graphId": graph["id"], "points": [[1, 2]]},
            ):
                student.send_json({"type": "LASER_POINTS", "payload": {**payload, "gestureId": "bad"}})
                assert _receive_until_type(student, "ERROR")["payload"]["code"] == "INVALID_PAYLOAD"

            stroke = {"id": "view_hl", "graphId": scene["id"], "color": "#f59e0b", "width": 14,
                      "viewKey": "perspective" + ",1.0000" * 11, "points": [{"x": 0.1, "y": 0.2}]}
            student.send_json({"type": "HIGHLIGHT_STROKE_ADD", "payload": {"stroke": stroke}})
            assert _receive_until_type(host, "HIGHLIGHT_STROKE_ADD")["payload"]["stroke"] == stroke
            student.send_json({"type": "HIGHLIGHT_STROKE_ADD", "payload": {"stroke": {**stroke, "graphId": graph["id"]}}})
            assert _receive_until_type(student, "ERROR")["payload"]["code"] == "INVALID_PAYLOAD"
            host.send_json({"type": "BOARD_REQUEST", "payload": {}})
            snapshot = _receive_until_type(host, "BOARD_SNAPSHOT")["payload"]
            assert snapshot["highlights"][stu_id]["strokes"] == [stroke]
            student.send_json({"type": "HIGHLIGHT_REMOVE", "payload": {"userId": stu_id, "strokeId": "view_hl"}})
            assert _receive_until_type(host, "HIGHLIGHT_REMOVE")["payload"]["strokes"] == []


def test_board_highlight_crossing_2d_and_3d_plot_placements_reaches_peer(client: TestClient) -> None:
    _, edu_token, stu_id, stu_token, room_code = _highlight_room(client, "hl_plot_projection")
    graph = graph_spec()
    scene = scene_spec()
    with room_socket(client, room_code, edu_token) as host:
        _receive_until_type(host, "BOARD_SNAPSHOT")
        with room_socket(client, room_code, stu_token) as student:
            _receive_until_type(student, "BOARD_SNAPSHOT")
            for card in (graph, scene):
                host.send_json({"type": "GRAPH_CREATED", "payload": {"graph": card}})
                assert _receive_until_type(student, "GRAPH_CREATED")["payload"]["graph"]["id"] == card["id"]
            placements = [{"graphId": card["id"], "placement": [
                card["placement"][key] for key in ("x", "y", "width", "height", "zIndex")
            ]} for card in (graph, scene)]
            stroke = {"id": "crossing_highlight", "color": "#facc15", "width": 14,
                      "aboveGraphs": placements, "points": [{"x": 45, "y": 180}, {"x": 450, "y": 210}]}
            student.send_json({"type": "HIGHLIGHT_STROKE_ADD", "payload": {"stroke": stroke}})
            receipt = _receive_until_type(host, "HIGHLIGHT_STROKE_ADD")
            assert receipt["senderId"] == stu_id
            assert receipt["payload"]["stroke"] == stroke
            host.send_json({"type": "BOARD_REQUEST", "payload": {}})
            snapshot = _receive_until_type(host, "BOARD_SNAPSHOT")["payload"]
            assert snapshot["highlights"][stu_id]["strokes"] == [stroke]
            assert not snapshot.get("graphAnnotations")
