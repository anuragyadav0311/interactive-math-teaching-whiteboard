"""Multi-client collaboration: convergence, reconnect, version ordering.

These cover the parts of M5 that only appear with more than one participant:

* every admitted client converges on the same board for a given update;
* a reconnecting client is handed the *current* snapshot, not a stale one;
* the server's board version never regresses, so a late request cannot resurrect
  an older board;
* write permission stays authoritative for board mutations across clients.
"""

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from ws_helpers import room_socket, receive_until_type as _receive_until_type


def _setup(client: TestClient, *, label: str, student_count: int = 2):
    owner = register_account(
        client, name=f"Owner {label}", email=f"multi_owner_{label}@mathclass.edu", role="EDUCATOR"
    )
    room = create_room(client, owner["access_token"], name=f"Multi {label}")
    students = []
    for index in range(student_count):
        student = register_account(
            client,
            name=f"Student {index} {label}",
            email=f"multi_student_{index}_{label}@mathclass.edu",
        )
        join_with_invite(
            client, room["room_code"], owner["access_token"], student["access_token"]
        )
        client.post(
            f"/rooms/{room['room_code']}/members/{student['user']['id']}/admit",
            headers=auth_headers(owner["access_token"]),
        )
        students.append(student)
    return owner, room, students


def _rectangle(element_id: str) -> dict:
    return {"id": element_id, "type": "rectangle", "x": 0, "y": 0, "width": 10, "height": 10}


def test_three_clients_converge_on_the_same_board(client: TestClient) -> None:
    owner, room, students = _setup(client, label="converge")

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], students[0]["access_token"]) as s0:
            _receive_until_type(s0, "BOARD_SNAPSHOT")
            with room_socket(client, room["room_code"], students[1]["access_token"]) as s1:
                _receive_until_type(s1, "BOARD_SNAPSHOT")

                owner_ws.send_json(
                    {
                        "type": "BOARD_UPDATE",
                        "roomId": room["room_code"],
                        "payload": {"elements": [_rectangle("a"), _rectangle("b")]},
                    }
                )

                for ws in (s0, s1):
                    update = _receive_until_type(ws, "BOARD_UPDATE")
                    ids = [element["id"] for element in update["payload"]["elements"]]
                    assert ids == ["a", "b"]
                    # Both clients are told the same server version.
                    assert update["payload"]["version"] == 1


def test_reconnect_receives_the_latest_snapshot(client: TestClient) -> None:
    owner, room, students = _setup(client, label="reconnect", student_count=1)

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], students[0]["access_token"]) as s0:
            _receive_until_type(s0, "BOARD_SNAPSHOT")

            owner_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": room["room_code"],
                    "payload": {"elements": [_rectangle("kept")]},
                }
            )
            _receive_until_type(s0, "BOARD_UPDATE")

        # The student's socket closed. Reconnecting must recover what was drawn,
        # not an empty board.
        with room_socket(client, room["room_code"], students[0]["access_token"]) as rejoined:
            snapshot = _receive_until_type(rejoined, "BOARD_SNAPSHOT")
            ids = [element["id"] for element in snapshot["payload"]["elements"]]
            assert ids == ["kept"]
            assert snapshot["payload"]["version"] == 1
            assert snapshot["payload"]["stateLost"] is False


def test_version_never_regresses_across_requests(client: TestClient) -> None:
    owner, room, _students = _setup(client, label="monotonic", student_count=0)

    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        first = _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        assert first["payload"]["version"] == 0

        for expected in (1, 2):
            owner_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": room["room_code"],
                    "payload": {"elements": [_rectangle(f"v{expected}")]},
                }
            )
            owner_ws.send_json(
                {"type": "BOARD_REQUEST", "roomId": room["room_code"], "payload": {}}
            )
            snapshot = _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
            assert snapshot["payload"]["version"] == expected
            assert snapshot["payload"]["elements"][0]["id"] == f"v{expected}"


def test_write_permission_is_enforced_per_client(client: TestClient) -> None:
    owner, room, students = _setup(client, label="perms", student_count=1)
    student = students[0]

    with room_socket(client, room["room_code"], student["access_token"]) as student_ws:
        _receive_until_type(student_ws, "BOARD_SNAPSHOT")

        # View-only by default: the board mutation is refused server-side.
        student_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room["room_code"],
                "payload": {"elements": [_rectangle("nope")]},
            }
        )
        error = _receive_until_type(student_ws, "ERROR")
        assert error["payload"]["code"] == "FORBIDDEN_WRITE"

        client.patch(
            f"/rooms/{room['room_code']}/members/{student['user']['id']}/permissions",
            json={"can_write": True},
            headers=auth_headers(owner["access_token"]),
        )
        _receive_until_type(student_ws, "PERMISSION_CHANGED")

        student_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room["room_code"],
                "payload": {"elements": [_rectangle("allowed")]},
            }
        )
        # The sender is not echoed its own update; the server accepted it, which
        # is observable through the next snapshot.
        student_ws.send_json(
            {"type": "BOARD_REQUEST", "roomId": room["room_code"], "payload": {}}
        )
        snapshot = _receive_until_type(student_ws, "BOARD_SNAPSHOT")
        assert [e["id"] for e in snapshot["payload"]["elements"]] == ["allowed"]


# ---------------------------------------------------------------------------
# M8.Q2 — authoritative native-board collaboration integrity (B-01/B-02/B-03/B-18)
# ---------------------------------------------------------------------------


def _versioned(element_id: str, version: int, nonce: int, **extra) -> dict:
    element = {
        "id": element_id,
        "type": "rectangle",
        "x": 0,
        "y": 0,
        "width": 10,
        "height": 10,
        "version": version,
        "versionNonce": nonce,
        "index": "a0",
        "isDeleted": False,
    }
    element.update(extra)
    return element


def _board_update(client, room_code, elements, *, base_revision, operation_id, mode=None):
    payload = {
        "elements": elements,
        "baseRevision": base_revision,
        "operationId": operation_id,
    }
    if mode is not None:
        payload["mode"] = mode
    client.send_json(
        {
            "type": "BOARD_UPDATE",
            "roomId": room_code,
            "payload": payload,
        }
    )


def test_concurrent_incremental_updates_preserve_independent_elements(
    client: TestClient,
) -> None:
    """B-01/B-02: two writers draw from the same base without waiting for each other."""
    owner, room, students = _setup(client, label="q2merge")
    writer = students[0]
    client.patch(
        f"/rooms/{room['room_code']}/members/{writer['user']['id']}/permissions",
        json={"can_write": True},
        headers=auth_headers(owner["access_token"]),
    )
    with room_socket(client, room["room_code"], owner["access_token"]) as owner_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        with room_socket(client, room["room_code"], writer["access_token"]) as writer_ws:
            _receive_until_type(writer_ws, "BOARD_SNAPSHOT")

            _board_update(
                owner_ws,
                room["room_code"],
                [_versioned("owner-shape", 1, 10)],
                base_revision=0,
                operation_id="q2-owner-draw",
            )
            _board_update(
                writer_ws,
                room["room_code"],
                [_versioned("student-shape", 1, 11)],
                base_revision=0,
                operation_id="q2-student-draw",
            )

            owner_ack = _receive_until_type(owner_ws, "BOARD_ACK")
            writer_ack = _receive_until_type(writer_ws, "BOARD_ACK")
            assert owner_ack["payload"]["applied"] is True
            assert writer_ack["payload"]["applied"] is True

            owner_ws.send_json(
                {"type": "BOARD_REQUEST", "roomId": room["room_code"], "payload": {}}
            )
            snapshot = _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
            ids = {element["id"] for element in snapshot["payload"]["elements"]}
            assert {"owner-shape", "student-shape"} <= ids
            assert snapshot["payload"]["version"] == 2


def test_concurrent_same_element_edit_reports_conflict_without_erasing_winner(
    client: TestClient,
) -> None:
    owner, room, _students = _setup(client, label="q2same", student_count=0)
    with room_socket(client, room["room_code"], owner["access_token"]) as ws:
        _receive_until_type(ws, "BOARD_SNAPSHOT")
        _board_update(
            ws,
            room["room_code"],
            [_versioned("shape", 1, 5, x=10)],
            base_revision=0,
            operation_id="q2-seed",
        )
        _receive_until_type(ws, "BOARD_ACK")

    # Two tabs of the same writer: both start from revision 1, then edit x concurrently.
    with room_socket(client, room["room_code"], owner["access_token"]) as tab_a, room_socket(
        client, room["room_code"], owner["access_token"]
    ) as tab_b:
        _receive_until_type(tab_a, "BOARD_SNAPSHOT")
        _receive_until_type(tab_b, "BOARD_SNAPSHOT")
        _board_update(
            tab_a,
            room["room_code"],
            [_versioned("shape", 2, 2, x=100)],
            base_revision=1,
            operation_id="q2-tab-a",
        )
        _receive_until_type(tab_a, "BOARD_ACK")
        _board_update(
            tab_b,
            room["room_code"],
            [_versioned("shape", 2, 9, x=200)],
            base_revision=1,
            operation_id="q2-tab-b",
        )
        ack_b = _receive_until_type(tab_b, "BOARD_ACK")
        assert ack_b["payload"]["applied"] is False
        assert "shape" in ack_b["payload"]["conflictIds"]
        tab_a.send_json(
            {"type": "BOARD_REQUEST", "roomId": room["room_code"], "payload": {}}
        )
        snapshot = _receive_until_type(tab_a, "BOARD_SNAPSHOT")
        winner = next(e for e in snapshot["payload"]["elements"] if e["id"] == "shape")
        # Lower versionNonce wins in Excalidraw reconciliation.
        assert winner["x"] == 100


def test_stale_writer_cannot_resurrect_a_deleted_element(client: TestClient) -> None:
    owner, room, _students = _setup(client, label="q2delete", student_count=0)
    with room_socket(client, room["room_code"], owner["access_token"]) as writer:
        _receive_until_type(writer, "BOARD_SNAPSHOT")
        _board_update(
            writer,
            room["room_code"],
            [_versioned("shape", 1, 2)],
            base_revision=0,
            operation_id="q2-create",
        )
        _receive_until_type(writer, "BOARD_ACK")
        _board_update(
            writer,
            room["room_code"],
            [_versioned("shape", 2, 3, isDeleted=True)],
            base_revision=1,
            operation_id="q2-delete",
        )
        _receive_until_type(writer, "BOARD_ACK")

    with room_socket(client, room["room_code"], owner["access_token"]) as stale:
        _receive_until_type(stale, "BOARD_SNAPSHOT")
        _board_update(
            stale,
            room["room_code"],
            [_versioned("shape", 1, 99)],
            base_revision=0,
            operation_id="q2-stale-resurrect",
        )
        ack = _receive_until_type(stale, "BOARD_ACK")
        assert "shape" in ack["payload"]["conflictIds"]
        assert ack["payload"]["elements"][0]["isDeleted"] is True


def test_board_operation_id_is_idempotent_and_rejects_payload_reuse(
    client: TestClient,
) -> None:
    owner, room, _students = _setup(client, label="q2idem", student_count=0)
    with room_socket(client, room["room_code"], owner["access_token"]) as ws:
        _receive_until_type(ws, "BOARD_SNAPSHOT")
        payload = [_versioned("shape", 1, 1)]
        _board_update(
            ws,
            room["room_code"],
            payload,
            base_revision=0,
            operation_id="q2-op-1",
        )
        first = _receive_until_type(ws, "BOARD_ACK")
        assert first["payload"]["version"] == 1
        _board_update(
            ws,
            room["room_code"],
            payload,
            base_revision=0,
            operation_id="q2-op-1",
        )
        duplicate = _receive_until_type(ws, "BOARD_ACK")
        assert duplicate["payload"]["duplicate"] is True
        assert duplicate["payload"]["version"] == 1

        _board_update(
            ws,
            room["room_code"],
            [_versioned("other", 1, 1)],
            base_revision=0,
            operation_id="q2-op-1",
        )
        error = _receive_until_type(ws, "ERROR")
        assert error["payload"]["code"] == "OPERATION_REUSED"

        ws.send_json(
            {"type": "BOARD_REQUEST", "roomId": room["room_code"], "payload": {}}
        )
        snapshot = _receive_until_type(ws, "BOARD_SNAPSHOT")
        assert [e["id"] for e in snapshot["payload"]["elements"]] == ["shape"]


def test_board_payload_validation_rejects_corruption_and_keeps_board(
    client: TestClient,
) -> None:
    owner, room, _students = _setup(client, label="q2validate", student_count=0)
    with room_socket(client, room["room_code"], owner["access_token"]) as ws:
        _receive_until_type(ws, "BOARD_SNAPSHOT")
        _board_update(
            ws,
            room["room_code"],
            [_versioned("kept", 1, 1)],
            base_revision=0,
            operation_id="q2-seed-valid",
        )
        _receive_until_type(ws, "BOARD_ACK")

        bad_payloads = [
            [_versioned("dup", 1, 1), _versioned("dup", 1, 2)],
            [_versioned("bad-type", 1, 1, type="script")],
            [_versioned("bad-x", 1, 1, x="left")],
            [_versioned("bad-width", 1, 1, width=-5)],
            [_versioned("bad-points", 1, 1, type="freedraw", points=[[0, "x"]])],
            [_versioned("bad-nesting", 1, 1, customData={"a": {"b": {"c": {"d": {"e": {"f": {"g": {"h": {"i": {"j": {"k": {"l": {"m": 1}}}}}}}}}}}}})],
            [_versioned("bad-string", 1, 1, id=" " + "x" * 200)],
        ]
        for index, elements in enumerate(bad_payloads):
            _board_update(
                ws,
                room["room_code"],
                elements,
                base_revision=1,
                operation_id=f"q2-bad-{index}",
            )
            error = _receive_until_type(ws, "ERROR")
            assert error["payload"]["code"] in {"INVALID_PAYLOAD", "BOARD_LIMIT_EXCEEDED"}

        ws.send_text(
            '{"type":"BOARD_UPDATE","payload":{"elements":[{"id":"nan","type":"rectangle",'
            '"x":NaN,"y":0,"version":1,"versionNonce":1}],"baseRevision":1,'
            '"operationId":"q2-nan"}}'
        )
        error = _receive_until_type(ws, "ERROR")
        assert error["payload"]["code"] in {"INVALID_MESSAGE", "INVALID_PAYLOAD"}

        ws.send_json(
            {"type": "BOARD_REQUEST", "roomId": room["room_code"], "payload": {}}
        )
        snapshot = _receive_until_type(ws, "BOARD_SNAPSHOT")
        assert [e["id"] for e in snapshot["payload"]["elements"]] == ["kept"]


def test_board_update_accepts_excalidraw_null_bound_elements(
    client: TestClient,
) -> None:
    owner, room, _students = _setup(client, label="q2bound", student_count=0)
    with room_socket(client, room["room_code"], owner["access_token"]) as ws:
        _receive_until_type(ws, "BOARD_SNAPSHOT")
        _board_update(
            ws,
            room["room_code"],
            [
                _versioned(
                    "ink",
                    1,
                    1,
                    type="freedraw",
                    points=[[0, 0], [3, 4]],
                    boundElements=None,
                )
            ],
            base_revision=0,
            operation_id="q2-freedraw-null-bound",
        )
        ack = _receive_until_type(ws, "BOARD_ACK")
        assert ack["payload"]["applied"] is True
        assert ack["payload"]["changedIds"] == ["ink"]

        ws.send_json(
            {"type": "BOARD_REQUEST", "roomId": room["room_code"], "payload": {}}
        )
        snapshot = _receive_until_type(ws, "BOARD_SNAPSHOT")
        assert [e["id"] for e in snapshot["payload"]["elements"]] == ["ink"]
        assert snapshot["payload"]["elements"][0]["boundElements"] is None


def test_protocol_rejects_bad_event_types_and_non_object_payload_cleanly(
    client: TestClient,
) -> None:
    """B-18: bad framing must produce a bounded error and leave the socket usable."""
    owner, room, _students = _setup(client, label="q2protocol", student_count=0)
    with room_socket(client, room["room_code"], owner["access_token"]) as ws:
        _receive_until_type(ws, "BOARD_SNAPSHOT")
        for frame in (
            {"type": ["BOARD_UPDATE"]},
            {"type": {"nested": "BOARD_UPDATE"}},
            {"type": "BOARD_UPDATE", "payload": "not-an-object"},
            {"type": "BOARD_UPDATE", "payload": ["not", "an", "object"]},
            {"type": "PING", "payload": ["bad"]},
        ):
            ws.send_json(frame)
            error = _receive_until_type(ws, "ERROR")
            assert error["payload"]["code"] in {"UNSUPPORTED_EVENT", "INVALID_PAYLOAD"}
        ws.send_json({"type": "PING"})
        assert _receive_until_type(ws, "PONG")["type"] == "PONG"


def test_board_retransmission_after_reconnect_is_idempotent(
    client: TestClient,
) -> None:
    owner, room, _students = _setup(client, label="q2retry", student_count=0)
    code = room["room_code"]
    elements = [_versioned("shape", 1, 1)]
    with room_socket(client, code, owner["access_token"]) as ws:
        _receive_until_type(ws, "BOARD_SNAPSHOT")
        _board_update(ws, code, elements, base_revision=0, operation_id="q2-edit")
        first = _receive_until_type(ws, "BOARD_ACK")["payload"]
        assert first["duplicate"] is False
        revision = first["boardRevision"]
        ws.send_json({"type": "BOARD_UPDATE", "payload": {
            "elements": elements, "baseRevision": 0, "operationId": "q2-edit",
            "mode": "merge", "kind": "reconnect",
        }})
        again = _receive_until_type(ws, "BOARD_ACK")["payload"]
        assert again["duplicate"] is True
        assert again["boardRevision"] == revision
        ws.send_json({"type": "BOARD_UPDATE", "payload": {
            "elements": [_versioned("shape", 2, 3, x=50)], "baseRevision": 0,
            "operationId": "q2-edit", "mode": "merge",
        }})
        error = _receive_until_type(ws, "ERROR")["payload"]
        assert error["code"] == "OPERATION_REUSED"
        ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        snapshot = _receive_until_type(ws, "BOARD_SNAPSHOT")
        assert snapshot["payload"]["elements"][0]["x"] == 0
        assert snapshot["payload"]["version"] == revision


def test_three_participants_collaborate_with_deletion_and_replay(
    client: TestClient,
) -> None:
    owner, room, students = _setup(client, label="q2three", student_count=2)
    code = room["room_code"]
    for student in students:
        response = client.patch(
            f"/rooms/{code}/members/{student['user']['id']}/permissions",
            json={"can_write": True},
            headers=auth_headers(owner["access_token"]),
        )
        assert response.status_code == 200

    with room_socket(client, code, owner["access_token"]) as owner_ws, \
            room_socket(client, code, students[0]["access_token"]) as first_ws, \
            room_socket(client, code, students[1]["access_token"]) as second_ws:
        for ws in (owner_ws, first_ws, second_ws):
            _receive_until_type(ws, "BOARD_SNAPSHOT")

        # All three write from the same initial base before hearing each other.
        _board_update(owner_ws, code, [_versioned("owner-a", 1, 11)],
                      base_revision=0, operation_id="op-owner-a")
        _board_update(first_ws, code, [_versioned("first-b", 1, 12)],
                      base_revision=0, operation_id="op-first-b")
        _board_update(second_ws, code, [_versioned("second-c", 1, 13)],
                      base_revision=0, operation_id="op-second-c")
        for ws in (owner_ws, first_ws, second_ws):
            _receive_until_type(ws, "BOARD_ACK")

        # A stale writer trying to edit the first student's element, then the
        # first student deletes it: the deletion wins over the stale edit.
        _board_update(first_ws, code, [_versioned("first-b", 2, 21, isDeleted=True)],
                      base_revision=0, operation_id="op-delete-b")
        deleted_ack = _receive_until_type(first_ws, "BOARD_ACK")["payload"]
        _board_update(owner_ws, code, [_versioned("first-b", 1, 12, x=99)],
                      base_revision=0, operation_id="op-stale-b")
        stale_ack = _receive_until_type(owner_ws, "BOARD_ACK")["payload"]
        assert stale_ack["applied"] is False
        assert "first-b" in stale_ack["conflictIds"]
        assert deleted_ack["boardRevision"] >= 4

        owner_ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        snapshot = _receive_until_type(owner_ws, "BOARD_SNAPSHOT")["payload"]
        by_id = {element["id"]: element for element in snapshot["elements"]}
        assert set(by_id) == {"owner-a", "first-b", "second-c"}
        assert by_id["first-b"]["isDeleted"] is True
        assert by_id["first-b"]["version"] == 2
        assert by_id["owner-a"]["x"] == 0 and by_id["second-c"]["x"] == 0

    # The second student reconnects and gets the full room, then replays its
    # outstanding create with the same operation id and gets the original ack.
    with room_socket(client, code, students[1]["access_token"]) as reconnected:
        snapshot = _receive_until_type(reconnected, "BOARD_SNAPSHOT")["payload"]
        assert {e["id"] for e in snapshot["elements"]} == {
            "owner-a", "first-b", "second-c",
        }
        revision = snapshot["version"]
        _board_update(reconnected, code, [_versioned("second-c", 1, 13)],
                      base_revision=0, operation_id="op-second-c")
        replay = _receive_until_type(reconnected, "BOARD_ACK")["payload"]
        assert replay["duplicate"] is True
        assert replay["boardRevision"] == revision
        assert replay["elements"] == snapshot["elements"]
