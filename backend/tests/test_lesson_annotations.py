"""Graph annotations in the durable lesson: round-trip, compatibility, containment.

The collection is a separate versioned list, so the interesting cases are the
version gates: a client that predates annotations must not delete them, and a
client that predates them must not be able to invent them either.
"""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, register_account
from graph_helpers import curve, graph_spec


def _owner(client: TestClient, label: str = "annotations") -> dict:
    return register_account(
        client, name="Owner", email=f"lesson_{label}@mathclass.edu", role="EDUCATOR"
    )


def _save(
    client: TestClient,
    room_code: str,
    token: str,
    *,
    graphs=None,
    annotations=None,
    schema_version: int | None = None,
    base_revision: int = 0,
):
    body = {
        "elements": [],
        "equations": [],
        "notes": "",
        "base_revision": base_revision,
    }
    if graphs is not None:
        body["graphs"] = graphs
    if annotations is not None:
        body["graph_annotations"] = annotations
    if schema_version is not None:
        body["schema_version"] = schema_version
    return client.put(f"/rooms/{room_code}/lesson", json=body, headers=auth_headers(token))


def _load(client: TestClient, room_code: str, token: str) -> dict:
    response = client.get(f"/rooms/{room_code}/lesson", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return response.json()


def annotation(graph_id: str, **overrides) -> dict:
    data = {
        "id": f"ann_{uuid.uuid4()}",
        "graphId": graph_id,
        "kind": "pen",
        "color": "#2563eb",
        "width": 2,
        "points": [[0, 0], [1, 1], [2, 4]],
    }
    data.update(overrides)
    return data


def test_annotations_round_trip_through_save_and_load(client: TestClient) -> None:
    owner = _owner(client)
    room = create_room(client, owner["access_token"], name="Annotated")
    spec = graph_spec(curves=[curve("x^2")])
    mark = annotation(spec["id"], authorId="usr_not_me", authorName="Not me")

    saved = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        annotations=[mark],
        schema_version=3,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["schema_version"] == 3

    loaded = _load(client, room["room_code"], owner["access_token"])
    assert len(loaded["graph_annotations"]) == 1
    stored = loaded["graph_annotations"][0]
    assert stored["id"] == mark["id"]
    assert stored["graphId"] == spec["id"]
    assert stored["points"] == [[0, 0], [1, 1], [2, 4]]
    # A save round-trips a collection that may legitimately hold marks by several
    # people, so a real author is preserved. An *invented* one is not: an author who
    # is not a member of this room is replaced by the person saving, which is what
    # keeps per-user ownership meaningful without destroying attribution.
    assert stored["authorId"] == owner["user"]["id"]


def test_a_version_two_save_preserves_annotations(client: TestClient) -> None:
    """A client that predates annotations cannot see them, so it must not delete them."""
    owner = _owner(client)
    room = create_room(client, owner["access_token"], name="Compat")
    spec = graph_spec()
    mark = annotation(spec["id"])

    first = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        annotations=[mark],
        schema_version=3,
    )
    assert first.status_code == 200, first.text
    revision = first.json()["revision"]

    second = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        schema_version=2,
        base_revision=revision,
    )
    assert second.status_code == 200, second.text
    # The row stays at 3: it still holds version-3 data.
    assert second.json()["schema_version"] == 3
    assert [item["id"] for item in second.json()["graph_annotations"]] == [mark["id"]]


def test_a_version_one_save_preserves_annotations_too(client: TestClient) -> None:
    owner = _owner(client)
    room = create_room(client, owner["access_token"], name="Compat1")
    spec = graph_spec()
    mark = annotation(spec["id"])

    first = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        annotations=[mark],
        schema_version=3,
    )
    assert first.status_code == 200, first.text

    second = _save(
        client,
        room["room_code"],
        owner["access_token"],
        schema_version=1,
        base_revision=first.json()["revision"],
    )
    assert second.status_code == 200, second.text
    assert [item["id"] for item in second.json()["graph_annotations"]] == [mark["id"]]
    # Graphs are preserved by the same rule, at the same time.
    assert [item["id"] for item in second.json()["graphs"]] == [spec["id"]]


def test_an_older_version_cannot_carry_annotations(client: TestClient) -> None:
    owner = _owner(client)
    room = create_room(client, owner["access_token"], name="BadVersion")
    spec = graph_spec()

    response = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        annotations=[annotation(spec["id"])],
        schema_version=2,
    )
    assert response.status_code == 422
    assert "version 3" in response.text


def test_a_version_three_save_replaces_the_collection(client: TestClient) -> None:
    owner = _owner(client)
    room = create_room(client, owner["access_token"], name="Replace")
    spec = graph_spec()
    first_mark = annotation(spec["id"])
    second_mark = annotation(spec["id"], kind="line", points=[[0, 0], [5, 5]])

    saved = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        annotations=[first_mark],
        schema_version=3,
    )
    assert saved.status_code == 200, saved.text

    replaced = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        annotations=[second_mark],
        schema_version=3,
        base_revision=saved.json()["revision"],
    )
    assert replaced.status_code == 200, replaced.text
    assert [item["id"] for item in replaced.json()["graph_annotations"]] == [
        second_mark["id"]
    ]


def test_an_invalid_annotation_is_refused_and_the_lesson_is_untouched(
    client: TestClient,
) -> None:
    owner = _owner(client)
    room = create_room(client, owner["access_token"], name="Invalid")
    spec = graph_spec()
    mark = annotation(spec["id"])

    good = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        annotations=[mark],
        schema_version=3,
    )
    assert good.status_code == 200, good.text

    bad = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        # A laser is a transient pointer effect and is never stored.
        annotations=[annotation(spec["id"], kind="laser")],
        schema_version=3,
        base_revision=good.json()["revision"],
    )
    assert bad.status_code == 422

    after = _load(client, room["room_code"], owner["access_token"])
    assert after["revision"] == good.json()["revision"]
    assert [item["id"] for item in after["graph_annotations"]] == [mark["id"]]


def test_duplicate_ids_in_one_save_are_refused(client: TestClient) -> None:
    owner = _owner(client)
    room = create_room(client, owner["access_token"], name="Duplicate")
    spec = graph_spec()
    mark = annotation(spec["id"])

    response = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        annotations=[mark, dict(mark)],
        schema_version=3,
    )
    assert response.status_code == 422


def test_a_duplicated_lesson_copies_its_annotations(client: TestClient) -> None:
    owner = _owner(client)
    room = create_room(client, owner["access_token"], name="Copy")
    spec = graph_spec()
    mark = annotation(spec["id"])

    saved = _save(
        client,
        room["room_code"],
        owner["access_token"],
        graphs=[spec],
        annotations=[mark],
        schema_version=3,
    )
    assert saved.status_code == 200, saved.text

    duplicated = client.post(
        f"/rooms/{room['room_code']}/lesson/duplicate",
        headers=auth_headers(owner["access_token"]),
    )
    assert duplicated.status_code in (200, 201), duplicated.text
    copy = duplicated.json()["lesson"]
    assert [item["id"] for item in copy["graph_annotations"]] == [mark["id"]]
    assert copy["revision"] == 1



def test_save_refuses_missing_annotation_target(client: TestClient) -> None:
    owner = _owner(client, "missing_target")
    room = create_room(client, owner["access_token"])
    response = _save(client, room["room_code"], owner["access_token"], graphs=[],
                     annotations=[annotation(f"grf_{uuid.uuid4()}")], schema_version=3)
    assert response.status_code == 422


def test_save_derives_a_new_marks_author_name(client: TestClient) -> None:
    owner = _owner(client, "author_name")
    room = create_room(client, owner["access_token"])
    spec = graph_spec()
    mark = annotation(spec["id"], authorName="Unverified name")
    response = _save(client, room["room_code"], owner["access_token"], graphs=[spec],
                     annotations=[mark], schema_version=3)
    assert response.status_code == 200
    assert response.json()["graph_annotations"][0]["authorName"] == owner["user"]["name"]
