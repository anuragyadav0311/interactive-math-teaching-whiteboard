"""M8.Q3 section 1 — save acknowledgment and destructive session ending.

These drive the real API (not the frontend) through the ending lifecycle:
prepare freezes participant mutations on both REST and WebSocket, the final
authoritative save is atomic with ``/end/confirm``, a failed/conflicting/
incomplete final save leaves the room ENDING so the host can retry or cancel,
and discarding unsaved work needs the explicit flag.
"""

import base64

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from ws_helpers import receive_until_type, room_socket

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)
PNG_URL = "data:image/png;base64," + base64.b64encode(PNG).decode()


def _image_element(element_id: str, file_id: str) -> dict:
    return {
        "id": element_id,
        "type": "image",
        "x": 0,
        "y": 0,
        "width": 10,
        "height": 10,
        "fileId": file_id,
    }


def _rect(element_id: str) -> dict:
    return {"id": element_id, "type": "rectangle", "x": 0, "y": 0, "width": 10, "height": 10}


def _save(client: TestClient, code: str, token: str, elements: list, *, base_revision: int = 0):
    return client.put(
        f"/rooms/{code}/lesson",
        json={"elements": elements, "equations": [], "notes": "", "base_revision": base_revision},
        headers=auth_headers(token),
    )


def _upload(client: TestClient, code: str, token: str, file_id: str = "file-1"):
    return client.post(
        f"/rooms/{code}/lesson/files",
        json={"file_id": file_id, "data_url": PNG_URL},
        headers=auth_headers(token),
    )


def _setup(client: TestClient, label: str, *, writer: bool = False):
    owner = register_account(
        client, name=f"Owner {label}", email=f"term_owner_{label}@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name=f"Term {label}")
    student = register_account(
        client, name=f"Student {label}", email=f"term_student_{label}@mathclass.edu"
    )
    join_with_invite(client, room["room_code"], owner["access_token"], student["access_token"])
    client.post(
        f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
        headers=auth_headers(owner["access_token"]),
    )
    if writer:
        client.patch(
            f"/rooms/{room['room_code']}/members/{student['user']['id']}/permissions",
            json={"can_write": True},
            headers=auth_headers(owner["access_token"]),
        )
    outsider = register_account(
        client, name=f"Outsider {label}", email=f"term_outsider_{label}@mathclass.edu"
    )
    return owner, room, student, outsider


def test_prepare_freezes_ws_and_participant_uploads_but_keeps_host_final_save(
    client: TestClient,
) -> None:
    owner, room, student, _ = _setup(client, "freeze", writer=True)
    code = room["room_code"]
    owner_headers = auth_headers(owner["access_token"])
    student_headers = auth_headers(student["access_token"])

    with room_socket(client, code, owner["access_token"]) as owner_ws:
        receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        with room_socket(client, code, student["access_token"]) as student_ws:
            receive_until_type(student_ws, "BOARD_SNAPSHOT")

            prepared = client.post(f"/rooms/{code}/end/prepare", headers=owner_headers)
            assert prepared.status_code == 200, prepared.text
            assert prepared.json()["status"] == "ENDING"
            assert prepared.json()["active"] is True

            ending_notice = receive_until_type(owner_ws, "MEETING_ENDING")
            assert ending_notice["type"] == "MEETING_ENDING"

            # A participant socket that was admitted before the freeze cannot
            # mutate the board once the room is ENDING.
            student_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": code,
                    "payload": {"elements": [_rect("late")]},
                }
            )
            refusal = receive_until_type(student_ws, "ERROR")
            assert refusal["payload"]["code"] == "ROOM_ENDING"

            # ...and a writer's REST upload is refused at the same boundary.
            assert _upload(client, code, student["access_token"]).status_code == 409

            # The host settles pending images and persists the final revision.
            assert _upload(client, code, owner["access_token"], "img-final").status_code == 201
            final = _save(
                client,
                code,
                owner["access_token"],
                [_rect("final"), _image_element("pic", "img-final")],
            )
            assert final.status_code == 200, final.text
            assert final.json()["missing_file_ids"] == []
            assert final.json()["revision"] == 1

            # The test's own context managers close cleanly; the host's final
            # save is the only accepted mutation while the room is ENDING.
            assert (
                client.get(f"/rooms/{code}", headers=owner_headers).json()["status"]
                == "ENDING"
            )


def test_new_connection_during_ending_is_rejected(client: TestClient) -> None:
    owner, room, _, _ = _setup(client, "ending-connect")
    code = room["room_code"]
    assert _save(client, code, owner["access_token"], [_rect("a")]).status_code == 200
    assert (
        client.post(f"/rooms/{code}/end/prepare", headers=auth_headers(owner["access_token"])).status_code
        == 200
    )
    with client.websocket_connect(f"/ws/rooms/{code}") as ws:
        ws.send_json({"type": "AUTH", "ticket": "no-ticket"})
        with pytest_raises_disconnect():
            ws.receive_json()


def pytest_raises_disconnect():
    import pytest

    return pytest.raises(WebSocketDisconnect)


def test_confirm_saves_final_lesson_and_closes_room(client: TestClient) -> None:
    owner, room, student, outsider = _setup(client, "confirm", writer=True)
    code = room["room_code"]
    owner_headers = auth_headers(owner["access_token"])
    student_headers = auth_headers(student["access_token"])

    assert (
        client.post(f"/rooms/{code}/end/prepare", headers=owner_headers).status_code == 200
    )
    final_payload = {
        "elements": [_rect("board-final")],
        "equations": [],
        "notes": "",
        "base_revision": 0,
    }
    confirmed = client.post(
        f"/rooms/{code}/end/confirm",
        json={"final_lesson": final_payload},
        headers=owner_headers,
    )
    assert confirmed.status_code == 200, confirmed.text
    body = confirmed.json()
    assert body["status"] == "ENDED"
    assert body["active"] is False

    saved = client.get(f"/rooms/{code}/lesson", headers=owner_headers)
    assert saved.status_code == 200
    assert saved.json()["revision"] == 1
    assert [element["id"] for element in saved.json()["elements"]] == ["board-final"]

    # The server-side boundary outlives the request: no mutation path accepts
    # work once the room is ENDED.
    assert _save(client, code, owner["access_token"], [_rect("after")], base_revision=1).status_code == 409
    assert _upload(client, code, owner["access_token"]).status_code == 409
    assert _upload(client, code, student["access_token"]).status_code == 409
    assert (
        client.post(f"/rooms/{code}/end/cancel", headers=owner_headers).status_code == 409
    )
    assert (
        client.post(f"/rooms/{code}/end/prepare", headers=student_headers).status_code == 403
    )
    assert (
        client.post(f"/rooms/{code}/end/prepare", headers=auth_headers(outsider["access_token"])).status_code
        in (403, 404)
    )
    # Ended confirmation is idempotent (retry after a dropped response).
    again = client.post(
        f"/rooms/{code}/end/confirm", json={"discard_unsaved": True}, headers=owner_headers
    )
    assert again.status_code == 200
    assert again.json()["status"] == "ENDED"


def test_confirm_without_final_or_explicit_discard_is_refused_then_cancel_restores(
    client: TestClient,
) -> None:
    owner, room, student, _ = _setup(client, "cancel", writer=True)
    code = room["room_code"]
    owner_headers = auth_headers(owner["access_token"])
    assert _save(client, code, owner["access_token"], [_rect("saved")]).status_code == 200
    assert client.post(f"/rooms/{code}/end/prepare", headers=owner_headers).status_code == 200

    refused = client.post(f"/rooms/{code}/end/confirm", json={}, headers=owner_headers)
    assert refused.status_code == 409, refused.text
    assert refused.json()["detail"]["code"] == "UNSAVED_WORK"

    room_after = client.get(f"/rooms/{code}", headers=owner_headers)
    assert room_after.status_code == 200
    assert room_after.json()["status"] == "ENDING"

    cancelled = client.post(f"/rooms/{code}/end/cancel", headers=owner_headers)
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "ACTIVE"
    assert cancelled.json()["active"] is True

    # After cancel the participant can mutate again: a peer socket receives the
    # update instead of a ROOM_ENDING refusal.
    with room_socket(client, code, owner["access_token"]) as owner_ws:
        owner_scene = receive_until_type(owner_ws, "BOARD_SNAPSHOT")["payload"]["elements"]
        assert [el["id"] for el in owner_scene] == ["saved"]
        with room_socket(client, code, student["access_token"]) as student_ws:
            writer_scene = receive_until_type(student_ws, "BOARD_SNAPSHOT")["payload"]["elements"]
            assert [el["id"] for el in writer_scene] == ["saved"]
            student_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": code,
                    "payload": {"elements": [_rect("resumed")]},
                }
            )
            update = receive_until_type(owner_ws, "BOARD_UPDATE")
            assert [el["id"] for el in update["payload"]["elements"]] == ["saved", "resumed"]


def test_stale_final_lesson_keeps_room_ending_and_retry_succeeds(client: TestClient) -> None:
    owner, room, _, _ = _setup(client, "stale")
    code = room["room_code"]
    owner_headers = auth_headers(owner["access_token"])
    assert _save(client, code, owner["access_token"], [_rect("rev1")]).status_code == 200
    assert client.post(f"/rooms/{code}/end/prepare", headers=owner_headers).status_code == 200

    # The host settles another save while ending (final authoritative save).
    second = _save(client, code, owner["access_token"], [_rect("rev2")], base_revision=1)
    assert second.status_code == 200
    assert second.json()["revision"] == 2

    stale = client.post(
        f"/rooms/{code}/end/confirm",
        json={
            "final_lesson": {
                "elements": [_rect("stale")],
                "equations": [],
                "notes": "",
                "base_revision": 1,
            }
        },
        headers=owner_headers,
    )
    assert stale.status_code == 409, stale.text
    assert stale.json()["detail"]["code"] == "STALE_LESSON"

    still_ending = client.get(f"/rooms/{code}", headers=owner_headers).json()
    assert still_ending["status"] == "ENDING"
    assert still_ending["active"] is True

    retried = client.post(
        f"/rooms/{code}/end/confirm",
        json={
            "final_lesson": {
                "elements": [_rect("rev3")],
                "equations": [],
                "notes": "",
                "base_revision": 2,
            }
        },
        headers=owner_headers,
    )
    assert retried.status_code == 200, retried.text
    assert retried.json()["status"] == "ENDED"
    saved = client.get(f"/rooms/{code}/lesson", headers=owner_headers).json()
    assert [el["id"] for el in saved["elements"]] == ["rev3"]


def test_missing_attachment_blocks_confirm_until_uploaded(client: TestClient) -> None:
    owner, room, _, _ = _setup(client, "missing-image")
    code = room["room_code"]
    owner_headers = auth_headers(owner["access_token"])
    assert client.post(f"/rooms/{code}/end/prepare", headers=owner_headers).status_code == 200

    payload = {
        "elements": [_image_element("pic", "img-1")],
        "equations": [],
        "notes": "",
        "base_revision": 0,
    }
    blocked = client.post(
        f"/rooms/{code}/end/confirm", json={"final_lesson": payload}, headers=owner_headers
    )
    assert blocked.status_code == 409, blocked.text
    detail = blocked.json()["detail"]
    assert detail["code"] == "MISSING_ATTACHMENTS"
    assert detail["missing_file_ids"] == ["img-1"]
    assert client.get(f"/rooms/{code}", headers=owner_headers).json()["status"] == "ENDING"

    # Retry without another drawing edit: upload the pending image, then confirm
    # with the same final payload. The failed attempt must not have bumped the revision.
    assert _upload(client, code, owner["access_token"], "img-1").status_code == 201
    confirmed = client.post(
        f"/rooms/{code}/end/confirm", json={"final_lesson": payload}, headers=owner_headers
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["status"] == "ENDED"
    saved = client.get(f"/rooms/{code}/lesson", headers=owner_headers).json()
    assert saved["revision"] == 1
    assert saved["missing_file_ids"] == []
    assert client.get(
        f"/rooms/{code}/lesson/files/img-1", headers=owner_headers
    ).content == PNG


def test_explicit_discard_ends_without_overwriting_last_saved_revision(client: TestClient) -> None:
    owner, room, _, _ = _setup(client, "discard")
    code = room["room_code"]
    owner_headers = auth_headers(owner["access_token"])
    assert _save(client, code, owner["access_token"], [_rect("kept")]).status_code == 200
    assert client.post(f"/rooms/{code}/end/prepare", headers=owner_headers).status_code == 200

    refused = client.post(f"/rooms/{code}/end/confirm", json={}, headers=owner_headers)
    assert refused.status_code == 409
    discarded = client.post(
        f"/rooms/{code}/end/confirm", json={"discard_unsaved": True}, headers=owner_headers
    )
    assert discarded.status_code == 200
    assert discarded.json()["status"] == "ENDED"
    saved = client.get(f"/rooms/{code}/lesson", headers=owner_headers).json()
    assert saved["revision"] == 1
    assert [el["id"] for el in saved["elements"]] == ["kept"]

def test_end_without_first_save_requires_consent_for_live_drawing(client: TestClient) -> None:
    owner, room, _, _ = _setup(client, "first-live")
    code = room["room_code"]
    token = owner["access_token"]
    headers = auth_headers(token)
    with room_socket(client, code, token) as ws:
        receive_until_type(ws, "BOARD_SNAPSHOT")
        ws.send_json({
            "type": "BOARD_UPDATE",
            "roomId": code,
            "payload": {"elements": [_rect("first-drawing")], "operationId": "first-work",
                        "baseRevision": 0},
        })
        assert receive_until_type(ws, "BOARD_ACK")["payload"]["applied"]
        assert client.get(f"/rooms/{code}/lesson", headers=headers).status_code == 404
        prepared = client.post(f"/rooms/{code}/end/prepare", headers=headers)
        assert prepared.json()["status"] == "ENDING"
        no_consent = client.post(f"/rooms/{code}/end/confirm", headers=headers, json={})
        assert no_consent.status_code == 409, no_consent.text
        assert no_consent.json()["detail"]["code"] == "UNSAVED_WORK"
        cancelled = client.post(f"/rooms/{code}/end/cancel", headers=headers)
        assert cancelled.json()["status"] == "ACTIVE"
        ws.send_json({"type": "BOARD_REQUEST", "roomId": code, "payload": {}})
        snapshot = receive_until_type(ws, "BOARD_SNAPSHOT")
        assert [element["id"] for element in snapshot["payload"]["elements"]] == ["first-drawing"]

    prepared = client.post(f"/rooms/{code}/end/prepare", headers=headers)
    assert prepared.json()["status"] == "ENDING"
    discarded = client.post(
        f"/rooms/{code}/end/confirm", headers=headers, json={"discard_unsaved": True},
    )
    assert discarded.json()["status"] == "ENDED"
