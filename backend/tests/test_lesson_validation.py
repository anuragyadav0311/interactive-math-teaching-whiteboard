"""Non-finite numbers must be rejected wherever they hide.

``x: NaN`` at the top level was caught; ``points: [[0, NaN]]`` and
``customData: {"scale": Infinity}`` were not, and Python's encoder writes those as
the bare literals ``NaN`` / ``Infinity``. That is not JSON: the browser's
``JSON.parse`` throws and the lesson becomes unreadable. Every case below must
answer a clean 4xx, must not crash while serialising the error, and must leave
the previously saved lesson exactly as it was.
"""

from __future__ import annotations

import json

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, register_account


def _room(client: TestClient):
    owner = register_account(
        client, name="Owner", email="validation_owner@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name="Validation")
    return owner, room


def _put(client: TestClient, code: str, token: str, elements, *, base_revision: int = 0):
    # httpx refuses to *encode* NaN, so the hostile body is written by hand the
    # way a buggy or malicious client would: as the bare JSON literal.
    body = json.dumps(
        {"elements": elements, "equations": [], "notes": "", "base_revision": base_revision},
        allow_nan=True,
    )
    return client.put(
        f"/rooms/{code}/lesson",
        content=body,
        headers={**auth_headers(token), "Content-Type": "application/json"},
    )


def _saved(client: TestClient, code: str, token: str) -> dict:
    return client.get(f"/rooms/{code}/lesson", headers=auth_headers(token)).json()


def test_a_saved_lesson_is_untouched_by_every_rejected_payload(
    client: TestClient,
) -> None:
    owner, room = _room(client)
    token = owner["access_token"]
    code = room["room_code"]

    good = {"id": "kept", "type": "rectangle", "x": 1.5, "y": -2.25}
    assert _put(client, code, token, [good]).status_code == 200
    before = _saved(client, code, token)

    deep: dict = {"value": 1.0}
    for _ in range(40):
        deep = {"nested": deep}

    cases = {
        "top-level NaN": [{"id": "a", "x": float("nan")}],
        "nested NaN in a coordinate array": [
            {"id": "b", "type": "freedraw", "points": [[0, 0], [10, float("nan")]]}
        ],
        "infinity in an element property": [{"id": "c", "customData": {"scale": float("inf")}}],
        "negative infinity in nested metadata": [
            {"id": "d", "meta": {"outer": {"inner": float("-inf")}}}
        ],
        "excessive nesting": [{"id": "e", "customData": deep}],
    }

    for name, elements in cases.items():
        response = _put(client, code, token, elements, base_revision=1)
        assert response.status_code == 422, f"{name}: {response.status_code} {response.text}"
        # The error body has to be JSON the browser can parse.
        body = response.json()
        assert "detail" in body, name
        json.dumps(body)  # raises if a NaN leaked into the error payload

    after = _saved(client, code, token)
    assert after["revision"] == before["revision"]
    assert after["elements"] == before["elements"]


def test_valid_finite_floats_are_accepted(client: TestClient) -> None:
    owner, room = _room(client)
    token = owner["access_token"]

    response = _put(
        client,
        room["room_code"],
        token,
        [{"id": "ok", "type": "rectangle", "x": 1.25, "y": -0.5, "points": [[0.1, 2.75]]}],
    )
    assert response.status_code == 200, response.text
    assert response.json()["elements"][0]["x"] == 1.25


def test_an_oversized_value_array_is_rejected(client: TestClient) -> None:
    owner, room = _room(client)
    token = owner["access_token"]
    code = room["room_code"]

    # One element carrying far more values than the node budget allows.
    huge = {"id": "huge", "type": "freedraw", "points": [[0, 0]] * 250_000}
    response = _put(client, code, token, [huge])

    assert response.status_code in (413, 422), response.status_code
    json.dumps(response.json())


def test_a_value_that_is_not_json_is_refused_by_the_validator() -> None:
    """The walker rejects anything JSON cannot carry, not just bad numbers."""
    import pytest

    from app.lessons.schemas import assert_json_safe

    with pytest.raises(ValueError):
        assert_json_safe({"blob": b"\x00\x01"}, "element")

    with pytest.raises(ValueError):
        assert_json_safe({"nested": {"deep": [[[{"v": object()}]]]}}, "element")
