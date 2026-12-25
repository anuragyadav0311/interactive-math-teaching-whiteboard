"""S6 capability discovery is host-only, non-content-bearing and allocates no job."""
from test_assistance_s1 import classroom, enable
from api_helpers import auth_headers


def test_capability_discovery_is_private_and_fail_closed(client, classroom, monkeypatch):
    owner, room, writer, viewer, outsider, _ = classroom
    for name in ('CORE','EXACT','CHECKED','PLOT','HOSTED'):
        monkeypatch.delenv('ASSISTANCE_'+name,raising=False)
    url=f"/rooms/{room['room_code']}/assistance/v1/capabilities"
    def read(actor, query=''):
        return client.get(url+query,headers=auth_headers(actor['access_token']) if actor else {})
    for actor,code in [(None,401),(writer,403),(viewer,403),(outsider,404),(owner,503)]:
        response=read(actor)
        assert response.status_code==code
        assert response.headers['cache-control']=='private, no-store'
    enable(monkeypatch)
    for enabled,expected in [
        ((), {'exact':False,'checked':False,'plot':False}),
        (('CHECKED','PLOT','HOSTED'), {'exact':False,'checked':False,'plot':False}),
        (('EXACT',), {'exact':True,'checked':False,'plot':False}),
        (('CHECKED','PLOT'), {'exact':True,'checked':True,'plot':True}),
    ]:
        for flag in enabled:monkeypatch.setenv('ASSISTANCE_'+flag,'1')
        if enabled==('EXACT',):
            for flag in ('CHECKED','PLOT'):monkeypatch.delenv('ASSISTANCE_'+flag)
        response=read(owner)
        assert response.status_code==200
        assert response.json()==dict(schema_version=1,language=False,**expected)
        assert response.headers['cache-control']=='private, no-store'
    assert read(owner,'?text=PRIVATE_CANARY').status_code==422
    assert 'PRIVATE_CANARY' not in read(owner,'?text=PRIVATE_CANARY').text
    assert client.app.state.assistance_store.count==0


def test_cancelled_receipts_do_not_exhaust_eight_live_draft_slots(client,classroom,monkeypatch):
    """Real local exact worker, actual cancel/replay and a ninth clean draft."""
    import time
    from test_assistance_s1 import payload,call
    owner,room,*_=classroom
    enable(monkeypatch)
    monkeypatch.setenv('ASSISTANCE_EXACT','1')
    for i in range(9):
        req=payload(text=f'x={i+1}')
        admitted=call(client,room,owner,'interpret',req)
        assert admitted.status_code==200,(i,admitted.status_code,admitted.json().get('detail',{}).get('code'))
        snapshot=admitted.json()
        lookup={k:snapshot[k] for k in ('schema_version','request_id','job_id','input_revision')}
        lookup.update(kind='status',tab_scope=req['tab_scope'])
        deadline=time.monotonic()+5
        while time.monotonic()<deadline:
            current=call(client,room,owner,'status',lookup).json()
            if current['outcome']['status']!='pending':break
            time.sleep(.025)
        assert current['outcome']['status']=='reading_ready'
        retired=call(client,room,owner,'cancel',{**lookup,'kind':'cancel'})
        assert retired.status_code==200 and retired.json()['outcome']=={'status':'cancelled'}
        assert req['source']['text'] not in retired.text
        assert call(client,room,owner,'interpret',req).json()==retired.json()
        changed={**req,'source':{**req['source'],'text':'x=99'}}
        assert call(client,room,owner,'interpret',changed).status_code==409


def test_active_and_retired_receipt_budgets_remain_bounded_and_replay_safe():
    from datetime import datetime,timezone,timedelta
    import pytest
    from app.assistance.access import AccessIdentity
    from app.assistance.state import AssistanceStore,AssistanceError,PrivateScope,MAX_DRAFTS_PER_OWNER_ROOM,MAX_RECEIPTS_PER_OWNER_ROOM
    from app.assistance.flags import AssistanceFlags
    from app.assistance.contracts import InterpretRequest
    from test_assistance_s1 import payload,reading,SCOPE_A,SCOPE_B
    clock=[0.]
    store=AssistanceStore(clock=lambda:clock[0],utcnow=lambda:datetime(2026,1,1,tzinfo=timezone.utc)+timedelta(seconds=clock[0]),
                          flags=lambda:AssistanceFlags(core=True))
    scope=PrivateScope.from_access(AccessIdentity('teacher','room',0),SCOPE_A)
    other=PrivateScope.from_access(scope.access,SCOPE_B)
    rows=[]
    for _ in range(MAX_DRAFTS_PER_OWNER_ROOM):
        req=InterpretRequest.model_validate(payload())
        snap,_=store.begin(scope,req)
        assert store.finish(scope,snap.target(),reading(),lambda:scope)
        rows.append((req,snap))
    with pytest.raises(AssistanceError) as blocked:
        store.begin(scope,InterpretRequest.model_validate(payload()))
    assert blocked.value.status==429
    ancient_req,ancient_snap=rows[0]
    retired=store.cancel(scope,ancient_snap.target())
    assert retired.outcome.status=='cancelled' and retired.provenance is None
    # 7 active receipts remain throughout; cancelled ones cannot be replayed.
    for _ in range(MAX_RECEIPTS_PER_OWNER_ROOM-MAX_DRAFTS_PER_OWNER_ROOM):
        req=InterpretRequest.model_validate(payload())
        snap,_=store.begin(scope,req)
        assert store.cancel(scope,snap.target()).outcome.status=='cancelled'
    assert store.count==MAX_RECEIPTS_PER_OWNER_ROOM
    with pytest.raises(AssistanceError) as blocked:
        store.begin(scope,InterpretRequest.model_validate(payload()))
    assert blocked.value.status==429
    replay,created=store.begin(scope,ancient_req)
    assert not created and replay==retired
    with pytest.raises(AssistanceError) as conflict:
        store.begin(scope,InterpretRequest.model_validate({**ancient_req.model_dump(),"source":{**ancient_req.source.model_dump(),"text":"changed"}}))
    assert conflict.value.status==409
    with pytest.raises(AssistanceError) as denied:
        store.status(other,ancient_snap.target())
    assert denied.value.status==404
    assert store.finish(scope,ancient_snap.target(),reading(),lambda:scope) is None
    clock[0]+=900.
    assert store.cleanup() is None and store.count==0
    successor,_=store.begin(scope,ancient_req)
    assert successor.job_id!=ancient_snap.job_id and store.finish(scope,ancient_snap.target(),reading(),lambda:scope) is None


def test_global_terminal_receipts_are_bounded_even_when_every_job_cancelled():
    import pytest
    from app.assistance.access import AccessIdentity
    from app.assistance.state import AssistanceStore,AssistanceError,PrivateScope,RECEIPTS_PER_ACTIVE_SLOT
    from app.assistance.flags import AssistanceFlags
    from app.assistance.contracts import InterpretRequest
    from test_assistance_s1 import payload,SCOPE_A
    store=AssistanceStore(capacity=2,flags=lambda:AssistanceFlags(core=True))
    for i in range(2*RECEIPTS_PER_ACTIVE_SLOT):
        scope=PrivateScope.from_access(AccessIdentity(f'u{i}',f'r{i}',0),SCOPE_A)
        snap,_=store.begin(scope,InterpretRequest.model_validate(payload()))
        store.cancel(scope,snap.target())
    with pytest.raises(AssistanceError) as blocked:
        store.begin(PrivateScope.from_access(AccessIdentity('new','room',0),SCOPE_A),InterpretRequest.model_validate(payload()))
    assert blocked.value.status==429 and store.count==2*RECEIPTS_PER_ACTIVE_SLOT
