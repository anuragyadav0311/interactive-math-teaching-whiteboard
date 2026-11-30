import math

from fastapi.testclient import TestClient


def _register_user(client: TestClient, email: str = "calc@mathclass.edu") -> str:
    res = client.post(
        "/auth/register",
        json={
            "name": "Prof. Leibniz",
            "email": email,
            "password": "StrongPassword123!",
            "role": "EDUCATOR",
        },
    )
    assert res.status_code == 201
    return res.json()["access_token"]


def test_differentiate_requires_auth(client: TestClient) -> None:
    res = client.post("/calculus/differentiate", json={"equation": "x^2 + y^2"})
    assert res.status_code in (401, 403)


def test_calculus_partials_tangent_gradient_integral_and_vectors(
    client: TestClient,
) -> None:
    token = _register_user(client)
    headers = {"Authorization": f"Bearer {token}"}

    # Plan example: f(x, y) = x^2 + y^2 at (1, 1) -> f=2, fx=2, fy=2
    res = client.post(
        "/calculus/differentiate",
        json={
            "equation": "f(x, y) = x^2 + y^2",
            "x0": 1,
            "y0": 1,
            "xMin": -2,
            "xMax": 2,
            "yMin": -2,
            "yMax": 2,
            "integralGridN": 6,
            "vectorGridN": 5,
        },
        headers=headers,
    )
    assert res.status_code == 200, res.text
    body = res.json()

    assert body["fxExpr"] == "2*x"
    assert body["fyExpr"] == "2*y"
    assert body["point"]["z0"] == 2.0
    assert body["point"]["fxAtPoint"] == 2.0
    assert body["point"]["fyAtPoint"] == 2.0
    assert abs(body["point"]["gradientMagnitude"] - math.hypot(2, 2)) < 1e-4

    assert body["tangentPlane"] is not None
    assert body["tangentPlane"]["z0"] == 2.0
    assert body["tangentPlane"]["fx"] == 2.0
    assert body["tangentPlane"]["fy"] == 2.0
    assert "2" in body["tangentPlane"]["equationText"]

    # Double integral of (x^2 + y^2) over [-2, 2] x [-2, 2] exact = 4 * 4 * (4/3 + 4/3) = 128/3 = 42.6667
    assert body["doubleIntegral"]["gridN"] == 6
    assert len(body["doubleIntegral"]["cells"]) == 36
    assert 38.0 < body["doubleIntegral"]["approxValue"] < 46.0

    # Gradient vector field 5x5 = 25 vectors
    assert body["vectorField"]["mode"] == "gradient"
    assert len(body["vectorField"]["vectors"]) == 25


def test_calculus_custom_vector_field_and_validation(client: TestClient) -> None:
    token = _register_user(client, email="newton@mathclass.edu")
    headers = {"Authorization": f"Bearer {token}"}

    custom = client.post(
        "/calculus/differentiate",
        json={
            "equation": "sin(x*y)",
            "x0": 0,
            "y0": 0,
            "vectorFieldP": "-y",
            "vectorFieldQ": "x",
            "vectorGridN": 4,
        },
        headers=headers,
    )
    assert custom.status_code == 200
    vf = custom.json()["vectorField"]
    assert vf["mode"] == "custom"
    assert vf["pExpr"] == "-y"
    assert vf["qExpr"] == "x"
    assert len(vf["vectors"]) == 16

    bad = client.post(
        "/calculus/differentiate",
        json={
            "equation": "x^2 + y^2",
            "vectorFieldP": "__import__('os')",
            "vectorFieldQ": "x",
        },
        headers=headers,
    )
    assert bad.status_code == 422
