"""A 3D scene over the classroom socket.

The 2D event path was written when there was one kind, so it validated every graph
with the 2D validator. That did not merely fail for a scene — it *looked* fine from
the client, which applies its own edit optimistically and only learns the truth from
the error frame. The first test here is the one that would have caught it: a 3D
update must be accepted, revisioned, stored and broadcast.
"""

from __future__ import annotations

import copy
import uuid
from contextlib import contextmanager
from typing import Any

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from app.core import limits
from ws_helpers import room_socket, receive_until_type as _receive_until_type


def new_scene_id() -> str:
    return f"scn_{uuid.uuid4()}"


def scene_spec(*, identifier: str | None = None, expression: str = "x^2 + y^2") -> dict[str, Any]:
    return {
        "id": identifier or new_scene_id(),
        "schemaVersion": 1,
        "kind": "scene-3d",
        "definition": {
            "range": {
                "x": {"min": -3, "max": 3},
                "y": {"min": -3, "max": 3},
                "z": {"min": -2, "max": 10},
            },
            "parameters": [{"name": "a", "value": 1, "min": -5, "max": 5, "step": 0.1}],
            "objects": [
                {
                    "id": "obj_surface_1",
                    "kind": "surface",
                    "expression": expression,
                    "domain": {"x": {"min": -2, "max": 2}, "y": {"min": -2, "max": 2}},
                    "resolution": 64,
                    "visible": True,
                    "style": {"color": "#2563eb", "opacity": 1, "wireframe": False},
                }
            ],
            "camera": {
                "position": [8, -8, 6],
                "target": [0, 0, 0],
                "up": [0, 0, 1],
                "projection": "perspective",
                "fov": 45,
            },
            "axes": {"show": True, "grid": True, "labels": True, "ticks": True},
        },
        "placement": {"x": 80, "y": 80, "width": 520, "height": 420, "zIndex": 10},
    }


def _setup(client: TestClient):
    host = register_account(
        client, name="Host Scene", email="scene_events_host@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, host["access_token"], name="3D scenes")
    guest = register_account(
        client, name="Guest Scene", email="scene_events_guest@mathclass.edu"
    )
    assert (
        join_with_invite(
            client, room["room_code"], host["access_token"], guest["access_token"]
        ).status_code
        == 200
    )
    admitted = client.post(
        f"/rooms/{room['room_code']}/members/{guest['user']['id']}/admit",
        headers=auth_headers(host["access_token"]),
    )
    assert admitted.status_code == 200, admitted.text
    return host, room, guest


def _grant_write(client: TestClient, room_code: str, host_token: str, user_id: str) -> None:
    response = client.patch(
        f"/rooms/{room_code}/members/{user_id}/permissions",
        json={"can_write": True},
        headers=auth_headers(host_token),
    )
    assert response.status_code == 200, response.text


@contextmanager
def _pair(client: TestClient, room_code: str, host_token: str, guest_token: str):
    """Two sockets in the room, both past their snapshot.

    Every event assertion is made on the *other* socket, because the server does not
    echo a graph event to its sender — the sender has already applied it locally. A
    test that waits on the sender's own socket waits forever, which is how the first
    draft of this file failed.
    """
    with room_socket(client, room_code, host_token) as host_ws:
        _receive_until_type(host_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room_code, guest_token) as guest_ws:
            _receive_until_type(guest_ws, "BOARD_SNAPSHOT")
            yield host_ws, guest_ws


def _create(host_ws, guest_ws, room_code: str, spec: dict) -> dict:
    host_ws.send_json({"type": "GRAPH_CREATED", "roomId": room_code, "payload": {"graph": spec}})
    return _receive_until_type(guest_ws, "GRAPH_CREATED")["payload"]["graph"]


def _update(host_ws, guest_ws, room_code: str, spec: dict, base_revision: int) -> dict:
    host_ws.send_json(
        {
            "type": "GRAPH_UPDATED",
            "roomId": room_code,
            "payload": {"graph": spec, "baseRevision": base_revision},
        }
    )
    return _receive_until_type(guest_ws, "GRAPH_UPDATED")["payload"]["graph"]


class TestCreate:
    def test_a_scene_reaches_the_other_participant(self, client: TestClient) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            created = _create(host_ws, guest_ws, room["room_code"], spec)
            assert created["id"] == spec["id"]
            assert created["meta"]["revision"] == 1

    def test_the_broadcast_scene_is_mathematics_not_geometry(self, client: TestClient) -> None:
        """The server relays expressions. Positions and indices are derived per client."""
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            created = _create(host_ws, guest_ws, room["room_code"], spec)

        serialised = str(created)
        for derived in ("positions", "indices", "triangles", "dataUrl", "screenshot"):
            assert derived not in serialised
        assert created["definition"]["objects"][0]["expression"] == "x^2 + y^2"


class TestUpdate:
    def test_a_scene_update_is_accepted_revisioned_and_broadcast(self, client: TestClient) -> None:
        """The regression this batch exists for.

        The event path used the 2D validator for every kind, so a scene update was
        refused with `UNSUPPORTED_GRAPH_KIND` while the sender had already applied it
        locally. Nothing but a server-side test catches that.
        """
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            created = _create(host_ws, guest_ws, room["room_code"], spec)

            updated = copy.deepcopy(spec)
            updated["definition"]["objects"][0]["expression"] = "sin(x)*cos(y)"
            broadcast = _update(host_ws, guest_ws, room["room_code"], updated, created["meta"]["revision"])

        assert broadcast["meta"]["revision"] == 2
        assert broadcast["definition"]["objects"][0]["expression"] == "sin(x)*cos(y)"

    def test_a_stale_update_is_refused_and_hands_back_the_current_scene(
        self, client: TestClient
    ) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            created = _create(host_ws, guest_ws, room["room_code"], spec)

            first = copy.deepcopy(spec)
            first["definition"]["objects"][0]["expression"] = "x - y"
            _update(host_ws, guest_ws, room["room_code"], first, created["meta"]["revision"])

            # An edit based on revision 1, while the server is at 2.
            stale = copy.deepcopy(spec)
            stale["definition"]["objects"][0]["expression"] = "x + y"
            host_ws.send_json(
                {
                    "type": "GRAPH_UPDATED",
                    "roomId": room["room_code"],
                    "payload": {"graph": stale, "baseRevision": created["meta"]["revision"]},
                }
            )
            error = _receive_until_type(host_ws, "ERROR")

        assert error["payload"]["code"] == "STALE_GRAPH"
        assert error["payload"]["currentRevision"] == 2
        # The current scene comes back with the refusal so the client can rebase
        # without a second round trip — and it is the *newer* one, not the stale edit.
        assert error["payload"]["graph"]["definition"]["objects"][0]["expression"] == "x - y"

    def test_a_parameter_change_is_an_ordinary_update(self, client: TestClient) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec(expression="a*x^2 + y^2")

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            created = _create(host_ws, guest_ws, room["room_code"], spec)
            updated = copy.deepcopy(spec)
            updated["definition"]["parameters"][0]["value"] = 3
            broadcast = _update(host_ws, guest_ws, room["room_code"], updated, created["meta"]["revision"])

        assert broadcast["definition"]["parameters"][0]["value"] == 3
        # The object identity is untouched by a parameter change.
        assert broadcast["definition"]["objects"][0]["id"] == spec["definition"]["objects"][0]["id"]


class TestPermissions:
    def test_a_participant_without_write_cannot_create_or_update_a_scene(
        self, client: TestClient
    ) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            created = _create(host_ws, guest_ws, room["room_code"], spec)

            guest_ws.send_json(
                {
                    "type": "GRAPH_CREATED",
                    "roomId": room["room_code"],
                    "payload": {"graph": scene_spec()},
                }
            )
            assert _receive_until_type(guest_ws, "ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"

            guest_ws.send_json(
                {
                    "type": "GRAPH_UPDATED",
                    "roomId": room["room_code"],
                    "payload": {"graph": spec, "baseRevision": created["meta"]["revision"]},
                }
            )
            assert _receive_until_type(guest_ws, "ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"

    def test_a_granted_participant_can_update_a_scene(self, client: TestClient) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec()
        # Granted before the sockets open: this test is about whether a writer may
        # edit, not about how a grant reaches a live connection (the next test).
        _grant_write(client, room["room_code"], host["access_token"], guest["user"]["id"])

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            created = _create(host_ws, guest_ws, room["room_code"], spec)

            updated = copy.deepcopy(spec)
            updated["definition"]["objects"][0]["expression"] = "x*y"
            guest_ws.send_json(
                {
                    "type": "GRAPH_UPDATED",
                    "roomId": room["room_code"],
                    "payload": {"graph": updated, "baseRevision": created["meta"]["revision"]},
                }
            )
            broadcast = _receive_until_type(host_ws, "GRAPH_UPDATED")["payload"]["graph"]

        assert broadcast["meta"]["updatedBy"] == guest["user"]["id"]
        assert broadcast["definition"]["objects"][0]["expression"] == "x*y"


class TestReconnection:
    def test_a_grant_made_while_disconnected_is_visible_on_reconnect(
        self, client: TestClient
    ) -> None:
        """The recovery requirement: a missed event must not leave a stale permission.

        The participant is not connected when the host grants write, so they cannot
        receive the PERMISSION_CHANGED frame. The snapshot they get on reconnect is
        what has to tell them the truth, and the server has to honour it — a client
        that believed it could write while the server disagreed would be worse than
        one that never knew.
        """
        host, room, guest = _setup(client)
        spec = scene_spec()

        with room_socket(client, room["room_code"], host["access_token"]) as host_ws:
            _receive_until_type(host_ws, "BOARD_SNAPSHOT")
            with room_socket(client, room["room_code"], guest["access_token"]) as guest_ws:
                _receive_until_type(guest_ws, "BOARD_SNAPSHOT")
                created = _create(host_ws, guest_ws, room["room_code"], spec)
            # The guest socket is now closed.
            _grant_write(client, room["room_code"], host["access_token"], guest["user"]["id"])

            with room_socket(client, room["room_code"], guest["access_token"]) as again:
                snapshot = _receive_until_type(again, "BOARD_SNAPSHOT")
                # The snapshot carries the viewer's own answer about what they may do.
                viewer = snapshot.get("payload", {}).get("viewer", {})
                assert viewer.get("canWrite") is True, viewer
                assert any(
                    graph.get("id") == spec["id"]
                    for graph in snapshot["payload"].get("graphs", [])
                )

                updated = copy.deepcopy(spec)
                updated["definition"]["objects"][0]["expression"] = "x*y"
                again.send_json(
                    {
                        "type": "GRAPH_UPDATED",
                        "roomId": room["room_code"],
                        "payload": {"graph": updated, "baseRevision": created["meta"]["revision"]},
                    }
                )
                broadcast = _receive_until_type(host_ws, "GRAPH_UPDATED")["payload"]["graph"]

        assert broadcast["definition"]["objects"][0]["expression"] == "x*y"


class TestLimits:
    def test_a_scene_is_judged_against_the_3d_payload_ceiling(self, client: TestClient) -> None:
        """A scene is bigger than a 2D graph, so it gets its own ceiling.

        The assertion names the 3D budget: if the event path used the 2D ceiling, the
        number in the error would be the 2D one and a legitimate three-surface scene
        could be refused.
        """
        host, room, guest = _setup(client)
        spec = scene_spec()
        spec["definition"]["objects"][0]["label"] = "x" * (limits.GRAPH3D_EVENT_MAX_BYTES + 100)

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            _guest_ws,
        ):
            host_ws.send_json(
                {"type": "GRAPH_CREATED", "roomId": room["room_code"], "payload": {"graph": spec}}
            )
            error = _receive_until_type(host_ws, "ERROR")

        assert error["payload"]["code"] == "GRAPH_LIMIT_EXCEEDED"
        assert str(limits.GRAPH3D_EVENT_MAX_BYTES) in error["payload"]["message"]

    def test_an_invalid_scene_is_refused_with_field_errors(self, client: TestClient) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec()
        spec["definition"]["objects"][0]["expression"] = "x +"

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            _guest_ws,
        ):
            host_ws.send_json(
                {"type": "GRAPH_CREATED", "roomId": room["room_code"], "payload": {"graph": spec}}
            )
            error = _receive_until_type(host_ws, "ERROR")

        assert error["payload"]["code"] == "INVALID_GRAPH"
        codes = [entry["code"] for entry in error["payload"]["errors"]]
        assert "UNEXPECTED_TOKEN" in codes

    def test_a_future_schema_version_is_refused_and_not_broadcast(self, client: TestClient) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec()
        spec["schemaVersion"] = 9

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            _guest_ws,
        ):
            host_ws.send_json(
                {"type": "GRAPH_CREATED", "roomId": room["room_code"], "payload": {"graph": spec}}
            )
            error = _receive_until_type(host_ws, "ERROR")

        assert error["payload"]["code"] == "INVALID_GRAPH"

        # Nothing reached the room: a client that connects now does not see it.
        with room_socket(client, room["room_code"], guest["access_token"]) as fresh:
            snapshot = _receive_until_type(fresh, "BOARD_SNAPSHOT")
        assert all(
            graph.get("id") != spec["id"]
            for graph in snapshot.get("payload", {}).get("graphs", [])
        )


class TestCameraSync:
    """Camera pushes: host-only, never stored, never revisioned.

    The camera is view state. Storing it would rewrite a scene two people may be
    looking at from different angles, and revisioning it would bump the graph on
    every orbit frame the host chose to share.
    """

    def test_the_host_can_share_a_camera_and_the_room_receives_it(
        self, client: TestClient
    ) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            _create(host_ws, guest_ws, room["room_code"], spec)
            camera = {
                "position": [0, 0, 12],
                "target": [0, 0, 0],
                "up": [0, 0, 1],
                "projection": "orthographic",
                "fov": 45,
            }
            host_ws.send_json(
                {
                    "type": "GRAPH_CAMERA_PUSH",
                    "roomId": room["room_code"],
                    "payload": {"graphId": spec["id"], "camera": camera},
                }
            )
            event = _receive_until_type(guest_ws, "GRAPH_CAMERA_CHANGED")

        assert event["payload"]["graphId"] == spec["id"]
        assert event["payload"]["camera"]["projection"] == "orthographic"
        assert event["payload"]["camera"]["up"] == [1.0, 0.0, 0.0]
        assert event["payload"]["camera"]["position"] == [0, 0, 0, 12] or event["payload"][
            "camera"
        ]["position"] == [0.0, 0.0, 12.0]

    def test_a_camera_push_does_not_change_the_stored_scene(self, client: TestClient) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            created = _create(host_ws, guest_ws, room["room_code"], spec)
            host_ws.send_json(
                {
                    "type": "GRAPH_CAMERA_PUSH",
                    "roomId": room["room_code"],
                    "payload": {
                        "graphId": spec["id"],
                        "camera": {"position": [0, 0, 12], "target": [0, 0, 0]},
                    },
                }
            )
            _receive_until_type(guest_ws, "GRAPH_CAMERA_CHANGED")

            # The next ordinary update still bases on revision 1: nothing bumped it.
            updated = copy.deepcopy(spec)
            updated["definition"]["objects"][0]["expression"] = "x - y"
            broadcast = _update(host_ws, guest_ws, room["room_code"], updated, created["meta"]["revision"])

        assert broadcast["meta"]["revision"] == 2
        assert broadcast["definition"]["camera"]["position"] == [8, -8, 6]

    def test_a_participant_with_write_still_cannot_move_the_rooms_camera(
        self, client: TestClient
    ) -> None:
        host, room, guest = _setup(client)
        _grant_write(client, room["room_code"], host["access_token"], guest["user"]["id"])
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            _create(host_ws, guest_ws, room["room_code"], spec)
            guest_ws.send_json(
                {
                    "type": "GRAPH_CAMERA_PUSH",
                    "roomId": room["room_code"],
                    "payload": {
                        "graphId": spec["id"],
                        "camera": {"position": [0, 0, 12], "target": [0, 0, 0]},
                    },
                }
            )
            error = _receive_until_type(guest_ws, "ERROR")

        assert error["payload"]["code"] == "FORBIDDEN_ACTION"

    def test_a_non_finite_camera_is_refused(self, client: TestClient) -> None:
        """A NaN position would blank every screen in the room at once."""
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            _create(host_ws, guest_ws, room["room_code"], spec)
            host_ws.send_json(
                {
                    "type": "GRAPH_CAMERA_PUSH",
                    "roomId": room["room_code"],
                    "payload": {
                        "graphId": spec["id"],
                        "camera": {"position": [0, 0, 1e300], "target": [0, 0, 0]},
                    },
                }
            )
            error = _receive_until_type(host_ws, "ERROR")

        assert error["payload"]["code"] == "INVALID_PAYLOAD"

    def test_a_2d_graph_has_no_camera_to_share(self, client: TestClient) -> None:
        from graph_helpers import graph_spec

        host, room, guest = _setup(client)
        spec = graph_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            _create(host_ws, guest_ws, room["room_code"], spec)
            host_ws.send_json(
                {
                    "type": "GRAPH_CAMERA_PUSH",
                    "roomId": room["room_code"],
                    "payload": {
                        "graphId": spec["id"],
                        "camera": {"position": [0, 0, 12], "target": [0, 0, 0]},
                    },
                }
            )
            error = _receive_until_type(host_ws, "ERROR")

        assert error["payload"]["code"] == "WRONG_GRAPH_KIND"


class TestCameraSync:
    """Camera pushes: host-only, never stored, never revisioned.

    The camera is view state. Storing it would rewrite a scene two people may be
    looking at from different angles, and revisioning it would bump the graph on
    every orbit frame the host chose to share.
    """

    def test_the_host_can_share_a_camera_and_the_room_receives_it(
        self, client: TestClient
    ) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            _create(host_ws, guest_ws, room["room_code"], spec)
            camera = {
                "position": [0, 0, 12],
                "target": [0, 0, 0],
                "up": [0, 0, 1],
                "projection": "orthographic",
                "fov": 45,
            }
            host_ws.send_json(
                {
                    "type": "GRAPH_CAMERA_PUSH",
                    "roomId": room["room_code"],
                    "payload": {"graphId": spec["id"], "camera": camera},
                }
            )
            event = _receive_until_type(guest_ws, "GRAPH_CAMERA_CHANGED")

        assert event["payload"]["graphId"] == spec["id"]
        assert event["payload"]["camera"]["projection"] == "orthographic"
        assert event["payload"]["camera"]["position"] == [0, 0, 0, 12] or event["payload"][
            "camera"
        ]["position"] == [0.0, 0.0, 12.0]

    def test_a_camera_push_does_not_change_the_stored_scene(self, client: TestClient) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            created = _create(host_ws, guest_ws, room["room_code"], spec)
            host_ws.send_json(
                {
                    "type": "GRAPH_CAMERA_PUSH",
                    "roomId": room["room_code"],
                    "payload": {
                        "graphId": spec["id"],
                        "camera": {"position": [0, 0, 12], "target": [0, 0, 0]},
                    },
                }
            )
            _receive_until_type(guest_ws, "GRAPH_CAMERA_CHANGED")

            # The next ordinary update still bases on revision 1: nothing bumped it.
            updated = copy.deepcopy(spec)
            updated["definition"]["objects"][0]["expression"] = "x - y"
            broadcast = _update(host_ws, guest_ws, room["room_code"], updated, created["meta"]["revision"])

        assert broadcast["meta"]["revision"] == 2
        assert broadcast["definition"]["camera"]["position"] == [8, -8, 6]

    def test_a_participant_with_write_still_cannot_move_the_rooms_camera(
        self, client: TestClient
    ) -> None:
        host, room, guest = _setup(client)
        _grant_write(client, room["room_code"], host["access_token"], guest["user"]["id"])
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            _create(host_ws, guest_ws, room["room_code"], spec)
            guest_ws.send_json(
                {
                    "type": "GRAPH_CAMERA_PUSH",
                    "roomId": room["room_code"],
                    "payload": {
                        "graphId": spec["id"],
                        "camera": {"position": [0, 0, 12], "target": [0, 0, 0]},
                    },
                }
            )
            error = _receive_until_type(guest_ws, "ERROR")

        assert error["payload"]["code"] == "FORBIDDEN_ACTION"

    def test_a_non_finite_camera_is_refused(self, client: TestClient) -> None:
        """A NaN position would blank every screen in the room at once."""
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            _create(host_ws, guest_ws, room["room_code"], spec)
            host_ws.send_json(
                {
                    "type": "GRAPH_CAMERA_PUSH",
                    "roomId": room["room_code"],
                    "payload": {
                        "graphId": spec["id"],
                        "camera": {"position": [0, 0, 1e300], "target": [0, 0, 0]},
                    },
                }
            )
            error = _receive_until_type(host_ws, "ERROR")

        assert error["payload"]["code"] == "INVALID_PAYLOAD"

    def test_a_2d_graph_has_no_camera_to_share(self, client: TestClient) -> None:
        from graph_helpers import graph_spec

        host, room, guest = _setup(client)
        spec = graph_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            _create(host_ws, guest_ws, room["room_code"], spec)
            host_ws.send_json(
                {
                    "type": "GRAPH_CAMERA_PUSH",
                    "roomId": room["room_code"],
                    "payload": {
                        "graphId": spec["id"],
                        "camera": {"position": [0, 0, 12], "target": [0, 0, 0]},
                    },
                }
            )
            error = _receive_until_type(host_ws, "ERROR")

        assert error["payload"]["code"] == "WRONG_GRAPH_KIND"


class TestDelete:
    def test_deleting_a_scene_removes_it_and_tells_the_room(self, client: TestClient) -> None:
        host, room, guest = _setup(client)
        spec = scene_spec()

        with _pair(client, room["room_code"], host["access_token"], guest["access_token"]) as (
            host_ws,
            guest_ws,
        ):
            created = _create(host_ws, guest_ws, room["room_code"], spec)
            host_ws.send_json(
                {
                    "type": "GRAPH_DELETED",
                    "roomId": room["room_code"],
                    "payload": {"graphId": spec["id"], "baseRevision": created["meta"]["revision"]},
                }
            )
            event = _receive_until_type(guest_ws, "GRAPH_DELETED")

        assert event["payload"]["graphId"] == spec["id"]


def test_teaching_pose_and_held_placement_are_distinct_authorities(client: TestClient) -> None:
    """One stored host pose, transient drag, and an independent writer's edit."""
    host, room, guest = _setup(client)
    code = room["room_code"]
    guest_id = guest["user"]["id"]
    spec = scene_spec()
    camera = {**spec["definition"]["camera"], "position": [4, 6, 9]}
    gesture = {"graphId": spec["id"], "baseRevision": 1, "operationId": "held-drag",
               "box": {"x":145, "y":134, "width":520, "height":420}}

    def send(ws, event, payload):
        ws.send_json({"type":event,"roomId":code,"payload":payload})

    with _pair(client, code, host["access_token"], guest["access_token"]) as (h, g):
        created = _create(h, g, code, {**spec,"presentationCamera":camera})
        assert "presentationCamera" not in created
        send(g, "GRAPH_PLACEMENT_PREVIEW", gesture)
        assert _receive_until_type(g,"ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"
        _grant_write(client, code, host["access_token"], guest_id)
        send(g, "GRAPH_PLACEMENT_PREVIEW", gesture)
        assert _receive_until_type(h,"GRAPH_PLACEMENT_PREVIEW")["payload"] == gesture
        send(g, "GRAPH_PLACEMENT_PREVIEW", {**gesture, "box":None})
        assert _receive_until_type(h,"GRAPH_PLACEMENT_PREVIEW")["payload"]["box"] is None
        send(g, "GRAPH_CAMERA_PUSH", {"graphId":spec["id"], "camera":camera, "remember":True})
        assert _receive_until_type(g,"ERROR")["payload"]["code"] == "FORBIDDEN_ACTION"
        send(h, "GRAPH_CAMERA_PUSH", {"graphId":spec["id"], "camera":camera, "remember":True})
        pushed = _receive_until_type(g,"GRAPH_CAMERA_CHANGED")["payload"]
        assert pushed["revision"] == 1
        assert pushed["presentationRevision"] == 1
        assert _receive_until_type(h,"GRAPH_CAMERA_CHANGED")["payload"] == pushed
        # An ordinary granted writer can edit the graph, but cannot author the host view.
        edited={**spec, "presentationCamera":spec["definition"]["camera"]}
        send(g,"GRAPH_UPDATED",{"graph":edited,"baseRevision":1})
        updated=_receive_until_type(h,"GRAPH_UPDATED")["payload"]["graph"]
        assert updated["meta"]["revision"] == 2
        assert updated["definition"]["camera"] == created["definition"]["camera"]
        assert updated["presentationCamera"] == pushed["camera"]
        assert updated["placement"] == created["placement"]
        old_scene = {**updated, "presentationCamera":created["definition"]["camera"], "presentationRevision":0}
        saved = client.put(f"/rooms/{code}/lesson", headers=auth_headers(host["access_token"]), json={
            "schema_version":3, "elements":[], "equations":[], "graphs":[old_scene], "notes":"", "base_revision":0,
        })
        assert saved.status_code == 200, saved.text
        durable = saved.json()["graphs"][0]
        assert durable["presentationRevision"] == pushed["presentationRevision"]
        assert durable["presentationCamera"] == pushed["camera"]
        assert durable["definition"] == updated["definition"]
        response=client.patch(f"/rooms/{code}/members/{guest_id}/permissions",
                              headers=auth_headers(host["access_token"]),json={"can_write":False})
        assert response.status_code == 200
        send(g,"GRAPH_PLACEMENT_PREVIEW",{**gesture,"baseRevision":3})
        assert _receive_until_type(g,"ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"
    with room_socket(client, code, guest["access_token"]) as rejoined:
        snapshot=_receive_until_type(rejoined,"BOARD_SNAPSHOT")["payload"]
        stored=next(graph for graph in snapshot["graphs"] if graph["id"] == spec["id"])
        assert stored["placement"] == created["placement"]
        assert stored["presentationCamera"] == pushed["camera"]


def test_inspection_is_host_only_and_transient_on_both_graph_kinds(client: TestClient) -> None:
    from graph_helpers import graph_spec
    host, room, guest = _setup(client)
    code = room["room_code"]
    specs = (graph_spec(), scene_spec())
    with _pair(client, code, host["access_token"], guest["access_token"]) as (h,g):
        _grant_write(client, code, host["access_token"], guest["user"]["id"])
        for spec in specs:
            _create(h,g,code,spec)
            point = ({"kind":"curve","objectId":spec["definition"]["curves"][0]["id"],"x":0,"y":3}
                if spec["kind"]=="cartesian-function-2d" else
                {"kind":"scene","objectId":spec["definition"]["objects"][0]["id"],"x":0,"y":0,"z":0})
            sample={"graphId":spec["id"],"revision":1,"point":point}
            event=lambda payload: {"type":"GRAPH_INSPECTION","roomId":code,"payload":payload}
            g.send_json(event(sample))
            assert _receive_until_type(g,"ERROR")["payload"]["code"]=="FORBIDDEN_ACTION"
            # Invalid world coordinate, wrong object ID and stale content revision are not relayed.
            h.send_json(event({**sample,"point":{**point,"x":2_000_000}}))
            h.send_json(event({**sample,"point":{**point,"objectId":"unknown"}}))
            h.send_json(event({**sample,"revision":0}))
            h.send_json(event(sample))
            received=_receive_until_type(g,"GRAPH_INSPECTION")
            assert received["payload"]==sample
            assert received["senderId"]==host["user"]["id"]
            h.send_json(event({**sample,"point":None}))
            assert _receive_until_type(g,"GRAPH_INSPECTION")["payload"]=={**sample,"point":None}
            g.send_json({"type":"BOARD_REQUEST","roomId":code,"payload":{}})
            snapshot=_receive_until_type(g,"BOARD_SNAPSHOT")["payload"]
            assert not any(key.lower().find("inspection")>=0 for key in snapshot)
            saved_graph=next(item for item in snapshot["graphs"] if item["id"]==spec["id"])
            assert saved_graph["meta"]["revision"]==1
            assert "presentationRevision" not in saved_graph

def test_title_updates_use_the_existing_authority_revision_and_reconnect_path(client: TestClient) -> None:
    host, room, guest = _setup(client)
    code = room["room_code"]
    with _pair(client, code, host["access_token"], guest["access_token"]) as (h, g):
        created = _create(h, g, code, scene_spec())
        assert "title" not in created
        candidate = {**created, "title": "Bowl <class>"}
        g.send_json({"type":"GRAPH_UPDATED","roomId":code,"payload":{"graph":candidate,"baseRevision":1}})
        assert _receive_until_type(g,"ERROR")["payload"]["code"] == "FORBIDDEN_WRITE"
        named = _update(h, g, code, candidate, 1)
        assert named["title"] == "Bowl <class>" and named["meta"]["revision"] == 2
        assert named["definition"] == created["definition"] and named["placement"] == created["placement"]
        h.send_json({"type":"GRAPH_UPDATED","roomId":code,"payload":{"graph":{**candidate,"title":"stale"},"baseRevision":1}})
        assert _receive_until_type(h,"ERROR")["payload"]["code"] == "STALE_GRAPH"
        _grant_write(client, code, host["access_token"], guest["user"]["id"])
        writer = _update(g, h, code, {**named,"title":"  Writer's paraboloid  "}, 2)
        assert writer["title"] == "Writer's paraboloid" and writer["meta"]["revision"] == 3
        assert writer["meta"]["updatedBy"] == guest["user"]["id"]
        assert writer["definition"] == created["definition"] and writer["placement"] == created["placement"]
    with room_socket(client, code, guest["access_token"]) as g:
        snapshot = _receive_until_type(g,"BOARD_SNAPSHOT")["payload"]
        persisted = next(item for item in snapshot["graphs"] if item["id"] == created["id"])
        assert persisted["title"] == "Writer's paraboloid" and persisted["meta"]["revision"] == 3
    with _pair(client, code, host["access_token"], guest["access_token"]) as (h, g):
        reset = _update(h, g, code, {**persisted,"title":"   "}, 3)
        assert "title" not in reset and reset["meta"]["revision"] == 4
        assert reset["definition"] == created["definition"] and reset["placement"] == created["placement"]
