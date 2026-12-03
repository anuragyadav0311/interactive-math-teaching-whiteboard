"""Shared API helpers for tests.

Teacher provisioning and invitation-based joining are now policy, not defaults,
so tests go through the same shapes a real client would - with the one exception
of teacher creation, which mirrors the admin CLI by promoting an account in the
test database.
"""

from fastapi.testclient import TestClient

from app.database.models import User
from app.main import app

PASSWORD = "StrongPassword123!"


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _as_headers(value) -> dict[str, str]:
    """Accept either a bearer token or a ready-made header dict."""
    if isinstance(value, dict):
        return value
    return auth_headers(value)


def promote_to_teacher(user_id: str) -> None:
    """Mirror `python -m app.cli provision-teacher` against the test database."""
    factory = app.state.testing_session_factory
    assert factory is not None, "client fixture did not expose a session factory"
    with factory() as db:
        user = db.get(User, user_id)
        assert user is not None
        user.role = "EDUCATOR"
        db.commit()


def register_account(
    client: TestClient,
    *,
    name: str,
    email: str,
    role: str = "STUDENT",
    password: str = PASSWORD,
) -> dict:
    """Register, then promote if a teacher is needed.

    Public registration only ever yields a STUDENT, which is exactly what this
    exercises: the promotion step is the controlled path, not the HTTP call.
    """
    res = client.post(
        "/auth/register",
        json={"name": name, "email": email, "password": password},
    )
    assert res.status_code == 201, res.text
    data = res.json()
    if role == "EDUCATOR":
        promote_to_teacher(data["user"]["id"])
        data["user"]["role"] = "EDUCATOR"
    return data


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
