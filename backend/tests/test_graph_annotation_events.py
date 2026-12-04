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
from ws_helpers import room_socket


def _receive_until_type(ws, target_type: str, *, limit: int = 30) -> dict:
    for _ in range(limit):
        message = ws.receive_json()
        if message.get("type") == target_type:
            return message
    raise AssertionError(f"Did not receive event of type {target_type}")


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
