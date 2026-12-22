"""Normal admitted route, genuinely delayed at ASGI output (no production hook)."""
import asyncio
import json
import threading
import time

import pytest
from starlette.websockets import WebSocket

from api_helpers import auth_headers, join_with_invite, register_account
from test_graph_events import _setup, _grant_write
from graph_helpers import graph_spec
from test_graph_annotation_events import annotation
from app.websocket.manager import room_manager
from ws_helpers import room_socket, receive_until_type, receive_json_within


class TransportGate:
    def __init__(self, monkeypatch, target, frame):
        self.reached = threading.Event()
        self.release = threading.Event()
        original = WebSocket.send

        async def gated(ws, message):
            if message["type"] == "websocket.send" and getattr(getattr(ws.state,"session_grant",None),"user_id",None) == target:
                if json.loads(message["text"])["type"] == frame and not self.reached.is_set():
                    self.reached.set()
                    deadline = time.monotonic() + 5
                    while not self.release.is_set():
                        if time.monotonic() >= deadline: raise TimeoutError("test gate left closed")
                        await asyncio.sleep(.003)
            await original(ws, message)
        monkeypatch.setattr(WebSocket, "send", gated)


def participants(client):
    host, room, writer = _setup(client)
    code=room["room_code"]
    _grant_write(client,code,host["access_token"],writer["user"]["id"])
    viewer=register_account(client,name="Joining viewer",email="joinviewer@example.com")
    assert join_with_invite(client,code,host["access_token"],viewer["access_token"]).status_code==200
    assert client.post(f"/rooms/{code}/members/{viewer['user']['id']}/admit",headers=auth_headers(host["access_token"])).status_code==200
    return host, room, writer, viewer


def send(ws, kind, **payload):
    ws.send_json({"type":kind,"payload":payload})


@pytest.mark.parametrize("barrier", ["BOARD_SNAPSHOT", "HAND_STATE"])
@pytest.mark.parametrize("case",["native","equation","graph","annotation","remove-equation","remove-graph","remove-annotation","hands","permission","clear"])
def test_silent_join_receives_concurrent_edit(client, monkeypatch, barrier, case):
    host,room,writer,viewer=participants(client)
    code=room["room_code"]
    with room_socket(client,code,host["access_token"]) as owner, room_socket(client,code,writer["access_token"]) as author:
        receive_until_type(author,"USER_PRESENCE")
        receive_until_type(owner,"HAND_STATE")
        spec=graph_spec()
        mark=annotation(spec["id"])
        eq={"id":"r4-equation","latex":"x=2","x":20,"y":40,"scale":1,"rotation":0}
        if case in {"annotation","remove-graph","remove-annotation"}:
            send(author,"GRAPH_CREATED",graph=spec)
            receive_until_type(owner,"GRAPH_CREATED")
        if case=="remove-annotation":
            send(author,"GRAPH_ANNOTATION_ADDED",annotation=mark)
            receive_until_type(owner,"GRAPH_ANNOTATION_ADDED")
        if case=="remove-equation":
            send(author,"EQUATION_CREATED",equation=eq)
            receive_until_type(owner,"EQUATION_CREATED")
        gate=TransportGate(monkeypatch,viewer["user"]["id"],barrier)
        with room_socket(client,code,viewer["access_token"]) as joiner:
            try:
                assert gate.reached.wait(2)
                typ={"native":"BOARD_UPDATE","equation":"EQUATION_CREATED","graph":"GRAPH_CREATED","annotation":"GRAPH_ANNOTATION_ADDED",
                     "remove-equation":"OBJECT_DELETED","remove-graph":"GRAPH_DELETED","remove-annotation":"GRAPH_ANNOTATION_REMOVED",
                     "hands":"HAND_STATE","permission":"PERMISSION_CHANGED","clear":"BOARD_CLEARED"}[case]
                witness=owner
                if case=="native":send(author,typ,elements=[{"id":"ordinary-stroke","type":"line","x":3,"y":4}])
                if case=="equation":send(author,typ,equation=eq)
                if case=="graph":send(author,typ,graph=spec)
                if case=="annotation":send(author,typ,annotation=mark)
                if case=="remove-equation":send(author,typ,id=eq["id"])
                if case=="remove-graph":send(author,typ,graphId=spec["id"],baseRevision=1)
                if case=="remove-annotation":send(author,typ,annotationId=mark["id"])
                if case=="hands":send(author,"RAISE_HAND")
                if case=="permission":_grant_write(client,code,host["access_token"],viewer["user"]["id"])
                if case=="clear":
                    send(owner,"BOARD_CLEAR",operationId="ordinary-clear",baseRevision=0)
                    witness=author
                event=receive_until_type(witness,typ,timeout=1)
                if case=="hands" and not event["payload"]["requests"]:
                    event=receive_until_type(witness,typ,timeout=1)
            finally:
                gate.release.set()
            initial=receive_json_within(joiner)
            assert initial["type"]=="BOARD_SNAPSHOT"
            assert receive_json_within(joiner)["type"]=="HAND_STATE"
            # No subsequent edit or snapshot request: PING only marks the end of the stream.
            send(joiner,"PING")
            observed=[]
            for _ in range(15):
                got=receive_json_within(joiner)
                if got["type"]=="PONG":break
                observed.append(got)
            assert observed.count(event)==1, (case,barrier,[f["type"] for f in observed])
            presence=[x for x in observed if x["type"]=="USER_PRESENCE"][-1]
            assert set(presence["payload"]["onlineUserIds"])=={u["user"]["id"] for u in (host,viewer,writer)}
            receipt=presence["payload"]["joinReady"]
            assert initial["payload"]["joining"] and receipt["lease"]==initial["payload"]["annotationLease"]
            authority=room_manager.lesson_recovery_evidence(room["id"])
            for field in ("revisions","deleted","lastClearRevision"):
                assert receipt["recovery"][field]==authority[field]
            if case in {"equation","graph","annotation","remove-equation","remove-graph","remove-annotation"}:
                assert authority["revisions"]["elements"]==initial["payload"]["version"]==0
                assert authority["revisions"]!=initial["payload"]["recovery"]["revisions"]
            if case=="clear":assert receipt["recovery"]["lastClearRevision"] is not None
            assert not room_manager._joining.get(room["id"])


def test_client_disconnect_while_snapshot_is_blocked_releases_reservation(client,monkeypatch):
    host,room,writer,viewer=participants(client)
    code=room["room_code"];uid=viewer["user"]["id"]
    with room_socket(client,code,host["access_token"]) as owner:
        receive_until_type(owner,"USER_PRESENCE")
        gate=TransportGate(monkeypatch,uid,"BOARD_SNAPSHOT")
        with room_socket(client,code,viewer["access_token"]) as joiner:
            try:
                assert gate.reached.wait(2)
                assert room_manager.account_socket_count(room["id"],uid)==1
                joiner.close()
                limit=time.monotonic()+.8
                while room_manager.account_socket_count(room["id"],uid) and time.monotonic()<limit:
                    time.sleep(.005)
                assert room_manager.account_socket_count(room["id"],uid)==0
                assert uid not in room_manager.get_online_user_ids(room["id"])
            finally:
                gate.release.set()
        # A fresh socket after an interrupted join gets fresh authority, once.
        with room_socket(client,code,viewer["access_token"]) as fresh:
            assert receive_json_within(fresh)["type"]=="BOARD_SNAPSHOT"
            assert receive_json_within(fresh)["type"]=="HAND_STATE"
            assert uid in receive_until_type(fresh,"USER_PRESENCE")["payload"]["onlineUserIds"]

def test_host_removal_during_join_keeps_membership_and_reentry_consistent(client, monkeypatch):
    from starlette.websockets import WebSocketDisconnect
    host, room, _, viewer = participants(client)
    code, uid = room["room_code"], viewer["user"]["id"]
    with room_socket(client, code, host["access_token"]) as owner:
        receive_until_type(owner, "USER_PRESENCE")
        gate = TransportGate(monkeypatch, uid, "HAND_STATE")
        with room_socket(client, code, viewer["access_token"]) as joining:
            try:
                assert gate.reached.wait(2)
                assert receive_json_within(joining)["type"] == "BOARD_SNAPSHOT"
                result = client.delete(f"/rooms/{code}/members/{uid}", headers=auth_headers(host["access_token"]))
                assert result.status_code == 204
                with pytest.raises(WebSocketDisconnect) as closed:
                    receive_json_within(joining, timeout=1)
                assert closed.value.code == 1008
                assert room_manager.account_socket_count(room["id"], uid) == 0
            finally:
                gate.release.set()
        assert join_with_invite(client, code, host["access_token"], viewer["access_token"]).status_code == 200
        with room_socket(client, code, viewer["access_token"]) as waiting:
            assert receive_json_within(waiting)["type"] == "WAITING_STATUS"
            assert uid not in room_manager.get_online_user_ids(room["id"])

def test_first_normal_frame_while_joining_is_processed_once_after_initial_state(client, monkeypatch):
    host, room, _, viewer = participants(client)
    code = room["room_code"]
    with room_socket(client, code, host["access_token"]) as owner:
        receive_until_type(owner, "USER_PRESENCE")
        gate = TransportGate(monkeypatch, viewer["user"]["id"], "HAND_STATE")
        with room_socket(client, code, viewer["access_token"]) as joining:
            try:
                assert gate.reached.wait(2)
                send(joining, "RAISE_HAND")
            finally:
                gate.release.set()
            assert receive_json_within(joining)["type"] == "BOARD_SNAPSHOT"
            assert receive_json_within(joining)["type"] == "HAND_STATE"
            assert receive_until_type(joining, "USER_PRESENCE")["payload"]["joinReady"]
            raised = receive_until_type(owner, "HAND_STATE")
            assert [request["userId"] for request in raised["payload"]["requests"]] == [viewer["user"]["id"]]
            send(joining, "PING")
            received = []
            while len(received) < 6:
                frame = receive_json_within(joining)
                if frame["type"] == "PONG":
                    break
                received.append(frame)
            assert received.count(raised) == 1
