from fastapi.testclient import TestClient


def _register_user(
    client: TestClient,
    *,
    name: str,
    email: str,
    role: str = "EDUCATOR",
) -> str:
    res = client.post(
        "/auth/register",
        json={
            "name": name,
            "email": email,
            "password": "StrongPassword123!",
            "role": role,
        },
    )
    assert res.status_code == 201
    return res.json()["access_token"]


def test_generate_graph_requires_auth(client: TestClient) -> None:
    res = client.post("/graphs/generate", json={"equation": "x^2 + y^2"})
    assert res.status_code in (401, 403)


def test_generate_graph_scope_and_sampling(client: TestClient) -> None:
    token = _register_user(client, name="Dr. Gauss", email="gauss@mathclass.edu")
    headers = {"Authorization": f"Bearer {token}"}

    equations = [
        "z = x^2 + y^2",
        "x² + y²",
        "sin(x*y)",
        "e^(-x²-y²)",
        "sqrt(x²+y²)",
        "tan(x)",
        "ln(x)",
        "x/y",
    ]
    for eq in equations:
        res = client.post(
            "/graphs/generate",
            json={
                "equation": eq,
                "xMin": -4,
                "xMax": 4,
                "yMin": -4,
                "yMax": 4,
                "steps": 16,
            },
            headers=headers,
        )
        assert res.status_code == 200, f"Failed for {eq}: {res.text}"
        body = res.json()
        assert len(body["xs"]) == 17
        assert len(body["ys"]) == 17
        assert len(body["zs"]) == 17
        assert len(body["zs"][0]) == 17
        assert body["validPoints"] > 0
        assert body["zMin"] <= body["zMax"]
        assert body["latex"]

    # Paraboloid sanity check: z = x^2 + y^2 at (0, 0) should be 0, at corners 32 (clipped to 20 -> None or within clip)
    parab = client.post(
        "/graphs/generate",
        json={
            "equation": "z = x^2 + y^2",
            "xMin": -2,
            "xMax": 2,
            "yMin": -2,
            "yMax": 2,
            "steps": 8,
            "zClip": 20,
        },
        headers=headers,
    ).json()
    assert parab["zs"][4][4] == 0.0
    assert parab["zs"][8][8] == 8.0


def test_generate_graph_rejects_unsafe_and_invalid_inputs(client: TestClient) -> None:
    token = _register_user(client, name="Dr. Turing", email="turing@mathclass.edu")
    headers = {"Authorization": f"Bearer {token}"}

    bad_equations = [
        "",
        "__import__('os').system('echo pwned')",
        "x.__class__",
        "lambda x: x",
        "a + b",
        "x^2 + y^2 = 9",
        "x^500",
    ]
    for bad in bad_equations:
        res = client.post(
            "/graphs/generate",
            json={"equation": bad},
            headers=headers,
        )
        assert res.status_code == 422, f"Expected 422 for {bad!r}, got {res.status_code}"

    # Invalid bounds
    bad_bounds = client.post(
        "/graphs/generate",
        json={"equation": "x^2 + y^2", "xMin": 5, "xMax": -5},
        headers=headers,
    )
    assert bad_bounds.status_code == 422

    # Domain with no real-valued points
    no_real = client.post(
        "/graphs/generate",
        json={"equation": "sqrt(-x^2 - y^2 - 1)", "xMin": -2, "xMax": 2, "yMin": -2, "yMax": 2, "steps": 8},
        headers=headers,
    )
    assert no_real.status_code == 422
