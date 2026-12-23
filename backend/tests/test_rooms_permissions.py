from fastapi.testclient import TestClient

from api_helpers import invite, join_with_invite, register_account


def _register_and_headers(
    client: TestClient,
    *,
    name: str,
    email: str,
    role: str,
) -> tuple[str, dict[str, str]]:
    data = register_account(client, name=name, email=email, role=role)
    return data["user"]["id"], {"Authorization": f"Bearer {data['access_token']}"}


def test_room_creation_join_and_permission_enforcement(client: TestClient) -> None:
    educator_id, educator_headers = _register_and_headers(
        client,
        name="Dr. Priya Nair",
        email="educator@mathclass.edu",
        role="EDUCATOR",
    )
    student_id, student_headers = _register_and_headers(
        client,
        name="Aarav Patel",
        email="student@mathclass.edu",
        role="STUDENT",
    )
    _, outsider_headers = _register_and_headers(
        client,
        name="Maya Lin",
        email="outsider@mathclass.edu",
        role="STUDENT",
    )

    # Any account may create a room, and becomes the host of the room it made.
    # That is not a privilege over anyone else's room, which the rest of this
    # test checks: this account still joins the other room as a waiting
    # participant and is refused every host action there.
    student_create = client.post(
        "/rooms",
        json={"name": "Unauthorized Room", "subject": "Algebra"},
        headers=student_headers,
    )
    assert student_create.status_code == 201
    own_room = student_create.json()
    assert len(own_room["members"]) == 1
    assert own_room["members"][0]["user_id"] == student_id
    assert own_room["members"][0]["is_host"] is True

    # Educator creates classroom
    create_res = client.post(
        "/rooms",
        json={"name": "Calculus III — Partial Derivatives", "subject": "Calculus"},
        headers=educator_headers,
    )
    assert create_res.status_code == 201
    room = create_res.json()
    room_code = room["room_code"]
    assert room_code.startswith("MATH-")
    assert len(room["members"]) == 1
    assert room["members"][0]["user_id"] == educator_id
    assert room["members"][0]["is_host"] is True
    assert room["members"][0]["can_write"] is True

    # Non-member cannot read room details or the roster, and cannot tell whether
    # the room exists: both cases answer 404.
    assert client.get(f"/rooms/{room_code}", headers=student_headers).status_code == 404
    assert client.get(f"/rooms/{room_code}/members", headers=student_headers).status_code == 404
    assert client.get("/rooms/MATH-0000", headers=student_headers).status_code == 404

    # Student joins room -> enters waiting room first
    join_res = join_with_invite(client, room_code, educator_headers, student_headers)
    assert join_res.status_code == 200
    joined_room = join_res.json()
    student_member = next(m for m in joined_room["members"] if m["user_id"] == student_id)
    assert student_member["is_host"] is False
    assert student_member["admission_status"] == "WAITING"
    assert student_member["can_view"] is True
    assert student_member["can_highlight"] is False
    assert student_member["can_write"] is False

    # Educator admits student into the classroom
    admit_res = client.post(
        f"/rooms/{room_code}/members/{student_id}/admit",
        headers=educator_headers,
    )
    assert admit_res.status_code == 200
    assert admit_res.json()["admission_status"] == "ADMITTED"

    # Student cannot grant themselves write access or modify permissions
    self_escalate = client.patch(
        f"/rooms/{room_code}/members/{student_id}/permissions",
        json={"can_write": True},
        headers=student_headers,
    )
    assert self_escalate.status_code == 403

    # Outsider cannot grant permissions either
    assert (
        client.patch(
            f"/rooms/{room_code}/members/{student_id}/permissions",
            json={"can_write": True},
            headers=outsider_headers,
        ).status_code
        == 403
    )

    # Educator grants write permission to student
    grant_res = client.patch(
        f"/rooms/{room_code}/members/{student_id}/permissions",
        json={"can_write": True},
        headers=educator_headers,
    )
    assert grant_res.status_code == 200
    assert grant_res.json()["can_write"] is True

    # Educator revokes all student write permissions
    revoke_all_res = client.post(
        f"/rooms/{room_code}/permissions/revoke-all",
        headers=educator_headers,
    )
    assert revoke_all_res.status_code == 200
    refreshed_student = next(
        m for m in revoke_all_res.json()["members"] if m["user_id"] == student_id
    )
    assert refreshed_student["can_write"] is False

    # Student cannot end the classroom meeting
    student_end = client.post(
        f"/rooms/{room_code}/end",
        headers=student_headers,
    )
    assert student_end.status_code == 403

    late_token = invite(client, room_code, educator_headers)

    # Educator ends the meeting -> room becomes inactive and blocks new joins
    end_res = client.post(
        f"/rooms/{room_code}/end",
        headers=educator_headers,
    )
    assert end_res.status_code == 200
    assert end_res.json()["active"] is False

    late_join = client.post("/rooms/join", json={"token": late_token}, headers=outsider_headers)
    # An ended session's invitation is no longer usable, and the response is the
    # same generic 404 used for unknown/expired tokens.
    assert late_join.status_code == 404
