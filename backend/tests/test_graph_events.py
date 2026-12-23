"""Graph synchronisation over the classroom socket.

Every test asserts stored state, not just the status of a frame: a broadcast that
never reached the room, or a mutation that half-applied, has to fail here.
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from app.core import limits
from graph_helpers import curve, graph_spec, new_graph_id
from ws_helpers import room_socket, receive_until_type as _receive_until_type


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
                    "operationId": "stale-construction-edit",
                },
            }
        )
        error = _receive_until_type(edu_ws, "ERROR")
        assert error["payload"]["code"] == "STALE_GRAPH"
        assert error["payload"]["operationId"] == "stale-construction-edit"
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

            # A trailing timer may send the same settled pose twice. Acknowledge
            # without inventing a revision that would stale a graph editor.
            edu_ws.send_json({"type": "GRAPH_VIEW_PUSH", "payload": {
                "graphId": spec["id"], "view": narrow, "receipt": True,
            }})
            ack = _receive_until_type(edu_ws, "GRAPH_VIEW_CHANGED")["payload"]
            assert ack["revision"] == pushed["payload"]["revision"]
            assert ack["graphRevision"] == pushed["payload"]["graphRevision"]

            next_view = {**narrow, "xMin": -3}
            edu_ws.send_json({"type": "GRAPH_VIEW_PUSH", "payload": {
                "graphId": spec["id"], "view": next_view, "receipt": True,
            }})
            settled = _receive_until_type(edu_ws, "GRAPH_VIEW_CHANGED")["payload"]
            assert settled["revision"] == ack["revision"]
            assert settled["presentationRevision"] > ack["presentationRevision"]
            # A delayed teaching receipt must not make a concurrent content
            # edit appear stale. Even a writer's old view cannot reset the class.
            current = _snapshot(stu_ws)["graphs"][0]
            current["placement"]["x"] += 8
            current["presentationView"] = narrow
            edit = {"graph":current,"baseRevision":ack["revision"],"operationId":"edit-with-prior-teacher-viewport"}
            stu_ws.send_json({"type":"GRAPH_UPDATED","payload":edit})
            edited = _receive_until_type(edu_ws, "GRAPH_UPDATED")["payload"]["graph"]
            assert edited["presentationView"]["xMin"] == -3
            assert edited["meta"]["revision"] == ack["revision"] + 1
            assert _receive_until_type(stu_ws, "GRAPH_UPDATE_ACK")["payload"]["applied"] is True
            # Same edit ID, now carrying the newer presentation receipt.
            current["presentationView"] = next_view
            current["presentationRevision"] = settled["presentationRevision"]
            stu_ws.send_json({"type":"GRAPH_UPDATED","payload":edit})
            repeated = _receive_until_type(stu_ws, "GRAPH_UPDATE_ACK")["payload"]
            assert repeated["applied"] is False and repeated["revision"] == edited["meta"]["revision"]
            # A host autosave may already have captured a prior window while
            # the live room accepted the newer camera/viewport. Preserve both
            # the intended document and its authoritative teacher position.
            old_autosave = {**edited, "presentationView": narrow, "presentationRevision": ack["presentationRevision"]}
            saved = client.put(f"/rooms/{room['room_code']}/lesson", headers=auth_headers(educator["access_token"]), json={
                "schema_version":3, "elements":[], "equations":[], "graphs":[old_autosave], "notes":"", "base_revision":0,
            })
            assert saved.status_code == 200, saved.text
            durable = saved.json()["graphs"][0]
            assert durable["presentationRevision"] == settled["presentationRevision"]
            assert durable["presentationView"]["xMin"] == -3
            assert durable["placement"] == edited["placement"]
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


def test_a_deleted_graph_cannot_be_republished_under_the_same_id(
    client: TestClient,
) -> None:
    """M8.R4: the delete wins over a stale tab's copy.

    A tab that was disconnected while the room deleted a graph still holds the
    graph locally; a reconnect or a hydrate from a lesson saved before the
    deletion republishes it with GRAPH_CREATED. Without a tombstone the id is
    free again and the graph comes back — the resurrection race M8.U2 named.
    """
    educator, room, _ = _setup(client)
    spec = graph_spec(curves=[curve("x^2")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        _snapshot(edu_ws)
        edu_ws.send_json(
            {"type": "GRAPH_DELETED", "payload": {"graphId": spec["id"], "baseRevision": 1}}
        )
        _receive_until_type(edu_ws, "GRAPH_DELETED")
        assert _snapshot(edu_ws)["graphs"] == []

        # The stale copy: same id, same content, no restore flag.
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        error = _receive_until_type(edu_ws, "ERROR")
        assert error["payload"]["code"] == "GRAPH_WAS_DELETED"
        assert error["payload"]["graphId"] == spec["id"]
        # Refused, not stored: the room stays empty.
        assert _snapshot(edu_ws)["graphs"] == []


def test_graph_lifecycle_operation_ids_are_idempotent_and_reject_reuse(
    client: TestClient,
) -> None:
    educator, room, _student = _setup(client)
    spec = graph_spec(curves=[curve("x^2")])
    with room_socket(client, room["room_code"], educator["access_token"]) as ws:
        _receive_until_type(ws, "BOARD_SNAPSHOT")
        ws.send_json({"type": "GRAPH_CREATED", "payload": {
            "graph": spec, "operationId": "graph-create-1",
        }})
        created = _receive_until_type(ws, "GRAPH_CREATED")["payload"]
        assert created["acknowledged"] is True
        assert created.get("duplicate") is not True
        ws.send_json({"type": "GRAPH_CREATED", "payload": {
            "graph": spec, "operationId": "graph-create-1",
        }})
        replay = _receive_until_type(ws, "GRAPH_CREATED")["payload"]
        assert replay["duplicate"] is True
        assert replay["graphRevision"] == created["graphRevision"]
        ws.send_json({"type": "GRAPH_CREATED", "payload": {
            "graph": graph_spec(identifier=spec["id"], curves=[curve("x^3")]),
            "operationId": "graph-create-1",
        }})
        error = _receive_until_type(ws, "ERROR")["payload"]
        assert error["code"] == "OPERATION_REUSED"

        ws.send_json({"type": "GRAPH_DELETED", "payload": {
            "graphId": spec["id"], "baseRevision": 1, "operationId": "graph-delete-1",
        }})
        deleted = _receive_until_type(ws, "GRAPH_DELETED")["payload"]
        assert deleted["acknowledged"] is True
        ws.send_json({"type": "GRAPH_DELETED", "payload": {
            "graphId": spec["id"], "baseRevision": 1, "operationId": "graph-delete-1",
        }})
        repeat = _receive_until_type(ws, "GRAPH_DELETED")["payload"]
        assert repeat["duplicate"] is True
        assert repeat["graphRevision"] == deleted["graphRevision"]
        ws.send_json({"type": "GRAPH_DELETED", "payload": {
            "graphId": spec["id"], "baseRevision": 2, "operationId": "graph-delete-1",
        }})
        assert _receive_until_type(ws, "ERROR")["payload"]["code"] == "OPERATION_REUSED"


def test_only_the_deleter_or_host_may_restore_a_deleted_graph(
    client: TestClient,
) -> None:
    educator, room, student = _setup(client)
    _grant_write(client, room["room_code"], educator["access_token"], student["user"]["id"])
    spec = graph_spec()
    with room_socket(client, room["room_code"], educator["access_token"]) as host_ws:
        _receive_until_type(host_ws, "BOARD_SNAPSHOT")
        host_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        _snapshot(host_ws)
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            host_ws.send_json({"type": "GRAPH_DELETED", "payload": {
                "graphId": spec["id"], "baseRevision": 1,
            }})
            _receive_until_type(stu_ws, "GRAPH_DELETED")
            stu_ws.send_json({"type": "GRAPH_CREATED", "payload": {
                "graph": spec, "restore": True,
            }})
            refused = _receive_until_type(stu_ws, "ERROR")["payload"]
            assert refused["code"] == "GRAPH_WAS_DELETED"
            host_ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
            assert _receive_until_type(host_ws, "BOARD_SNAPSHOT")["payload"]["graphs"] == []
            host_ws.send_json({"type": "GRAPH_CREATED", "payload": {
                "graph": spec, "restore": True,
            }})
            restored = _snapshot(host_ws)
            assert [item["id"] for item in restored["graphs"]] == [spec["id"]]


def test_equation_operations_are_idempotent_and_restore_is_authorized(
    client: TestClient,
) -> None:
    educator, room, student = _setup(client)
    _grant_write(client, room["room_code"], educator["access_token"], student["user"]["id"])
    equation = {
        "id": "eq-q2",
        "type": "equation",
        "x": 100,
        "y": 100,
        "scale": 1,
        "rotation": 0,
        "latex": "x^2 + y^2 = 1",
    }
    with room_socket(client, room["room_code"], educator["access_token"]) as host_ws:
        _receive_until_type(host_ws, "BOARD_SNAPSHOT")
        host_ws.send_json({"type": "EQUATION_CREATED", "payload": {
            "equation": equation, "operationId": "eq-create-1",
        }})
        created = _receive_until_type(host_ws, "EQUATION_CREATED")["payload"]
        assert created["acknowledged"] is True
        host_ws.send_json({"type": "EQUATION_CREATED", "payload": {
            "equation": equation, "operationId": "eq-create-1",
        }})
        replay = _receive_until_type(host_ws, "EQUATION_CREATED")["payload"]
        assert replay["duplicate"] is True
        host_ws.send_json({"type": "EQUATION_CREATED", "payload": {
            "equation": {**equation, "latex": "y = x"}, "operationId": "eq-create-1",
        }})
        error = _receive_until_type(host_ws, "ERROR")["payload"]
        assert error["code"] == "OPERATION_REUSED"

        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            host_ws.send_json({"type": "OBJECT_DELETED", "payload": {
                "id": equation["id"], "operationId": "eq-delete-1",
            }})
            deleted = _receive_until_type(host_ws, "OBJECT_DELETED")["payload"]
            assert deleted["acknowledged"] is True
            host_ws.send_json({"type": "OBJECT_DELETED", "payload": {
                "id": equation["id"], "operationId": "eq-delete-1",
            }})
            assert _receive_until_type(host_ws, "OBJECT_DELETED")["payload"]["duplicate"] is True

            stu_ws.send_json({"type": "EQUATION_CREATED", "payload": {
                "equation": equation, "restore": True, "operationId": "eq-stale-restore",
            }})
            refused = _receive_until_type(stu_ws, "ERROR")["payload"]
            assert refused["code"] == "EQUATION_WAS_DELETED"
            host_ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
            assert _receive_until_type(host_ws, "BOARD_SNAPSHOT")["payload"]["equations"] == []
            host_ws.send_json({"type": "EQUATION_CREATED", "payload": {
                "equation": equation, "restore": True,
            }})
            snapshot = _snapshot(host_ws)
            assert [item["id"] for item in snapshot["equations"]] == [equation["id"]]


def test_an_undo_of_a_delete_restores_the_graph_under_its_own_id(
    client: TestClient,
) -> None:
    """The tombstone must not block the author's own undo.

    Undo of a delete replays a create for the same id, marked `restore`. That is
    a person asking for the object back, so the room lifts the tombstone and the
    graph returns with a fresh revision.
    """
    educator, room, _ = _setup(client)
    spec = graph_spec(curves=[curve("x^2")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        _snapshot(edu_ws)
        edu_ws.send_json(
            {"type": "GRAPH_DELETED", "payload": {"graphId": spec["id"], "baseRevision": 1}}
        )
        _receive_until_type(edu_ws, "GRAPH_DELETED")

        edu_ws.send_json(
            {"type": "GRAPH_CREATED", "payload": {"graph": spec, "restore": True}}
        )
        graphs = _snapshot(edu_ws)["graphs"]
        assert [graph["id"] for graph in graphs] == [spec["id"]]

        # The restore lifted the tombstone; a later ordinary create of the id is a
        # plain duplicate now, not a resurrection.
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        assert _receive_until_type(edu_ws, "ERROR")["payload"]["code"] == "GRAPH_EXISTS"


def test_a_deleted_equation_cannot_be_republished_under_the_same_id(
    client: TestClient,
) -> None:
    """The same resurrection rule for equations, which share the restore path."""
    educator, room, _ = _setup(client)
    equation = {"id": "eq-resurrect", "latex": "x + 1 = 2", "x": 10, "y": 10}

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "EQUATION_CREATED", "payload": {"equation": equation}})
        assert len(_snapshot(edu_ws)["equations"]) == 1

        edu_ws.send_json({"type": "OBJECT_DELETED", "payload": {"id": equation["id"]}})
        assert _snapshot(edu_ws)["equations"] == []

        edu_ws.send_json({"type": "EQUATION_CREATED", "payload": {"equation": equation}})
        error = _receive_until_type(edu_ws, "ERROR")
        assert error["payload"]["code"] == "EQUATION_WAS_DELETED"
        assert error["payload"]["equationId"] == equation["id"]
        assert _snapshot(edu_ws)["equations"] == []


def test_an_update_is_acknowledged_to_its_sender_with_the_stored_revision(
    client: TestClient,
) -> None:
    """M8.R4: the writer learns its write landed, without a room-wide echo.

    The sender is excluded from its own broadcast, so the revision it holds is a
    claim. The ack names the operation and the revision the room actually stored.
    """
    educator, room, _ = _setup(client)
    spec = graph_spec(curves=[curve("x^2")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        _snapshot(edu_ws)

        edu_ws.send_json(
            {
                "type": "GRAPH_UPDATED",
                "payload": {
                    "graph": graph_spec(identifier=spec["id"], curves=[curve("x^3")]),
                    "baseRevision": 1,
                    "operationId": "op-ack-1",
                },
            }
        )
        ack = _receive_until_type(edu_ws, "GRAPH_UPDATE_ACK")["payload"]
        assert ack["operationId"] == "op-ack-1"
        assert ack["graphId"] == spec["id"]
        assert ack["applied"] is True
        assert ack["revision"] == 2
        # The revision the ack names is the revision the room serves.
        assert _snapshot(edu_ws)["graphs"][0]["meta"]["revision"] == ack["revision"]


def test_a_duplicate_update_is_acknowledged_without_a_second_revision_bump(
    client: TestClient,
) -> None:
    """Duplicate frames must not fork the revision, and the sender still hears back."""
    educator, room, _ = _setup(client)
    spec = graph_spec(curves=[curve("x^2")])
    updated = graph_spec(identifier=spec["id"], curves=[curve("x^3")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        _snapshot(edu_ws)

        for operation_id, base in (("op-dup-1", 1), ("op-dup-2", 2)):
            edu_ws.send_json(
                {
                    "type": "GRAPH_UPDATED",
                    "payload": {
                        "graph": updated,
                        "baseRevision": base,
                        "operationId": operation_id,
                    },
                }
            )
            ack = _receive_until_type(edu_ws, "GRAPH_UPDATE_ACK")["payload"]
            assert ack["operationId"] == operation_id
        first_revision = ack["revision"]
        assert first_revision == 2
        assert ack["applied"] is False
        assert _snapshot(edu_ws)["graphs"][0]["meta"]["revision"] == first_revision

        # A retransmit at the *old* base is not a duplicate but a stale write: the
        # room already passed that revision, so it is refused with the current
        # graph and does not bump anything.
        edu_ws.send_json(
            {
                "type": "GRAPH_UPDATED",
                "payload": {
                    "graph": updated,
                    "baseRevision": 1,
                    "operationId": "op-dup-3",
                },
            }
        )
        stale = _receive_until_type(edu_ws, "ERROR")["payload"]
        assert stale["code"] == "STALE_GRAPH"
        assert stale["currentRevision"] == first_revision


def test_a_new_epoch_forgets_deletions_so_a_restart_can_recover(
    client: TestClient,
) -> None:
    """A cold restart is genuine state loss: the same id may be created again.

    The tombstone lives in the process, exactly like the room itself. When the
    server comes up empty it has no memory of the deletion, and a client
    recovering its lesson copy must be able to re-create the graph.
    """
    from app.websocket.manager import RoomConnectionManager

    manager = RoomConnectionManager()
    graph = graph_spec(curves=[curve("x^2")])
    manager.put_graph("room-epoch", graph, created=True)
    graph_id = manager.get_graphs("room-epoch")[0]["id"]
    manager.delete_graph("room-epoch", graph_id)
    assert manager.graph_was_deleted("room-epoch", graph_id) is True
    assert manager.equation_was_deleted("room-epoch", "eq-1") is False

    manager.clear_room("room-epoch")
    assert manager.graph_was_deleted("room-epoch", graph_id) is False


def test_a_retransmission_after_a_lost_ack_is_confirmed_not_refused(
    client: TestClient,
) -> None:
    """A lost acknowledgement, then the identical frame again.

    The retransmission still carries the original operation id and the original
    base revision, and by then the room has moved past that revision. It is the
    same mutation, so the room confirms it against what it now holds instead of
    judging it as a stale write from an out-of-date tab.
    """
    educator, room, _ = _setup(client)
    spec = graph_spec(curves=[curve("x^2")])
    changed = graph_spec(identifier=spec["id"], curves=[curve("x^3")])
    frame = {"graph": changed, "baseRevision": 1, "operationId": "op-retransmit-1"}

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        _snapshot(edu_ws)

        edu_ws.send_json({"type": "GRAPH_UPDATED", "payload": frame})
        first = _receive_until_type(edu_ws, "GRAPH_UPDATE_ACK")["payload"]
        assert first["applied"] is True
        assert first["revision"] == 2

        # The ack never arrived at the client, so it resends the same frame.
        edu_ws.send_json({"type": "GRAPH_UPDATED", "payload": frame})
        again = _receive_until_type(edu_ws, "GRAPH_UPDATE_ACK")["payload"]
        assert again["operationId"] == "op-retransmit-1"
        assert again["applied"] is False
        assert again["revision"] == 2

        stored = _snapshot(edu_ws)["graphs"][0]
        assert stored["meta"]["revision"] == 2
        assert stored["definition"]["curves"][0]["expression"] == "x^3"


def test_one_operation_id_cannot_apply_a_different_mutation(
    client: TestClient,
) -> None:
    """An operation id names one mutation, for its whole recorded lifetime."""
    educator, room, _ = _setup(client)
    spec = graph_spec(curves=[curve("x^2")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        _snapshot(edu_ws)

        first = graph_spec(identifier=spec["id"], curves=[curve("x^3")])
        edu_ws.send_json(
            {
                "type": "GRAPH_UPDATED",
                "payload": {"graph": first, "baseRevision": 1, "operationId": "op-shared-1"},
            }
        )
        assert _receive_until_type(edu_ws, "GRAPH_UPDATE_ACK")["payload"]["applied"] is True

        second = graph_spec(identifier=spec["id"], curves=[curve("x^4")])
        edu_ws.send_json(
            {
                "type": "GRAPH_UPDATED",
                "payload": {"graph": second, "baseRevision": 2, "operationId": "op-shared-1"},
            }
        )
        error = _receive_until_type(edu_ws, "ERROR")["payload"]
        assert error["code"] == "OPERATION_REUSED"
        assert error["graphId"] == spec["id"]

        stored = _snapshot(edu_ws)["graphs"][0]
        assert stored["meta"]["revision"] == 2
        assert stored["definition"]["curves"][0]["expression"] == "x^3"


def test_a_refused_graph_restore_leaves_the_tombstone_in_place(
    client: TestClient, monkeypatch
) -> None:
    """A restore that cannot be stored must not make the deleted id creatable.

    The tombstone is what stops a stale tab from resurrecting the graph. A
    restore refused by the room's own limits is not a restore, so the id stays
    protected and a plain re-create is still refused as a resurrection.
    """
    monkeypatch.setattr(limits, "GRAPH_MAX_PER_LESSON", 1)
    educator, room, _ = _setup(client)
    spec = graph_spec(curves=[curve("x^2")])
    filler = graph_spec(curves=[curve("x")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        _snapshot(edu_ws)
        edu_ws.send_json(
            {"type": "GRAPH_DELETED", "payload": {"graphId": spec["id"], "baseRevision": 1}}
        )
        _receive_until_type(edu_ws, "GRAPH_DELETED")

        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": filler}})
        _snapshot(edu_ws)

        edu_ws.send_json(
            {"type": "GRAPH_CREATED", "payload": {"graph": spec, "restore": True}}
        )
        assert (
            _receive_until_type(edu_ws, "ERROR")["payload"]["code"]
            == "GRAPH_LIMIT_EXCEEDED"
        )
        assert [graph["id"] for graph in _snapshot(edu_ws)["graphs"]] == [filler["id"]]

        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        assert (
            _receive_until_type(edu_ws, "ERROR")["payload"]["code"]
            == "GRAPH_WAS_DELETED"
        )


def test_a_refused_equation_restore_leaves_the_tombstone_in_place(
    client: TestClient,
) -> None:
    """The same rule for equations: invalid LaTeX cannot lift a tombstone."""
    educator, room, _ = _setup(client)
    equation = {"id": "eq-refused-restore", "latex": "x + 1 = 2", "x": 10, "y": 10}

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "EQUATION_CREATED", "payload": {"equation": equation}})
        assert len(_snapshot(edu_ws)["equations"]) == 1

        edu_ws.send_json({"type": "OBJECT_DELETED", "payload": {"id": equation["id"]}})
        assert _snapshot(edu_ws)["equations"] == []

        broken = {**equation, "latex": "\\input{bad}"}
        edu_ws.send_json(
            {"type": "EQUATION_CREATED", "payload": {"equation": broken, "restore": True}}
        )
        assert _receive_until_type(edu_ws, "ERROR")["payload"]["code"] == "INVALID_EQUATION"
        assert _snapshot(edu_ws)["equations"] == []

        edu_ws.send_json({"type": "EQUATION_CREATED", "payload": {"equation": equation}})
        assert (
            _receive_until_type(edu_ws, "ERROR")["payload"]["code"]
            == "EQUATION_WAS_DELETED"
        )


def test_concurrent_orientation_edits_keep_the_winning_curve(client: TestClient) -> None:
    educator, room, student = _setup(client)
    _grant_write(client, room['room_code'], educator['access_token'], student['user']['id'])
    code = room['room_code']
    original = graph_spec(curves=[curve('x^2'), curve('y', curve_id='cur_b', independentVariable='y')])
    with room_socket(client, code, educator['access_token']) as host:
        _receive_until_type(host, 'BOARD_SNAPSHOT')
        with room_socket(client, code, student['access_token']) as writer:
            _receive_until_type(writer, 'BOARD_SNAPSHOT')
            host.send_json({'type': 'GRAPH_CREATED', 'payload': {'graph': original}})
            created = _receive_until_type(writer, 'GRAPH_CREATED')['payload']['graph']
            revision = created['meta']['revision']
            winning = graph_spec(identifier=original['id'], curves=[curve('x^2'), curve('y^2', curve_id='cur_b', independentVariable='y')])
            losing = graph_spec(identifier=original['id'], curves=[curve('x^2'), curve('sin(y)', curve_id='cur_b', independentVariable='y')])
            host.send_json({'type': 'GRAPH_UPDATED', 'payload': {'graph': winning, 'baseRevision': revision}})
            updated = _receive_until_type(writer, 'GRAPH_UPDATED')['payload']['graph']
            writer.send_json({'type': 'GRAPH_UPDATED', 'payload': {'graph': losing, 'baseRevision': revision}})
            stale = _receive_until_type(writer, 'ERROR')['payload']
            assert stale['code'] == 'STALE_GRAPH'
            assert stale['graph']['definition'] == updated['definition']
            stored = _snapshot(host)['graphs'][0]
            assert stored['meta']['revision'] == revision + 1
            assert stored['definition']['curves'][1]['independentVariable'] == 'y'
            assert stored['definition']['curves'][1]['expression'] == 'y^2'
