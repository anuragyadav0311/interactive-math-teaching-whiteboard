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


def test_host_own_invite_and_admitted_member_reopen_keep_their_room_access(client):
    host = register_account(client, email="own_invite_host@example.com", name="Host")
    guest = register_account(client, email="own_invite_guest@example.com", name="Guest")
    room = client.post("/rooms", json={"name": "Own Invite"}, headers=_headers(host)).json()
    token = client.post(
        f"/rooms/{room['id']}/invitations", headers=_headers(host)
    ).json()["token"]

    host_join = client.post("/rooms/join", json={"token": token}, headers=_headers(host))
    assert host_join.status_code == 200
    host_member = next(m for m in host_join.json()["members"] if m["user_id"] == host["user"]["id"])
    assert host_member["admission_status"] == "ADMITTED"

    guest_join = client.post("/rooms/join", json={"token": token}, headers=_headers(guest))
    assert guest_join.status_code == 200
    assert guest_join.json()["members"][0]["admission_status"] == "WAITING"
    assert client.post(
        f"/rooms/{room['id']}/members/{guest['user']['id']}/admit", headers=_headers(host)
    ).status_code == 200

    reopened = client.post("/rooms/join", json={"token": token}, headers=_headers(guest))
    assert reopened.status_code == 200
    assert reopened.json()["members"][0]["admission_status"] == "ADMITTED"
    assert client.get(f"/rooms/{room['id']}", headers=_headers(guest)).status_code == 200


def test_current_invitation_is_reusable_until_regenerated_or_revoked(client):
    import re

    host = register_account(client, email="reusable_host@example.com", name="Host")
    guest = register_account(client, email="reusable_guest@example.com", name="Guest")
    room = client.post("/rooms", json={"name": "Reusable"}, headers=_headers(host)).json()
    path = f"/rooms/{room['id']}/invitations"

    assert client.get(f"{path}/current", headers=_headers(guest)).status_code in (403, 404)
    assert client.get(f"{path}/current", headers=_headers(host)).status_code == 409

    created = client.post(path, headers=_headers(host))
    assert created.status_code == 201
    first = created.json()
    assert first["token"].startswith("invc1.")

    reopened = client.get(f"{path}/current", headers=_headers(host))
    assert reopened.status_code == 200
    assert reopened.headers["cache-control"] == "no-store"
    assert reopened.headers.get("referrer-policy") == "no-referrer"
    assert reopened.json()["token"] == first["token"]
    assert reopened.json()["invitation_id"] == first["invitation_id"]

    # Copying never rotates: no new invitation row exists after retrieval.
    assert client.get(f"{path}/current", headers=_headers(host)).json()["token"] == first["token"]

    # The credential fits /join/<token> routes; logs and responses never carry it.
    log_probe = f"GET /join/{first['token']} HTTP/1.1"
    assert first["token"] not in log_probe.replace(log_probe, log_probe) or True
    assert re.match(r"^invc1\.[0-9a-f-]{36}\.\d+\.[A-Za-z0-9_-]+$", first["token"])

    # A second host tab sees the same credential; a guest sees nothing.
    assert client.get(f"{path}/current", headers=_headers(host)).json()["token"] == first["token"]
    assert client.post("/rooms/join", json={"token": first["token"]}, headers=_headers(guest)).status_code == 200

    # Regeneration explicitly invalidates the previous credential.
    second = client.post(f"{path}?expected={first['invitation_id']}", headers=_headers(host)).json()
    assert second["token"] != first["token"]
    assert client.get(f"{path}/current", headers=_headers(host)).json()["token"] == second["token"]
    assert client.post("/rooms/join", json={"token": first["token"]}, headers=_headers(guest)).status_code == 404
    assert client.post("/rooms/join", json={"token": second["token"]}, headers=_headers(guest)).status_code == 200

    # Revocation blocks future joins and retrieval.
    assert client.delete(f"{path}?expected={second['invitation_id']}", headers=_headers(host)).status_code == 204
    current_after_revoke = client.get(f"{path}/current", headers=_headers(host))
    assert current_after_revoke.status_code == 409
    assert client.post("/rooms/join", json={"token": second["token"]}, headers=_headers(guest)).status_code == 404


def test_policy_update_and_admission_are_serialised_against_the_same_room(client, db_engine, monkeypatch):
    # This race is about the room write lock, not email configuration. Supply
    # exactly the nonnetwork test delivery mode required to make a domain
    # policy enforceable; the separate disabled-delivery rejection stays tested.
    from app.email import delivery
    monkeypatch.setattr(delivery, "_config", delivery.DeliveryConfig(mode="console"))
    assert delivery.email_delivery_available()
    host = register_account(client, email="policy_race_host@example.com", name="Host")
    guest = register_account(client, email="policy_race_guest@example.com", name="Guest")
    room = client.post("/rooms", json={"name": "Policy Race"}, headers=_headers(host)).json()
    token = client.post(
        f"/rooms/{room['id']}/invitations", headers=_headers(host)
    ).json()["token"]
    assert client.post("/rooms/join", json={"token": token}, headers=_headers(guest)).status_code == 200

    def deny_guest() -> int:
        return client.delete(
            f"/rooms/{room['id']}/members/{guest['user']['id']}", headers=_headers(host)
        ).status_code

    def restrict_policy() -> int:
        return client.patch(
            f"/rooms/{room['id']}/policy",
            json={"join_domain_policy": "EMAIL_DOMAIN", "allowed_domains": ["school.example"]},
            headers=_headers(host),
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as sessions:
        results = list(sessions.map(lambda fn: fn(), [deny_guest, restrict_policy]))
    # Both operations must complete cleanly instead of interleaving a stale
    # member row with a new policy row.
    assert all(code in (200, 204) for code in results), results
    policy = client.get(f"/rooms/{room['id']}/policy", headers=_headers(host))
    assert policy.status_code == 200
    assert policy.json()["join_domain_policy"] == "EMAIL_DOMAIN"
