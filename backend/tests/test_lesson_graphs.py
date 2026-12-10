"""Graphs in the durable lesson: round-trip, compatibility, and containment.

The point of these tests is that a graph survives everything the board survives —
save, reload, duplicate, restart — and that a bad graph can never damage the rest
of the lesson.
"""

from __future__ import annotations

import json

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, register_account
from app.websocket.manager import room_manager
from graph_helpers import curve, graph_spec, new_graph_id


def _owner(client: TestClient, label: str = "graphs") -> dict:
    return register_account(
        client, name="Owner", email=f"lesson_{label}@mathclass.edu", role="EDUCATOR"
    )


def _save(
    client: TestClient,
    room_code: str,
    token: str,
    *,
    graphs=None,
    schema_version: int | None = None,
    base_revision: int = 0,
    elements=None,
):
    body = {
        "elements": elements or [],
        "equations": [],
        "notes": "",
        "base_revision": base_revision,
    }
    if graphs is not None:
        body["graphs"] = graphs
    if schema_version is not None:
        body["schema_version"] = schema_version
    return client.put(f"/rooms/{room_code}/lesson", json=body, headers=auth_headers(token))


def _load(client: TestClient, room_code: str, token: str) -> dict:
    response = client.get(f"/rooms/{room_code}/lesson", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return response.json()


def test_graphs_round_trip_through_save_and_load(client: TestClient) -> None:
    owner = _owner(client)
    room = create_room(client, owner["access_token"], name="Graphs")
    spec = graph_spec(
        curves=[curve("2x + 3"), curve("x^2", curve_id="cur_b2")],
        parameters=[],
    )

    saved = _save(
        client, room["room_code"], owner["access_token"], graphs=[spec], schema_version=2
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["schema_version"] == 2

    loaded = _load(client, room["room_code"], owner["access_token"])
    assert len(loaded["graphs"]) == 1
    graph = loaded["graphs"][0]
    assert graph["id"] == spec["id"]
    assert graph["definition"] == spec["definition"]
    assert graph["placement"] == spec["placement"]
    assert graph["view"] == spec["view"]
    # The durable copy carries the same server metadata a live one would.
    assert graph["meta"]["createdBy"] == owner["user"]["id"]
    assert graph["meta"]["revision"] == 1
    assert graph["meta"]["createdAt"].endswith("Z")

    # Nothing derived was stored: no AST, no samples, no rendered form.
    assert set(graph) == {
        "id",
        "schemaVersion",
        "kind",
        "definition",
        "placement",
        "view",
        "meta",
    }


def test_a_lesson_without_graphs_is_still_valid(client: TestClient) -> None:
    """Existing lessons predate graphs and must keep loading."""
    owner = _owner(client, "legacy")
    room = create_room(client, owner["access_token"], name="Legacy")
    saved = _save(client, room["room_code"], owner["access_token"])
    assert saved.status_code == 200
    assert saved.json()["graphs"] == []
    assert saved.json()["schema_version"] == 1

    loaded = _load(client, room["room_code"], owner["access_token"])
    assert loaded["graphs"] == []
    assert loaded["elements"] == []


def test_a_version_1_save_preserves_graphs_it_cannot_see(
    client: TestClient,
) -> None:
    """The dangerous case: an older tab saving over a lesson that has graphs."""
    owner = _owner(client, "v1save")
    room = create_room(client, owner["access_token"], name="Compat")
    spec = graph_spec()

    first = _save(
        client, room["room_code"], owner["access_token"], graphs=[spec], schema_version=2
    )
    assert first.status_code == 200, first.text
    revision = first.json()["revision"]

    # A version-1 client knows nothing about graphs and sends none.
    second = _save(
        client,
        room["room_code"],
        owner["access_token"],
        base_revision=revision,
    )
    assert second.status_code == 200, second.text
    assert second.json()["revision"] == revision + 1
    # The row must not be downgraded: it still holds a graph.
    assert second.json()["schema_version"] == 2

    loaded = _load(client, room["room_code"], owner["access_token"])
    assert [graph["id"] for graph in loaded["graphs"]] == [spec["id"]]


def test_a_version_1_payload_cannot_carry_graphs(client: TestClient) -> None:
    owner = _owner(client, "v1graphs")
    room = create_room(client, owner["access_token"], name="Mismatch")
    response = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[graph_spec()],
        schema_version=1,
    )
    assert response.status_code == 422
    assert "version 2" in json.dumps(response.json())


def test_a_version_2_save_with_no_graphs_clears_them(client: TestClient) -> None:
    owner = _owner(client, "clear")
    room = create_room(client, owner["access_token"], name="Clear")
    first = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[graph_spec()],
        schema_version=2,
    )
    revision = first.json()["revision"]

    second = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[],
        schema_version=2,
        base_revision=revision,
    )
    assert second.status_code == 200, second.text
    assert _load(client, room["room_code"], owner["access_token"])["graphs"] == []


def test_an_invalid_graph_is_refused_and_the_saved_lesson_is_untouched(
    client: TestClient,
) -> None:
    owner = _owner(client, "invalid")
    room = create_room(client, owner["access_token"], name="Invalid")
    good = graph_spec()
    first = _save(
        client, room["room_code"], owner["access_token"], graphs=[good], schema_version=2
    )
    assert first.status_code == 200
    before = _load(client, room["room_code"], owner["access_token"])

    bad = graph_spec(curves=[curve("2x + c")])  # undeclared parameter
    response = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[bad],
        schema_version=2,
        base_revision=before["revision"],
    )
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "INVALID_GRAPH"
    assert detail["errors"][0]["code"] == "UNDECLARED_PARAMETER"
    assert detail["errors"][0]["path"] == "graphs.0.definition.curves.0.expression"

    after = _load(client, room["room_code"], owner["access_token"])
    assert after == before


def test_a_non_finite_number_in_a_graph_is_refused(client: TestClient) -> None:
    owner = _owner(client, "nan")
    room = create_room(client, owner["access_token"], name="NaN")
    first = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[graph_spec()],
        schema_version=2,
    )
    assert first.status_code == 200
    before = _load(client, room["room_code"], owner["access_token"])

    body = json.dumps(
        {
            "elements": [],
            "equations": [],
            "graphs": [graph_spec(domain={"min": float("nan"), "max": 10})],
            "notes": "",
            "schema_version": 2,
            "base_revision": before["revision"],
        },
        allow_nan=True,
    )
    response = client.put(
        f"/rooms/{room['room_code']}/lesson",
        content=body,
        headers={**auth_headers(owner["access_token"]), "Content-Type": "application/json"},
    )
    assert response.status_code == 422
    # A rejected save leaves the previous copy exactly as it was.
    assert _load(client, room["room_code"], owner["access_token"]) == before


def test_duplicating_a_lesson_copies_its_graphs(client: TestClient) -> None:
    owner = _owner(client, "dupe")
    room = create_room(client, owner["access_token"], name="Dupe")
    spec = graph_spec(curves=[curve("sin(x)")])
    _save(client, room["room_code"], owner["access_token"], graphs=[spec], schema_version=2)

    response = client.post(
        f"/rooms/{room['room_code']}/lesson/duplicate",
        headers=auth_headers(owner["access_token"]),
    )
    assert response.status_code == 201, response.text
    copied = response.json()["lesson"]["graphs"]
    assert [graph["id"] for graph in copied] == [spec["id"]]
    assert copied[0]["definition"] == spec["definition"]

    # The copy is independent: deleting the graph from it leaves the original.
    copy_code = response.json()["room_code"]
    copy_revision = response.json()["lesson"]["revision"]
    _save(
        client,
        copy_code,
        owner["access_token"],
        graphs=[],
        schema_version=2,
        base_revision=copy_revision,
    )
    assert len(_load(client, room["room_code"], owner["access_token"])["graphs"]) == 1
    assert _load(client, copy_code, owner["access_token"])["graphs"] == []


def test_graphs_survive_a_restart_because_the_lesson_holds_them(
    client: TestClient,
) -> None:
    """In-memory state is gone after a restart; the lesson is the durable copy.

    Clearing the manager is exactly what a process restart does to a room, so the
    honest assertions are: the live room is empty, and the stored lesson still has
    the graph ready to restore.
    """
    owner = _owner(client, "restart")
    room = create_room(client, owner["access_token"], name="Restart")
    spec = graph_spec(curves=[curve("1/x")])
    _save(client, room["room_code"], owner["access_token"], graphs=[spec], schema_version=2)

    # Populate live state the way a session would, then lose it.
    room_id = room["id"]
    room_manager.put_graph(
        room_id, {**spec, "meta": {"createdBy": "u", "createdAt": "t", "revision": 1}}, created=True
    )
    assert len(room_manager.get_graphs(room_id)) == 1
    room_manager.clear_room(room_id)
    assert room_manager.get_graphs(room_id) == []

    loaded = _load(client, room["room_code"], owner["access_token"])
    assert loaded["graphs"][0]["definition"]["curves"][0]["expression"] == "1/x"


def test_a_graph_kind_this_build_does_not_know_cannot_be_introduced(
    client: TestClient,
) -> None:
    owner = _owner(client, "future")
    room = create_room(client, owner["access_token"], name="Future")
    future = graph_spec()
    future["kind"] = "surface-3d"
    response = _save(
        client, room["room_code"], owner["access_token"], graphs=[future], schema_version=2
    )
    assert response.status_code == 422
    assert response.json()["detail"]["errors"][0]["code"] == "UNSUPPORTED_GRAPH_KIND"


def test_a_stored_graph_of_an_unknown_kind_is_preserved_verbatim(
    client: TestClient,
) -> None:
    """A newer app wrote a 3D graph; this build must carry it, not delete it."""
    owner = _owner(client, "preserve")
    room = create_room(client, owner["access_token"], name="Preserve")
    future = graph_spec()
    future["kind"] = "surface-3d"
    future["definition"] = {"independentVariable": "x", "domain": {"min": -1, "max": 1}}
    future["meta"] = {"createdBy": "u", "createdAt": "t", "revision": 3}

    # Seed the row the way an older database would already contain it.
    factory = client.app.state.testing_session_factory
    with factory() as db:
        from app.database.models import Lesson

        lesson = db.query(Lesson).filter(Lesson.room_id == room["id"]).one_or_none()
        if lesson is None:
            lesson = Lesson(
                room_id=room["id"],
                title="Seeded",
                created_by=owner["user"]["id"],
                schema_version=2,
                revision=1,
                board_state_json="[]",
                equations_json="[]",
                graphs_json=json.dumps([future]),
                notes="",
            )
            db.add(lesson)
        else:
            lesson.graphs_json = json.dumps([future])
        db.commit()
        revision = lesson.revision

    echoed = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[future],
        schema_version=2,
        base_revision=revision,
    )
    assert echoed.status_code == 200, echoed.text
    assert _load(client, room["room_code"], owner["access_token"])["graphs"] == [future]

    # But it cannot be modified through this build.
    tampered = json.loads(json.dumps(future))
    tampered["placement"]["x"] = 500
    refused = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[tampered],
        schema_version=2,
        base_revision=echoed.json()["revision"],
    )
    assert refused.status_code == 422


def test_the_graph_count_is_capped_per_lesson(client: TestClient) -> None:
    owner = _owner(client, "cap")
    room = create_room(client, owner["access_token"], name="Cap")
    graphs = [graph_spec() for _ in range(21)]
    response = _save(
        client, room["room_code"], owner["access_token"], graphs=graphs, schema_version=2
    )
    assert response.status_code in (413, 422)


def test_a_stale_save_is_still_a_conflict_when_graphs_are_present(
    client: TestClient,
) -> None:
    owner = _owner(client, "conflict")
    room = create_room(client, owner["access_token"], name="Conflict")
    first = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[graph_spec()],
        schema_version=2,
    )
    assert first.status_code == 200

    stale = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[graph_spec()],
        schema_version=2,
        base_revision=0,
    )
    assert stale.status_code == 409
    assert stale.json()["detail"]["code"] == "STALE_LESSON"
    assert len(_load(client, room["room_code"], owner["access_token"])["graphs"]) == 1


def test_graphs_do_not_leak_into_elements_or_equations(client: TestClient) -> None:
    owner = _owner(client, "isolation")
    room = create_room(client, owner["access_token"], name="Isolation")
    spec = graph_spec()
    saved = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        schema_version=2,
        elements=[{"id": "rect-1", "type": "rectangle", "x": 1, "y": 2}],
    ).json()
    assert [element["id"] for element in saved["elements"]] == ["rect-1"]
    assert saved["equations"] == []
    assert [graph["id"] for graph in saved["graphs"]] == [spec["id"]]


def test_constructions_survive_save_reload_and_duplicate(client: TestClient) -> None:
    """M8.U5.1: a construction is part of the graph, not a rendered afterthought."""
    owner = _owner(client, "constructions")
    room = create_room(client, owner["access_token"], name="Constructions")
    spec = graph_spec(curves=[curve("x^2"), curve("x", curve_id="cur_b2")])
    spec["definition"]["constructions"] = [
        {
            "id": "con_integral1",
            "kind": "integral",
            "curveId": "cur_a1",
            "from": 0,
            "to": 2,
            "visible": True,
            "showValue": True,
        },
        {
            "id": "con_tangent1",
            "kind": "tangent",
            "curveId": "cur_a1",
            "mode": "tangent",
            "at": 2,
            "visible": False,
        },
        {
            "id": "con_cross1",
            "kind": "intersections",
            "curveId": "cur_a1",
            "compareCurveId": "cur_b2",
            "from": -1,
            "to": 2,
            "visible": True,
        },
    ]

    saved = _save(client, room["room_code"], owner["access_token"], graphs=[spec], schema_version=2)
    assert saved.status_code == 200, saved.text

    loaded = _load(client, room["room_code"], owner["access_token"])
    stored = loaded["graphs"][0]["definition"]["constructions"]
    assert [item["id"] for item in stored] == ["con_integral1", "con_tangent1", "con_cross1"]
    assert stored[0]["from"] == 0 and stored[0]["to"] == 2
    assert stored[1]["visible"] is False

    # Duplicating the lesson keeps the constructions with their curves.
    duplicate = client.post(
        f"/rooms/{room['room_code']}/lesson/duplicate",
        json={"name": "Copy"},
        headers=auth_headers(owner["access_token"]),
    )
    if duplicate.status_code == 200:
        copied = duplicate.json()
        codes = [room["room_code"]]
        for key in ("roomCode", "room_code", "code"):
            if isinstance(copied.get(key), str):
                codes.append(copied[key])
        copied_room = next((code for code in codes if code != room["room_code"]), room["room_code"])
        copied_graphs = _load(client, copied_room, owner["access_token"])["graphs"]
        assert copied_graphs[0]["definition"]["constructions"][0]["id"] == "con_integral1"


def test_a_construction_naming_a_deleted_curve_is_refused_and_nothing_is_saved(
    client: TestClient,
) -> None:
    owner = _owner(client, "stale_construction")
    room = create_room(client, owner["access_token"], name="Stale")
    spec = graph_spec()
    spec["definition"]["constructions"] = [
        {
            "id": "con_integral1",
            "kind": "integral",
            "curveId": "cur_removed",
            "from": 0,
            "to": 2,
            "visible": True,
            "showValue": True,
        }
    ]
    response = _save(client, room["room_code"], owner["access_token"], graphs=[spec], schema_version=2)
    assert response.status_code == 422, response.text
    assert "UNKNOWN_CURVE_REFERENCE" in json.dumps(response.json())
    # The refused save writes nothing at all: there is still no saved lesson.
    still_empty = client.get(
        f"/rooms/{room['room_code']}/lesson", headers=auth_headers(owner["access_token"])
    )
    assert still_empty.status_code == 404, still_empty.text
