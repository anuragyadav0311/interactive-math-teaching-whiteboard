"""Snapshot authority and state-loss reporting (Batch 2.6).

The server cannot recover a board after a restart - durable lessons are a later
milestone. These tests pin down that it *says so* instead of quietly serving an
empty board as if nothing happened.
"""

from fastapi.testclient import TestClient

from app.websocket.manager import room_manager

from api_helpers import auth_headers, create_room, register_account
from ws_helpers import room_socket


def _teacher(client: TestClient, name: str, email: str) -> dict:
    return register_account(client, name=name, email=email, role="EDUCATOR")


def _receive_until(ws, target: str, tries: int = 15) -> dict:
    for _ in range(tries):
        message = ws.receive_json()
        if message.get("type") == target:
            return message
    raise AssertionError(f"did not receive {target}")


def _element(element_id: str) -> dict:
    return {"id": element_id, "type": "rectangle", "x": 0, "y": 0, "width": 10, "height": 10}


def test_new_room_snapshot_is_authoritatively_empty(client: TestClient) -> None:
    teacher = _teacher(client, "Fresh Owner", "freshowner@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    room_id = room["id"]

    with room_socket(client, room["room_code"], teacher["access_token"]) as ws:
        snapshot = _receive_until(ws, "BOARD_SNAPSHOT")
        payload = snapshot["payload"]

        assert payload["elements"] == []
        assert payload["authority"] == "server"
        assert payload["epoch"]
        # A room that never held content is legitimately empty, not "lost".
        assert payload["stateLost"] is False


def test_snapshot_reports_state_loss_after_a_restart(client: TestClient) -> None:
    teacher = _teacher(client, "Loss Owner", "lossowner@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    room_code = room["room_code"]
    room_id = room["id"]

    with room_socket(client, room_code, teacher["access_token"]) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {"type": "BOARD_UPDATE", "payload": {"elements": [_element("el-1")]}}
        )
        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        stored = _receive_until(ws, "BOARD_SNAPSHOT")
        assert len(stored["payload"]["elements"]) == 1
        assert stored["payload"]["stateLost"] is False

    # Simulate the process losing its in-memory board.
    room_manager.clear_room(room_id)

    with room_socket(client, room_code, teacher["access_token"]) as ws:
        snapshot = _receive_until(ws, "BOARD_SNAPSHOT")
        payload = snapshot["payload"]

        assert payload["elements"] == []
        # The database still remembers the room had content, so this is reported
        # as a loss rather than as an empty new board.
        assert payload["stateLost"] is True
        assert payload["epoch"]


def test_snapshot_epoch_is_stable_within_a_process(client: TestClient) -> None:
    teacher = _teacher(client, "Epoch Owner", "epochowner@mathclass.edu")
    room = create_room(client, teacher["access_token"])

    with room_socket(client, room["room_code"], teacher["access_token"]) as ws:
        first = _receive_until(ws, "BOARD_SNAPSHOT")["payload"]["epoch"]
        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        second = _receive_until(ws, "BOARD_SNAPSHOT")["payload"]["epoch"]

    assert first == second


def test_ending_a_session_releases_the_room_state(client: TestClient) -> None:
    """Ending a session used to leave its board, equations, and highlights resident.

    The room could never be joined again, so that memory was unreachable for the
    lifetime of the process.
    """
    teacher = _teacher(client, "Release Owner", "releaseowner@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    room_code = room["room_code"]
    room_id = room["id"]

    with room_socket(client, room_code, teacher["access_token"]) as ws:
        _receive_until(ws, "BOARD_SNAPSHOT")
        ws.send_json(
            {"type": "BOARD_UPDATE", "payload": {"elements": [_element("el-keep")]}}
        )
        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        assert len(_receive_until(ws, "BOARD_SNAPSHOT")["payload"]["elements"]) == 1

    ended = client.post(f"/rooms/{room_id}/end", headers=auth_headers(teacher["access_token"]))
    assert ended.status_code == 200

    elements, version = room_manager.get_snapshot(room_id)
    assert elements == []
    assert version == 0
    assert room_manager.get_equations(room_id) == []
    assert room_manager.get_highlights(room_id) == {}
    assert room_manager.get_audio_states(room_id) == {}
