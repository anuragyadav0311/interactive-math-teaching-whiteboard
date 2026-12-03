from fastapi.testclient import TestClient

from api_helpers import join_with_invite, register_account
from ws_helpers import room_socket


def _register_user(
    client: TestClient,
    *,
    name: str,
    email: str,
    role: str,
) -> tuple[str, str]:
    # Public registration yields a STUDENT; teachers are provisioned separately.
    data = register_account(client, name=name, email=email, role=role)
    return data["user"]["id"], data["access_token"]


def _receive_until_type(ws, target_type: str) -> dict:
    for _ in range(12):
        msg = ws.receive_json()
        if msg.get("type") == target_type:
            return msg
    raise AssertionError(f"Did not receive event of type {target_type}")


def test_audio_state_webrtc_signaling_and_host_mute(client: TestClient) -> None:
    edu_id, edu_token = _register_user(
        client,
        name="Dr. Nair",
        email="audio_edu@mathclass.edu",
        role="EDUCATOR",
    )
    stu_id, stu_token = _register_user(
        client,
        name="Aarav Patel",
        email="audio_stu@mathclass.edu",
        role="STUDENT",
    )

    edu_headers = {"Authorization": f"Bearer {edu_token}"}
    stu_headers = {"Authorization": f"Bearer {stu_token}"}

    room = client.post(
        "/rooms",
        json={"name": "Voice Math Room", "subject": "Calculus"},
        headers=edu_headers,
    ).json()
    room_code = room["room_code"]

    assert join_with_invite(client, room_code, edu_headers, stu_headers).status_code == 200
    assert (
        client.post(
            f"/rooms/{room_code}/members/{stu_id}/admit",
            headers=edu_headers,
        ).status_code
        == 200
    )

    with room_socket(client, room_code, edu_token) as edu_ws:
        _receive_until_type(edu_ws, "BOARD_SNAPSHOT")
        _receive_until_type(edu_ws, "USER_PRESENCE")

        with room_socket(client, room_code, stu_token) as stu_ws:
            _receive_until_type(stu_ws, "BOARD_SNAPSHOT")
            _receive_until_type(stu_ws, "USER_PRESENCE")

            # Student turns mic ON -> AUDIO_STATE broadcast
            stu_ws.send_json(
                {
                    "type": "AUDIO_STATE",
                    "roomId": room_code,
                    "payload": {"micEnabled": True},
                }
            )
            edu_audio = _receive_until_type(edu_ws, "AUDIO_STATE")
            assert edu_audio["payload"] == {"userId": stu_id, "micEnabled": True}

            # Targeted WebRTC offer relays between admitted peers
            edu_ws.send_json(
                {
                    "type": "RTC_OFFER",
                    "roomId": room_code,
                    "payload": {
                        "targetUserId": stu_id,
                        "sdp": {"type": "offer", "sdp": "v=0..."},
                    },
                }
            )
            relayed_offer = _receive_until_type(stu_ws, "RTC_OFFER")
            assert relayed_offer["senderId"] == edu_id
            assert relayed_offer["payload"]["sdp"]["type"] == "offer"

            # Student cannot mute the educator
            stu_ws.send_json(
                {
                    "type": "HOST_MUTE_USER",
                    "roomId": room_code,
                    "payload": {"targetUserId": edu_id},
                }
            )
            err = _receive_until_type(stu_ws, "ERROR")
            assert err["payload"]["code"] == "FORBIDDEN_ACTION"

            # Educator mutes the student -> student receives HOST_MUTED and AUDIO_STATE False
            edu_ws.send_json(
                {
                    "type": "HOST_MUTE_USER",
                    "roomId": room_code,
                    "payload": {"targetUserId": stu_id},
                }
            )
            muted_state = _receive_until_type(stu_ws, "AUDIO_STATE")
            assert muted_state["payload"] == {"userId": stu_id, "micEnabled": False}
            host_muted = _receive_until_type(stu_ws, "HOST_MUTED")
            assert host_muted["payload"]["mutedBy"] == "Dr. Nair"
