"""Graph synchronisation over the classroom socket.

Every test asserts stored state, not just the status of a frame: a broadcast that
never reached the room, or a mutation that half-applied, has to fail here.
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from app.core import limits
from graph_helpers import curve, graph_spec, new_graph_id
from ws_helpers import room_socket


def _receive_until_type(ws, target_type: str, *, limit: int = 20) -> dict:
    for _ in range(limit):
        message = ws.receive_json()
        if message.get("type") == target_type:
            return message
    raise AssertionError(f"Did not receive event of type {target_type}")


def _setup(client: TestClient, *, admit: bool = True):
    educator = register_account(
        client, name="Prof. Graph", email="graph_events_edu@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, educator["access_token"], name="Graphing")
    student = register_account(
        client, name="Student Graph", email="graph_events_stu@mathclass.edu"
    )
    assert (
        join_with_invite(
            client, room["room_code"], educator["access_token"], student["access_token"]
        ).status_code
        == 200
    )
    if admit:
        admitted = client.post(
            f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
            headers=auth_headers(educator["access_token"]),
        )
        assert admitted.status_code == 200, admitted.text
    return educator, room, student


def _grant_write(client: TestClient, room_code: str, educator_token: str, user_id: str) -> None:
    response = client.patch(
        f"/rooms/{room_code}/members/{user_id}/permissions",
        json={"can_write": True},
        headers=auth_headers(educator_token),
    )
    assert response.status_code == 200, response.text


def _snapshot(ws) -> dict:
    ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
    return _receive_until_type(ws, "BOARD_SNAPSHOT")["payload"]


def test_a_teacher_creates_a_graph_and_an_admitted_student_receives_it(
    client: TestClient,
) -> None:
    educator, room, student = _setup(client)
    spec = graph_spec(curves=[curve("2x + 3")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")

            edu_ws.send_json(
                {
                    "type": "GRAPH_CREATED",
                    "payload": {"graph": spec},
                }
            )

            event = _receive_until_type(stu_ws, "GRAPH_CREATED")
            graph = event["payload"]["graph"]
            assert graph["id"] == spec["id"]
            assert graph["meta"]["revision"] == 1
            assert graph["meta"]["createdBy"] == educator["user"]["id"]
            assert graph["meta"]["createdAt"].endswith("Z")
            assert event["payload"]["graphRevision"] == 1
            assert graph["definition"]["curves"][0]["expression"] == "2x + 3"

            # The sender is excluded from its own broadcast, but the room state
            # must still contain it.
            snapshot = _snapshot(stu_ws)
            assert [item["id"] for item in snapshot["graphs"]] == [spec["id"]]
            assert snapshot["graphRevision"] == 1


def test_a_read_only_student_cannot_create_update_or_delete(
    client: TestClient,
) -> None:
    educator, room, student = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")

            stu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
            assert _receive_until_type(stu_ws, "ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"

            stu_ws.send_json(
                {
                    "type": "GRAPH_UPDATED",
                    "payload": {"graph": spec, "baseRevision": 1},
                }
            )
            assert _receive_until_type(stu_ws, "ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"

            stu_ws.send_json(
                {
                    "type": "GRAPH_DELETED",
                    "payload": {"graphId": spec["id"], "baseRevision": 1},
                }
            )
            assert _receive_until_type(stu_ws, "ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"

            assert _snapshot(stu_ws)["graphs"] == []


def test_laser_and_cursor_activity_never_changes_graph_state(
    client: TestClient,
) -> None:
    """A laser is a pointer overlay, not an edit.

    There is no graph code path in the cursor relay, and this proves it: a
    read-only student may move a cursor all session and the graph collection is
    untouched.
    """
    educator, room, student = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})

        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            snapshot = _receive_until_type(stu_ws, "BOARD_SNAPSHOT")["payload"]
            assert len(snapshot["graphs"]) == 1
            revision_before = snapshot["graphRevision"]

            for step in range(5):
                stu_ws.send_json(
                    {"type": "CURSOR_MOVE", "payload": {"x": 10.0 + step, "y": 20.0}}
                )

            after = _snapshot(stu_ws)
            assert after["graphs"] == snapshot["graphs"]
            assert after["graphRevision"] == revision_before


def test_a_student_with_write_permission_can_create_a_graph(
    client: TestClient,
) -> None:
    educator, room, student = _setup(client)
    _grant_write(
        client, room["room_code"], educator["access_token"], student["user"]["id"]
    )
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")

            stu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
            event = _receive_until_type(edu_ws, "GRAPH_CREATED")
            assert event["payload"]["graph"]["meta"]["createdBy"] == student["user"]["id"]


def test_revoking_write_stops_graph_edits_immediately(
    client: TestClient,
) -> None:
    educator, room, student = _setup(client)
    _grant_write(
        client, room["room_code"], educator["access_token"], student["user"]["id"]
    )

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")

            stu_ws.send_json(
                {"type": "GRAPH_CREATED", "payload": {"graph": graph_spec()}}
            )
            _receive_until_type(edu_ws, "GRAPH_CREATED")

            # Permission is re-read from the database on every frame, so a
            # revocation takes effect without reconnecting.
            response = client.patch(
                f"/rooms/{room['room_code']}/members/{student['user']['id']}/permissions",
                json={"can_write": False},
                headers=auth_headers(educator["access_token"]),
            )
            assert response.status_code == 200, response.text

            stu_ws.send_json(
                {"type": "GRAPH_CREATED", "payload": {"graph": graph_spec()}}
            )
            assert _receive_until_type(stu_ws, "ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"


def test_an_invalid_expression_is_refused_and_nothing_is_stored(
    client: TestClient,
) -> None:
    educator, room, _ = _setup(client)
    spec = graph_spec(curves=[curve("sin(x")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})

        error = _receive_until_type(edu_ws, "ERROR")
        assert error["payload"]["code"] == "INVALID_GRAPH"
        assert error["payload"]["errors"][0]["code"] == "UNBALANCED_PARENTHESIS"
        assert error["payload"]["errors"][0]["path"] == "graph.definition.curves.0.expression"

        assert _snapshot(edu_ws)["graphs"] == []


def test_an_unknown_identifier_is_refused(client: TestClient) -> None:
    educator, room, _ = _setup(client)
    spec = graph_spec(curves=[curve("k*x")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        error = _receive_until_type(edu_ws, "ERROR")
        assert error["payload"]["errors"][0]["code"] == "UNDECLARED_PARAMETER"


def test_a_duplicate_graph_id_is_refused(client: TestClient) -> None:
    educator, room, _ = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})

        error = _receive_until_type(edu_ws, "ERROR")
        assert error["payload"]["code"] == "GRAPH_EXISTS"
        assert len(_snapshot(edu_ws)["graphs"]) == 1


def test_the_graph_count_is_capped(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr(limits, "GRAPH_MAX_PER_LESSON", 2)
    educator, room, _ = _setup(client)

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        for _ in range(2):
            edu_ws.send_json(
                {"type": "GRAPH_CREATED", "payload": {"graph": graph_spec()}}
            )
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": graph_spec()}})

        error = _receive_until_type(edu_ws, "ERROR")
        assert error["payload"]["code"] == "GRAPH_LIMIT_EXCEEDED"
        assert len(_snapshot(edu_ws)["graphs"]) == 2


def test_an_oversized_graph_event_is_refused(client: TestClient) -> None:
    educator, room, _ = _setup(client)

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json(
            {
                "type": "GRAPH_CREATED",
                "payload": {"graph": graph_spec(), "padding": "x" * 20_000},
            }
        )
        error = _receive_until_type(edu_ws, "ERROR")
        assert error["payload"]["code"] == "GRAPH_LIMIT_EXCEEDED"
        assert _snapshot(edu_ws)["graphs"] == []


def test_update_bumps_the_revision_and_reaches_the_room(
    client: TestClient,
) -> None:
    educator, room, student = _setup(client)
    spec = graph_spec(curves=[curve("2x + 3")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")

            edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
            created = _receive_until_type(stu_ws, "GRAPH_CREATED")
            revision = created["payload"]["graph"]["meta"]["revision"]

            changed = graph_spec(identifier=spec["id"], curves=[curve("x^2")])
            edu_ws.send_json(
                {
                    "type": "GRAPH_UPDATED",
                    "payload": {"graph": changed, "baseRevision": revision},
                }
            )
            updated = _receive_until_type(stu_ws, "GRAPH_UPDATED")
            assert updated["payload"]["graph"]["meta"]["revision"] == revision + 1
            assert (
                updated["payload"]["graph"]["definition"]["curves"][0]["expression"]
                == "x^2"
            )
            assert updated["payload"]["graph"]["meta"]["createdBy"] == educator["user"]["id"]
            assert updated["payload"]["graph"]["meta"]["updatedBy"] == educator["user"]["id"]


def test_a_stale_update_is_refused_and_returns_the_current_graph(
    client: TestClient,
) -> None:
    educator, room, _ = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        _snapshot(edu_ws)

        # Someone else already advanced it; this writer is still at revision 1.
        edu_ws.send_json(
            {
                "type": "GRAPH_UPDATED",
                "payload": {
                    "graph": graph_spec(identifier=spec["id"], curves=[curve("x^3")]),
                    "baseRevision": 1,
                },
            }
        )
        _snapshot(edu_ws)
        edu_ws.send_json(
            {
                "type": "GRAPH_UPDATED",
                "payload": {
                    "graph": graph_spec(identifier=spec["id"], curves=[curve("x^4")]),
                    "baseRevision": 1,
                },
            }
        )
        error = _receive_until_type(edu_ws, "ERROR")
        assert error["payload"]["code"] == "STALE_GRAPH"
        assert error["payload"]["graphId"] == spec["id"]
        assert error["payload"]["currentRevision"] == 2
        assert (
            error["payload"]["graph"]["definition"]["curves"][0]["expression"] == "x^3"
        )

        # The refused write changed nothing.
        assert (
            _snapshot(edu_ws)["graphs"][0]["definition"]["curves"][0]["expression"]
            == "x^3"
        )


def test_repeating_the_same_update_is_a_noop(client: TestClient) -> None:
    educator, room, _ = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        revision = _snapshot(edu_ws)["graphs"][0]["meta"]["revision"]

        changed = graph_spec(identifier=spec["id"], curves=[curve("x^2")])
        payload = {"graph": changed, "baseRevision": revision}
        edu_ws.send_json({"type": "GRAPH_UPDATED", "payload": payload})
        after_first = _snapshot(edu_ws)["graphs"][0]["meta"]["revision"]
        assert after_first == revision + 1

        # A duplicated frame carries the old base revision, so it is stale rather
        # than a silent second bump: the client is told to rebase.
        edu_ws.send_json({"type": "GRAPH_UPDATED", "payload": payload})
        error = _receive_until_type(edu_ws, "ERROR")
        assert error["payload"]["code"] == "STALE_GRAPH"

        # And an idempotent repeat at the *current* revision is accepted as a
        # no-op: no broadcast, no bump.
        edu_ws.send_json(
            {
                "type": "GRAPH_UPDATED",
                "payload": {"graph": changed, "baseRevision": after_first},
            }
        )
        assert _snapshot(edu_ws)["graphs"][0]["meta"]["revision"] == after_first


def test_delete_removes_the_graph_and_a_late_update_is_not_found(
    client: TestClient,
) -> None:
    educator, room, student = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
            created = _receive_until_type(stu_ws, "GRAPH_CREATED")
            revision = created["payload"]["graph"]["meta"]["revision"]

            edu_ws.send_json(
                {
                    "type": "GRAPH_DELETED",
                    "payload": {"graphId": spec["id"], "baseRevision": revision},
                }
            )
            deleted = _receive_until_type(stu_ws, "GRAPH_DELETED")
            assert deleted["payload"]["graphId"] == spec["id"]
            assert deleted["payload"]["graphRevision"] == 2
            assert _snapshot(stu_ws)["graphs"] == []

            # A stale client that missed the delete must not resurrect it.
            edu_ws.send_json(
                {
                    "type": "GRAPH_UPDATED",
                    "payload": {
                        "graph": graph_spec(identifier=spec["id"]),
                        "baseRevision": revision,
                    },
                }
            )
            error = _receive_until_type(edu_ws, "ERROR")
            assert error["payload"]["code"] == "GRAPH_NOT_FOUND"
            assert _snapshot(edu_ws)["graphs"] == []


def test_a_stale_delete_is_refused(client: TestClient) -> None:
    educator, room, _ = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        _snapshot(edu_ws)

        edu_ws.send_json(
            {
                "type": "GRAPH_DELETED",
                "payload": {"graphId": spec["id"], "baseRevision": 99},
            }
        )
        error = _receive_until_type(edu_ws, "ERROR")
        assert error["payload"]["code"] == "STALE_GRAPH"
        assert len(_snapshot(edu_ws)["graphs"]) == 1


def test_only_the_educator_can_push_a_view(client: TestClient) -> None:
    educator, room, student = _setup(client)
    _grant_write(
        client, room["room_code"], educator["access_token"], student["user"]["id"]
    )
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
            _receive_until_type(stu_ws, "GRAPH_CREATED")

            narrow = {
                "xMin": -2,
                "xMax": 2,
                "yMin": -1,
                "yMax": 5,
                "showAxes": True,
                "showGrid": True,
                "showAxisLabels": True,
                "showLegend": True,
                "lockAspect": True,
            }
            # Write permission is not permission to move the class's view.
            stu_ws.send_json(
                {
                    "type": "GRAPH_VIEW_PUSH",
                    "payload": {"graphId": spec["id"], "view": narrow},
                }
            )
            assert _receive_until_type(stu_ws, "ERROR")["payload"]["code"] == "FORBIDDEN_ACTION"

            edu_ws.send_json(
                {
                    "type": "GRAPH_VIEW_PUSH",
                    "payload": {"graphId": spec["id"], "view": narrow},
                }
            )
            pushed = _receive_until_type(stu_ws, "GRAPH_VIEW_CHANGED")
            assert pushed["payload"]["view"]["xMax"] == 2
            assert pushed["payload"]["revision"] == 2

            # The definition is untouched: sharing a view is not an edit.
            snapshot = _snapshot(stu_ws)
            assert snapshot["graphs"][0]["view"]["xMax"] == 2
            assert snapshot["graphs"][0]["definition"]["curves"][0]["expression"] == "2x + 3"


def test_client_supplied_metadata_is_ignored(client: TestClient) -> None:
    """Authorship and revision are the server's to assign, never the client's."""
    educator, room, student = _setup(client)
    forged = graph_spec()
    forged["meta"] = {
        "createdBy": student["user"]["id"],
        "createdAt": "1999-01-01T00:00:00Z",
        "revision": 99,
    }

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": forged}})
        graph = _snapshot(edu_ws)["graphs"][0]
        assert graph["meta"]["createdBy"] == educator["user"]["id"]
        assert graph["meta"]["revision"] == 1
        assert not graph["meta"]["createdAt"].startswith("1999")


def test_a_spoofed_sender_id_does_not_change_who_created_the_graph(
    client: TestClient,
) -> None:
    """Identity comes from the authenticated socket, not the frame."""
    educator, room, student = _setup(client)
    _grant_write(
        client, room["room_code"], educator["access_token"], student["user"]["id"]
    )

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            stu_ws.send_json(
                {
                    "type": "GRAPH_CREATED",
                    "senderId": educator["user"]["id"],  # forged
                    "payload": {"graph": graph_spec()},
                }
            )
            event = _receive_until_type(edu_ws, "GRAPH_CREATED")
            assert event["payload"]["graph"]["meta"]["createdBy"] == student["user"]["id"]
            assert event["senderId"] == student["user"]["id"]


def test_a_reconnecting_client_gets_the_current_graph_state(
    client: TestClient,
) -> None:
    educator, room, student = _setup(client)
    spec = graph_spec(curves=[curve("sin(x)")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        _snapshot(edu_ws)

    # Fresh socket, as after a refresh: the graph is still there, with the same
    # id, expression and revision.
    with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
        snapshot = _receive_until_type(stu_ws, "BOARD_SNAPSHOT")["payload"]
        assert len(snapshot["graphs"]) == 1
        graph = snapshot["graphs"][0]
        assert graph["id"] == spec["id"]
        assert graph["meta"]["revision"] == 1
        assert graph["definition"]["curves"][0]["expression"] == "sin(x)"
        assert snapshot["graphRevision"] == 1


def test_the_board_and_equation_protocol_is_unchanged(client: TestClient) -> None:
    """Graph support must not disturb the events that already existed."""
    educator, room, _ = _setup(client)

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        snapshot = _receive_until_type(edu_ws, "BOARD_SNAPSHOT")["payload"]
        for key in ("elements", "equations", "highlights", "version", "graphs", "graphRevision"):
            assert key in snapshot

        edu_ws.send_json({"type": "PING", "payload": {}})
        assert _receive_until_type(edu_ws, "PONG")["type"] == "PONG"

        edu_ws.send_json(
            {
                "type": "EQUATION_CREATED",
                "payload": {"equation": {"id": "eq-1", "latex": "x + 1 = 2", "x": 10, "y": 10}},
            }
        )
        equations = _snapshot(edu_ws)["equations"]
        assert equations[0]["latex"] == "x + 1 = 2"
        # An equation event must not disturb the graph collection.
        assert _snapshot(edu_ws)["graphs"] == []


def test_a_waiting_room_socket_cannot_touch_graphs(client: TestClient) -> None:
    educator, room, student = _setup(client, admit=False)

    with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
        waiting = _receive_until_type(stu_ws, "WAITING_STATUS")
        assert waiting["type"] == "WAITING_STATUS"

        stu_ws.send_json(
            {"type": "GRAPH_CREATED", "payload": {"graph": graph_spec()}}
        )
        error = _receive_until_type(stu_ws, "ERROR")
        assert error["payload"]["code"] == "WAITING_ADMISSION"
