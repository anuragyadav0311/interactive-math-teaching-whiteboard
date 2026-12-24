"""Owner's M8 classroom feedback: live scope, authorization, join and fanout."""
from __future__ import annotations

import asyncio
import json
import time

from app.websocket.manager import RoomConnectionManager
from api_helpers import auth_headers
from graph_helpers import graph_spec
from test_graph_annotation_events import _setup, annotation
from ws_helpers import room_socket, receive_until_type, receive_json_within


def send(ws, kind, payload):
    ws.send_json({"type":kind,"payload":payload})


def barrier(ws):
    """A subsequent request on this socket drains preceding ordered events."""
    send(ws,"BOARD_REQUEST",{})
    seen=[]
    for _ in range(50):
        message=receive_json_within(ws)
        seen.append(message)
        if message["type"]=="BOARD_SNAPSHOT":
            return message["payload"],seen
    raise AssertionError("snapshot barrier not received")


def test_room_presentation_authority_join_cursor_and_live_preview(client):
    host,room,guest=_setup(client)
    code=room["room_code"]
    owner_id=host["user"]["id"]
    guest_id=guest["user"]["id"]
    spec=graph_spec()
    graph_id=spec["id"]
    with room_socket(client,code,host["access_token"]) as h, room_socket(client,code,guest["access_token"]) as g:
        receive_until_type(h,"BOARD_SNAPSHOT")
        receive_until_type(g,"BOARD_SNAPSHOT")
        send(h,"GRAPH_CREATED",{"graph":spec})
        receive_until_type(g,"GRAPH_CREATED")
        receive_until_type(h,"GRAPH_CREATED")
        send(g,"CLASS_PRESENTATION",{"hideParticipantCursors":True})
        assert receive_until_type(g,"ERROR")["payload"]["code"]=="FORBIDDEN_ACTION"
        send(h,"CLASS_PRESENTATION",{"hideParticipantCursors":True})
        hidden=receive_until_type(g,"CLASS_PRESENTATION")["payload"]
        assert hidden=={"hideParticipantCursors":True,"expandedGraphId":None,"revision":1}
        assert receive_until_type(h,"CLASS_PRESENTATION")["payload"]==hidden
        send(h,"CLASS_PRESENTATION",{"hideParticipantCursors":True})
        _,seen=barrier(h)
        assert not any(m["type"]=="CLASS_PRESENTATION" for m in seen)
        send(h,"CLASS_PRESENTATION",{"expandedGraphId":graph_id})
        expanded=receive_until_type(g,"CLASS_PRESENTATION")["payload"]
        assert expanded=={"hideParticipantCursors":True,"expandedGraphId":graph_id,"revision":2}
        assert receive_until_type(h,"CLASS_PRESENTATION")["payload"]==expanded
        with room_socket(client,code,guest["access_token"]) as g2:
            receive_until_type(g2,"BOARD_SNAPSHOT")
            for _ in range(15):
                presence=receive_until_type(g2,"USER_PRESENCE")
                if presence["payload"].get("joinReady"):break
            assert presence["payload"]["presentation"]==expanded
            send(g,"CURSOR_MOVE",{"x":.4,"y":.6,"graphId":graph_id})
            barrier(g)
            for receiver in [h,g2]:
                _,seen=barrier(receiver)
                assert not any(m["type"]=="CURSOR_UPDATE" and m["senderId"]==guest_id for m in seen)
            send(h,"CURSOR_MOVE",{"x":.2,"y":.75,"graphId":graph_id,"userId":guest_id})
            for receiver in [g,g2]:
                cursor=receive_until_type(receiver,"CURSOR_UPDATE")
                assert cursor["payload"]["graphId"]==graph_id
                assert cursor["payload"]["userId"]==owner_id
                assert cursor["payload"]["x"]==.2
            draft=annotation(graph_id,authorId=guest_id,authorName="spoof")
            send(g,"GRAPH_ANNOTATION_PREVIEW",{"graphId":graph_id,"preview":draft})
            barrier(g)
            _,seen=barrier(h)
            assert not any(m["type"]=="GRAPH_ANNOTATION_PREVIEW" for m in seen)
            granted=client.patch(f"/rooms/{code}/members/{guest_id}/permissions",json={"can_write":False,"can_highlight":True},headers=auth_headers(host["access_token"]))
            assert granted.status_code==200
            # Wait past the rejected preview's per-socket admission floor.
            time.sleep(.11)
            high=annotation(graph_id,kind="highlight")
            send(g,"GRAPH_ANNOTATION_PREVIEW",{"graphId":graph_id,"preview":high})
            assert receive_until_type(h,"GRAPH_ANNOTATION_PREVIEW")["payload"]["preview"]["kind"]=="highlight"
            time.sleep(.11)
            send(g,"GRAPH_ANNOTATION_PREVIEW",{"graphId":graph_id,"preview":draft})
            barrier(g)
            _,seen=barrier(h)
            assert not any(m["type"]=="GRAPH_ANNOTATION_PREVIEW" for m in seen)
            send(g,"GRAPH_ANNOTATION_PREVIEW",{"graphId":graph_id,"preview":None})
            assert receive_until_type(h,"GRAPH_ANNOTATION_PREVIEW")["payload"]["preview"] is None
            barrier(g2)
            send(h,"GRAPH_ANNOTATION_PREVIEW",{"graphId":graph_id,"preview":draft})
            for receiver in [g,g2]:
                preview=receive_until_type(receiver,"GRAPH_ANNOTATION_PREVIEW")["payload"]["preview"]
                assert preview["authorId"]==owner_id
                assert preview["authorName"]!="spoof"
                assert preview["id"]==draft["id"]
            snap,_=barrier(g)
            assert not any("preview" in key.lower() or "presentation" in key.lower() for key in snap)
            assert not any(a["id"]==draft["id"] for a in snap.get("graphAnnotations",[]))
            send(h,"GRAPH_ANNOTATION_PREVIEW",{"graphId":graph_id,"preview":None})
            assert receive_until_type(g,"GRAPH_ANNOTATION_PREVIEW")["payload"]["preview"] is None
            send(h,"GRAPH_ANNOTATION_ADDED",{"annotation":draft})
            final=receive_until_type(g,"GRAPH_ANNOTATION_ADDED")["payload"]["annotation"]
            assert final["id"]==draft["id"] and final["authorId"]==owner_id
            send(h,"CLASS_PRESENTATION",{"expandedGraphId":None})
            assert receive_until_type(g2,"CLASS_PRESENTATION")["payload"]["expandedGraphId"] is None
            send(h,"CLASS_PRESENTATION",{"hideParticipantCursors":False})
            assert receive_until_type(g2,"CLASS_PRESENTATION")["payload"]["hideParticipantCursors"] is False
            send(g,"CURSOR_MOVE",{"x":.55,"y":.6,"graphId":graph_id})
            assert receive_until_type(g2,"CURSOR_UPDATE")["payload"]["userId"]==guest_id


class Wire:
    def __init__(self):
        self.frames=[]
    async def send_text(self,frame):
        self.frames.append(json.loads(frame))


def test_70_recipient_fanout_bounds_and_join_fifo():
    async def run():
        mgr=RoomConnectionManager()
        sockets=[Wire() for _ in range(70)]
        for i,wire in enumerate(sockets): await mgr.connect("classroom",f"u{i}",wire)
        joining=Wire()
        entry,reason=mgr.reserve_join("classroom","new",joining)
        assert entry is not None,reason
        host=sockets[0]
        state=mgr.update_classroom_presentation("classroom",{"hideParticipantCursors":True})
        event={"type":"CLASS_PRESENTATION","payload":state}
        start=time.perf_counter()
        await mgr.broadcast_to_room("classroom",event)
        # One second equivalent at 12 accepted cursor updates + 8 preview
        # updates; no joining-frame backlog for transient signals.
        for i in range(12):
            await mgr.broadcast_to_room("classroom",{"type":"CURSOR_UPDATE","payload":{"userId":"u0","x":i}},
                exclude_websocket=host,include_joining=False)
        for i in range(8):
            await mgr.broadcast_to_room("classroom",{"type":"GRAPH_ANNOTATION_PREVIEW",
                "payload":{"graphId":"g","preview":{"points":[[j,j] for j in range(64)]}}},
                exclude_websocket=host,include_joining=False)
        elapsed=time.perf_counter()-start
        assert len(host.frames)==1
        assert all(len(w.frames)==21 for w in sockets[1:])
        assert len(entry.frames)==1 and entry.bytes<512
        assert mgr.update_classroom_presentation("classroom",{"hideParticipantCursors":True}) is None
        assert mgr.classroom_presentation("classroom")==state
        assert elapsed<3
        print(f"70 active synthetic wire sockets: 1450 deliveries, {elapsed*1000:.1f}ms, join FIFO={len(entry.frames)} durable-state frame")
        mgr.abort_join("classroom",joining,entry)
        mgr.clear_room("classroom")
        assert mgr.classroom_presentation("classroom")=={"hideParticipantCursors":False,"expandedGraphId":None,"revision":0}
    asyncio.run(run())
