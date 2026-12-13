import hashlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from api_helpers import register_account
from app.database.models import RoomInvitation


def _headers(account):
    return {"Authorization": f"Bearer {account['access_token']}"}


def test_profile_update_changes_only_the_callers_display_name(client):
    owner = register_account(client, email="owner@example.com", name="Owner Name")
    other = register_account(client, email="other@example.com", name="Other Name")
    assert client.patch("/auth/me", json={"name": "New Name"}).status_code == 401
    for invalid in ({"name": "   "}, {"name": "x" * 81}, {"name": "Test\tName"}, {
        "name": "New Name", "email": other["user"]["email"],
    }, {"name": "New Name", "id": other["user"]["id"]}):
        assert client.patch("/auth/me", json=invalid, headers=_headers(owner)).status_code == 422

    result = client.patch("/auth/me", json={"name": "  New Name  "}, headers=_headers(owner))
    assert result.status_code == 200
    assert result.json() == {**owner["user"], "name": "New Name"}
    assert client.get("/auth/me", headers=_headers(owner)).json()["name"] == "New Name"
    assert client.get("/auth/me", headers=_headers(other)).json()["name"] == "Other Name"


def test_invitation_status_and_concurrent_host_actions(client, db_engine, caplog):
    host = register_account(client, email="host@example.com", name="The Host")
    guest = register_account(client, email="guest@example.com", name="The Guest")
    headers = _headers(host)
    room = client.post("/rooms", json={"name": "Quadratics"}, headers=headers).json()
    path = f"/rooms/{room['id']}/invitations"

    assert client.get(path, headers=_headers(guest)).status_code in (403, 404)
    assert client.get(path, headers=headers).json()["invitation_id"] is None
    with ThreadPoolExecutor(max_workers=2) as sessions:
        responses = list(sessions.map(lambda _: client.post(f"{path}?expected=none", headers=headers), range(2)))
    assert sorted(response.status_code for response in responses) == [201, 409]
    first = next(response.json() for response in responses if response.status_code == 201)

    stored_status = client.get(path, headers=headers)
    assert stored_status.headers["cache-control"] == "no-store"
    assert stored_status.json()["active"]
    assert stored_status.json()["invitation_id"] == first["invitation_id"]
    assert stored_status.json()["expires_at"] == first["expires_at"]
    assert first["token"] not in stored_status.text
    assert first["token"] not in caplog.text
    with Session(db_engine) as db:
        rows = db.scalars(select(RoomInvitation)).all()
        assert len(rows) == 1
        assert rows[0].token_hash == hashlib.sha256(first["token"].encode()).hexdigest()
        db.execute(update(RoomInvitation).where(RoomInvitation.id == first["invitation_id"])
                   .values(expires_at=datetime.now(timezone.utc) - timedelta(minutes=1)))
        db.commit()

    expired = client.get(path, headers=headers).json()
    assert expired["active"] is False
    assert expired["revoked_at"] is None and expired["expires_at"]
    assert client.post("/rooms/join", json={"token": first["token"]}, headers=_headers(guest)).status_code == 404

    fresh = client.post(path, params={"expected": first["invitation_id"]}, headers=headers).json()
    assert client.delete(path, params={"expected": first["invitation_id"]}, headers=headers).status_code == 409
    assert client.get(path, headers=headers).json()["invitation_id"] == fresh["invitation_id"]
    assert client.delete(path, params={"expected": fresh["invitation_id"]}, headers=headers).status_code == 204
    revoked = client.get(path, headers=headers).json()
    assert revoked["active"] is False and revoked["revoked_at"]
    assert client.post("/rooms/join", json={"token": fresh["token"]}, headers=_headers(guest)).status_code == 404
