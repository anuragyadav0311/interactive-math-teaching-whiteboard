"""S10 real in-process host authorization, canonical native mutation and copy."""
from copy import deepcopy
from uuid import uuid4
import json

from app.assistance.ink_source import ink_source_digest,validate_tidy_rows
from app.assistance.ink_smooth import smooth_moves,apply_ink_moves
from app.assistance.state import AssistanceStore,AssistanceError,PrivateScope
from app.assistance.access import AccessIdentity
from app.assistance.flags import AssistanceFlags
from app.assistance.ink_tidy import parse_ink_request
from app.websocket.board_sync import canonical_digest
from app.websocket.manager import room_manager
from api_helpers import auth_headers
from test_assistance_s1 import classroom,call,SCOPE_A,SCOPE_B
from test_assistance_s8 import joined
from test_assistance_s9 import enable
from test_assistance_s10_smooth import POINTS
from ws_helpers import receive_until_type
import pytest


def flags(monkeypatch):
    enable(monkeypatch)
    monkeypatch.setenv("ASSISTANCE_PLACE","1")
    monkeypatch.setenv("ASSISTANCE_TIDY","1")


def stroke(ident="ordinary-pen",x=100,y=150,**extra):
    return {"id":ident,"type":"freedraw","x":x,"y":y,"width":80,"height":11,"angle":0,
        "strokeColor":"#1e1e1e","backgroundColor":"transparent","fillStyle":"solid","strokeWidth":2,"strokeStyle":"solid","roughness":0,"opacity":100,
        "groupIds":[],"frameId":None,"roundness":None,"seed":123,"version":1,"versionNonce":19,"isDeleted":False,"boundElements":None,
        "updated":1700000000000,"link":None,"locked":False,"index":"a0","points":deepcopy(POINTS),"pressures":[],"simulatePressure":True,
        "lastCommittedPoint":None,"customData":{"boardGraphPlacements":[]},**extra}


def refs(rows):
    return [{"object_id":e["id"],"object_version":e["version"],"object_version_nonce":e["versionNonce"],"source_digest":ink_source_digest(e)} for e in rows]


def smooth(rows,**extra):
    edits=[[e["id"],m] for e in rows if (m:=smooth_moves(e["points"],e["pressures"],e["angle"],100))]
    return {"schema_version":1,"kind":"smooth_preview","request_id":uuid4().hex,"tab_scope":SCOPE_A,"sources":refs(rows),
        "strength":100,"board_revision":1,"proposal_digest":canonical_digest(edits),"confirmed":True,**extra}


def copy(rows,**extra):
    return {"schema_version":1,"kind":"convert_preview","request_id":uuid4().hex,"tab_scope":SCOPE_A,"sources":refs(rows),"confirmed":True,
        "reviewed_text":"x^2 - 5*x + 6 = 0",**extra}


def accept(review,**extra):
    return {"schema_version":1,"kind":"convert_apply","request_id":review["request_id"],"tab_scope":SCOPE_A,"ticket_id":review["ticket_id"],
            "public_digest":review["public_digest"],**extra}


def send(actor,other,rows,revision,op=None):
    actor.send_json({"type":"BOARD_UPDATE","payload":{"elements":rows,"operationId":op or uuid4().hex,"baseRevision":revision,"mode":"merge",
        "kind":"edit","changedElementIds":[e["id"] for e in rows]}})
    event=receive_until_type(other,"BOARD_UPDATE")
    receive_until_type(actor,"BOARD_ACK")
    return event


def test_s10_host_only_exact_smooth_copy_native_broadcast_and_replay(client,classroom,monkeypatch):
    owner,room,writer,viewer,outsider,*_=classroom
    code=room["room_code"];headers=auth_headers(owner["access_token"])
    assert "tidy" not in client.get(f"/rooms/{code}/assistance/v1/capabilities",headers=headers).json()
    flags(monkeypatch)
    assert client.get(f"/rooms/{code}/assistance/v1/capabilities",headers=headers).json()["tidy"] is True
    first=stroke(groupIds=["old-group"]);fine=stroke("tiny-dot",x=250,y=110,width=2,height=1,points=[[0,0],[1,1],[2,0]],index="a1",groupIds=["old-group"])
    with joined(client,room,owner,writer) as (host,peer):
        send(host,peer,[first,fine],0);before=room_manager.get_snapshot(room["id"])
        req=smooth([first,fine])
        for actor,status in [(writer,403),(viewer,403),(outsider,404),(None,401)]:assert call(client,room,actor,"ink_tidy",req).status_code==status
        # Old in-place mutation is deliberately unavailable after the native
        # same-field peer-resize red; no path can change original geometry.
        assert call(client,room,owner,"ink_tidy",{**req,"kind":"smooth_apply"}).status_code==422
        assert call(client,room,owner,"ink_tidy",{**req,"proposal_digest":"0"*64}).status_code==409
        assert call(client,room,owner,"ink_tidy",{**req,"raw_points":[[1,2]]}).status_code==422
        assert call(client,room,owner,"ink_tidy",{**req,"confirmed":1}).status_code==422
        assert call(client,room,owner,"ink_tidy",{**req,"board_revision":0}).status_code==409
        assert room_manager.get_snapshot(room["id"])==before
        response=call(client,room,owner,"ink_tidy",req);assert response.status_code==200,response.text
        review=response.json();assert room_manager.get_snapshot(room["id"])==before
        assert call(client,room,owner,"ink_tidy",req).json()==review
        assert call(client,room,owner,"ink_tidy",{**req,"tab_scope":SCOPE_B}).status_code==404
        assert call(client,room,owner,"ink_tidy",{**req,"strength":90}).status_code==409
        confirmation=accept(review,kind="smooth_copy_apply")
        assert call(client,room,writer,"ink_tidy",confirmation).status_code==403
        assert call(client,room,owner,"ink_tidy",{**confirmation,"kind":"convert_apply"}).status_code==409
        assert call(client,room,owner,"ink_tidy",{**confirmation,"public_digest":"0"*64}).status_code==409
        # Source changed during review, so the old exact copy position must fail.
        moved={**first,"x":105,"version":2,"versionNonce":21}
        send(peer,host,[moved],1);stale=room_manager.get_snapshot(room["id"])
        assert call(client,room,owner,"ink_tidy",confirmation).status_code==409
        assert room_manager.get_snapshot(room["id"])==stale
        req2=smooth([moved,fine],board_revision=2);review2=call(client,room,owner,"ink_tidy",req2).json()
        body2=accept(review2,kind="smooth_copy_apply");ids=[obj["id"] for obj in review2["copies"]]
        result=call(client,room,owner,"ink_tidy",body2);assert result.status_code==200,result.text
        receipt=result.json();event=receive_until_type(peer,"BOARD_UPDATE");same=receive_until_type(host,"BOARD_UPDATE")
        rows,revision=room_manager.get_snapshot(room["id"]);added=rows[2:];assert rows[:2]==[moved,fine] and revision==3
        assert same==event and event["payload"]["changedIds"]==ids and receipt["operation_id"]==review2["operation_id"] and receipt["mode"]=="smooth_copy"
        assert added[0]["points"]==apply_ink_moves(first["points"],[[2,5081,2436],[4,10240,2483]]) and added[1]["points"]==fine["points"]
        assert all(e["version"]==1 and e["id"] in ids and ink_source_digest(e)==d["digest"] for e,d in zip(added,review2["copies"]))
        assert all(e["groupIds"]==added[0]["groupIds"] and e["groupIds"]!=moved["groupIds"] for e in added)
        dx,dy=review2["translation"]
        for source,new in zip([moved,fine],added):
            assert new["x"]==source["x"]+dx and new["y"]==source["y"]+dy
            for key in ("angle","width","height","strokeWidth","strokeColor","seed","pressures","simulatePressure"):assert new[key]==source[key]
            assert all(key not in new for key in ("source_digest","ticket_id","tab_scope","customData","reviewed_text"))
        assert receipt["accepted_revision"]==revision and receipt["status"]=="accepted_live" and receipt["object_ids"]==ids
        assert not any(token in json.dumps(event) for token in [SCOPE_A,req2["proposal_digest"],refs([moved])[0]["source_digest"],review2["public_digest"],review2["ticket_id"]])
        assert call(client,room,owner,"ink_tidy",body2).json()["duplicate"] is True
        assert call(client,room,owner,"ink_tidy",{**body2,"tab_scope":SCOPE_B}).status_code==404
        assert room_manager.get_snapshot(room["id"])==(rows,revision)
        edited={**moved,"x":400,"width":160,"height":22,"points":[[x*2,y*2] for x,y in moved["points"]],"version":3,"versionNonce":31}
        send(peer,host,[edited],revision)
        assert call(client,room,owner,"ink_tidy",body2).json()["status"]=="accepted_live"
        assert room_manager.get_snapshot(room["id"])[0][0]==edited
        assert room_manager.get_snapshot(room["id"])[0][2:]==added


def test_s10_copy_preview_explicit_cas_private_ticket_no_replace_or_forge(client,classroom,monkeypatch):
    owner,room,writer,*_=classroom;flags(monkeypatch)
    first=stroke()
    with joined(client,room,owner,writer) as (host,peer):
        send(host,peer,[first],0)
        # A normal BOARD_UPDATE using a candidate action ID cannot mint a private receipt.
        collision=smooth([first],board_revision=2)
        other=stroke("other-pen",x=700,index="a1")
        send(host,peer,[other],1,collision["request_id"])
        assert call(client,room,owner,"ink_tidy",collision).status_code==409
        req=copy([first]);response=call(client,room,owner,"ink_tidy",req);assert response.status_code==200,response.text
        review=response.json();raw=json.loads(review["item"]["payload"])
        assert raw["text"]==raw["originalText"]==req["reviewed_text"] and raw["x"]>=first["x"]+first["width"]+24 and raw["type"]=="text"
        assert room_manager.get_snapshot(room["id"])[0]==[first,other]
        body=accept(review)
        assert call(client,room,writer,"ink_tidy",body).status_code==403
        assert call(client,room,owner,"ink_tidy",{**body,"tab_scope":SCOPE_B}).status_code==404
        assert call(client,room,owner,"ink_tidy",{**body,"public_digest":"f"*64}).status_code==409
        assert call(client,room,owner,"ink_tidy",{**body,"replace":True}).status_code==422
        moved={**first,"x":120,"version":2,"versionNonce":29}
        send(peer,host,[moved],2);before=room_manager.get_snapshot(room["id"])
        assert call(client,room,owner,"ink_tidy",body).status_code==409
        assert room_manager.get_snapshot(room["id"])==before
        req2=copy([moved]);review2=call(client,room,owner,"ink_tidy",req2).json()
        body2=accept(review2)
        inserted=call(client,room,owner,"ink_tidy",body2);assert inserted.status_code==200,inserted.text
        receipt=inserted.json();event=receive_until_type(peer,"BOARD_UPDATE");receive_until_type(host,"BOARD_UPDATE")
        copy_raw=json.loads(review2["item"]["payload"])
        rows,version=room_manager.get_snapshot(room["id"])
        assert rows[:2]==[moved,other] and rows[-1]==copy_raw and receipt["object_ids"]==[copy_raw["id"]] and version==4
        assert event["payload"]["changedIds"]==[copy_raw["id"]] and event["payload"]["elements"]==rows
        assert all(key not in copy_raw for key in ("source_digest","ticket_id","tab_scope","customData","reviewed_text"))
        assert call(client,room,owner,"ink_tidy",body2).json()["duplicate"] is True
        assert room_manager.get_snapshot(room["id"])[1]==4
        discarded=call(client,room,owner,"ink_tidy",copy([moved])).json()
        drop={"schema_version":1,"kind":"discard","request_id":discarded["request_id"],"tab_scope":SCOPE_A,"ticket_id":discarded["ticket_id"]}
        assert call(client,room,owner,"ink_tidy",drop).json()["kind"]=="discarded"
        assert call(client,room,owner,"ink_tidy",accept(discarded)).status_code==409


def test_tidy_strict_source_group_and_private_record_retirement():
    first=stroke("group-pen",groupIds=["group-a"])
    second=stroke("other-group",groupIds=["group-a"],index="a1")
    assert validate_tidy_rows([first,second],[first["id"],second["id"]])==[first,second]
    with pytest.raises(ValueError):validate_tidy_rows([first,second],[first["id"]])
    for patch in [{"locked":True},{"type":"rectangle"},{"frameId":"outside"},{"customData":{"boardGraphPlacements":[{"graphId":"g","placement":[0,0,20,20,1]}]}},{"boundElements":[{"id":"other","type":"arrow"}]}]:
        with pytest.raises(ValueError):validate_tidy_rows([{**first,**patch}],[first["id"]])
    assert ink_source_digest(first)!=ink_source_digest({**first,"points":[[0,0],[1,1]]})
    flag=AssistanceFlags(core=True,exact=True,ink=True,place=True,tidy=True);store=AssistanceStore(flags=lambda:flag)
    scope=PrivateScope.from_access(AccessIdentity("teacher","room",1),SCOPE_A)
    request=parse_ink_request(json.dumps(copy([first,second])).encode())
    class Operations:
        def preview(self,req,expiry):return {"ticket_id":"a"*32,"public_digest":"b"*64,"private":"unshared"}, "base"
    ops=Operations();rv,_=store.ink_tidy(scope,request,ops);assert rv["ticket_id"]=="a"*32
    store.retire_room("room")
    with pytest.raises(AssistanceError):store.ink_tidy(scope,parse_ink_request(json.dumps(accept({**rv,"request_id":request.request_id})).encode()),ops)


def test_same_stamp_geometry_stale_preview_eraser_and_disconnect_retire_exact_copy(client,classroom,monkeypatch):
    owner,room,writer,*_=classroom;flags(monkeypatch)
    first=stroke();room_id=room['id']
    with joined(client,room,owner,writer) as (host,peer):
        send(host,peer,[first],0)
        req=copy([first]);rv=call(client,room,owner,'ink_tidy',req).json()
        # Deliberately inject a same-version geometry revision into the
        # disposable canonical room. Ordinary wire conflict controls remain
        # unchanged; the private CAS must also reject this state independently.
        changed=deepcopy(first);changed['points'][1][0]+=.25;changed['angle']=.2
        assert changed['version']==first['version'] and changed['id']==first['id']
        room_manager.update_snapshot(room_id,[changed]);before=room_manager.get_snapshot(room_id)
        assert call(client,room,owner,'ink_tidy',req).status_code==409
        assert room_manager.get_snapshot(room_id)==before
        room_manager.update_snapshot(room_id,[first]);before=room_manager.get_snapshot(room_id)
        assert call(client,room,owner,'ink_tidy',accept(rv)).status_code==409
        assert call(client,room,owner,'ink_tidy',req).status_code==409
        assert room_manager.get_snapshot(room_id)==before
        req=copy([first]);rv=call(client,room,owner,'ink_tidy',req).json()
        assert call(client,room,owner,'ink_tidy',{**accept(rv),'tab_scope':SCOPE_B}).status_code==404
        # Actual deletion by admitted writer through the ordinary board path.
        erased={**first,'isDeleted':True,'version':2,'versionNonce':31}
        send(peer,host,[erased],before[1]);after=room_manager.get_snapshot(room_id)
        assert call(client,room,owner,'ink_tidy',accept(rv)).status_code==409
        assert room_manager.get_snapshot(room_id)==after
        restored={**first,'version':3,'versionNonce':33}
        send(peer,host,[restored],after[1]);req=copy([restored]);rv=call(client,room,owner,'ink_tidy',req).json()
    # No stale confirmation was even attempted while disconnected. A later
    # connection with the exact same owner and source must not resurrect it.
    with joined(client,room,owner):
        before=room_manager.get_snapshot(room_id)
        assert call(client,room,owner,'ink_tidy',req).status_code==409
        assert call(client,room,owner,'ink_tidy',accept(rv)).status_code==409
        assert room_manager.get_snapshot(room_id)==before


def test_last_live_owner_disconnect_without_retry_cannot_reopen_exact_copy(client,classroom,monkeypatch):
    owner,room,writer,*_=classroom;flags(monkeypatch);first=stroke()
    with joined(client,room,owner,writer) as (host,peer):
        send(host,peer,[first],0)
        req=copy([first]);rv=call(client,room,owner,'ink_tidy',req).json()
    with joined(client,room,owner):
        before=room_manager.get_snapshot(room['id'])
        assert call(client,room,owner,'ink_tidy',accept(rv)).status_code==409
        assert call(client,room,owner,'ink_tidy',req).status_code==409
        assert room_manager.get_snapshot(room['id'])==before


def test_exact_cross_language_signature_at_json_boundary():
    row=stroke('fixture-pen',x=-0.0,y=150.00000000000003,angle=.72,version=9,groupIds=['group-one'],pressures=[.4]*9,simulatePressure=False)
    digest=ink_source_digest(row)
    # Independent binary64 fixture; JavaScript JSON serializes negative zero to 0.
    assert digest=='87e87b9307e2085969d2ef74320e57aee41568245955f2998a447f5ab3860aaf'
    assert ink_source_digest({**row,'x':0})==digest
    assert ink_source_digest({**row,'y':150})!=digest
    assert ink_source_digest({**row,'versionNonce':20})!=digest
    assert ink_source_digest({**row,'pressures':[.4000000000000001]+row['pressures'][1:]})!=digest
