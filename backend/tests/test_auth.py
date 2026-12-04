from fastapi.testclient import TestClient


def test_register_login_and_me(client: TestClient) -> None:
    register_res = client.post(
        "/auth/register",
        json={
            "name": "Dr. Priya Nair",
            "email": "Priya.Nair@MathClass.edu",
            "password": "StrongPassword123!",
            # A stale client may still send this; it must be ignored.
            "role": "EDUCATOR",
        },
    )
    assert register_res.status_code == 201
    reg_data = register_res.json()
    assert reg_data["token_type"] == "bearer"
    assert reg_data["user"]["email"] == "priya.nair@mathclass.edu"
    # Accounts have no role at all, so a stale client's field is dropped rather
    # than honoured.
    assert "role" not in reg_data["user"]
    assert "password_hash" not in reg_data["user"]

    duplicate_res = client.post(
        "/auth/register",
        json={
            "name": "Duplicate",
            "email": "priya.nair@mathclass.edu",
            "password": "StrongPassword123!",
            "role": "STUDENT",
        },
    )
    assert duplicate_res.status_code == 409

    bad_login = client.post(
        "/auth/login",
        json={"email": "priya.nair@mathclass.edu", "password": "wrong-password"},
    )
    assert bad_login.status_code == 401

    login_res = client.post(
        "/auth/login",
        json={"email": "priya.nair@mathclass.edu", "password": "StrongPassword123!"},
    )
    assert login_res.status_code == 200
    token = login_res.json()["access_token"]

    me_res = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me_res.status_code == 200
    assert me_res.json()["name"] == "Dr. Priya Nair"


def test_me_requires_valid_token(client: TestClient) -> None:
    assert client.get("/auth/me").status_code == 401
    assert (
        client.get("/auth/me", headers={"Authorization": "Bearer invalid.jwt.token"}).status_code
        == 401
    )
