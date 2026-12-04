"""Access-policy regression tests (Batch 2.5).

The invitation token is the credential; the room code is a label. These tests
cover provisioning, invitation lifecycle, waiting-room guard rails, and the
indistinguishability of absent vs. forbidden rooms.
"""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest

from app.core import limits
from app.database.models import RoomInvitation
from app.main import app

from api_helpers import (
    PASSWORD,
    auth_headers,
    create_room,
    invite,
    join_with_invite,
    register_account,
)


def _teacher(client: TestClient, name: str, email: str) -> dict:
    return register_account(client, name=name, email=email, role="EDUCATOR")


def _student(client: TestClient, name: str, email: str) -> dict:
    return register_account(client, name=name, email=email)


def _session() -> object:
    factory = app.state.testing_session_factory
    assert factory is not None
    return factory


# ---------------------------------------------------------------------------
# Provisioning
# ---------------------------------------------------------------------------


def test_registration_ignores_a_role_field(client: TestClient) -> None:
    """A self-declared role in the registration body must buy nothing.

    Before role-neutral accounts this asserted that the account came back as a
    STUDENT and could not create a room. There is no account role any more, so
    the field is simply ignored - and any account may create a room. What must
    still hold is that the account ends up with authority over exactly the room
    it created and nothing else.
    """
    res = client.post(
        "/auth/register",
        json={
            "name": "Sneaky Teacher",
            "email": "sneaky@mathclass.edu",
            "password": PASSWORD,
            "role": "EDUCATOR",
        },
    )
    assert res.status_code == 201
    assert "role" not in res.json()["user"]

    token = res.json()["access_token"]

    # Creating a room is allowed, and makes this account the host of that room.
    created = client.post(
        "/rooms", json={"name": "Nope Room", "subject": "Math"}, headers=auth_headers(token)
    )
    assert created.status_code == 201
    members = created.json()["members"]
    assert len(members) == 1
    assert members[0]["is_host"] is True
    assert members[0]["user_id"] == res.json()["user"]["id"]

    # Hosting that room confers nothing in anyone else's room.
    other_owner = _teacher(client, "Real Host", "realhost@mathclass.edu")
    other_room = create_room(client, other_owner["access_token"], name="Other Room")
    intrude = client.post(
        f"/rooms/{other_room['id']}/end", headers=auth_headers(token)
    )
    assert intrude.status_code == 403


def test_provisioned_teacher_can_create_a_session(client: TestClient) -> None:
    teacher = _teacher(client, "Real Teacher", "realteacher@mathclass.edu")
    room = create_room(client, teacher["access_token"], "Provisioned Room")
    assert room["room_code"].startswith("MATH-")


# ---------------------------------------------------------------------------
# Invitation lifecycle
# ---------------------------------------------------------------------------


def test_room_code_alone_is_not_a_credential(client: TestClient) -> None:
    teacher = _teacher(client, "Code Owner", "codeowner@mathclass.edu")
    student = _student(client, "Code Student", "codestudent@mathclass.edu")
    room = create_room(client, teacher["access_token"])

    res = client.post(
        "/rooms/join",
        json={"token": room["room_code"]},
        headers=auth_headers(student["access_token"]),
    )
    assert res.status_code == 404


def test_non_invited_user_cannot_join(client: TestClient) -> None:
    teacher = _teacher(client, "No Invite Owner", "noinvite@mathclass.edu")
    student = _student(client, "No Invite Student", "noinvitestu@mathclass.edu")
    create_room(client, teacher["access_token"])

    for bogus in ("", "not-a-token", "A" * 43):
        res = client.post(
            "/rooms/join",
            json={"token": bogus},
            headers=auth_headers(student["access_token"]),
        )
        assert res.status_code in (404, 422)


def test_invitation_token_is_stored_only_as_a_hash(client: TestClient) -> None:
    teacher = _teacher(client, "Hash Owner", "hashowner@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    token = invite(client, room["room_code"], teacher["access_token"])

    with _session()() as db:
        stored = db.query(RoomInvitation).all()
        assert stored, "invitation row missing"
        assert all(row.token_hash != token for row in stored)
        assert any(row.token_hash for row in stored)


def test_valid_invitation_enters_waiting_room_only(client: TestClient) -> None:
    teacher = _teacher(client, "Wait Owner Two", "waitowner2@mathclass.edu")
    student = _student(client, "Wait Student Two", "waitstudent2@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    join = join_with_invite(client, code, teacher["access_token"], student["access_token"])
    assert join.status_code == 200
    body = join.json()
    assert len(body["members"]) == 1
    assert body["members"][0]["user_id"] == student["user"]["id"]
    assert body["members"][0]["admission_status"] == "WAITING"

    # Waiting students cannot read the roster or board data.
    assert client.get(f"/rooms/{code}/members", headers=auth_headers(student["access_token"])).status_code == 403


def test_revoked_invitation_fails(client: TestClient) -> None:
    teacher = _teacher(client, "Revoke Owner", "revokeowner@mathclass.edu")
    student = _student(client, "Revoke Student", "revokestudent@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    token = invite(client, code, teacher["access_token"])
    revoke = client.delete(
        f"/rooms/{code}/invitations", headers=auth_headers(teacher["access_token"])
    )
    assert revoke.status_code == 204

    res = client.post(
        "/rooms/join",
        json={"token": token},
        headers=auth_headers(student["access_token"]),
    )
    assert res.status_code == 404


def test_rotating_an_invitation_invalidates_the_previous_one(client: TestClient) -> None:
    teacher = _teacher(client, "Rotate Owner", "rotateowner@mathclass.edu")
    student = _student(client, "Rotate Student", "rotatestudent@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    old_token = invite(client, code, teacher["access_token"])
    new_token = invite(client, code, teacher["access_token"])
    assert old_token != new_token

    stale = client.post(
        "/rooms/join", json={"token": old_token}, headers=auth_headers(student["access_token"])
    )
    assert stale.status_code == 404

    fresh = client.post(
        "/rooms/join", json={"token": new_token}, headers=auth_headers(student["access_token"])
    )
    assert fresh.status_code == 200


def test_expired_invitation_fails(client: TestClient) -> None:
    teacher = _teacher(client, "Expire Owner", "expireowner@mathclass.edu")
    student = _student(client, "Expire Student", "expirestudent@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]
    token = invite(client, code, teacher["access_token"])

    with _session()() as db:
        row = db.query(RoomInvitation).first()
        assert row is not None
        row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()

    res = client.post(
        "/rooms/join", json={"token": token}, headers=auth_headers(student["access_token"])
    )
    assert res.status_code == 404


def test_only_the_owner_can_issue_or_revoke_invitations(client: TestClient) -> None:
    teacher = _teacher(client, "Invite Owner", "inviteowner@mathclass.edu")
    student = _student(client, "Invite Student", "invitestudent@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]
    join_with_invite(client, code, teacher["access_token"], student["access_token"])

    assert (
        client.post(
            f"/rooms/{code}/invitations", headers=auth_headers(student["access_token"])
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/rooms/{code}/invitations", headers=auth_headers(student["access_token"])
        ).status_code
        == 403
    )


# ---------------------------------------------------------------------------
# Waiting-room guard rails
# ---------------------------------------------------------------------------


def test_waiting_room_capacity_is_enforced(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "WAITING_ROOM_CAPACITY", 1)

    teacher = _teacher(client, "Cap Owner", "capowner@mathclass.edu")
    first = _student(client, "Cap One", "capone@mathclass.edu")
    second = _student(client, "Cap Two", "captwo@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    assert join_with_invite(client, code, teacher["access_token"], first["access_token"]).status_code == 200
    overflow = join_with_invite(client, code, teacher["access_token"], second["access_token"])
    assert overflow.status_code == 409


def test_stale_waiting_entries_are_pruned(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "WAITING_ENTRY_TTL_MINUTES", 0)

    teacher = _teacher(client, "Prune Owner", "pruneowner@mathclass.edu")
    first = _student(client, "Prune One", "pruneone@mathclass.edu")
    second = _student(client, "Prune Two", "prunetwo@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    join_with_invite(client, code, teacher["access_token"], first["access_token"])

    # A later join prunes the expired entry, freeing the slot for the newcomer.
    monkeypatch.setattr(limits, "WAITING_ROOM_CAPACITY", 1)
    second_join = join_with_invite(client, code, teacher["access_token"], second["access_token"])
    assert second_join.status_code == 200

    members = client.get(f"/rooms/{code}/members", headers=auth_headers(teacher["access_token"])).json()
    waiting_ids = [m["user_id"] for m in members if m["admission_status"] == "WAITING"]
    assert first["user"]["id"] not in waiting_ids


# ---------------------------------------------------------------------------
# Indistinguishability
# ---------------------------------------------------------------------------


def test_absent_and_forbidden_rooms_are_indistinguishable(client: TestClient) -> None:
    teacher = _teacher(client, "Oracle Owner", "oracleowner@mathclass.edu")
    outsider = _student(client, "Oracle Outsider", "oracleoutsider@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    headers = auth_headers(outsider["access_token"])

    existing = client.get(f"/rooms/{room['room_code']}", headers=headers)
    absent = client.get("/rooms/MATH-0000", headers=headers)

    assert existing.status_code == absent.status_code == 404
    assert existing.json() == absent.json()


def test_ended_session_rejects_its_invitation(client: TestClient) -> None:
    teacher = _teacher(client, "End Owner Two", "endowner2@mathclass.edu")
    student = _student(client, "End Student Two", "endstudent2@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]

    token = invite(client, code, teacher["access_token"])
    client.post(f"/rooms/{code}/end", headers=auth_headers(teacher["access_token"]))

    res = client.post(
        "/rooms/join", json={"token": token}, headers=auth_headers(student["access_token"])
    )
    assert res.status_code == 404


# ---------------------------------------------------------------------------
# Denial must outlive the member row it removed
# ---------------------------------------------------------------------------


def test_denial_is_sticky_even_after_the_invitation_is_rotated(
    client: TestClient,
) -> None:
    """Denying used to delete the member row, so the next join re-queued them.

    ``join_with_invite`` issues a *fresh* invitation each call, so this also
    proves the denial is not tied to a single token.
    """
    teacher = _teacher(client, "Sticky Owner", "stickyowner@mathclass.edu")
    student = _student(client, "Sticky Student", "stickystudent@mathclass.edu")
    room = create_room(client, teacher["access_token"])
    code = room["room_code"]
    student_id = student["user"]["id"]

    first = join_with_invite(client, code, teacher["access_token"], student["access_token"])
    assert first.status_code == 200
    assert first.json()["members"][0]["admission_status"] == "WAITING"

    denied = client.post(
        f"/rooms/{code}/members/{student_id}/deny",
        headers=auth_headers(teacher["access_token"]),
    )
    assert denied.status_code == 204

    # Same student, brand-new invitation: still refused.
    again = join_with_invite(client, code, teacher["access_token"], student["access_token"])
    assert again.status_code == 403

    # The denial does not leak into other students' access.
    other = _student(client, "Sticky Other", "stickyother@mathclass.edu")
    allowed = join_with_invite(client, code, teacher["access_token"], other["access_token"])
    assert allowed.status_code == 200
    assert allowed.json()["members"][0]["admission_status"] == "WAITING"


def test_provisioning_rejects_an_email_the_api_would_refuse() -> None:
    """The CLI must not create an account that /auth/login rejects.

    Login validates with EmailStr; a `.test` address passes the CLI's old
    strip-and-lower path but fails sign-in, leaving an unusable teacher account.
    """
    from app.cli import _normalize_email

    with pytest.raises(SystemExit):
        _normalize_email("teacher@e2e.test")

    assert _normalize_email("Teacher@School.EDU") == "teacher@school.edu"
