"""``POST /graphs/validate`` — the editor's inline check.

A validation endpoint is a query, not a mutation: a bad expression answers 200
with ``valid: false`` and a structured error, so the editor can underline the span
while the teacher is still typing.
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from api_helpers import auth_headers, register_account


def _teacher(client: TestClient) -> dict:
    return register_account(
        client, name="Prof. Graph", email="graph_validate@mathclass.edu", role="EDUCATOR"
    )


def test_validation_requires_authentication(client: TestClient) -> None:
    response = client.post("/graphs/validate", json={"expression": "x^2"})
    assert response.status_code in (401, 403)


def test_a_valid_expression_returns_its_canonical_form(client: TestClient) -> None:
    owner = _teacher(client)
    response = client.post(
        "/graphs/validate",
        json={"expression": "2x + 3"},
        headers=auth_headers(owner["access_token"]),
    )
    assert response.status_code == 200
    body = response.json()
    assert body["valid"] is True
    assert body["normalized"] == "(+ (* 2 x) 3)"
    assert body["expression"] == "2x + 3"
    assert body["node_count"] == 5
    assert body["errors"] == []


def test_a_parameterised_expression_validates_against_declared_names(
    client: TestClient,
) -> None:
    owner = _teacher(client)
    headers = auth_headers(owner["access_token"])

    ok = client.post(
        "/graphs/validate",
        json={"expression": "a*x^2 + b", "parameters": ["a", "b"]},
        headers=headers,
    )
    assert ok.json()["valid"] is True
    assert ok.json()["normalized"] == "(+ (* a (^ x 2)) b)"

    undeclared = client.post(
        "/graphs/validate",
        json={"expression": "a*x^2 + b", "parameters": ["a"]},
        headers=headers,
    )
    assert undeclared.json()["valid"] is False
    assert undeclared.json()["errors"][0]["code"] == "UNDECLARED_PARAMETER"


def test_a_syntax_error_reports_a_position_the_editor_can_underline(
    client: TestClient,
) -> None:
    owner = _teacher(client)
    response = client.post(
        "/graphs/validate",
        json={"expression": "sin(x"},
        headers=auth_headers(owner["access_token"]),
    )
    body = response.json()
    assert body["valid"] is False
    error = body["errors"][0]
    assert error["code"] == "UNBALANCED_PARENTHESIS"
    assert error["position"] == 3
    assert error["length"] == 1


def test_hostile_input_is_refused_without_executing_anything(
    client: TestClient,
) -> None:
    owner = _teacher(client)
    headers = auth_headers(owner["access_token"])
    for payload in (
        "__import__('os').system('id')",
        "x; alert(1)",
        "constructor.constructor('return 1')()",
        "x.__class__",
    ):
        response = client.post(
            "/graphs/validate", json={"expression": payload}, headers=headers
        )
        assert response.status_code == 200, payload
        assert response.json()["valid"] is False, payload
        assert response.json()["errors"], payload


def test_reserved_and_malformed_parameter_names_are_refused(
    client: TestClient,
) -> None:
    owner = _teacher(client)
    headers = auth_headers(owner["access_token"])

    reserved = client.post(
        "/graphs/validate",
        json={"expression": "x", "parameters": ["pi"]},
        headers=headers,
    )
    assert reserved.json()["errors"][0]["code"] == "RESERVED_IDENTIFIER"

    malformed = client.post(
        "/graphs/validate",
        json={"expression": "x", "parameters": ["A"]},
        headers=headers,
    )
    assert malformed.json()["errors"][0]["code"] == "INVALID_PARAMETER_NAME"


def test_validation_is_rate_limited(client: TestClient) -> None:
    owner = _teacher(client)
    headers = auth_headers(owner["access_token"])
    statuses = [
        client.post(
            "/graphs/validate", json={"expression": "x"}, headers=headers
        ).status_code
        for _ in range(65)
    ]
    assert 429 in statuses
    assert statuses.count(200) >= 55


def test_expression_query_accepts_the_selected_independent_variable(client: TestClient) -> None:
    owner = _teacher(client)
    headers = auth_headers(owner['access_token'])
    for expression, variable, valid in [('2y+3', 'y', True), ('x^2', 'y', False), ('y^2', 'x', False), ('3', 'y', True)]:
        response = client.post('/graphs/validate', json={'expression': expression, 'independentVariable': variable}, headers=headers)
        assert response.status_code == 200
        assert response.json()['valid'] is valid
