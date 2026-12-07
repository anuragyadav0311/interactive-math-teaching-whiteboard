"""The optional per-room email-domain restriction.

Everything here is about one question: does the room's rule actually decide who
gets in, on every path, without ever locking the host out or throwing an already
admitted participant out of a lesson?

The rule itself is small. The risk is in the paths, so most of these tests drive
a different entry point - join, admit, admit-all, reconnect - rather than calling
the policy function directly.
"""

from __future__ import annotations

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from starlette.websockets import WebSocketDisconnect

from api_helpers import auth_headers, invite, register_account
from app.database.models import User
from app.email import delivery as email_delivery
from app.email.delivery import DeliveryConfig
from app.email.verification import issue_token
from ws_helpers import room_socket, receive_json_within

PASSWORD = "StrongPassword123!"


@pytest.fixture(autouse=True)
def _console_delivery():
    email_delivery.set_delivery_config(DeliveryConfig(mode="console"))
    yield
    email_delivery.set_delivery_config(None)


def _account(client: TestClient, name: str, email: str) -> dict:
    return register_account(client, name=name, email=email)


def _verify(client: TestClient, email: str) -> None:
    """Prove ownership of an address the way the product does, minus the mail."""
    factory = client.app.state.testing_session_factory
    assert factory is not None
    with factory() as db:
        user = db.scalar(select(User).where(User.email == email))
        assert user is not None
        token, _row = issue_token(db, user, ttl_hours=24)
    response = client.post("/auth/email/verify", json={"token": token})
    assert response.json()["status"] == "verified", response.text


def _room(client: TestClient, token: str, **policy) -> dict:
    body = {"name": "Domain Room", "subject": "Algebra", **policy}
    response = client.post("/rooms", json=body, headers=auth_headers(token))
    assert response.status_code == 201, response.text
    return response.json()


def _join(client: TestClient, room_id: str, host: str, joiner: str):
    token = invite(client, room_id, host)
    return client.post(
        "/rooms/join", json={"token": token}, headers=auth_headers(joiner)
    )


def test_a_room_is_open_by_default_and_admits_an_unverified_account(
    client: TestClient,
) -> None:
    host = _account(client, "Host", "host@example.edu")
    guest = _account(client, "Guest", "guest@unrelated.dev")
    room = _room(client, host["access_token"])

    assert room["join_domain_policy"] == "OPEN"
    assert room["allowed_domains"] == []

    response = _join(client, room["id"], host["access_token"], guest["access_token"])
    assert response.status_code == 200
    assert response.json()["members"][0]["admission_status"] == "WAITING"


def test_a_restricted_room_refuses_an_unverified_account(client: TestClient) -> None:
    host = _account(client, "Host", "host@mathclass.edu")
    guest = _account(client, "Guest", "guest@mathclass.edu")
    room = _room(
        client,
        host["access_token"],
        join_domain_policy="EMAIL_DOMAIN",
        allowed_domains=["mathclass.edu"],
    )

    response = _join(client, room["id"], host["access_token"], guest["access_token"])
    assert response.status_code == 403
    # Unverified is its own refusal, because the remedy is "verify" rather than
    # "this room is not for you".
    assert "verified email" in response.json()["detail"]


def test_a_verified_account_on_an_allowed_domain_is_admitted(
    client: TestClient,
) -> None:
    host = _account(client, "Host", "host@mathclass.edu")
    guest = _account(client, "Guest", "guest@mathclass.edu")
    _verify(client, "guest@mathclass.edu")
    room = _room(
        client,
        host["access_token"],
        join_domain_policy="EMAIL_DOMAIN",
        allowed_domains=["mathclass.edu"],
    )

    joined = _join(client, room["id"], host["access_token"], guest["access_token"])
    assert joined.status_code == 200

    admitted = client.post(
        f"/rooms/{room['id']}/members/{guest['user']['id']}/admit",
        headers=auth_headers(host["access_token"]),
    )
    assert admitted.status_code == 200
    assert admitted.json()["admission_status"] == "ADMITTED"


def test_a_verified_account_on_another_domain_is_refused(client: TestClient) -> None:
    host = _account(client, "Host", "host@mathclass.edu")
    guest = _account(client, "Guest", "guest@elsewhere.edu")
    _verify(client, "guest@elsewhere.edu")
    room = _room(
        client,
        host["access_token"],
        join_domain_policy="EMAIL_DOMAIN",
        allowed_domains=["mathclass.edu"],
    )

    response = _join(client, room["id"], host["access_token"], guest["access_token"])
    assert response.status_code == 403
    assert "only accepts email addresses at mathclass.edu" in response.json()["detail"]


def test_a_lookalike_domain_does_not_match(client: TestClient) -> None:
    """The bug this test exists to prevent.

    ``endswith("mathclass.edu")`` would accept an address at
    ``mathclass.edu.attacker.dev``, which the attacker can register and read.
    Comparison is whole-domain equality, so it does not.
    """
    host = _account(client, "Host", "host@mathclass.edu")
    attacker = _account(client, "Attacker", "someone@mathclass.edu.attacker.dev")
    _verify(client, "someone@mathclass.edu.attacker.dev")
    room = _room(
        client,
        host["access_token"],
        join_domain_policy="EMAIL_DOMAIN",
        allowed_domains=["mathclass.edu"],
    )

    response = _join(client, room["id"], host["access_token"], attacker["access_token"])
    assert response.status_code == 403

    # A subdomain is a different domain too: nobody asked for suffix matching.
    sub = _account(client, "Sub", "someone@cs.mathclass.edu")
    _verify(client, "someone@cs.mathclass.edu")
    assert (
        _join(client, room["id"], host["access_token"], sub["access_token"]).status_code
        == 403
    )


def test_the_host_is_never_locked_out_of_their_own_room(client: TestClient) -> None:
    host = _account(client, "Host", "host@personal.dev")
    room = _room(
        client,
        host["access_token"],
        join_domain_policy="EMAIL_DOMAIN",
        allowed_domains=["mathclass.edu"],
    )

    # The host's own address is not on the list, and it does not matter.
    assert (
        client.get(f"/rooms/{room['id']}", headers=auth_headers(host["access_token"]))
        .status_code
        == 200
    )
    rejoined = _join(client, room["id"], host["access_token"], host["access_token"])
    assert rejoined.status_code == 200


def test_a_restriction_cannot_be_enabled_when_delivery_is_disabled(
    client: TestClient,
) -> None:
    host = _account(client, "Host", "host@mathclass.edu")
    email_delivery.set_delivery_config(DeliveryConfig(mode="disabled"))

    response = client.post(
        "/rooms",
        json={
            "name": "Unenforceable",
            "subject": "Algebra",
            "join_domain_policy": "EMAIL_DOMAIN",
            "allowed_domains": ["mathclass.edu"],
        },
        headers=auth_headers(host["access_token"]),
    )
    # A rule that cannot be checked must not be storable: the host would believe
    # the room is limited to an institution while it is limited to nothing.
    assert response.status_code == 409
    assert "cannot be enforced" in response.json()["detail"]

    # The same refusal applies to switching an existing room over.
    room = _room(client, host["access_token"])
    patch = client.patch(
        f"/rooms/{room['id']}/policy",
        json={
            "join_domain_policy": "EMAIL_DOMAIN",
            "allowed_domains": ["mathclass.edu"],
        },
        headers=auth_headers(host["access_token"]),
    )
    assert patch.status_code == 409


def test_tightening_the_policy_does_not_eject_an_admitted_participant(
    client: TestClient,
) -> None:
    host = _account(client, "Host", "host@mathclass.edu")
    guest = _account(client, "Guest", "guest@elsewhere.edu")
    _verify(client, "guest@elsewhere.edu")
    room = _room(client, host["access_token"])

    joined = _join(client, room["id"], host["access_token"], guest["access_token"])
    assert joined.status_code == 200
    client.post(
        f"/rooms/{room['id']}/members/{guest['user']['id']}/admit",
        headers=auth_headers(host["access_token"]),
    )

    patched = client.patch(
        f"/rooms/{room['id']}/policy",
        json={
            "join_domain_policy": "EMAIL_DOMAIN",
            "allowed_domains": ["mathclass.edu"],
        },
        headers=auth_headers(host["access_token"]),
    )
    assert patched.status_code == 200
    # Reported, not acted on: the host decides whether to remove anyone.
    assert patched.json()["admitted_outside_policy"] == 1

    # The participant keeps their session and their access.
    assert (
        client.get(f"/rooms/{room['id']}", headers=auth_headers(guest["access_token"]))
        .status_code
        == 200
    )
    roster = client.get(
        f"/rooms/{room['id']}/members", headers=auth_headers(guest["access_token"])
    )
    assert roster.status_code == 200


def test_admission_rechecks_the_policy_that_changed_while_waiting(
    client: TestClient,
) -> None:
    host = _account(client, "Host", "host@mathclass.edu")
    guest = _account(client, "Guest", "guest@elsewhere.edu")
    room = _room(client, host["access_token"])

    # Joins while the room is open, so they are in the waiting room legitimately.
    assert (
        _join(client, room["id"], host["access_token"], guest["access_token"]).status_code
        == 200
    )

    client.patch(
        f"/rooms/{room['id']}/policy",
        json={
            "join_domain_policy": "EMAIL_DOMAIN",
            "allowed_domains": ["mathclass.edu"],
        },
        headers=auth_headers(host["access_token"]),
    )

    # A stale waiting-room row must not become a way around the new rule.
    admitted = client.post(
        f"/rooms/{room['id']}/members/{guest['user']['id']}/admit",
        headers=auth_headers(host["access_token"]),
    )
    assert admitted.status_code == 403


def test_admit_all_admits_the_matching_and_leaves_the_rest_waiting(
    client: TestClient,
) -> None:
    host = _account(client, "Host", "host@mathclass.edu")
    insider = _account(client, "Insider", "insider@mathclass.edu")
    outsider = _account(client, "Outsider", "outsider@elsewhere.edu")
    room = _room(client, host["access_token"])

    for guest in (insider, outsider):
        assert (
            _join(client, room["id"], host["access_token"], guest["access_token"])
            .status_code
            == 200
        )

    _verify(client, "insider@mathclass.edu")
    _verify(client, "outsider@elsewhere.edu")
    client.patch(
        f"/rooms/{room['id']}/policy",
        json={
            "join_domain_policy": "EMAIL_DOMAIN",
            "allowed_domains": ["mathclass.edu"],
        },
        headers=auth_headers(host["access_token"]),
    )

    response = client.post(
        f"/rooms/{room['id']}/waiting/admit-all",
        headers=auth_headers(host["access_token"]),
    )
    assert response.status_code == 200

    states = {
        member["user_id"]: member["admission_status"]
        for member in response.json()["members"]
    }
    assert states[insider["user"]["id"]] == "ADMITTED"
    # Left in the waiting room rather than silently admitted, and the host can see
    # why on the roster.
    assert states[outsider["user"]["id"]] == "WAITING"
    flagged = next(
        member
        for member in response.json()["members"]
        if member["user_id"] == outsider["user"]["id"]
    )
    assert flagged["email_verified"] is True
    assert flagged["domain_matches_policy"] is False


def test_only_the_host_can_change_the_policy(client: TestClient) -> None:
    host = _account(client, "Host", "host@mathclass.edu")
    guest = _account(client, "Guest", "guest@mathclass.edu")
    room = _room(client, host["access_token"])
    _join(client, room["id"], host["access_token"], guest["access_token"])
    client.post(
        f"/rooms/{room['id']}/members/{guest['user']['id']}/admit",
        headers=auth_headers(host["access_token"]),
    )

    response = client.patch(
        f"/rooms/{room['id']}/policy",
        json={"join_domain_policy": "OPEN", "allowed_domains": []},
        headers=auth_headers(guest["access_token"]),
    )
    assert response.status_code == 403
    assert "Only the room host" in response.json()["detail"]


def test_domains_are_normalized_and_invalid_ones_rejected(client: TestClient) -> None:
    host = _account(client, "Host", "host@mathclass.edu")

    room = _room(
        client,
        host["access_token"],
        join_domain_policy="EMAIL_DOMAIN",
        allowed_domains=["  MathClass.EDU. ", "mathclass.edu", "other.example"],
    )
    # Case folded, trailing dot removed, duplicate dropped.
    assert room["allowed_domains"] == ["mathclass.edu", "other.example"]

    for bad in ["mathclass.edu.attacker.dev", "@mathclass.edu", "*.mathclass.edu"]:
        response = client.post(
            "/rooms",
            json={
                "name": "Bad Domain",
                "subject": "Algebra",
                "join_domain_policy": "EMAIL_DOMAIN",
                "allowed_domains": [bad],
            },
            headers=auth_headers(host["access_token"]),
        )
        # Only the first is a valid domain but a wrong one; the rest are rejected
        # as input rather than stored.
        if bad == "mathclass.edu.attacker.dev":
            assert response.status_code == 201
        else:
            assert response.status_code == 422, bad


def test_a_restriction_needs_at_least_one_domain(client: TestClient) -> None:
    host = _account(client, "Host", "host@mathclass.edu")
    response = client.post(
        "/rooms",
        json={"name": "Empty List", "join_domain_policy": "EMAIL_DOMAIN"},
        headers=auth_headers(host["access_token"]),
    )
    assert response.status_code == 422
    assert "at least one allowed domain" in response.text


def test_switching_back_to_open_clears_the_allowlist(client: TestClient) -> None:
    host = _account(client, "Host", "host@mathclass.edu")
    room = _room(
        client,
        host["access_token"],
        join_domain_policy="EMAIL_DOMAIN",
        allowed_domains=["mathclass.edu"],
    )

    reopened = client.patch(
        f"/rooms/{room['id']}/policy",
        json={"join_domain_policy": "OPEN"},
        headers=auth_headers(host["access_token"]),
    )
    assert reopened.status_code == 200
    # Keeping a stale list next to OPEN would invite the reader to believe a
    # restriction still exists.
    assert reopened.json()["allowed_domains"] == []
    assert reopened.json()["join_domain_policy"] == "OPEN"


def test_a_waiting_participant_outside_the_policy_cannot_open_a_socket(
    client: TestClient,
) -> None:
    """The reconnect path re-checks, so a stale queue cannot be used to sit in a
    room that would never admit its occupant."""
    host = _account(client, "Host", "host@mathclass.edu")
    guest = _account(client, "Guest", "guest@elsewhere.edu")
    room = _room(client, host["access_token"])
    _join(client, room["id"], host["access_token"], guest["access_token"])

    client.patch(
        f"/rooms/{room['id']}/policy",
        json={
            "join_domain_policy": "EMAIL_DOMAIN",
            "allowed_domains": ["mathclass.edu"],
        },
        headers=auth_headers(host["access_token"]),
    )

    with pytest.raises(WebSocketDisconnect):
        with room_socket(client, room["room_code"], guest["access_token"]) as ws:
            receive_json_within(ws)


def test_a_restriction_in_one_room_does_not_follow_the_account(
    client: TestClient,
) -> None:
    """The policy belongs to the room, so the same account is judged twice."""
    host = _account(client, "Host", "host@mathclass.edu")
    guest = _account(client, "Guest", "guest@elsewhere.edu")
    _verify(client, "guest@elsewhere.edu")

    restricted = _room(
        client,
        host["access_token"],
        join_domain_policy="EMAIL_DOMAIN",
        allowed_domains=["mathclass.edu"],
    )
    open_room = _room(client, host["access_token"])

    assert (
        _join(client, restricted["id"], host["access_token"], guest["access_token"])
        .status_code
        == 403
    )
    assert (
        _join(client, open_room["id"], host["access_token"], guest["access_token"])
        .status_code
        == 200
    )


def test_the_policy_endpoint_is_hidden_from_non_members(client: TestClient) -> None:
    host = _account(client, "Host", "host@mathclass.edu")
    stranger = _account(client, "Stranger", "stranger@elsewhere.dev")
    room = _room(client, host["access_token"])

    response = client.get(
        f"/rooms/{room['id']}/policy", headers=auth_headers(stranger["access_token"])
    )
    # Same answer as a room that does not exist.
    assert response.status_code == 404

    own = client.get(
        f"/rooms/{room['id']}/policy", headers=auth_headers(host["access_token"])
    )
    assert own.status_code == 200
    assert own.json()["enforcement_available"] is True


def test_a_room_code_is_a_label_and_not_a_credential(client: TestClient) -> None:
    """Joining needs an invitation token. A code that is printed on the board is
    not a secret, so it must not open anything on its own."""
    host = _account(client, "Host", "host@mathclass.edu")
    room = _room(client, host["access_token"])
    guest = _account(client, "Guest", "guest@mathclass.edu")

    response = client.post(
        "/rooms/join", json={"token": room["room_code"]}, headers=auth_headers(guest["access_token"])
    )
    assert response.status_code == 404


def test_an_admitted_member_reconnects_after_the_policy_tightens(
    client: TestClient,
) -> None:
    """A policy change is forward-only, and the socket path must agree.

    The participant was admitted while the room was open. Tightening the policy
    afterwards must not strand a lesson in progress — the same rule that keeps
    them in the room keeps them able to reconnect to it.
    """
    host = _account(client, "Host", "host@mathclass.edu")
    guest = _account(client, "Guest", "guest@elsewhere.edu")
    room = _room(client, host["access_token"])
    _join(client, room["id"], host["access_token"], guest["access_token"])
    client.post(
        f"/rooms/{room['id']}/members/{guest['user']['id']}/admit",
        headers=auth_headers(host["access_token"]),
    )

    client.patch(
        f"/rooms/{room['id']}/policy",
        json={"join_domain_policy": "EMAIL_DOMAIN", "allowed_domains": ["mathclass.edu"]},
        headers=auth_headers(host["access_token"]),
    )

    with room_socket(client, room["room_code"], guest["access_token"]) as ws:
        assert receive_json_within(ws)["type"] == "BOARD_SNAPSHOT"


def test_the_host_opens_their_own_restricted_room_over_the_socket(
    client: TestClient,
) -> None:
    """The exemption is not only for HTTP entry; the host must reach their board."""
    host = _account(client, "Host", "host@elsewhere.edu")
    room = _room(
        client,
        host["access_token"],
        join_domain_policy="EMAIL_DOMAIN",
        allowed_domains=["mathclass.edu"],
    )

    with room_socket(client, room["room_code"], host["access_token"]) as ws:
        assert receive_json_within(ws)["type"] == "BOARD_SNAPSHOT"


def test_a_restriction_accepts_the_accounts_domain_spelled_differently(
    client: TestClient,
) -> None:
    """Case and a trailing dot are the same domain, on the join path.

    Normalization is one function used by both sides; this drives it through the
    real entry point rather than calling it directly.
    """
    host = _account(client, "Host", "host@mathclass.edu")
    room = _room(
        client,
        host["access_token"],
        join_domain_policy="EMAIL_DOMAIN",
        allowed_domains=["MathClass.EDU."],
    )
    assert room["allowed_domains"] == ["mathclass.edu"]

    guest = _account(client, "Guest", "Guest@MathClass.EDU")
    # Registration stores its own canonical form; verify the address as stored.
    _verify(client, guest["user"]["email"])
    response = _join(client, room["id"], host["access_token"], guest["access_token"])
    assert response.status_code == 200
