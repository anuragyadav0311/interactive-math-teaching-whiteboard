"""Multi-client collaboration: convergence, reconnect, version ordering.

These cover the parts of M5 that only appear with more than one participant:

* every admitted client converges on the same board for a given update;
* a reconnecting client is handed the *current* snapshot, not a stale one;
* the server's board version never regresses, so a late request cannot resurrect
  an older board;
* write permission stays authoritative for board mutations across clients.
"""

import uuid

from fastapi.testclient import TestClient

from api_helpers import auth_headers, create_room, join_with_invite, register_account
from graph_helpers import curve, graph_spec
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
            # C-01: whole-board replacement is an explicit host recovery
            # operation with an operation id and the authoritative base revision.
            owner_ws.send_json(
                {
                    "type": "BOARD_UPDATE",
                    "roomId": room["room_code"],
                    "payload": {
                        "elements": [_rectangle(f"v{expected}")],
                        "operationId": f"monotonic-{expected}",
                        "baseRevision": expected - 1,
                        "mode": "replace",
                        "kind": "reconnect",
                    },
                }
            )
            _receive_until_type(owner_ws, "BOARD_ACK")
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


# ---------------------------------------------------------------------------
# M8.S1 — collaboration integrity regressions (C-01, C-02, C-03, C-04)
# ---------------------------------------------------------------------------


def test_legacy_board_update_merges_and_cannot_bypass_replace_contract(
    client: TestClient,
) -> None:
    """C-01: metadata-less updates only merge; whole-board replacement is guarded."""
    owner, room, students = _setup(client, label="m8s1legacy", student_count=1)
    code = room["room_code"]
    writer = students[0]
    response = client.patch(
        f"/rooms/{code}/members/{writer['user']['id']}/permissions",
        json={"can_write": True},
        headers=auth_headers(owner["access_token"]),
    )
    assert response.status_code == 200

    with room_socket(client, code, owner["access_token"]) as owner_ws, \
            room_socket(client, code, writer["access_token"]) as writer_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(writer_ws, "BOARD_SNAPSHOT")
        _board_update(
            owner_ws, code, [_versioned("a", 1, 1)], base_revision=0, operation_id="seed-a"
        )
        seeded = _receive_until_type(owner_ws, "BOARD_ACK")["payload"]
        assert seeded["applied"] is True
        revision = seeded["boardRevision"]

        # A legacy frame without operationId/baseRevision still gets the ACK
        # contract, and merges instead of replacing the board.
        writer_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "payload": {"elements": [_versioned("b", 1, 2)]},
            }
        )
        legacy_ack = _receive_until_type(writer_ws, "BOARD_ACK")["payload"]
        assert legacy_ack["applied"] is True
        assert legacy_ack["mode"] == "merge"
        assert legacy_ack["duplicate"] is False
        assert {e["id"] for e in legacy_ack["elements"]} == {"a", "b"}
        revision = legacy_ack["boardRevision"]

        # Asking for replacement without operation metadata is rejected.
        writer_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "payload": {
                    "elements": [_versioned("only", 1, 3)],
                    "mode": "replace",
                },
            }
        )
        no_meta = _receive_until_type(writer_ws, "ERROR")["payload"]
        assert no_meta["code"] == "INVALID_PAYLOAD"

        # A non-host cannot replace even with full metadata.
        _board_update(
            writer_ws,
            code,
            [_versioned("only", 1, 3)],
            base_revision=revision,
            operation_id="writer-replace",
            mode="replace",
        )
        forbidden = _receive_until_type(writer_ws, "ERROR")["payload"]
        assert forbidden["code"] == "FORBIDDEN_ACTION"

        # The host needs a recovery kind and the exact authoritative base.
        owner_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "payload": {
                    "elements": [_versioned("only", 1, 4)],
                    "baseRevision": revision,
                    "operationId": "host-edit-replace",
                    "mode": "replace",
                    "kind": "edit",
                },
            }
        )
        bad_kind = _receive_until_type(owner_ws, "ERROR")["payload"]
        assert bad_kind["code"] == "FORBIDDEN_ACTION"

        owner_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "payload": {
                    "elements": [_versioned("only", 1, 5)],
                    "baseRevision": 0,
                    "operationId": "host-stale-replace",
                    "mode": "replace",
                    "kind": "restore",
                },
            }
        )
        stale = _receive_until_type(owner_ws, "ERROR")["payload"]
        assert stale["code"] == "STALE_BOARD"

        owner_ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        snapshot = _receive_until_type(owner_ws, "BOARD_SNAPSHOT")["payload"]
        assert {e["id"] for e in snapshot["elements"]} == {"a", "b"}
        assert snapshot["version"] == revision


def test_stale_writer_promotes_only_its_locally_changed_elements(
    client: TestClient,
) -> None:
    """C-02: a stale local copy of A never demotes accepted A v2 while adding B."""
    owner, room, students = _setup(client, label="m8s1c02", student_count=1)
    code = room["room_code"]
    writer = students[0]
    response = client.patch(
        f"/rooms/{code}/members/{writer['user']['id']}/permissions",
        json={"can_write": True},
        headers=auth_headers(owner["access_token"]),
    )
    assert response.status_code == 200

    with room_socket(client, code, owner["access_token"]) as owner_ws, \
            room_socket(client, code, writer["access_token"]) as writer_ws:
        _receive_until_type(owner_ws, "BOARD_SNAPSHOT")
        _receive_until_type(writer_ws, "BOARD_SNAPSHOT")

        _board_update(
            owner_ws,
            code,
            [_versioned("a", 1, 1, x=10)],
            base_revision=0,
            operation_id="seed-a-v1",
        )
        seed_ack = _receive_until_type(owner_ws, "BOARD_ACK")["payload"]
        assert seed_ack["applied"] is True

        _board_update(
            owner_ws,
            code,
            [_versioned("a", 2, 2, x=80)],
            base_revision=seed_ack["boardRevision"],
            operation_id="move-a-v2",
        )
        move_ack = _receive_until_type(owner_ws, "BOARD_ACK")["payload"]
        assert move_ack["applied"] is True
        assert move_ack["elements"][0]["x"] == 80

        # The writer has not seen the move: it still holds A v1 and creates B.
        writer_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "payload": {
                    "elements": [
                        _versioned("a", 1, 1, x=10),
                        _versioned("b", 1, 3),
                    ],
                    "baseRevision": 0,
                    "operationId": "writer-creates-b",
                    "changedElementIds": ["b"],
                },
            }
        )
        create_ack = _receive_until_type(writer_ws, "BOARD_ACK")["payload"]
        assert create_ack["applied"] is True
        assert create_ack["changedIds"] == ["b"]
        assert create_ack["conflictIds"] == []
        by_id = {element["id"]: element for element in create_ack["elements"]}
        assert by_id["a"]["x"] == 80 and by_id["a"]["version"] == 2
        assert by_id["b"]["version"] == 1

        # Declaring the untouched stale element is a genuine conflict and keeps A v2.
        writer_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "payload": {
                    "elements": [
                        _versioned("a", 1, 1, x=10),
                        _versioned("b", 1, 3),
                    ],
                    "baseRevision": 0,
                    "operationId": "writer-stale-a",
                    "changedElementIds": ["a"],
                },
            }
        )
        stale_ack = _receive_until_type(writer_ws, "BOARD_ACK")["payload"]
        assert stale_ack["applied"] is False
        assert "a" in stale_ack["conflictIds"]
        stale_by_id = {element["id"]: element for element in stale_ack["elements"]}
        assert stale_by_id["a"]["x"] == 80 and stale_by_id["a"]["version"] == 2
        assert stale_by_id["b"]["version"] == 1

        owner_ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
        snapshot = _receive_until_type(owner_ws, "BOARD_SNAPSHOT")["payload"]
        final = {element["id"]: element for element in snapshot["elements"]}
        assert final["a"]["x"] == 80 and final["a"]["version"] == 2
        assert final["b"]["version"] == 1


def test_same_account_tabs_receive_each_others_events(client: TestClient) -> None:
    """C-03: socket identity, not user identity, decides echo suppression."""
    owner, room, students = _setup(client, label="m8s1tabs", student_count=1)
    code = room["room_code"]
    writer = students[0]
    response = client.patch(
        f"/rooms/{code}/members/{writer['user']['id']}/permissions",
        json={"can_write": True, "can_highlight": True},
        headers=auth_headers(owner["access_token"]),
    )
    assert response.status_code == 200
    spec = graph_spec(curves=[curve("x^2")])

    with room_socket(client, code, owner["access_token"]) as owner_tab_a, \
            room_socket(client, code, owner["access_token"]) as owner_tab_b, \
            room_socket(client, code, writer["access_token"]) as writer_tab:
        for ws in (owner_tab_a, owner_tab_b, writer_tab):
            _receive_until_type(ws, "BOARD_SNAPSHOT")

        _board_update(
            owner_tab_a, code, [_versioned("a", 1, 1)], base_revision=0, operation_id="tab-a-board"
        )
        assert _receive_until_type(owner_tab_a, "BOARD_ACK")["payload"]["applied"] is True
        other_tab_update = _receive_until_type(owner_tab_b, "BOARD_UPDATE")
        assert other_tab_update["payload"]["operationId"] == "tab-a-board"
        assert [e["id"] for e in other_tab_update["payload"]["elements"]] == ["a"]

        owner_tab_a.send_json(
            {
                "type": "EQUATION_CREATED",
                "payload": {
                    "equation": {"id": "eq-tab", "latex": "x + 1 = 2", "x": 10, "y": 20}
                },
            }
        )
        equation_event = _receive_until_type(owner_tab_b, "EQUATION_CREATED")
        assert equation_event["payload"]["equation"]["id"] == "eq-tab"

        owner_tab_a.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
        graph_event = _receive_until_type(owner_tab_b, "GRAPH_CREATED")
        assert graph_event["payload"]["graph"]["id"] == spec["id"]

        mark_id = f"ann_{uuid.uuid4()}"
        mark = {
            "id": mark_id,
            "graphId": spec["id"],
            "kind": "pen",
            "color": "#2563eb",
            "width": 2,
            "points": [[0, 0], [1, 1]],
        }
        owner_tab_a.send_json(
            {"type": "GRAPH_ANNOTATION_ADDED", "payload": {"annotation": mark}}
        )
        annotation_event = _receive_until_type(owner_tab_b, "GRAPH_ANNOTATION_ADDED")
        assert annotation_event["payload"]["annotation"]["id"] == mark_id

        owner_tab_a.send_json(
            {"type": "CURSOR_MOVE", "payload": {"x": 12, "y": 34}}
        )
        cursor_event = _receive_until_type(owner_tab_b, "CURSOR_UPDATE")
        assert cursor_event["payload"]["userId"] == owner["user"]["id"]
        assert cursor_event["payload"]["x"] == 12

        strokes = [
            {
                "id": "hl_tab",
                "color": "#f59e0b",
                "width": 14,
                "points": [{"x": 30, "y": 50}, {"x": 120, "y": 55}],
            }
        ]
        writer_tab.send_json(
            {"type": "HIGHLIGHT_UPDATE", "payload": {"strokes": strokes}}
        )
        for tab in (owner_tab_a, owner_tab_b):
            highlight_event = _receive_until_type(tab, "HIGHLIGHT_UPDATE")
            assert highlight_event["payload"]["userId"] == writer["user"]["id"]
            assert highlight_event["payload"]["strokes"] == strokes

        # A second socket of the writer closing must not mark the writer offline.
        with room_socket(client, code, writer["access_token"]) as extra_writer_tab:
            _receive_until_type(extra_writer_tab, "BOARD_SNAPSHOT")
        owner_tab_a.send_json({"type": "BOARD_REQUEST", "payload": {}})
        snapshot = _receive_until_type(owner_tab_a, "BOARD_SNAPSHOT")["payload"]
        assert writer["user"]["id"] in snapshot["onlineUserIds"]


def test_host_clear_board_is_authoritative_and_complete(client: TestClient) -> None:
    """C-04: clear is host-only, revision-bound, acknowledged and clears all layers."""
    owner, room, students = _setup(client, label="m8s1clear", student_count=2)
    code = room["room_code"]
    writer, viewer = students[0], students[1]
    response = client.patch(
        f"/rooms/{code}/members/{writer['user']['id']}/permissions",
        json={"can_write": True, "can_highlight": True},
        headers=auth_headers(owner["access_token"]),
    )
    assert response.status_code == 200
    other_room = create_room(client, owner["access_token"], name="Untouched")
    other_code = other_room["room_code"]
    spec = graph_spec(curves=[curve("x^2")])
    strokes = [
        {
            "id": "hl_clear",
            "color": "#f59e0b",
            "width": 14,
            "points": [{"x": 30, "y": 50}, {"x": 120, "y": 55}],
        }
    ]

    with room_socket(client, other_code, owner["access_token"]) as other_ws:
        _receive_until_type(other_ws, "BOARD_SNAPSHOT")
        _board_update(
            other_ws,
            other_code,
            [_versioned("other", 1, 1)],
            base_revision=0,
            operation_id="other-room-seed",
        )
        _receive_until_type(other_ws, "BOARD_ACK")

        with room_socket(client, code, owner["access_token"]) as owner_ws, \
                room_socket(client, code, writer["access_token"]) as writer_ws, \
                room_socket(client, code, viewer["access_token"]) as viewer_ws:
            for ws in (owner_ws, writer_ws, viewer_ws):
                _receive_until_type(ws, "BOARD_SNAPSHOT")

            _board_update(
                owner_ws, code, [_versioned("a", 1, 1)], base_revision=0, operation_id="seed-a"
            )
            seeded = _receive_until_type(owner_ws, "BOARD_ACK")["payload"]
            assert seeded["applied"] is True
            board_revision = seeded["boardRevision"]

            owner_ws.send_json(
                {
                    "type": "EQUATION_CREATED",
                    "payload": {
                        "equation": {"id": "eq-clear", "latex": "x + 1 = 2", "x": 10, "y": 20}
                    },
                }
            )
            _receive_until_type(writer_ws, "EQUATION_CREATED")
            owner_ws.send_json({"type": "GRAPH_CREATED", "payload": {"graph": spec}})
            graph_before_clear = _receive_until_type(writer_ws, "GRAPH_CREATED")["payload"]["graphRevision"]
            mark = {
                "id": f"ann_{uuid.uuid4()}",
                "graphId": spec["id"],
                "kind": "pen",
                "color": "#2563eb",
                "width": 2,
                "points": [[0, 0], [1, 1]],
            }
            owner_ws.send_json(
                {"type": "GRAPH_ANNOTATION_ADDED", "payload": {"annotation": mark}}
            )
            _receive_until_type(writer_ws, "GRAPH_ANNOTATION_ADDED")
            writer_ws.send_json(
                {"type": "HIGHLIGHT_UPDATE", "payload": {"strokes": strokes}}
            )
            _receive_until_type(owner_ws, "HIGHLIGHT_UPDATE")

            # Non-hosts cannot clear.
            for ws in (writer_ws, viewer_ws):
                ws.send_json(
                    {
                        "type": "BOARD_CLEAR",
                        "payload": {
                            "operationId": "unauthorised-clear",
                            "baseRevision": board_revision,
                        },
                    }
                )
                error = _receive_until_type(ws, "ERROR")["payload"]
                assert error["code"] == "FORBIDDEN_ACTION"

            # A stale clear removes nothing.
            owner_ws.send_json(
                {
                    "type": "BOARD_CLEAR",
                    "payload": {"operationId": "stale-clear", "baseRevision": 0},
                }
            )
            stale_error = _receive_until_type(owner_ws, "ERROR")["payload"]
            assert stale_error["code"] == "STALE_BOARD"

            owner_ws.send_json(
                {
                    "type": "BOARD_CLEAR",
                    "payload": {"operationId": "clear-1", "baseRevision": board_revision},
                }
            )
            ack = _receive_until_type(owner_ws, "BOARD_ACK")["payload"]
            assert ack["mode"] == "clear"
            assert ack["applied"] is True
            assert ack["duplicate"] is False
            assert ack["elements"] == []
            cleared_revision = ack["boardRevision"]
            assert cleared_revision > board_revision
            assert ack["graphRevision"] > graph_before_clear
            assert ack["annotationRevision"] >= 1

            for ws in (writer_ws, viewer_ws):
                cleared = _receive_until_type(ws, "BOARD_CLEARED")["payload"]
                assert cleared["operationId"] == "clear-1"
                assert cleared["elements"] == []
                assert cleared["boardRevision"] == cleared_revision
                assert cleared["graphRevision"] == ack["graphRevision"]

            # Retransmitting the same operation is idempotent.
            owner_ws.send_json(
                {
                    "type": "BOARD_CLEAR",
                    "payload": {"operationId": "clear-1", "baseRevision": board_revision},
                }
            )
            replay = _receive_until_type(owner_ws, "BOARD_ACK")["payload"]
            assert replay["duplicate"] is True
            assert replay["mode"] == "clear"
            assert replay["boardRevision"] == cleared_revision
            assert replay["graphRevision"] == ack["graphRevision"]

            # Reusing the operation id for a different request is rejected.
            owner_ws.send_json(
                {
                    "type": "BOARD_CLEAR",
                    "payload": {"operationId": "clear-1", "baseRevision": 0},
                }
            )
            reused = _receive_until_type(owner_ws, "ERROR")["payload"]
            assert reused["code"] == "OPERATION_REUSED"

            # The authoritative snapshot after the clear is empty on every layer.
            owner_ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
            snapshot = _receive_until_type(owner_ws, "BOARD_SNAPSHOT")["payload"]
            assert snapshot["elements"] == []
            assert snapshot["equations"] == []
            assert snapshot["graphs"] == []
            assert snapshot["graphAnnotations"] == []
            assert snapshot["highlights"] == {}
            assert snapshot["version"] == cleared_revision
            assert snapshot["graphRevision"] == ack["graphRevision"]

            # The other room is untouched.
            other_ws.send_json({"type": "BOARD_REQUEST", "payload": {}})
            other_snapshot = _receive_until_type(other_ws, "BOARD_SNAPSHOT")["payload"]
            assert [e["id"] for e in other_snapshot["elements"]] == ["other"]

def test_clear_ack_is_already_durable_without_browser_autosave(client: TestClient) -> None:
    owner, room, _ = _setup(client, label="clear_durable", student_count=0)
    code = room["room_code"]
    headers = auth_headers(owner["access_token"])
    drawing = _versioned("previous-drawing", 1, 1)
    graph = graph_spec(curves=[curve("x^2")])
    equation = {"id": "previous-equation", "latex": "x + 1 = 2", "x": 10, "y": 20}
    saved = client.put(
        f"/rooms/{code}/lesson", headers=headers,
        json={"schema_version": 3, "base_revision": 0, "elements": [drawing],
              "equations": [equation], "graphs": [graph], "notes": "keep the lesson notes"},
    )
    assert saved.status_code == 200, saved.text

    with room_socket(client, code, owner["access_token"]) as ws:
        snapshot = _receive_until_type(ws, "BOARD_SNAPSHOT")
        ws.send_json({"type": "BOARD_CLEAR", "payload": {
            "operationId": "clear-durable", "baseRevision": snapshot["payload"]["version"],
        }})
        ack = _receive_until_type(ws, "BOARD_ACK")["payload"]
        assert ack["applied"]
        stored = client.get(f"/rooms/{code}/lesson", headers=headers).json()
        assert [stored[layer] for layer in ("elements", "equations", "graphs", "graph_annotations")] == [[], [], [], []]
        assert stored["revision"] == ack["lessonRevision"] == 2
        assert stored["notes"] == "keep the lesson notes"

        # A late response to a pre-clear save must not restore the old board.
        stale = client.put(
            f"/rooms/{code}/lesson", headers=headers,
            json={"base_revision": 1, "elements": [drawing], "equations": [equation]},
        )
        assert stale.status_code == 409
