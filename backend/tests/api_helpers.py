"""Shared API helpers for tests.

Invitation-based joining is policy, not a default, so tests go through the same
shapes a real client would.

Accounts are role-neutral: there is no teacher account to provision. Hosting is
created by creating a room, so a test that needs a host registers an account and
calls ``create_room`` - nothing else.
"""

from fastapi.testclient import TestClient

PASSWORD = "StrongPassword123!"


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _as_headers(value) -> dict[str, str]:
    """Accept either a bearer token or a ready-made header dict."""
    if isinstance(value, dict):
        return value
    return auth_headers(value)


def register_account(
    client: TestClient,
    *,
    name: str,
    email: str,
    role: str | None = None,
    password: str = PASSWORD,
) -> dict:
    """Register an ordinary account.

    ``role`` is accepted and ignored, purely so existing call sites keep working.
    There is no account-level role any more: an account's authority comes from
    which rooms it owns, so the parameter cannot influence anything. Tests that
    need host powers create a room.
    """
    res = client.post(
        "/auth/register",
        json={"name": name, "email": email, "password": password},
    )
    assert res.status_code == 201, res.text
    return res.json()


def create_room(
    client: TestClient, token: str, name: str = "Test Room", subject: str = "Mathematics"
) -> dict:
    res = client.post(
        "/rooms", json={"name": name, "subject": subject}, headers=auth_headers(token)
    )
    assert res.status_code == 201, res.text
    return res.json()


def invite(client: TestClient, room_id_or_code: str, owner) -> str:
    res = client.post(
        f"/rooms/{room_id_or_code}/invitations", headers=_as_headers(owner)
    )
    assert res.status_code == 201, res.text
    return res.json()["token"]


def join_with_invite(
    client: TestClient,
    room_id_or_code: str,
    owner,
    student,
):
    """Create a fresh invitation and use it. Returns the raw response."""
    token = invite(client, room_id_or_code, owner)
    return client.post(
        "/rooms/join", json={"token": token}, headers=_as_headers(student)
    )
