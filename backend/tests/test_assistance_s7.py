"""S7 explicit correction, independent recheck, and immutable private revisions."""
from uuid import uuid4
from copy import deepcopy
import pytest
from test_assistance_s1 import classroom, call, payload, SCOPE_B
from test_assistance_s3 import _api_ready, _api_verify, _enable_s3
from test_assistance_s4 import _preview


def ref(s):
    return {k:s[k] for k in ('request_id','job_id','input_revision')}


def enabled(monkeypatch):
    _enable_s3(monkeypatch)
    monkeypatch.setenv('ASSISTANCE_PLOT','1')
    monkeypatch.setenv('ASSISTANCE_RECHECK','1')


def recheck(base, parent, reason, **change):
    return {**base,'kind':'recheck','request_id':uuid4().hex,'input_revision':parent['input_revision']+1,
            'target':ref(parent),'reason':reason,**change}


def checked(client,room,owner,base):
    ready,_=_api_ready(client,room,owner,base)
    answer,lookup=_api_ready(client,room,owner,_api_verify(base,ready),'verify')
    return answer,lookup


def roots(answer):
    return [(r['value'],r['multiplicity']) for r in answer['outcome']['claims'][0]['roots']]


def test_actual_correct_quadratic_recheck_and_reading_revision(client,classroom,monkeypatch):
    owner,room,writer,viewer,*_=classroom
    enabled(monkeypatch)
    base=payload(text='x^2-5*x+6=0')
    answer,old_lookup=checked(client,room,owner,base)
    assert roots(answer)==[('2',1),('3',1)]
    request=recheck(base,answer,'calculation',teacher_comment='Confirm the constant privately.')
    assert call(client,room,writer,'recheck',request).status_code==403
    assert call(client,room,owner,'recheck',{**request,'tab_scope':SCOPE_B}).status_code==404
    assert call(client,room,owner,'recheck',{**request,'input_revision':answer['input_revision']}).status_code==409
    assert call(client,room,owner,'recheck',{**request,'source':{**request['source'],'text':'x=99'}}).status_code==409
    checked_again,lookup=_api_ready(client,room,owner,request,'recheck')
    assert checked_again['revision']['previous']==ref(answer)
    assert checked_again['revision']['disposition']=='unchanged' and checked_again['revision']['teacher_comment']=='Confirm the constant privately.'
    assert roots(checked_again)==roots(answer)
    assert call(client,room,owner,'status',old_lookup).json()['outcome']=={'status':'stale'}
    assert call(client,room,owner,'recheck',request).json()==checked_again
    assert call(client,room,owner,'recheck',{**request,'teacher_comment':'different'}).status_code==409
    corrected=recheck(base,checked_again,'reading',source={**base['source'],'source_version':2,'text':'x^2-5*x+8=0'})
    read,_=_api_ready(client,room,owner,corrected,'recheck')
    assert read['outcome']['status']=='reading_ready' and read['revision']['disposition']=='corrected'
    assert call(client,room,owner,'status',lookup).json()['outcome']=={'status':'stale'}
    reviewed_base={**base,'source':corrected['source'],'input_revision':corrected['input_revision']}
    newer,_=_api_ready(client,room,owner,_api_verify(reviewed_base,read),'verify')
    assert newer['outcome']['claims'][0]['set_kind']=='empty'
    assert newer['revision']['previous']==ref(checked_again) and newer['revision']['disposition']=='corrected'


@pytest.mark.parametrize('original,edited,expected',[
    ('(x-1)^2=0','(x+1)^2=0',[('-1',2)]),
    ('x^2-1=0','(x-1)^2=0',[('1',2)]),
    ('x^2-1=0','(x-1^2=0',None),
])
def test_actual_misread_minus_parenthesis_and_invalid_reading(client,classroom,monkeypatch,original,edited,expected):
    owner,room,*_=classroom;enabled(monkeypatch)
    base=payload(text=original);answer,old=checked(client,room,owner,base)
    req=recheck(base,answer,'reading',source={**base['source'],'source_version':2,'text':edited})
    revised,lookup=_api_ready(client,room,owner,req,'recheck')
    assert call(client,room,owner,'status',old).json()['outcome']=={'status':'stale'}
    if expected is None:
        assert revised['revision']['disposition']=='ambiguous' and revised['outcome']['status']=='unsupported'
        assert 'claims' not in revised['outcome']
        recovery=recheck(req, revised,'reading',source={**req['source'],'source_version':3,'text':'(x-1)^2=0'})
        # A new request uses the same intent only, not the retired request fields.
        recovery={k:v for k,v in recovery.items() if k!='confirmed_reading'}
        restored,_=_api_ready(client,room,owner,recovery,'recheck')
        assert restored['outcome']['status']=='reading_ready'
    else:
        assert revised['revision']['disposition']=='corrected'
        fresh={**base,'source':req['source'],'input_revision':req['input_revision']}
        result,_=_api_ready(client,room,owner,_api_verify(fresh,revised),'verify')
        assert roots(result)==expected


def test_actual_real_vs_complex_explicit_refusal_and_prior_stale(client,classroom,monkeypatch):
    owner,room,*_=classroom;enabled(monkeypatch)
    base=payload(text='x^2+1=0');answer,lookup=checked(client,room,owner,base)
    assert answer['outcome']['claims'][0]['set_kind']=='empty'
    req=recheck(base,answer,'reading',source={**base['source'],'source_version':2},domain={'kind':'unspecified'},complex_requested=True)
    revised,_=_api_ready(client,room,owner,req,'recheck')
    assert revised['outcome']['status']=='unsupported' and 'claims' not in revised['outcome']
    assert revised['revision']['detail']=='complex_unsupported' and revised['revision']['disposition']=='ambiguous'
    assert call(client,room,owner,'status',lookup).json()['outcome']=={'status':'stale'}
    assert call(client,room,owner,'recheck',{**req,'request_id':uuid4().hex,'reason':'calculation'}).status_code==422


@pytest.mark.parametrize('source,operation,expected_method',[
    ('x^3-3*x','differentiate','polynomial_derivative'),
    ('x^2-2=0','solve','polynomial_roots'),
    ('(x-3)^2=0','solve','polynomial_roots'),
    ('0*x=0','solve','polynomial_roots'),
    ('x^2+1=0','solve','polynomial_roots'),
    ('sin(x)','differentiate',None),
    ('(x^2-1)/(x-1)=2','solve',None),
])
def test_actual_independent_methods_and_honest_unconfirmed(client,classroom,monkeypatch,source,operation,expected_method):
    owner,room,*_=classroom;enabled(monkeypatch)
    base=payload(text=source);base['operation']=operation
    if source=='sin(x)':base['units']=[{'variable':'x','unit':'radians'}]
    answer,lookup=checked(client,room,owner,base)
    assert answer['outcome']['status']=='exact_checked'
    candidate,_=_api_ready(client,room,owner,recheck(base,answer,'calculation'),'recheck')
    review=candidate['revision'];assert review['provider_attempts']==review['actual_paid_cost']==0
    assert call(client,room,owner,'status',lookup).json()['outcome']=={'status':'stale'}
    if expected_method is None:
        assert review['disposition']=='ambiguous' and review['detail']=='no_independent_method'
        assert candidate['outcome']['status']=='unresolved' and 'claims' not in candidate['outcome']
    else:
        assert review['method']==expected_method and review['disposition']=='unchanged'
        assert candidate['outcome']['status']=='exact_checked'
        assert any('inkplot-independent-recheck-s7-v1' in receipt['engine_version'] for receipt in candidate['outcome']['receipts'])


def test_actual_independent_recheck_detects_corrupt_prior_claim_and_duplicate_does_not_submit(client,classroom,monkeypatch):
    from app.assistance.contracts import DraftSnapshot
    owner,room,*_=classroom;enabled(monkeypatch)
    base=payload(text='x^2-5*x+6=0');answer,lookup=checked(client,room,owner,base)
    store=client.app.state.assistance_store
    # Explicit fixture fault injection: previous typed claim is structurally
    # valid but mathematically wrong. Only the actual recheck worker judges it.
    with store._lock:
        record=next(r for r in store._entries.values() if r.snapshot.job_id==answer['job_id'])
        damaged=record.snapshot.model_dump(mode='python');damaged['outcome']['claims'][0]['roots'][0]['value']='99'
        record.snapshot=DraftSnapshot.model_validate(damaged)
    executor=client.app.state.symbolic_executor;original=executor.submit;starts=[]
    def spy(raw,*args,**kwargs):starts.append(raw['action']);return original(raw,*args,**kwargs)
    monkeypatch.setattr(executor,'submit',spy)
    req=recheck(base,answer,'calculation')
    result,_=_api_ready(client,room,owner,req,'recheck')
    assert result['outcome']['status']=='conflicting_checks' and result['revision']['disposition']=='disagreement'
    assert 'claims' not in result['outcome'] and call(client,room,owner,'status',lookup).json()['outcome']=={'status':'stale'}
    assert call(client,room,owner,'recheck',req).json()==result and starts==['recheck_calculation']
    assert call(client,room,owner,'recheck',{**req,'request_id':uuid4().hex}).status_code==409


@pytest.mark.parametrize('source,variables,domain',[
    ('x=y^2',['y'],{'kind':'interval','variable':'y','lower':'-3','upper':'3','lower_closed':True,'upper_closed':True}),
    ('y=(x^2-1)/(x-1)',['x'],{'kind':'interval','variable':'x','lower':'-2','upper':'2','lower_closed':True,'upper_closed':True}),
    ('z=(x-2)^2+(y+1)^2+3',['x','y'],{'kind':'reals'}),
])
def test_actual_native_graph_recheck_bounds_orientation_domain_and_lineage(client,classroom,monkeypatch,source,variables,domain):
    owner,room,*_=classroom;enabled(monkeypatch)
    base=payload(text=source);base.update(operation='create_graph',variables=variables,domain=domain)
    ready,ready_lookup=_api_ready(client,room,owner,base)
    graph,old_lookup=_api_ready(client,room,owner,_preview(base,ready),'preview')
    assert graph['outcome']['status']=='plot_only'
    req=recheck(base,graph,'graph')
    altered=deepcopy(req);altered['domain']={'kind':'reals'} if domain['kind']!='reals' else {'kind':'unspecified'}
    assert call(client,room,owner,'recheck',altered).status_code==409
    confirmed,lookup=_api_ready(client,room,owner,req,'recheck')
    assert confirmed['revision']['disposition']=='unchanged' and confirmed['revision']['method']=='native_graph',confirmed
    assert confirmed['outcome']['plot']==graph['outcome']['plot']
    assert call(client,room,owner,'status',old_lookup).json()['outcome']=={'status':'stale'}
    # A reading correction from a graph revision retires its previous reading
    # authority as well. No earlier graph can be projected after correction.
    correction=recheck(base,confirmed,'reading',source={**base['source'],'source_version':2})
    revised,_=_api_ready(client,room,owner,correction,'recheck')
    assert revised['revision']['disposition']=='unchanged' and revised['outcome']['status']=='reading_ready'
    assert call(client,room,owner,'status',ready_lookup).json()['outcome']=={'status':'stale'}
    retired=call(client,room,owner,'status',lookup)
    assert retired.status_code==404 or retired.status_code==200 and retired.json()['outcome']=={'status':'stale'}


def test_actual_graph_recheck_disagrees_with_stale_trusted_bounds(client,classroom,monkeypatch):
    from app.assistance.contracts import DraftSnapshot
    owner,room,*_=classroom;enabled(monkeypatch)
    base=payload(text='x^2-5*x+6=0');base['operation']='solve_and_graph'
    answer,answer_lookup=checked(client,room,owner,base)
    graph,lookup=_api_ready(client,room,owner,_preview(base,answer),'preview')
    store=client.app.state.assistance_store
    with store._lock:
        record=next(r for r in store._entries.values() if r.snapshot.job_id==graph['job_id'])
        damaged=record.snapshot.model_dump(mode='python');damaged['outcome']['plot']['view_x']['max']+=1
        record.snapshot=DraftSnapshot.model_validate(damaged)
    result,_=_api_ready(client,room,owner,recheck(base,graph,'graph'),'recheck')
    assert result['outcome']['status']=='conflicting_checks' and result['revision']['disposition']=='disagreement'
    retired=call(client,room,owner,'status',lookup)
    assert 'plot' not in result['outcome'] and (retired.status_code==404 or retired.status_code==200 and retired.json()['outcome']=={'status':'stale'})
    assert call(client,room,owner,'status',answer_lookup).json()['outcome']=={'status':'stale'}


def test_flag_off_denies_recheck_and_removes_private_revision(client,classroom,monkeypatch):
    owner,room,*_=classroom;enabled(monkeypatch)
    base=payload(text='x=1');answer,_=checked(client,room,owner,base)
    req=recheck(base,answer,'calculation')
    result,lookup=_api_ready(client,room,owner,req,'recheck')
    assert result['revision']['disposition']=='unchanged'
    monkeypatch.delenv('ASSISTANCE_RECHECK')
    assert call(client,room,owner,'recheck',req).status_code==503
    assert call(client,room,owner,'status',lookup).status_code==404


def test_independent_sparse_method_rejects_a_wrong_fresh_checked_candidate(monkeypatch):
    from app.assistance.exact import prepare_exact
    from app.assistance import recheck as module
    from app.assistance.checker import check
    for source,operation in (("x^2-5*x+6=0","solve"),("x^3-3*x","differentiate")):
        problem=prepare_exact(source,operation=operation,variables=["x"],domain={"kind":"reals"})
        actual=check(problem,units=[])
        assert actual["status"]=="checked"
        damaged=deepcopy(actual)
        if operation=="solve":damaged["claims"][0]["roots"][0]["value"]="99"
        else:damaged["claims"][0]["relation"]="f'(x) = 99"
        monkeypatch.setattr(module,"check",lambda *args,**kwargs:damaged)
        assert module.independent_calculation(problem,[])=={"verdict":"disagreement","method":"none"}


def test_untrusted_claim_or_provider_opinion_cannot_enter_recheck(client,classroom,monkeypatch):
    owner,room,*_=classroom;enabled(monkeypatch)
    base=payload(text="x=1");answer,_=checked(client,room,owner,base)
    req=recheck(base,answer,"calculation")
    for extra in ({"provider_opinion":"Trust this answer instead"},{"claims":[{"value":"99"}]},{"actual_paid_cost":1},{"plot":{"view_x":{"min":-5,"max":5}}}):
        response=call(client,room,owner,"recheck",{**req,**extra})
        assert response.status_code==422 and "Trust this answer" not in response.text
    valid,_=_api_ready(client,room,owner,req,"recheck")
    assert valid["revision"]["actual_paid_cost"]==0 and roots(valid)==[("1",1)]
    assert call(client,room,owner,"recheck",{**req,"teacher_comment":None,"complex_requested":False}).json()==valid
    assert call(client,room,owner,"recheck",{**req,"teacher_comment":"Nondefault comment"}).status_code==409


def test_recheck_optional_defaults_legacy_wire_and_nondefault_roundtrip():
    import json
    from app.assistance.contracts import parse_request
    base=payload(text="x=1")
    target={"request_id":uuid4().hex,"job_id":uuid4().hex,"input_revision":1}
    original={**base,"kind":"recheck","input_revision":2,"target":target,"reason":"reading","evaluation_point":None}
    def dumped(request):return parse_request(json.dumps(request).encode(),"recheck").model_dump(mode="json")
    assert dumped(original)==original
    assert dumped({**original,"teacher_comment":None,"complex_requested":False})==original
    nondefault={**original,"domain":{"kind":"unspecified"},"teacher_comment":"Review minus sign","complex_requested":True}
    assert dumped(nondefault)==nondefault
