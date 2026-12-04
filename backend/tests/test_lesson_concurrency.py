"""Optimistic concurrency has to be decided by the write, not by a read.

The earlier implementation read the revision, compared it, and then wrote. Two
requests that both read revision N could both pass the comparison. These tests
put two writers inside the handler at the same time and assert that exactly one
of them wins, that the loser changes nothing, and that the revision advances by
exactly one.
"""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, register_account
from app.lessons import service


def _teacher_room(client: TestClient):
    owner = register_account(
        client, name="Owner", email="race_owner@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name="Race")
    return owner, room


def _save(client: TestClient, room_code: str, token: str, *, base_revision: int, element_id: str):
    return client.put(
        f"/rooms/{room_code}/lesson",
        json={
            "elements": [{"id": element_id, "type": "rectangle", "x": 1, "y": 2}],
            "equations": [{"id": f"eq-{element_id}", "type": "equation", "latex": "x"}],
            "notes": f"note-{element_id}",
            "base_revision": base_revision,
        },
        headers=auth_headers(token),
    )


def _run_pair(monkeypatch, first, second):
    """Run two calls concurrently, aligned just before the write."""
    barrier = threading.Barrier(2, timeout=10)
    original = service.validate_payload

    def aligned(payload, *args, **kwargs):
        # Both requests are inside the handler before either writes.
        barrier.wait()
        return original(payload, *args, **kwargs)

    monkeypatch.setattr(service, "validate_payload", aligned)

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(first), pool.submit(second)]
        return [future.result(timeout=20) for future in futures]


def test_two_simultaneous_saves_from_the_same_revision(
    client: TestClient, monkeypatch
) -> None:
    owner, room = _teacher_room(client)
    token = owner["access_token"]
    code = room["room_code"]

    assert _save(client, code, token, base_revision=0, element_id="first").status_code == 200

    responses = _run_pair(
        monkeypatch,
        lambda: _save(client, code, token, base_revision=1, element_id="alpha"),
        lambda: _save(client, code, token, base_revision=1, element_id="beta"),
    )

    statuses = sorted(response.status_code for response in responses)
    assert statuses == [200, 409], [response.text for response in responses]

    winner = next(response for response in responses if response.status_code == 200)
    loser = next(response for response in responses if response.status_code == 409)

    # The loser is told exactly where the lesson is, and touches nothing.
    assert loser.json()["detail"]["code"] == "STALE_LESSON"
    assert loser.json()["detail"]["current_revision"] == 2

    stored = client.get(f"/rooms/{code}/lesson", headers=auth_headers(token)).json()
    assert stored["revision"] == 2
    winner_id = winner.json()["elements"][0]["id"]
    assert [element["id"] for element in stored["elements"]] == [winner_id]
    assert [item["id"] for item in stored["equations"]] == [f"eq-{winner_id}"]
    assert stored["notes"] == f"note-{winner_id}"


def test_two_simultaneous_first_saves_create_one_lesson(
    client: TestClient, monkeypatch
) -> None:
    owner, room = _teacher_room(client)
    token = owner["access_token"]
    code = room["room_code"]

    responses = _run_pair(
        monkeypatch,
        lambda: _save(client, code, token, base_revision=0, element_id="alpha"),
        lambda: _save(client, code, token, base_revision=0, element_id="beta"),
    )

    statuses = sorted(response.status_code for response in responses)
    assert statuses == [200, 409], [response.text for response in responses]

    stored = client.get(f"/rooms/{code}/lesson", headers=auth_headers(token)).json()
    assert stored["revision"] == 1
    assert len(stored["elements"]) == 1
    assert stored["elements"][0]["id"] in {"alpha", "beta"}


def test_the_loser_cannot_change_any_field(client: TestClient, monkeypatch) -> None:
    owner, room = _teacher_room(client)
    token = owner["access_token"]
    code = room["room_code"]

    _save(client, code, token, base_revision=0, element_id="first")
    before = client.get(f"/rooms/{code}/lesson", headers=auth_headers(token)).json()

    responses = _run_pair(
        monkeypatch,
        lambda: _save(client, code, token, base_revision=1, element_id="alpha"),
        lambda: _save(client, code, token, base_revision=1, element_id="beta"),
    )
    loser = next(response for response in responses if response.status_code == 409)
    assert loser.json()["detail"]["current_revision"] == 2

    after = client.get(f"/rooms/{code}/lesson", headers=auth_headers(token)).json()
    winner_id = next(
        response for response in responses if response.status_code == 200
    ).json()["elements"][0]["id"]

    # Nothing from the losing payload survived: not elements, equations, notes,
    # title or revision.
    assert after["revision"] == 2
    assert after["notes"] == f"note-{winner_id}"
    assert [element["id"] for element in after["elements"]] == [winner_id]
    assert after["title"] == before["title"]
