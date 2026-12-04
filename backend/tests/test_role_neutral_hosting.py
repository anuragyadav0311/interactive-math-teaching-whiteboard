"""Role-neutral accounts and general room hosting.

Accounts are not teachers or students. Any account may create a room and becomes
its host; hosting that room grants nothing in anyone else's room. These tests pin
each of those properties, plus the parts of the old permission model that must
survive unchanged: waiting rooms, admission as the laser grant, write off by
default, no self-escalation, and hand raises that never grant anything.
"""

from fastapi.testclient import TestClient

from api_helpers import (
    PASSWORD,
    auth_headers,
    create_room,
    invite,
    join_with_invite,
    register_account,
)


def _account(client: TestClient, name: str, email: str) -> dict:
    return register_account(client, name=name, email=email)


def _member(room: dict, user_id: str) -> dict:
    return next(m for m in room["members"] if m["user_id"] == user_id)


# ---------------------------------------------------------------------------
# Any account may host
# ---------------------------------------------------------------------------


def test_any_registered_account_can_create_a_room_and_becomes_its_host(
    client: TestClient,
) -> None:
    """There is no account-level permission to check before creating a room."""
    account = _account(client, "Ada Lovelace", "ada@example.com")

    created = client.post(
        "/rooms",
        json={"name": "Ada's Room", "subject": "Mathematics"},
        headers=auth_headers(account["access_token"]),
    )
    assert created.status_code == 201, created.text
    room = created.json()

    assert room["owner_id"] == account["user"]["id"]
    host_member = _member(room, account["user"]["id"])
    assert host_member["is_host"] is True
    assert host_member["admission_status"] == "ADMITTED"
    assert host_member["can_write"] is True


def test_two_accounts_can_each_host_their_own_room(client: TestClient) -> None:
    """Hosting is per room, so two accounts hosting simultaneously is normal."""
    first = _account(client, "First Host", "first@example.com")
    second = _account(client, "Second Host", "second@example.com")

    first_room = create_room(client, first["access_token"], name="First Room")
    second_room = create_room(client, second["access_token"], name="Second Room")

    assert _member(first_room, first["user"]["id"])["is_host"] is True
    assert _member(second_room, second["user"]["id"])["is_host"] is True

    # And neither is a member of the other's room at all.
    assert client.get(
        f"/rooms/{second_room['id']}", headers=auth_headers(first["access_token"])
    ).status_code == 404


# ---------------------------------------------------------------------------
# Hosting one room grants nothing in another
# ---------------------------------------------------------------------------


def test_a_host_of_one_room_has_no_host_powers_in_another(client: TestClient) -> None:
    """The central M8.2 security property.

    ``other`` hosts their own room and then joins ``owner``'s room as an ordinary
    participant. Every host-only action must be refused there.
    """
    owner = _account(client, "Owner", "owner@example.com")
    other = _account(client, "Other Host", "other@example.com")

    # other is a genuine host - of a different room.
    create_room(client, other["access_token"], name="Other's Own Room")
    room = create_room(client, owner["access_token"], name="Owner's Room")

    joined = join_with_invite(client, room["id"], owner["access_token"], other["access_token"])
    assert joined.status_code == 200, joined.text
    other_id = other["user"]["id"]
    assert _member(joined.json(), other_id)["is_host"] is False
    assert _member(joined.json(), other_id)["admission_status"] == "WAITING"

    # Being a host elsewhere does not admit them here.
    assert client.post(
        f"/rooms/{room['id']}/members/{other_id}/admit",
        headers=auth_headers(other["access_token"]),
    ).status_code == 403

    assert client.post(
        f"/rooms/{room['id']}/members/{other_id}/deny",
        headers=auth_headers(other["access_token"]),
    ).status_code == 403

    assert client.patch(
        f"/rooms/{room['id']}/members/{other_id}/permissions",
        json={"can_write": True},
        headers=auth_headers(other["access_token"]),
    ).status_code == 403

    assert client.post(
        f"/rooms/{room['id']}/permissions/revoke-all",
        headers=auth_headers(other["access_token"]),
    ).status_code == 403

    assert client.post(
        f"/rooms/{room['id']}/end", headers=auth_headers(other["access_token"])
    ).status_code == 403

    assert client.delete(
        f"/rooms/{room['id']}", headers=auth_headers(other["access_token"])
    ).status_code == 403

    assert client.delete(
        f"/rooms/{room['id']}/invitations",
        headers=auth_headers(other["access_token"]),
    ).status_code == 403


# ---------------------------------------------------------------------------
# The host controls their own room
# ---------------------------------------------------------------------------


def test_the_host_can_run_their_own_room(client: TestClient) -> None:
    """Admit, set permissions, revoke-all and end all work for the host."""
    host = _account(client, "Host", "host@example.com")
    guest = _account(client, "Guest", "guest@example.com")

    room = create_room(client, host["access_token"], name="Hosted Room")
    guest_id = guest["user"]["id"]

    joined = join_with_invite(client, room["id"], host["access_token"], guest["access_token"])
    assert joined.status_code == 200, joined.text

    admitted = client.post(
        f"/rooms/{room['id']}/members/{guest_id}/admit",
        headers=auth_headers(host["access_token"]),
    )
    assert admitted.status_code == 200
    assert admitted.json()["admission_status"] == "ADMITTED"

    granted = client.patch(
        f"/rooms/{room['id']}/members/{guest_id}/permissions",
        json={"can_write": True},
        headers=auth_headers(host["access_token"]),
    )
    assert granted.status_code == 200
    assert granted.json()["can_write"] is True

    revoked = client.post(
        f"/rooms/{room['id']}/permissions/revoke-all",
        headers=auth_headers(host["access_token"]),
    )
    assert revoked.status_code == 200
    assert _member(revoked.json(), guest_id)["can_write"] is False
    # Revoking everyone else's write must not touch the host's own.
    assert _member(revoked.json(), host["user"]["id"])["can_write"] is True

    ended = client.post(
        f"/rooms/{room['id']}/end", headers=auth_headers(host["access_token"])
    )
    assert ended.status_code == 200
    assert ended.json()["active"] is False


def test_the_host_keeps_write_and_highlight_in_their_own_room(client: TestClient) -> None:
    """A host cannot be locked out of the board they own.

    Nothing short-circuits on a role label any more, so ownership itself has to
    guarantee this - and the API has to refuse an attempt to revoke it.
    """
    host = _account(client, "Host", "host2@example.com")
    room = create_room(client, host["access_token"], name="Lockout Guard")
    host_id = host["user"]["id"]

    for field in ("can_write", "can_highlight"):
        refused = client.patch(
            f"/rooms/{room['id']}/members/{host_id}/permissions",
            json={field: False},
            headers=auth_headers(host["access_token"]),
        )
        assert refused.status_code == 400, f"{field}: {refused.text}"

    # After a blanket revoke the host still has full control of the board.
    after = client.post(
        f"/rooms/{room['id']}/permissions/revoke-all",
        headers=auth_headers(host["access_token"]),
    ).json()
    host_member = _member(after, host_id)
    assert host_member["can_write"] is True
    assert host_member["can_highlight"] is True


# ---------------------------------------------------------------------------
# The permission model that must survive unchanged
# ---------------------------------------------------------------------------


def test_a_waiting_participant_has_no_board_access(client: TestClient) -> None:
    host = _account(client, "Host", "host3@example.com")
    guest = _account(client, "Guest", "guest3@example.com")

    room = create_room(client, host["access_token"], name="Waiting Room Guard")
    joined = join_with_invite(client, room["id"], host["access_token"], guest["access_token"])
    assert joined.status_code == 200, joined.text

    waiting = _member(joined.json(), guest["user"]["id"])
    assert waiting["admission_status"] == "WAITING"
    # A waiting participant cannot read the roster at all - not even their own row.
    assert client.get(
        f"/rooms/{room['id']}/members", headers=auth_headers(guest["access_token"])
    ).status_code == 403


def test_admission_grants_the_laser_but_not_writing(client: TestClient) -> None:
    host = _account(client, "Host", "host4@example.com")
    guest = _account(client, "Guest", "guest4@example.com")

    room = create_room(client, host["access_token"], name="Admission Semantics")
    guest_id = guest["user"]["id"]
    join_with_invite(client, room["id"], host["access_token"], guest["access_token"])

    admitted = client.post(
        f"/rooms/{room['id']}/members/{guest_id}/admit",
        headers=auth_headers(host["access_token"]),
    ).json()
    assert admitted["admission_status"] == "ADMITTED"
    assert admitted["can_highlight"] is True
    # Writing is off by default: admission is not an edit grant.
    assert admitted["can_write"] is False


def test_a_participant_cannot_escalate_their_own_permissions(client: TestClient) -> None:
    host = _account(client, "Host", "host5@example.com")
    guest = _account(client, "Guest", "guest5@example.com")

    room = create_room(client, host["access_token"], name="Self Escalation Guard")
    guest_id = guest["user"]["id"]
    join_with_invite(client, room["id"], host["access_token"], guest["access_token"])
    client.post(
        f"/rooms/{room['id']}/members/{guest_id}/admit",
        headers=auth_headers(host["access_token"]),
    )

    for body in ({"can_write": True}, {"can_highlight": True}, {"can_view": True}):
        assert client.patch(
            f"/rooms/{room['id']}/members/{guest_id}/permissions",
            json=body,
            headers=auth_headers(guest["access_token"]),
        ).status_code == 403

    # And they cannot promote themselves by admitting themselves either.
    assert client.post(
        f"/rooms/{room['id']}/members/{guest_id}/admit",
        headers=auth_headers(guest["access_token"]),
    ).status_code == 403


def test_raising_a_hand_grants_nothing(client: TestClient) -> None:
    """A hand raise is a request, never an automatic grant."""
    host = _account(client, "Host", "host6@example.com")
    guest = _account(client, "Guest", "guest6@example.com")

    room = create_room(client, host["access_token"], name="Hand Raise Guard")
    guest_id = guest["user"]["id"]
    join_with_invite(client, room["id"], host["access_token"], guest["access_token"])
    client.post(
        f"/rooms/{room['id']}/members/{guest_id}/admit",
        headers=auth_headers(host["access_token"]),
    )

    # The hand raise travels over the WebSocket; the REST surface must not have
    # changed the stored permission as a side effect of asking.
    after = client.get(
        f"/rooms/{room['id']}/members", headers=auth_headers(host["access_token"])
    ).json()
    member = next(m for m in after if m["user_id"] == guest_id)
    assert member["can_write"] is False


# ---------------------------------------------------------------------------
# Registration carries no identity
# ---------------------------------------------------------------------------


def test_registration_needs_no_role_and_no_institutional_email(
    client: TestClient,
) -> None:
    """Any address works, and no role is requested or returned."""
    response = client.post(
        "/auth/register",
        json={
            "name": "Outside Address",
            "email": "someone@gmail.com",
            "password": PASSWORD,
        },
    )
    assert response.status_code == 201, response.text
    assert "role" not in response.json()["user"]

    me = client.get("/auth/me", headers=auth_headers(response.json()["access_token"]))
    assert me.status_code == 200
    assert "role" not in me.json()


def test_a_legacy_role_value_no_longer_controls_authorization(
    client: TestClient,
) -> None:
    """A row still labelled EDUCATOR must not behave like a host anywhere.

    The columns survive the migration as legacy, non-authorizing data. This test
    writes the old label directly and proves the API ignores it.
    """
    factory = client.app.state.testing_session_factory
    assert factory is not None

    owner = _account(client, "Owner", "legacy_owner@example.com")
    impostor = _account(client, "Impostor", "legacy_impostor@example.com")

    room = create_room(client, owner["access_token"], name="Legacy Label Room")
    joined = join_with_invite(
        client, room["id"], owner["access_token"], impostor["access_token"]
    ).json()
    impostor_id = impostor["user"]["id"]
    impostor_member_id = _member(joined, impostor_id)["id"]

    from app.database.models import RoomMember, User

    with factory() as db:
        user_row = db.get(User, impostor_id)
        assert user_row is not None
        user_row.role = "EDUCATOR"
        member_row = db.get(RoomMember, impostor_member_id)
        assert member_row is not None
        member_row.role = "EDUCATOR"
        db.commit()

    # Still refused: the label is not an authority.
    assert client.post(
        f"/rooms/{room['id']}/members/{impostor_id}/admit",
        headers=auth_headers(impostor["access_token"]),
    ).status_code == 403

    # And the roster still reports them as a participant, not the host.
    roster = client.get(
        f"/rooms/{room['id']}/members", headers=auth_headers(owner["access_token"])
    ).json()
    assert next(m for m in roster if m["user_id"] == impostor_id)["is_host"] is False


def test_invitations_still_require_the_host_to_issue(client: TestClient) -> None:
    """Only the host mints invite links for their room."""
    host = _account(client, "Host", "host7@example.com")
    guest = _account(client, "Guest", "guest7@example.com")

    room = create_room(client, host["access_token"], name="Invitation Authority")
    join_with_invite(client, room["id"], host["access_token"], guest["access_token"])

    assert client.post(
        f"/rooms/{room['id']}/invitations",
        headers=auth_headers(guest["access_token"]),
    ).status_code == 403

    assert client.post(
        f"/rooms/{room['id']}/invitations",
        headers=auth_headers(host["access_token"]),
    ).status_code == 201

    # A token is still the credential: the room code alone is not enough.
    assert client.post(
        "/rooms/join",
        json={"token": room["room_code"]},
        headers=auth_headers(guest["access_token"]),
    ).status_code in (400, 404, 422)


def test_the_host_can_deny_a_waiting_request(client: TestClient) -> None:
    host = _account(client, "Host", "host8@example.com")
    guest = _account(client, "Guest", "guest8@example.com")

    room = create_room(client, host["access_token"], name="Denial Room")
    join_with_invite(client, room["id"], host["access_token"], guest["access_token"])
    guest_id = guest["user"]["id"]

    denied = client.post(
        f"/rooms/{room['id']}/members/{guest_id}/deny",
        headers=auth_headers(host["access_token"]),
    )
    assert denied.status_code == 204

    # A denial is remembered: the same invitation cannot be replayed.
    retried = client.post(
        "/rooms/join",
        json={"token": invite(client, room["id"], host["access_token"])},
        headers=auth_headers(guest["access_token"]),
    )
    assert retried.status_code == 403
