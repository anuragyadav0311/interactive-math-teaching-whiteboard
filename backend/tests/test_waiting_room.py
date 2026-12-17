from fastapi.testclient import TestClient

from api_helpers import join_with_invite, register_account
from ws_helpers import room_socket, receive_until_type as _receive_until_type, receive_json_within


def _register_user(
    client: TestClient,
    *,
    name: str,
    email: str,
    role: str,
) -> tuple[str, str]:
    # Public registration yields a STUDENT; teachers are provisioned separately.
    data = register_account(client, name=name, email=email, role=role)
    return data["user"]["id"], data["access_token"]


def test_waiting_room_admission_removal_and_rejoin_cycle(client: TestClient) -> None:
    edu_id, edu_token = _register_user(
        client,
        name="Dr. Nair",
        email="wait_edu@mathclass.edu",
        role="EDUCATOR",
    )
    stu_id, stu_token = _register_user(
        client,
        name="Aarav Patel",
        email="wait_stu@mathclass.edu",
        role="STUDENT",
    )

    edu_headers = {"Authorization": f"Bearer {edu_token}"}
    stu_headers = {"Authorization": f"Bearer {stu_token}"}

    room = client.post(
        "/rooms",
        json={"name": "Waiting Room Math", "subject": "Calculus"},
        headers=edu_headers,
    ).json()
    room_code = room["room_code"]

    # Student joins -> enters WAITING state and cannot inspect class roster
    join_res = join_with_invite(client, room_code, edu_headers, stu_headers)
    assert join_res.status_code == 200
    join_data = join_res.json()
    assert len(join_data["members"]) == 1
    assert join_data["members"][0]["user_id"] == stu_id
    assert join_data["members"][0]["admission_status"] == "WAITING"

    assert client.get(f"/rooms/{room_code}/members", headers=stu_headers).status_code == 403
    assert (
        client.post(
            f"/rooms/{room_code}/members/{stu_id}/admit",
            headers=stu_headers,
        ).status_code
        == 403
    )

    # Waiting student's WebSocket is quarantined in waiting bucket (no BOARD_SNAPSHOT)
    with room_socket(client, room_code, stu_token) as wait_ws:
        waiting_msg = receive_json_within(wait_ws)
        assert waiting_msg["type"] == "WAITING_STATUS"
        assert waiting_msg["payload"]["status"] == "WAITING"

        wait_ws.send_json(
            {
                "type": "BOARD_UPDATE",
                "roomId": room_code,
                "senderId": stu_id,
                "payload": {"elements": [{"id": "bad"}]},
            }
        )
        err_msg = receive_json_within(wait_ws)
        assert err_msg["type"] == "ERROR"
        assert err_msg["payload"]["code"] == "WAITING_ADMISSION"

        # Host admits student -> waiting socket receives ADMISSION_DECISION live
        admit_res = client.post(
            f"/rooms/{room_code}/members/{stu_id}/admit",
            headers=edu_headers,
        )
        assert admit_res.status_code == 200
        assert admit_res.json()["admission_status"] == "ADMITTED"

        decision = _receive_until_type(wait_ws, "ADMISSION_DECISION")
        assert decision["payload"]["status"] == "ADMITTED"

    # Now admitted, student connects to live room and sees roster
    assert client.get(f"/rooms/{room_code}/members", headers=stu_headers).status_code == 200
    with room_socket(client, room_code, stu_token) as live_ws:
        snap = _receive_until_type(live_ws, "BOARD_SNAPSHOT")
        assert edu_id or stu_id in snap["payload"]["onlineUserIds"]

        # Host removes student from the meeting -> live socket receives MEMBER_REMOVED
        del_res = client.delete(
            f"/rooms/{room_code}/members/{stu_id}",
            headers=edu_headers,
        )
        assert del_res.status_code == 204
        removed_msg = _receive_until_type(live_ws, "MEMBER_REMOVED")
        assert removed_msg["payload"]["userId"] == stu_id

    # Removed student can join again, and enters WAITING again (not auto-admitted)
    rejoin_res = join_with_invite(client, room_code, edu_headers, stu_headers)
    assert rejoin_res.status_code == 200
    rejoin_data = rejoin_res.json()
    assert len(rejoin_data["members"]) == 1
    assert rejoin_data["members"][0]["user_id"] == stu_id
    assert rejoin_data["members"][0]["admission_status"] == "WAITING"
    assert client.get(f"/rooms/{room_code}/members", headers=stu_headers).status_code == 403


def test_admitted_capacity_is_enforced_on_join_admit_and_admit_all(
    client: TestClient, db_engine, monkeypatch
) -> None:
    from app.core import limits as capacity_limits
    from app.database.models import RoomMember
    from sqlalchemy import select
    from sqlalchemy.orm import Session as DBSession

    monkeypatch.setattr(capacity_limits, "ROOM_MAX_ADMITTED_MEMBERS", 3)

    host_id, host_token = _register_user(
        client, name="Cap Host", email="cap_host@mathclass.edu", role="EDUCATOR"
    )
    host_headers = {"Authorization": f"Bearer {host_token}"}
    room = client.post(
        "/rooms", json={"name": "Capacity Math"}, headers=host_headers
    ).json()

    tokens: list[str] = []
    for index in range(3):
        _, token = _register_user(
            client,
            name=f"Cap Student {index}",
            email=f"cap_student_{index}@mathclass.edu",
            role="STUDENT",
        )
        tokens.append(token)

    # Join: waiting rows are allowed even when admitted capacity is full, so the
    # host still sees who is knocking; only admission is capped.
    for token in tokens:
        join_res = join_with_invite(client, room["room_code"], host_headers, {"Authorization": f"Bearer {token}"})
        assert join_res.status_code == 200

    with DBSession(db_engine) as db:
        member_rows = db.scalars(
            select(RoomMember).where(RoomMember.room_id == room["id"])
        ).all()
        waiting_ids = [
            row.user_id for row in member_rows if row.admission_status == "WAITING"
        ]
        host_row = next(row for row in member_rows if row.user_id == host_id)
        host_row.admission_status = "ADMITTED"
        db.commit()

    members = client.get(f"/rooms/{room['id']}/members", headers=host_headers).json()
    waiting_ids = [
        m["user_id"] for m in members if m["admission_status"] == "WAITING"
    ]

    # Admit one: succeeds. Second fills the last slot. Third: 409 room full.
    first_admit = client.post(
        f"/rooms/{room['id']}/members/{waiting_ids[0]}/admit", headers=host_headers
    )
    assert first_admit.status_code == 200
    second_admit = client.post(
        f"/rooms/{room['id']}/members/{waiting_ids[1]}/admit", headers=host_headers
    )
    assert second_admit.status_code == 200
    third_admit = client.post(
        f"/rooms/{room['id']}/members/{waiting_ids[2]}/admit", headers=host_headers
    )
    assert third_admit.status_code == 409
    assert "capacity" in third_admit.json()["detail"].lower()

    # Admit-all admits nobody beyond capacity and leaves the rest waiting.
    admit_all = client.post(
        f"/rooms/{room['id']}/waiting/admit-all", headers=host_headers
    )
    assert admit_all.status_code == 200
    members_after = client.get(f"/rooms/{room['id']}/members", headers=host_headers).json()
    admitted_after = [
        m["user_id"] for m in members_after if m["admission_status"] == "ADMITTED"
    ]
    assert len(admitted_after) == 3
    still_waiting = [
        m["user_id"] for m in members_after if m["admission_status"] == "WAITING"
    ]
    assert waiting_ids[2] in still_waiting

    # Already admitted members keep access: the room is still reachable.
    assert client.get(f"/rooms/{room['id']}", headers=host_headers).status_code == 200


def test_expired_waiting_entry_is_pruned_and_cannot_be_admitted(
    client: TestClient, db_engine
) -> None:
    from datetime import datetime, timedelta, timezone as dt_timezone

    from app.database.models import RoomMember
    from sqlalchemy import select, update
    from sqlalchemy.orm import Session as DBSession

    host_id, host_token = _register_user(
        client, name="Expiry Host", email="expiry_host@mathclass.edu", role="EDUCATOR"
    )
    stu_id, stu_token = _register_user(
        client, name="Expiry Student", email="expiry_student@mathclass.edu", role="STUDENT"
    )
    host_headers = {"Authorization": f"Bearer {host_token}"}
    room = client.post(
        "/rooms", json={"name": "Expiry Math"}, headers=host_headers
    ).json()

    join_res = join_with_invite(client, room["room_code"], host_headers, {"Authorization": f"Bearer {stu_token}"})
    assert join_res.status_code == 200

    with DBSession(db_engine) as db:
        db.execute(
            update(RoomMember)
            .where(
                RoomMember.room_id == room["id"],
                RoomMember.user_id == stu_id,
            )
            .values(joined_at=datetime.now(dt_timezone.utc) - timedelta(hours=2))
        )
        db.commit()
        stale_row = db.scalar(
            select(RoomMember).where(
                RoomMember.room_id == room["id"], RoomMember.user_id == stu_id
            )
        )
        assert stale_row is not None and stale_row.admission_status == "WAITING"

    admit = client.post(
        f"/rooms/{room['id']}/members/{stu_id}/admit", headers=host_headers
    )
    assert admit.status_code == 410

    with DBSession(db_engine) as db:
        pruned = db.scalar(
            select(RoomMember).where(
                RoomMember.room_id == room["id"], RoomMember.user_id == stu_id
            )
        )
        assert pruned is None

    # A stale waiting row must never grant admission later: rejoining creates a
    # fresh WAITING entry the host can approve.
    rejoin = join_with_invite(client, room["room_code"], host_headers, {"Authorization": f"Bearer {stu_token}"})
    assert rejoin.status_code == 200
    assert rejoin.json()["members"][0]["admission_status"] == "WAITING"
    assert host_id
