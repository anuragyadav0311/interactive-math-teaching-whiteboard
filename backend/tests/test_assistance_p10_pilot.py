"""P10 real database-delay barrier around a previously reviewed ticket.

The actual SQL statement is delayed once, not its return value or authority.
Concurrent ordinary End/logout commits through a fresh real DB connection;
the existing authenticated private route must refuse late publication.
"""
from concurrent.futures import ThreadPoolExecutor
import re
from threading import Event, Lock

import pytest
from sqlalchemy import event
from api_helpers import auth_headers
from test_assistance_s1 import classroom,call,payload
from test_assistance_s8 import flags,joined,checked,get_review,confirm
from test_assistance_s3 import _api_ready
from test_assistance_s4 import _preview


@pytest.mark.parametrize("retire,expected",[("end",409),("logout",401)])
def test_real_delayed_owner_database_authority_never_publishes_old_ticket(client,classroom,monkeypatch,db_engine,retire,expected):
    from app.websocket.manager import room_manager
    owner,room,writer,viewer,*_=classroom
    flags(monkeypatch)
    base=payload(text="x^2-5*x+6=0");base["operation"]="solve_and_graph"
    with joined(client,room,owner,viewer):
        answer=checked(client,room,owner,base)
        graph,_=_api_ready(client,room,owner,_preview(base,answer,'residual'),'preview')
        _,review=get_review(client,room,owner,base,graph,{'kind':'graph'})
        ticket=confirm(base,graph,{'kind':'graph'},review)
        def ordinary():
            return (room_manager.get_snapshot(room['id']),room_manager.get_graphs(room['id']),room_manager.get_equations(room['id']))
        before=ordinary()
        seen=[]
        original=room_manager.broadcast_to_room
        async def record(room_id,message,*args,**kwargs):
            if room_id==room['id']:seen.append(message['type'])
            return await original(room_id,message,*args,**kwargs)
        monkeypatch.setattr(room_manager,'broadcast_to_room',record)
        entered,release=Event(),Event()
        claim=Lock();delayed=[]
        def hold_one_room_query(conn,cursor,statement,params,context,executemany):
            # Existing room owner lookup itself must reach a real cursor; hold
            # only its first matching synthetic room read, never replace data.
            if not statement.lstrip().lower().startswith('select') or not re.search(r'\bfrom\s+rooms\b',statement,re.I):
                return
            if not any(x in str(params) for x in (room['id'],room['room_code'])):return
            with claim:
                if delayed:return
                delayed.append(True)
            entered.set()
            assert release.wait(5),'disposable database test barrier timed out'
        event.listen(db_engine,'before_cursor_execute',hold_one_room_query)
        try:
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending=pool.submit(call,client,room,owner,'place',ticket)
                try:
                    assert entered.wait(5),'actual room authority SQL cursor did not reach delay barrier'
                    if retire=='end':
                        decision=client.post(f"/rooms/{room['id']}/end/prepare",headers=auth_headers(owner['access_token']))
                    else:
                        decision=client.post('/auth/logout',headers=auth_headers(owner['access_token']))
                    assert decision.status_code==200,decision.status_code
                finally:
                    release.set()
                refused=pending.result(timeout=8)
        finally:
            event.remove(db_engine,'before_cursor_execute',hold_one_room_query)
        assert delayed==[True] and refused.status_code==expected,refused.status_code
        assert refused.headers['cache-control']=='private, no-store'
        assert review['ticket_id'] not in refused.text and graph['job_id'] not in refused.text
        assert ordinary()==before and 'GRAPH_CREATED' not in seen
        if retire=='end':
            cancelled=client.post(f"/rooms/{room['id']}/end/cancel",headers=auth_headers(owner['access_token']))
            assert cancelled.status_code==200
        retry=call(client,room,owner,'place',ticket)
        assert retry.status_code in ((404,409) if retire=='end' else (401,))
        assert ordinary()==before and 'GRAPH_CREATED' not in seen
