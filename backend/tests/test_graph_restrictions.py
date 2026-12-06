"""The optional x restriction travels through the same validated graph contract."""
from copy import deepcopy

import pytest
from fastapi.testclient import TestClient

from api_helpers import auth_headers
from app.graphs.validate import validate_graph_spec
from graph_helpers import curve, graph_spec
from test_graph_events import _receive_until_type, _setup, _snapshot
from ws_helpers import room_socket


@pytest.mark.parametrize("restriction", [
    {"min": 2, "max": 1},
    {"min": 1, "max": 1},
    {"min": 0, "max": 1e-8},
    {"min": -2_000_000, "max": 1},
    {"min": True, "max": 1},
    {"min": "-1", "max": 1},
    {"min": 0, "max": float("inf")},
    {"min": 0, "max": 1, "closed": False},
])
def test_invalid_curve_restrictions_are_refused(restriction: dict) -> None:
    function = curve("x")
    function["restriction"] = restriction
    errors = validate_graph_spec(graph_spec(curves=[function]))
    assert any("restriction" in error.path for error in errors)


def test_distinct_restrictions_survive_socket_and_durable_lesson(client: TestClient) -> None:
    educator, room, student = _setup(client)
    owner_token = educator["access_token"]
    code = room["room_code"]
    first = curve("sin(x)")
    first["restriction"] = {"min": -2, "max": 1}
    spec = graph_spec(curves=[first, curve("cos(x)", curve_id="cur_other")])
    spec["view"]["yMin"] = -2_000_000
    spec["view"]["yMax"] = 2_000_000

    with room_socket(client, code, owner_token) as owner:
        with room_socket(client, code, student["access_token"]) as viewer:
            _receive_until_type(viewer, "BOARD_SNAPSHOT")
            owner.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
            created = _receive_until_type(viewer, "GRAPH_CREATED")["payload"]["graph"]
            assert created["definition"]["curves"][0]["restriction"] == first["restriction"]
            assert "restriction" not in created["definition"]["curves"][1]
            assert created["view"]["yMax"] == 2_000_000

            updated = deepcopy(created)
            updated["definition"]["curves"][1]["restriction"] = {"min": 5, "max": 8}
            owner.send_json({"type": "GRAPH_UPDATED", "payload": {"graph": updated, "baseRevision": 1}})
            received = _receive_until_type(viewer, "GRAPH_UPDATED")["payload"]["graph"]
            actual = _snapshot(viewer)["graphs"][0]
            assert actual == received
            assert actual["definition"]["curves"][1]["restriction"] == {"min": 5, "max": 8}

    headers = auth_headers(owner_token)
    endpoint = f"/rooms/{code}/lesson"
    saved = client.put(endpoint, json={
        "schema_version": 2, "base_revision": 0, "graphs": [actual],
        "elements": [], "equations": [], "notes": "",
    }, headers=headers)
    assert saved.status_code == 200, saved.text
    reopened = client.get(endpoint, headers=headers)
    assert reopened.status_code == 200
    assert reopened.json()["graphs"][0]["definition"] == actual["definition"]
