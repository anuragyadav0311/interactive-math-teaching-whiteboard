"""Graph annotation synchronisation over the classroom socket.

Every test asserts stored room state, not only the frame that was answered: an
annotation that was broadcast but never stored would vanish on the next reconnect,
which is exactly the failure mode this collection exists to avoid.
"""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from app.core import limits
from graph_helpers import curve, graph_spec
from ws_helpers import room_socket, receive_until_type as _receive_until_type, receive_json_within


def _setup(client: TestClient, *, admit: bool = True):
    educator = register_account(
        client,
        name="Prof. Annotate",
        email="annotate_edu@mathclass.edu",
        role="EDUCATOR",
    )
    room = create_room(client, educator["access_token"], name="Annotating")
    student = register_account(
        client, name="Student Annotate", email="annotate_stu@mathclass.edu"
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


def _grant_write(
    client: TestClient, room_code: str, educator_token: str, user_id: str
) -> None:
    response = client.patch(
        f"/rooms/{room_code}/members/{user_id}/permissions",
        json={"can_write": True},
        headers=auth_headers(educator_token),
    )
    assert response.status_code == 200, response.text


def _snapshot(ws) -> dict:
    ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
    return _receive_until_type(ws, "BOARD_SNAPSHOT")["payload"]


def annotation(graph_id: str, **overrides) -> dict:
    data = {
        "id": f"ann_{uuid.uuid4()}",
        "graphId": graph_id,
        "kind": "pen",
        "color": "#2563eb",
        "width": 2,
        "points": [[0, 0], [1, 1]],
    }
    data.update(overrides)
    return data


def _create_graph(ws, spec: dict) -> dict:
    ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
    return _receive_until_type(ws, "BOARD_SNAPSHOT") if False else spec


def test_an_annotation_reaches_the_room_and_the_snapshot(client: TestClient) -> None:
    educator, room, student = _setup(client)
    spec = graph_spec(curves=[curve("x^2")])

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")

            edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
            _receive_until_type(stu_ws, "GRAPH_CREATED")

            mark = annotation(spec["id"], text=None)
            mark.pop("text", None)
            edu_ws.send_json(
                {"type": "GRAPH_ANNOTATION_ADDED", "payload": {"annotation": mark}}
            )

            event = _receive_until_type(stu_ws, "GRAPH_ANNOTATION_ADDED")
            stored = event["payload"]["annotation"]
            assert stored["id"] == mark["id"]
            assert stored["graphId"] == spec["id"]
            assert stored["points"] == [[0, 0], [1, 1]]
            # Authorship is server-authored, never the payload's.
            assert stored["authorId"] == educator["user"]["id"]
            assert stored["authorName"] == "Prof. Annotate"
            assert event["payload"]["graphAnnotationRevision"] == 1

            snapshot = _snapshot(stu_ws)
            assert [item["id"] for item in snapshot["graphAnnotations"]] == [mark["id"]]
            assert snapshot["graphAnnotationRevision"] == 1


def test_a_payload_cannot_claim_authorship(client: TestClient) -> None:
    educator, room, _ = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        mark = annotation(spec["id"], authorId="usr_someone_else", authorName="Them")
        edu_ws.send_json(
            {"type": "GRAPH_ANNOTATION_ADDED", "payload": {"annotation": mark}}
        )
        # The sender is excluded from its own broadcast, so read it back instead.
        snapshot = _snapshot(edu_ws)
        assert snapshot["graphAnnotations"][0]["authorId"] == educator["user"]["id"]


def test_a_read_only_student_cannot_annotate(client: TestClient) -> None:
    educator, room, student = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
            _receive_until_type(stu_ws, "GRAPH_CREATED")

            stu_ws.send_json(
                {
                    "type": "GRAPH_ANNOTATION_ADDED",
                    "payload": {"annotation": annotation(spec["id"])},
                }
            )
            assert (
                _receive_until_type(stu_ws, "ERROR")["payload"]["code"]
                == "FORBIDDEN_WRITE"
            )
            assert _snapshot(stu_ws)["graphAnnotations"] == []


def test_a_student_with_write_permission_can_annotate(client: TestClient) -> None:
    educator, room, student = _setup(client)
    _grant_write(client, room["room_code"], educator["access_token"], student["user"]["id"])
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            stu_ws.send_json(
                {
                    "type": "GRAPH_ANNOTATION_ADDED",
                    "payload": {"annotation": annotation(spec["id"])},
                }
            )
            event = _receive_until_type(edu_ws, "GRAPH_ANNOTATION_ADDED")
            assert event["payload"]["annotation"]["authorId"] == student["user"]["id"]


def test_an_annotation_for_a_graph_that_is_not_here_is_refused(
    client: TestClient,
) -> None:
    educator, room, _ = _setup(client)

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json(
            {
                "type": "GRAPH_ANNOTATION_ADDED",
                "payload": {"annotation": annotation(f"grf_{uuid.uuid4()}")},
            }
        )
        assert (
            _receive_until_type(edu_ws, "ERROR")["payload"]["code"] == "GRAPH_NOT_FOUND"
        )
        assert _snapshot(edu_ws)["graphAnnotations"] == []


def test_an_invalid_annotation_is_refused_with_the_reason(client: TestClient) -> None:
    educator, room, _ = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})

        edu_ws.send_json(
            {
                "type": "GRAPH_ANNOTATION_ADDED",
                # A laser is never stored; a client that tries must be told why.
                "payload": {"annotation": annotation(spec["id"], kind="laser")},
            }
        )
        error = _receive_until_type(edu_ws, "ERROR")["payload"]
        assert error["code"] == "INVALID_ANNOTATION"
        assert "kind" in error["message"]
        assert _snapshot(edu_ws)["graphAnnotations"] == []


def test_the_author_can_erase_their_own_mark(client: TestClient) -> None:
    educator, room, student = _setup(client)
    _grant_write(client, room["room_code"], educator["access_token"], student["user"]["id"])
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            mark = annotation(spec["id"])
            stu_ws.send_json(
                {"type": "GRAPH_ANNOTATION_ADDED", "payload": {"annotation": mark}}
            )
            _receive_until_type(edu_ws, "GRAPH_ANNOTATION_ADDED")

            stu_ws.send_json(
                {
                    "type": "GRAPH_ANNOTATION_REMOVED",
                    "payload": {"annotationId": mark["id"]},
                }
            )
            event = _receive_until_type(edu_ws, "GRAPH_ANNOTATION_REMOVED")
            assert event["payload"]["annotationId"] == mark["id"]
            assert _snapshot(edu_ws)["graphAnnotations"] == []


def test_a_writer_cannot_erase_someone_elses_mark_but_the_host_can(
    client: TestClient,
) -> None:
    educator, room, student = _setup(client)
    _grant_write(client, room["room_code"], educator["access_token"], student["user"]["id"])
    other = register_account(
        client, name="Other Writer", email="annotate_other@mathclass.edu"
    )
    assert (
        join_with_invite(
            client, room["room_code"], educator["access_token"], other["access_token"]
        ).status_code
        == 200
    )
    client.post(
        f"/rooms/{room['room_code']}/members/{other['user']['id']}/admit",
        headers=auth_headers(educator["access_token"]),
    )
    _grant_write(client, room["room_code"], educator["access_token"], other["user"]["id"])
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            mark = annotation(spec["id"])
            stu_ws.send_json(
                {"type": "GRAPH_ANNOTATION_ADDED", "payload": {"annotation": mark}}
            )
            _receive_until_type(edu_ws, "GRAPH_ANNOTATION_ADDED")

            with room_socket(client, room["room_code"], other["access_token"]) as oth_ws:
                _receive_until_type(oth_ws, "BOARD_SNAPSHOT")
                oth_ws.send_json(
                    {
                        "type": "GRAPH_ANNOTATION_REMOVED",
                        "payload": {"annotationId": mark["id"]},
                    }
                )
                assert (
                    _receive_until_type(oth_ws, "ERROR")["payload"]["code"]
                    == "FORBIDDEN_ACTION"
                )
                assert len(_snapshot(oth_ws)["graphAnnotations"]) == 1

            # The host may clear anyone's mark: that is what "reset the board
            # before the next class" needs.
            edu_ws.send_json(
                {
                    "type": "GRAPH_ANNOTATION_REMOVED",
                    "payload": {"annotationId": mark["id"]},
                }
            )
            assert _snapshot(edu_ws)["graphAnnotations"] == []


def test_deleting_a_graph_takes_its_annotations_with_it(client: TestClient) -> None:
    """There is no foreign key to cascade from: the collection is JSON."""
    educator, room, student = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        with room_socket(client, room["room_code"], student["access_token"]) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            mark = annotation(spec["id"])
            edu_ws.send_json(
                {"type": "GRAPH_ANNOTATION_ADDED", "payload": {"annotation": mark}}
            )
            _receive_until_type(stu_ws, "GRAPH_ANNOTATION_ADDED")

            edu_ws.send_json(
                {
                    "type": "GRAPH_DELETED",
                    "payload": {"graphId": spec["id"], "baseRevision": 1},
                }
            )
            deleted = _receive_until_type(stu_ws, "GRAPH_DELETED")
            assert deleted["payload"]["graphAnnotationRevision"] == 2
            edu_ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
            for _ in range(30):
                acknowledgment = receive_json_within(edu_ws)
                if acknowledgment["type"] in {"GRAPH_DELETED", "BOARD_SNAPSHOT"}:
                    break
            assert acknowledgment["type"] == "GRAPH_DELETED"
            assert acknowledgment["payload"] == {**deleted["payload"], "acknowledged": True}
            snapshot = _snapshot(stu_ws)
            assert snapshot["graphs"] == []
            assert snapshot["graphAnnotations"] == []


def test_resending_the_same_annotation_is_idempotent(client: TestClient) -> None:
    """A retry or a reconnect must not duplicate a stroke."""
    educator, room, _ = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        mark = annotation(spec["id"])
        for _ in range(3):
            edu_ws.send_json(
                {"type": "GRAPH_ANNOTATION_ADDED", "payload": {"annotation": mark}}
            )
        snapshot = _snapshot(edu_ws)
        assert [item["id"] for item in snapshot["graphAnnotations"]] == [mark["id"]]
        # Only the first insert moves the revision.
        assert snapshot["graphAnnotationRevision"] == 1


def test_the_per_room_annotation_count_is_bounded(
    client: TestClient, monkeypatch
) -> None:
    """Lower the ceiling rather than send 2000 frames.

    The socket has its own frame-rate limiter, and a test that hammers it would be
    measuring that instead of the annotation budget.
    """
    monkeypatch.setattr(limits, "GRAPH_ANNOTATION_MAX_PER_ROOM", 3)
    educator, room, _ = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})

        for _ in range(3):
            edu_ws.send_json(
                {
                    "type": "GRAPH_ANNOTATION_ADDED",
                    "payload": {"annotation": annotation(spec["id"])},
                }
            )
        # The room is now full; the next one is refused rather than stored.
        edu_ws.send_json(
            {
                "type": "GRAPH_ANNOTATION_ADDED",
                "payload": {"annotation": annotation(spec["id"])},
            }
        )
        error = _receive_until_type(edu_ws, "ERROR")["payload"]
        assert error["code"] == "ANNOTATION_LIMIT_EXCEEDED"
        assert len(_snapshot(edu_ws)["graphAnnotations"]) == 3


def test_annotations_survive_a_reconnect_through_the_snapshot(
    client: TestClient,
) -> None:
    educator, room, _ = _setup(client)
    spec = graph_spec()

    with room_socket(client, room["room_code"], educator["access_token"]) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        edu_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        mark = annotation(spec["id"])
        edu_ws.send_json(
            {"type": "GRAPH_ANNOTATION_ADDED", "payload": {"annotation": mark}}
        )

    # A fresh socket gets the same marks from the snapshot, not from a replay.
    with room_socket(client, room["room_code"], educator["access_token"]) as again:
        snapshot = _receive_until_type(again, "BOARD_SNAPSHOT")["payload"]
        assert [item["id"] for item in snapshot["graphAnnotations"]] == [mark["id"]]
        assert snapshot["graphAnnotationRevision"] == 1


def test_reused_annotation_id_cannot_replace_another_authors_work(client: TestClient) -> None:
    owner, room, writer = _setup(client)
    code = room["room_code"]
    _grant_write(client, code, owner["access_token"], writer["user"]["id"])
    graph = graph_spec()
    mark = annotation(graph["id"])
    with room_socket(client, code, owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        owner_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": graph}})
        owner_ws.send_json({"type": "GRAPH_ANNOTATION_ADDED", "payload": {"annotation": mark}})
        assert _snapshot(owner_ws)["graphAnnotations"][0]["authorId"] == owner["user"]["id"]
        with room_socket(client, code, writer["access_token"]) as writer_ws:
            _receive_until_type(writer_ws, "BOARD_SNAPSHOT")
            writer_ws.send_json({"type": "GRAPH_ANNOTATION_ADDED", "payload": {
                "annotation": {**mark, "color": "#dc2626"},
            }})
            items = _snapshot(writer_ws)["graphAnnotations"]
            assert [(item["authorId"], item["color"]) for item in items] == [(owner["user"]["id"], mark["color"])]


def test_annotation_commands_compare_revisions_and_restore_the_same_id(client: TestClient) -> None:
    owner, room, _ = _setup(client)
    code = room["room_code"]
    graph = graph_spec()
    mark = annotation(graph["id"], schemaVersion=2, coordinateSpace="graph-data")
    with room_socket(client, code, owner["access_token"]) as ws:
        hello = _receive_until_type(ws, "BOARD_SNAPSHOT")["payload"]
        lease = hello.get("annotationLease")
        ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": graph}})

        def command(sequence, action, base=0, draft=None):
            ws.send_json({"type": "GRAPH_ANNOTATION_COMMAND", "payload": {
                "lease": lease, "sequence": sequence, "action": action, "baseRevision": base,
                "annotationId": mark["id"], "annotation": draft,
            }})
            return _snapshot(ws)["graphAnnotations"]

        items = command(1, "create", draft=mark)
        assert len(items) == 1 and items[0]["revision"] == 1
        items = command(2, "edit", base=1, draft={**mark, "color": "#dc2626"})
        assert items[0]["revision"] == 2 and items[0]["color"] == "#dc2626"
        assert command(2, "remove", base=2) == items
        assert command(3, "edit", base=1, draft=mark) == items
        assert command(4, "remove", base=2) == []
        items = command(5, "restore", base=3)
        assert items[0]["id"] == mark["id"] and items[0]["revision"] == 4
        assert items[0]["authorId"] == owner["user"]["id"]


def test_scene_annotations_require_the_actual_surface_and_room(client: TestClient) -> None:
    from test_scene3d_events import scene_spec

    owner, room, _ = _setup(client)
    code = room["room_code"]
    scene = scene_spec()
    surface = scene["definition"]["objects"][0]
    mark = annotation(scene["id"], schemaVersion=2, coordinateSpace="scene-surface",
                      surfaceId=surface["id"])
    with room_socket(client, code, owner["access_token"]) as ws:
        lease = _receive_until_type(ws, "BOARD_SNAPSHOT")["payload"]["annotationLease"]
        ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": scene}})

        def create(sequence, draft):
            ws.send_json({"type": "GRAPH_ANNOTATION_COMMAND", "payload": {
                "lease": lease, "sequence": sequence, "action": "create", "baseRevision": 0,
                "annotationId": mark["id"], "annotation": draft,
            }})
            return _snapshot(ws)["graphAnnotations"]

        assert create(1, {**mark, "graphId": f"scn_{uuid.uuid4()}"}) == []
        assert create(2, {**mark, "surfaceId": "obj_missing"}) == []
        assert create(3, {**mark, "points": [[0, 0], [999, 999]]}) == []
        assert create(4, {**mark, "coordinateSpace": "graph-data"}) == []
        saved = create(5, mark)
        assert len(saved) == 1
        assert saved[0]["surfaceId"] == surface["id"]
        assert saved[0]["authorId"] == owner["user"]["id"]
        replacement = {**surface, "id": "obj_replacement"}
        revised_scene = {**scene, "definition": {**scene["definition"], "objects": [replacement]}}
        ws.send_json({"type": "GRAPH_UPDATED", "payload": {"graph": revised_scene, "baseRevision": 1}})
        assert _snapshot(ws)["graphAnnotations"] == []


def test_surface_annotations_refuse_unavailable_math_and_ambiguous_shapes(client: TestClient) -> None:
    from test_scene3d_events import scene_spec

    owner, room, _ = _setup(client)
    scene = scene_spec(expression="1/x")
    surface_id = scene["definition"]["objects"][0]["id"]
    with room_socket(client, room["room_code"], owner["access_token"]) as ws:
        lease = _receive_until_type(ws, "BOARD_SNAPSHOT")["payload"]["annotationLease"]
        ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": scene}})
        drafts = [
            {"points": [[0, 0], [1, 0]]},
            {"points": [[-0.7, 0], [1.2, 0]]},
            {"kind": "rectangle", "points": [[1, 0], [2, 1]]},
            {"authorId": "forged", "points": [[1, 0], [2, 1]]},
        ]
        for sequence, fields in enumerate(drafts, 1):
            mark = annotation(scene["id"], schemaVersion=2, coordinateSpace="scene-surface",
                              surfaceId=surface_id, **fields)
            ws.send_json({"type": "GRAPH_ANNOTATION_COMMAND", "payload": {
                "lease": lease, "sequence": sequence, "action": "create", "baseRevision": 0,
                "annotationId": mark["id"], "annotation": mark,
            }})
            assert _snapshot(ws)["graphAnnotations"] == []


def test_scene_pointer_is_ephemeral_and_requires_highlight_authority(client: TestClient) -> None:
    from test_scene3d_events import scene_spec

    host, room, viewer = _setup(client)
    code = room["room_code"]
    assert client.patch(f"/rooms/{code}/members/{viewer['user']['id']}/permissions",
                        headers=auth_headers(host["access_token"]), json={"can_highlight": True}).status_code == 200
    scene = scene_spec()
    signal = {"sceneId": scene["id"], "kind": "laser", "color": "#ef233c",
              "viewKey": "perspective" + ",0.0000" * 11, "points": [[0.1, 0.5], [0.2, 0.5]]}
    with room_socket(client, code, host["access_token"]) as host_ws:
        _receive_until_type(host_ws, "BOARD_SNAPSHOT")
        host_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": scene}})
        assert _snapshot(host_ws)["graphs"]
        with room_socket(client, code, viewer["access_token"]) as viewer_ws:
            lease = _receive_until_type(viewer_ws, "BOARD_SNAPSHOT")["payload"]["annotationLease"]
            draft = annotation(scene["id"], schemaVersion=2, coordinateSpace="scene-screen",
                               points=[[0.1, 0.5], [0.2, 0.5]])
            viewer_ws.send_json({"type": "GRAPH_ANNOTATION_COMMAND", "payload": {
                "lease": lease, "sequence": 1, "action": "create", "baseRevision": 0,
                "annotationId": draft["id"], "annotation": draft,
            }})
            refusal = _receive_until_type(viewer_ws, "GRAPH_ANNOTATION_REJECTED")
            assert refusal["payload"]["code"] == "FORBIDDEN_WRITE"
            viewer_ws.send_json({"type": "SCENE_POINTER", "payload": signal})
            event = _receive_until_type(host_ws, "SCENE_POINTER")
            assert event["payload"] == signal
            assert event["senderId"] == viewer["user"]["id"]
            snapshot = _snapshot(host_ws)
            assert snapshot["graphAnnotations"] == []
            assert "scenePointers" not in snapshot

            for invalid in ({**signal, "points": [[-0.1, 0.5], [0.2, 0.5]]},
                            {**signal, "sceneId": f"scn_{uuid.uuid4()}"}):
                viewer_ws.send_json({"type": "SCENE_POINTER", "payload": invalid})
                assert _receive_until_type(viewer_ws, "ERROR")["payload"]["code"] in {"INVALID_PAYLOAD", "GRAPH_NOT_FOUND"}

            response = client.patch(f"/rooms/{code}/members/{viewer['user']['id']}/permissions",
                                    headers=auth_headers(host["access_token"]), json={"can_highlight": False})
            assert response.status_code == 200
            viewer_ws.send_json({"type": "SCENE_POINTER", "payload": signal})
            assert _receive_until_type(viewer_ws, "ERROR")["payload"]["code"] == "FORBIDDEN_HIGHLIGHT"


def test_pending_annotation_action_is_rechecked_after_revocation_and_reconnect(client: TestClient) -> None:
    owner, room, writer = _setup(client)
    code = room["room_code"]
    _grant_write(client, code, owner["access_token"], writer["user"]["id"])
    graph = graph_spec()
    mark = annotation(graph["id"], schemaVersion=2, coordinateSpace="graph-data")

    def command(ws, lease, sequence, action, base, draft=None):
        ws.send_json({"type": "GRAPH_ANNOTATION_COMMAND", "payload": {
            "lease": lease, "sequence": sequence, "action": action, "baseRevision": base,
            "annotationId": mark["id"], "annotation": draft,
        }})
        return _snapshot(ws)["graphAnnotations"]

    with room_socket(client, code, owner["access_token"]) as host:
        _receive_until_type(host, "BOARD_SNAPSHOT")
        host.send_json({"type": "GRAPH_CREATED", "payload": {"graph": graph}})
        _snapshot(host)
        with room_socket(client, code, writer["access_token"]) as ws:
            lease = _receive_until_type(ws, "BOARD_SNAPSHOT")["payload"]["annotationLease"]
            items = command(ws, lease, 1, "create", 0, mark)
            assert len(items) == 1
            result = client.patch(
                f"/rooms/{code}/members/{writer['user']['id']}/permissions",
                json={"can_write": False}, headers=auth_headers(owner["access_token"]),
            )
            assert result.status_code == 200
            assert command(ws, lease, 2, "edit", 1, {**mark, "color": "#dc2626"}) == items
        _grant_write(client, code, owner["access_token"], writer["user"]["id"])
        with room_socket(client, code, writer["access_token"]) as ws:
            new_lease = _receive_until_type(ws, "BOARD_SNAPSHOT")["payload"]["annotationLease"]
            assert lease != new_lease
            assert command(ws, lease, 3, "edit", 1, {**mark, "color": "#dc2626"}) == items
            host.send_json({"type": "GRAPH_DELETED", "payload": {"graphId": graph["id"], "baseRevision": 1}})
            assert _snapshot(host)["graphAnnotations"] == []
            assert command(ws, new_lease, 1, "edit", 1, {**mark, "color": "#dc2626"}) == []


def test_annotation_command_operation_id_replays_ack_and_rejects_reuse(
    client: TestClient,
) -> None:
    owner, room, writer = _setup(client)
    code = room["room_code"]
    _grant_write(client, code, owner["access_token"], writer["user"]["id"])
    graph = graph_spec()
    mark = annotation(graph["id"], schemaVersion=2, coordinateSpace="graph-data")
    with room_socket(client, code, owner["access_token"]) as host:
        _receive_until_type(host, "BOARD_SNAPSHOT")
        host.send_json({"type": "GRAPH_CREATED", "payload": {"graph": graph}})
        _snapshot(host)
        host.send_json({"type": "GRAPH_ANNOTATION_COMMAND", "payload": {
            "lease": _snapshot(host)["annotationLease"],
            "sequence": 1, "action": "create", "baseRevision": 0,
            "annotationId": mark["id"], "annotation": mark,
            "operationId": "ann-op-1",
        }})
        first = _receive_until_type(host, "GRAPH_ANNOTATION_ADDED")["payload"]
        assert first.get("duplicate") is not True
        revision = _snapshot(host)["graphAnnotationRevision"]
        lease = _snapshot(host)["annotationLease"]
        host.send_json({"type": "GRAPH_ANNOTATION_COMMAND", "payload": {
            "lease": lease, "sequence": 2, "action": "create", "baseRevision": 0,
            "annotationId": mark["id"], "annotation": mark,
            "operationId": "ann-op-1",
        }})
        replay = _receive_until_type(host, "GRAPH_ANNOTATION_ADDED")["payload"]
        assert replay["duplicate"] is True
        assert _snapshot(host)["graphAnnotationRevision"] == revision
        host.send_json({"type": "GRAPH_ANNOTATION_COMMAND", "payload": {
            "lease": lease, "sequence": 3, "action": "create", "baseRevision": 0,
            "annotationId": mark["id"], "annotation": {**mark, "color": "#dc2626"},
            "operationId": "ann-op-1",
        }})
        rejected = _receive_until_type(host, "GRAPH_ANNOTATION_REJECTED")["payload"]
        assert rejected["code"] == "OPERATION_REUSED"
        snapshot = _snapshot(host)
        assert len(snapshot["graphAnnotations"]) == 1
        assert snapshot["graphAnnotationRevision"] == revision


def test_delete_restore_receipt_keeps_only_canonical_graph_marks(client: TestClient) -> None:
    owner, room, student = _setup(client)
    code = room["room_code"]
    graph = graph_spec()
    keep = annotation(graph["id"], schemaVersion=2, coordinateSpace="graph-data", kind="text", text="saved", points=[[0, 0]])
    discard = annotation(graph["id"], schemaVersion=2, coordinateSpace="graph-data")
    with (
        room_socket(client, code, owner["access_token"]) as host,
        room_socket(client, code, student["access_token"]) as peer,
    ):
        lease = _receive_until_type(host, "BOARD_SNAPSHOT")["payload"]["annotationLease"]
        _receive_until_type(peer, "BOARD_SNAPSHOT")
        host.send_json({"type": "GRAPH_CREATED", "payload": {"graph": graph}})
        _receive_until_type(host, "GRAPH_CREATED")
        _receive_until_type(peer, "GRAPH_CREATED")

        def mark_command(sequence, action, mark, base, draft=None):
            host.send_json({"type": "GRAPH_ANNOTATION_COMMAND", "payload": {
                "lease": lease, "sequence": sequence, "action": action, "baseRevision": base,
                "annotationId": mark["id"], "annotation": draft,
            }})
            return _snapshot(host)["graphAnnotations"]

        mark_command(1, "create", keep, 0, keep)
        mark_command(2, "create", discard, 0, discard)
        mark_command(3, "remove", discard, 1)
        saved = mark_command(4, "edit", keep, 1, {**keep, "text": "edited", "color": "#dc2626"})
        assert len(saved) == 1 and saved[0]["text"] == "edited"

        host.send_json({"type": "GRAPH_DELETED", "payload": {
            "graphId": graph["id"], "baseRevision": 1, "operationId": "marked-delete",
        }})
        assert _receive_until_type(host, "GRAPH_DELETED")["payload"]["acknowledged"] is True
        _receive_until_type(peer, "GRAPH_DELETED")
        blank = _snapshot(peer)
        assert blank["graphs"] == blank["graphAnnotations"] == []

        host.send_json({"type": "GRAPH_CREATED", "payload": {
            "graph": graph, "restore": True, "restoreDeletionId": "marked-delete",
            "operationId": "marked-undo",
        }})
        ack = _receive_until_type(host, "GRAPH_CREATED")["payload"]
        other = _receive_until_type(peer, "GRAPH_CREATED")["payload"]
        marks = ack["restoredAnnotations"]
        assert len(marks) == 1
        assert marks[0] == {**saved[0], "revision": saved[0]["revision"] + 1}
        assert other["restoredAnnotations"] == marks
        assert _snapshot(peer)["graphAnnotations"] == marks
        assert ack["graph"]["meta"]["revision"] == 3

        # Ordinary mark edit after Undo: Redo cannot silently discard that edit.
        edited = mark_command(5, "edit", keep, marks[0]["revision"], {**keep, "text": "newer"})
        # Retry a lost acknowledgement by replaying the same normal Undo.
        host.send_json({"type": "GRAPH_CREATED", "payload": {
            "graph": graph, "restore": True, "restoreDeletionId": "marked-delete",
            "operationId": "marked-undo",
        }})
        retried = _receive_until_type(host, "GRAPH_CREATED")["payload"]
        assert retried["duplicate"] is True and retried["restoredAnnotations"] == edited
        assert retried["graphAnnotationRevision"] == ack["graphAnnotationRevision"]
        assert retried["restoredGraphObjectRevision"] == ack["graph"]["meta"]["revision"]
        host.send_json({"type": "GRAPH_DELETED", "payload": {
            "graphId": graph["id"], "baseRevision": 3, "operationId": "marked-redo",
            "baseGraphAnnotationRevision": ack["graphAnnotationRevision"],
        }})
        assert _receive_until_type(host, "ERROR")["payload"]["code"] == "GRAPH_HISTORY_MARK_CONFLICT"
        unchanged = _snapshot(peer)
        assert unchanged["graphs"] == [ack["graph"]]
        assert unchanged["graphAnnotations"] == edited
        assert edited[0]["text"] == "newer"
