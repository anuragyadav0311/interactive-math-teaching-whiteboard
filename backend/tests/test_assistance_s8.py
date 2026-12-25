"""S8 real private confirmation to ordinary live-room objects only."""
from uuid import uuid4
import hashlib,json
from contextlib import contextmanager
from test_assistance_s1 import classroom,call,payload,SCOPE_B
from test_assistance_s3 import _enable_s3,_api_ready,_api_verify
from test_assistance_s4 import _preview
from ws_helpers import room_socket,receive_until_type


def flags(monkeypatch):
    _enable_s3(monkeypatch)
    for name in ('PLOT','RECHECK','PLACE'):monkeypatch.setenv('ASSISTANCE_'+name,'1')


def ref(s):return {k:s[k] for k in ('request_id','job_id','input_revision')}


def prep(base,target,projection,**extra):
    return {'schema_version':1,'kind':'placement_preview','request_id':uuid4().hex,'tab_scope':base['tab_scope'],
            'target':ref(target),'projection':projection,'source_version':target['source_version'],
            'source_digest':hashlib.sha256(base['source']['text'].encode()).hexdigest(),'sources':[],
            'position':{'x':220,'y':180,'width':480,'height':360},**extra}


def confirm(base,target,projection,review):
    return {'schema_version':1,'kind':'place','request_id':review['request_id'],'tab_scope':base['tab_scope'],
            'target':ref(target),'projection':projection,'ticket_id':review['ticket_id'],'public_digest':review['public_digest']}


@contextmanager
def joined(client,room,owner,peer=None):
    with room_socket(client,room['room_code'],owner['access_token']) as host:
        receive_until_type(host,'BOARD_SNAPSHOT')
        if peer:
            with room_socket(client,room['room_code'],peer['access_token']) as follower:
                receive_until_type(follower,'BOARD_SNAPSHOT');yield host,follower
        else:yield host,None


def checked(client,room,owner,base):
    ready,_=_api_ready(client,room,owner,base)
    answer,_=_api_ready(client,room,owner,_api_verify(base,ready),'verify')
    assert answer['outcome']['status']=='exact_checked';return answer


def test_graph_only_preview_and_confirm_ordinary_acceptance(client,classroom,monkeypatch):
    owner,room,writer,viewer,*_=classroom;flags(monkeypatch)
    base=payload(text='x^2-5*x+6=0');base['operation']='solve_and_graph'
    with joined(client,room,owner,viewer) as (host,peer):
        answer=checked(client,room,owner,base)
        graph,_=_api_ready(client,room,owner,_preview(base,answer,'two_curves'),'preview')
        projection={'kind':'graph'};req=prep(base,graph,projection)
        review=call(client,room,owner,'placement_preview',req)
        assert review.status_code==200,review.text
        review=review.json();public=json.loads(review['items'][0]['payload'])
        assert not public['definition'].get('constructions')
        assert 'claims' not in review['items'][0]['payload'] and 'markers' not in review['items'][0]['payload']
        assert call(client,room,writer,'placement_preview',req).status_code==403
        assert call(client,room,owner,'placement_preview',{**req,'tab_scope':SCOPE_B}).status_code==404
        req2=confirm(base,graph,projection,review)
        accepted=call(client,room,owner,'place',req2);assert accepted.status_code==200,accepted.text
        accepted=accepted.json();assert accepted['status']=='accepted_live'
        event=receive_until_type(peer,'GRAPH_CREATED');assert event['payload']['graph']==public
        assert review['ticket_id'] not in json.dumps(event) and graph['job_id'] not in json.dumps(event)
        assert call(client,room,owner,'place',req2).json()['duplicate'] is True


def get_review(client,room,owner,base,target,projection,**extra):
    req=prep(base,target,projection,**extra)
    response=call(client,room,owner,'placement_preview',req)
    assert response.status_code==200,response.text
    return req,response.json()


def accept(client,room,owner,base,target,projection,review):
    body=confirm(base,target,projection,review);r=call(client,room,owner,'place',body)
    assert r.status_code==200,r.text
    return body,r.json()


def discard(client,room,owner,base,review):
    return call(client,room,owner,'placement_discard',{'schema_version':1,'kind':'placement_discard','tab_scope':base['tab_scope'],'request_id':review['request_id'],'ticket_id':review['ticket_id'],'target':review['target']})


def test_answer_and_selected_native_steps_have_exact_distinct_public_payloads(client,classroom,monkeypatch):
    from app.websocket.manager import room_manager
    owner,room,writer,viewer,*_=classroom;flags(monkeypatch)
    base=payload(text='x^2-5*x+6=0')
    with joined(client,room,owner,writer) as (host,peer):
        answer=checked(client,room,owner,base)
        req,review=get_review(client,room,owner,base,answer,{'kind':'answer'})
        assert not room_manager.get_equations(room['id']) and not room_manager.get_snapshot(room['id'])[0]
        assert call(client,room,owner,'placement_preview',req).json()==review
        commit=confirm(base,answer,{'kind':'answer'},review)
        assert call(client,room,viewer,'place',commit).status_code==403
        assert call(client,room,writer,'place',commit).status_code==403
        assert call(client,room,owner,'place',{**commit,'tab_scope':SCOPE_B}).status_code==404
        assert call(client,room,owner,'place',{**commit,'public_digest':'0'*64}).status_code==409
        assert call(client,room,owner,'place',{**commit,'ticket_id':'0'*32}).status_code==409
        assert call(client,room,owner,'place',{**commit,'projection':{'kind':'graph'}}).status_code==409
        _,receipt=accept(client,room,owner,base,answer,{'kind':'answer'},review)
        assert receipt['status']=='accepted_live' and receipt['layer']=='equation'
        eq=json.loads(review['items'][0]['payload'])
        assert eq['latex']==r'x\in\{2, 3\}'
        assert receive_until_type(peer,'EQUATION_CREATED')['payload']['equation']==eq
        steps=answer['outcome']['steps'];assert steps
        indices=[0]
        chosen={'kind':'steps','step_indices':indices,'claim_ids':steps[0]['claim_ids']}
        no_indices={k:v for k,v in chosen.items() if k!='step_indices'}
        assert call(client,room,owner,'placement_preview',prep(base,answer,no_indices)).status_code==422
        if len(steps)>1:assert call(client,room,owner,'placement_preview',prep(base,answer,{**chosen,'step_indices':[1,0]})).status_code==422
        _,rv=get_review(client,room,owner,base,answer,chosen)
        public=json.loads(rv['items'][0]['payload'])
        assert public['y']>=eq['y']+100
        assert public['text']==public['originalText']==f"Step 1\n{steps[0]['before']}\n→ {steps[0]['after']}\n{steps[0]['explanation']}"
        assert not set(public).intersection({'claims','receipts','customData','proof','source_digest','teacher_comment'})
        assert not room_manager.get_snapshot(room['id'])[0]
        body,ack=accept(client,room,owner,base,answer,chosen,rv)
        event=receive_until_type(peer,'BOARD_UPDATE')
        assert event['payload']['elements']==[public] and event['payload']['changedIds']==[public['id']]
        assert ack['layer']=='text' and ack['accepted_revision']==event['payload']['version']
        assert call(client,room,owner,'place',body).json()['duplicate']
        assert room_manager.get_snapshot(room['id'])[0]==[public]
        for token in (base['tab_scope'],answer['job_id'],answer['request_id'],rv['ticket_id'],rv['public_digest']):
            assert token not in json.dumps(event)


def test_discard_expiration_and_source_receipts_never_publish(client,classroom,monkeypatch):
    from app.websocket.manager import room_manager
    from app.assistance.state import assistance_store
    owner,room,writer,viewer,*_=classroom;flags(monkeypatch)
    base=payload(text='x^2-5*x+6=0')
    with joined(client,room,owner) as (host,_):
        answer=checked(client,room,owner,base);projection={'kind':'answer'}
        req,review=get_review(client,room,owner,base,answer,projection)
        assert discard(client,room,owner,base,review).json()['status']=='discarded'
        assert call(client,room,owner,'place',confirm(base,answer,projection,review)).status_code==409
        assert call(client,room,owner,'placement_preview',req).status_code==409
        assert all(r.review is None and r.request is None for r in assistance_store._placements.values())
        assert call(client,room,owner,'placement_preview',prep(base,answer,projection,source_digest='0'*64)).status_code==409
        _,later=get_review(client,room,owner,base,answer,projection)
        # Actual monotonic ticket expiry (not wall-clock sleep).
        for record in assistance_store._placements.values():record.deadline=0
        assert call(client,room,owner,'place',confirm(base,answer,projection,later)).status_code==404
        assert not room_manager.get_equations(room['id'])
        monkeypatch.setenv('ASSISTANCE_PLACE','0')
        assert call(client,room,owner,'placement_preview',prep(base,answer,projection)).status_code==503


def test_current_authoritative_source_and_room_base_must_match(client,classroom,monkeypatch):
    from app.websocket.manager import room_manager
    from app.assistance.placement import _native_text
    owner,room,writer,viewer,*_=classroom;flags(monkeypatch)
    source='x^2-5*x+6=0';base=payload(text=source)
    with joined(client,room,owner,writer) as (host,peer):
        text=_native_text(source,300,220)
        peer.send_json({'type':'BOARD_UPDATE','payload':{'elements':[text],'operationId':'s8-source','baseRevision':0,'mode':'merge','changedElementIds':[text['id']]}})
        receive_until_type(host,'BOARD_UPDATE');receive_until_type(peer,'BOARD_ACK')
        answer=checked(client,room,owner,base);projection={'kind':'answer'}
        ref={'kind':'native_text','object_id':text['id'],'object_version':1,'source_digest':hashlib.sha256(source.encode()).hexdigest()}
        _,review=get_review(client,room,owner,base,answer,projection,sources=[ref])
        moved={**text,'x':450,'version':2,'versionNonce':42}
        peer.send_json({'type':'BOARD_UPDATE','payload':{'elements':[moved],'operationId':'s8-source-move','baseRevision':1,'mode':'merge','changedElementIds':[text['id']]}})
        receive_until_type(host,'BOARD_UPDATE');receive_until_type(peer,'BOARD_ACK')
        assert call(client,room,owner,'place',confirm(base,answer,projection,review)).status_code==409
        assert call(client,room,owner,'placement_preview',prep(base,answer,projection,sources=[ref])).status_code==409
        _,latest=get_review(client,room,owner,base,answer,projection,sources=[{**ref,'object_version':2}])
        assert not room_manager.get_equations(room['id'])
        body,accepted=accept(client,room,owner,base,answer,projection,latest)
        assert accepted['status']=='accepted_live'
        equation=receive_until_type(peer,'EQUATION_CREATED')['payload']['equation'];assert room_manager.get_snapshot(room['id'])[0]==[moved]
        # Ordinary subsequent move/delete must not cause duplicate resurrection.
        peer.send_json({'type':'OBJECT_MOVED','payload':{**equation,'x':800}})
        receive_until_type(host,'OBJECT_MOVED')
        assert call(client,room,owner,'place',body).json()['status']=='accepted_then_changed'
        peer.send_json({'type':'OBJECT_DELETED','payload':{'id':equation['id']}})
        receive_until_type(host,'OBJECT_DELETED')
        assert call(client,room,owner,'place',body).json()['status']=='accepted_then_removed'
        assert room_manager.get_snapshot(room['id'])[0]==[moved] and not room_manager.get_equations(room['id'])


def test_cumulative_limits_and_clear_invalidate_whole_prepared_projection(client,classroom,monkeypatch):
    from app.websocket.manager import room_manager
    from app.core import limits
    owner,room,writer,viewer,*_=classroom;flags(monkeypatch)
    base=payload(text='x^2-5*x+6=0')
    with joined(client,room,owner) as (host,_):
        answer=checked(client,room,owner,base);projection={'kind':'answer'}
        _,review=get_review(client,room,owner,base,answer,projection)
        with monkeypatch.context() as m:
            m.setattr(limits,'BOARD_MAX_ELEMENTS',0)
            assert call(client,room,owner,'place',confirm(base,answer,projection,review)).status_code==409
        with monkeypatch.context() as m:
            m.setattr(limits,'ROOM_SNAPSHOT_MAX_BYTES',64)
            assert call(client,room,owner,'place',confirm(base,answer,projection,review)).status_code==409
        assert not room_manager.get_equations(room['id'])
        host.send_json({'type':'BOARD_CLEAR','payload':{'operationId':'s8-clear','baseRevision':0}})
        receive_until_type(host,'BOARD_ACK')
        assert call(client,room,owner,'place',confirm(base,answer,projection,review)).status_code==404
        assert not room_manager.get_equations(room['id']) and not room_manager.get_snapshot(room['id'])[0]


def test_restricted_identity_and_multiplicity_are_complete_editable_native_text(client,classroom,monkeypatch):
    owner,room,writer,viewer,*_=classroom;flags(monkeypatch)
    base=payload(text='0*x=0');base['domain']={'kind':'interval','variable':'x','lower':'1','upper':'3','lower_closed':True,'upper_closed':False}
    with joined(client,room,owner,viewer) as (_,peer):
        identity=checked(client,room,owner,base)
        _,review=get_review(client,room,owner,base,identity,{'kind':'answer'})
        assert review['items'][0]['kind']=='text'
        text=json.loads(review['items'][0]['payload'])
        assert 'All allowed real values of x' in text['text'] and 'Domain: x ∈ [1, 3)' in text['text']
        accept(client,room,owner,base,identity,{'kind':'answer'},review)
        assert text in receive_until_type(peer,'BOARD_UPDATE')['payload']['elements']
        second=payload(scope=SCOPE_B,text='(x-2)^2=0');answer=checked(client,room,owner,second)
        _,review2=get_review(client,room,owner,second,answer,{'kind':'answer'})
        item=json.loads(review2['items'][0]['payload'])
        assert 'multiplicity 2' in item['text']
        assert item['text']==item['originalText'] and item['y']>=text['y']+text['height']


def test_native_group_limits_and_no_free_position_refuse_without_placement(client,classroom,monkeypatch):
    from app.core import limits
    from app.websocket.manager import room_manager
    from app.assistance.placement import _native_text
    owner,room,writer,viewer,*_=classroom;flags(monkeypatch)
    base=payload(text='x^2-5*x+6=0')
    with joined(client,room,owner,writer) as (host,peer):
        answer=checked(client,room,owner,base);steps=answer['outcome']['steps'];assert len(steps)>=2
        projection={'kind':'steps','step_indices':[0,1],'claim_ids':list(dict.fromkeys(cid for s in steps[:2] for cid in s['claim_ids']))}
        _,review=get_review(client,room,owner,base,answer,projection);assert len(review['items'])==2
        commit=confirm(base,answer,projection,review)
        with monkeypatch.context() as m:
            m.setattr(limits,'BOARD_MAX_ELEMENTS',1)
            assert call(client,room,owner,'place',commit).status_code==409
        with monkeypatch.context() as m:
            m.setattr(limits,'BOARD_UPDATE_MAX_BYTES',500)
            assert call(client,room,owner,'place',commit).status_code==409
        assert not room_manager.get_snapshot(room['id'])[0]
        # An ordinary peer edit covers the proposed edge. No free placement
        # that fits the configured coordinate ceiling can be fabricated.
        top=limits.BOARD_MAX_ABS_COORDINATE-250
        item=_native_text('occupied scene edge',220,top);item['width']=4000;item['height']=250
        peer.send_json({'type':'BOARD_UPDATE','payload':{'elements':[item],'operationId':'s8-edge','baseRevision':0,'mode':'merge','changedElementIds':[item['id']]}})
        receive_until_type(host,'BOARD_UPDATE');receive_until_type(peer,'BOARD_ACK')
        assert call(client,room,owner,'placement_preview',prep(base,answer,projection,position={'x':220,'y':top,'width':480,'height':360})).status_code==409
        assert room_manager.get_snapshot(room['id'])[0]==[item]


def test_3d_graph_only_strips_answer_points_and_end_retires_preview(client,classroom,monkeypatch):
    from app.websocket.manager import room_manager
    from api_helpers import auth_headers
    owner,room,writer,viewer,*_=classroom;flags(monkeypatch)
    base=payload(text='z=x^2+y^2+3');base.update(operation='create_graph',variables=['x','y'],
        domain={'kind':'rectangle','first':{'kind':'interval','variable':'x','lower':'-2','upper':'2','lower_closed':True,'upper_closed':True},
        'second':{'kind':'interval','variable':'y','lower':'-2','upper':'2','lower_closed':True,'upper_closed':True}})
    with joined(client,room,owner,viewer) as (host,peer):
        ready,_=_api_ready(client,room,owner,base)
        graph,_=_api_ready(client,room,owner,_preview(base,ready),'preview')
        assert graph['outcome']['status']=='plot_only' and graph['outcome']['plot']['markers']
        projection={'kind':'graph'};_,review=get_review(client,room,owner,base,graph,projection)
        scene=json.loads(review['items'][0]['payload'])
        assert all(o['kind']=='surface' for o in scene['definition']['objects']) and not scene['definition'].get('constructions')
        body=confirm(base,graph,projection,review)
        # Preparing End changes lifecycle before the terminal commit and
        # therefore must not allow a newly reviewed shared insertion.
        assert client.post(f"/rooms/{room['id']}/end/prepare",headers=auth_headers(owner['access_token'])).status_code==200
        assert call(client,room,owner,'place',body).status_code==409
        assert not room_manager.get_graphs(room['id'])


def test_fractional_collision_spacing_never_false_refuses_clear_space():
    # The live canvas carries fractional coordinates. Subtracting a margin
    # from an already-added margin can round backwards and repeatedly report
    # the exact already-cleared obstacle as colliding.
    from app.assistance.placement import _fit_public_items,_native_text,_item
    obstruct=_native_text('x',220,1/31);obstruct['height']=0
    bottom=obstruct['y']+obstruct['height']
    assert bottom+24-24<bottom
    new=_native_text('y',220,0)
    result=_fit_public_items([_item('text',new)],(None,[obstruct],[],[],[],0,{}))
    assert json.loads(result[0].payload)['y']>=bottom+24


def test_two_distinct_preview_tickets_same_target_serialize_to_one_accepted_object(client,classroom,monkeypatch):
    from app.websocket.manager import room_manager
    owner,room,writer,viewer,*_=classroom;flags(monkeypatch)
    base=payload(text='x=2')
    with joined(client,room,owner) as (host,_):
        answer=checked(client,room,owner,base);projection={'kind':'answer'}
        _,first=get_review(client,room,owner,base,answer,projection)
        _,second=get_review(client,room,owner,base,answer,projection)
        assert first['ticket_id']!=second['ticket_id']
        accept(client,room,owner,base,answer,projection,first)
        assert call(client,room,owner,'place',confirm(base,answer,projection,second)).status_code==409
        assert len(room_manager.get_equations(room['id']))==1


def test_real_production_5000_element_and_one_mb_boundaries_no_partial_selection(client,classroom,monkeypatch):
    from app.core import limits
    from app.websocket.manager import room_manager
    owner,room,writer,viewer,*_=classroom;flags(monkeypatch)
    base=payload(text='x^2-5*x+6=0')
    with joined(client,room,owner,writer) as (host,peer):
        outcome=checked(client,room,owner,base);steps=outcome['outcome']['steps']
        projection={'kind':'steps','step_indices':[0,1],'claim_ids':list(dict.fromkeys(cid for s in steps[:2] for cid in s['claim_ids']))}
        rows=[{'id':f's8-limit-{i}','type':'rectangle','x':-80000,'y':-80000,'width':1,'height':1,'version':1,'versionNonce':0,'isDeleted':False} for i in range(4999)]
        assert limits.BOARD_MAX_ELEMENTS==5000 and room_manager.serialized_size(rows)<limits.BOARD_UPDATE_MAX_BYTES
        # Published ordinary writers can actually fill these 4,999 legal
        # elements; use the unchanged ordinary protocol, not a fabricated cap.
        peer.send_json({'type':'BOARD_UPDATE','payload':{'elements':rows,'operationId':'s8-near-5000','baseRevision':0,'mode':'merge','changedElementIds':[r['id'] for r in rows]}})
        receive_until_type(host,'BOARD_UPDATE');receive_until_type(peer,'BOARD_ACK')
        assert len(room_manager.get_snapshot(room['id'])[0])==4999
        r=call(client,room,owner,'placement_preview',prep(base,outcome,projection))
        assert r.status_code==409 and r.json()['detail']['code']=='ASSISTANCE_BOARD_LIMIT'
        assert room_manager.get_snapshot(room['id'])[0]==rows
        # A separate synthetic state at the exact normal byte limit. The
        # ordinary manager validates the serialized byte budget; this test
        # specifically exercises S8's projected native merge before effect.
        from app.websocket.board_sync import validate_board_elements
        big=[{'id':f's8-byte-{i}','type':'text','text':'A'*19900,'x':-80000,'y':-80000,'width':1,'height':1,'version':1} for i in range(49)]
        target=limits.BOARD_UPDATE_MAX_BYTES-200
        extra=target-room_manager.serialized_size(big)
        assert 0<extra<=limits.BOARD_MAX_STRING_CHARS
        big.append({'id':'s8-byte-tail','type':'text','text':''})
        extra=target-room_manager.serialized_size(big);assert 0<extra<=20_000;big[-1]['text']='B'*extra
        assert room_manager.serialized_size(big)==999800
        room_manager.update_snapshot(room['id'],validate_board_elements(big))
        r=call(client,room,owner,'placement_preview',prep(base,outcome,projection))
        assert r.status_code==409 and r.json()['detail']['code']=='ASSISTANCE_BOARD_LIMIT'
        assert room_manager.get_snapshot(room['id'])[0]==big
