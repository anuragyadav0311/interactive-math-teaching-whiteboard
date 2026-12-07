"""The whole path through a real SMTP relay.

The unit tests prove the pieces. This proves the product: a message leaves the
application over an actual SMTP conversation, the link inside it verifies the
account, replaying it fails, and the verified account is then eligible for a
restricted room — while an account that could not be verified stays out.

The relay is local and disposable (``smtp_relay.RelayServer``), so this runs in CI
with no network and no credentials. Real-provider delivery is an operational
check, not a test; see the closure report for its status.
"""

from __future__ import annotations

import re

from fastapi.testclient import TestClient
import pytest

from api_helpers import auth_headers, invite, register_account
from app.email import delivery as email_delivery
from app.email.delivery import DeliveryConfig
from smtp_relay import RelayServer

TOKEN_IN_LINK = re.compile(r"token=([A-Za-z0-9_\-]+)")


@pytest.fixture()
def relay():
    with RelayServer() as server:
        email_delivery.set_delivery_config(
            DeliveryConfig(
                mode="smtp",
                host=server.host,
                port=server.port,
                sender="no-reply@mathclass.edu",
                use_tls=False,
                use_starttls=False,
                timeout=5.0,
            )
        )
        try:
            yield server
        finally:
            email_delivery.set_delivery_config(None)


def _request_link(client: TestClient, token: str, address: str, relay) -> str:
    response = client.post("/auth/email/verification", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    body = relay.relay.last_message_for(address).body
    match = TOKEN_IN_LINK.search(body)
    assert match is not None, "the delivered message did not contain a link"
    return match.group(1)


def _restricted_room(client: TestClient, host_token: str, domain: str) -> dict:
    response = client.post(
        "/rooms",
        json={
            "name": "Seminar",
            "subject": "Algebra",
            "join_domain_policy": "EMAIL_DOMAIN",
            "allowed_domains": [domain],
        },
        headers=auth_headers(host_token),
    )
    assert response.status_code == 201, response.text
    return response.json()


def _join(client: TestClient, room_id: str, host_token: str, joiner_token: str):
    return client.post(
        "/rooms/join", json={"token": invite(client, room_id, host_token)},
        headers=auth_headers(joiner_token),
    )


def test_a_link_travels_through_a_relay_and_unlocks_a_restricted_room(
    client: TestClient, relay: RelayServer
) -> None:
    host = register_account(client, name="Host", email="host@mathclass.edu")
    guest = register_account(client, name="Guest", email="guest@mathclass.edu")

    # Before verifying, the restricted room refuses them for the right reason.
    room = _restricted_room(client, host["access_token"], "mathclass.edu")
    refused = _join(client, room["id"], host["access_token"], guest["access_token"])
    assert refused.status_code == 403
    assert "verified email" in refused.json()["detail"]

    token = _request_link(client, guest["access_token"], "guest@mathclass.edu", relay)
    verified = client.post("/auth/email/verify", json={"token": token})
    assert verified.json()["status"] == "verified"

    # Replaying the same link must not work a second time.
    replay = client.post("/auth/email/verify", json={"token": token})
    assert replay.json()["status"] == "invalid"

    # The account is now eligible, and admission is still the host's decision.
    joined = _join(client, room["id"], host["access_token"], guest["access_token"])
    assert joined.status_code == 200, joined.text
    admitted = client.post(
        f"/rooms/{room['id']}/members/{guest['user']['id']}/admit",
        headers=auth_headers(host["access_token"]),
    )
    assert admitted.json()["admission_status"] == "ADMITTED"


def test_a_relay_failure_is_reported_and_keeps_the_account_usable(
    client: TestClient, relay: RelayServer
) -> None:
    """An outage costs verification, not the product.

    Registration, sign-in and open rooms must keep working while the relay is
    refusing mail, and a restricted room must still refuse an unverified account:
    an unavailable relay is not evidence that a mailbox exists.
    """
    relay.relay.reject = True
    account = register_account(client, name="Outage", email="outage@mathclass.edu")

    requested = client.post(
        "/auth/email/verification", headers=auth_headers(account["access_token"])
    )
    assert requested.status_code == 503
    assert "could not send" in requested.json()["detail"].lower()

    # The account still signs in and still uses an open room.
    sign_in = client.post(
        "/auth/login", json={"email": "outage@mathclass.edu", "password": "StrongPassword123!"}
    )
    assert sign_in.status_code == 200
    host = register_account(client, name="Host", email="host@mathclass.edu")
    open_room = client.post(
        "/rooms", json={"name": "Open", "subject": "Algebra"},
        headers=auth_headers(host["access_token"]),
    ).json()
    assert _join(client, open_room["id"], host["access_token"], account["access_token"]).status_code == 200

    # Fail closed: no relay, no proof, no entry to a restricted room.
    restricted = _restricted_room(client, host["access_token"], "mathclass.edu")
    assert _join(client, restricted["id"], host["access_token"], account["access_token"]).status_code == 403


def test_a_verified_account_is_not_blocked_by_a_later_outage(
    client: TestClient, relay: RelayServer
) -> None:
    """Verification is a fact about the account, not a live check of the relay."""
    host = register_account(client, name="Host", email="host@mathclass.edu")
    guest = register_account(client, name="Guest", email="guest@mathclass.edu")
    token = _request_link(client, guest["access_token"], "guest@mathclass.edu", relay)
    assert client.post("/auth/email/verify", json={"token": token}).json()["status"] == "verified"

    relay.relay.reject = True
    room = _restricted_room(client, host["access_token"], "mathclass.edu")
    assert _join(client, room["id"], host["access_token"], guest["access_token"]).status_code == 200


def test_a_failed_resend_does_not_cost_the_delivered_link(
    client: TestClient, relay: RelayServer
) -> None:
    """The end-to-end version of the resend rule, with a real relay refusing."""
    account = register_account(client, name="Resend", email="resend@mathclass.edu")
    token = _request_link(client, account["access_token"], "resend@mathclass.edu", relay)

    relay.relay.reject = True
    assert client.post(
        "/auth/email/verification", headers=auth_headers(account["access_token"])
    ).status_code == 503
    relay.relay.reject = False

    assert client.post("/auth/email/verify", json={"token": token}).json()["status"] == "verified"
