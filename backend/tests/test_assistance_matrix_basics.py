"""Exact bounded matrices versus independent SymPy linear-algebra oracles."""
import pytest
from sympy import Matrix, Rational, eye

from app.assistance.matrix_basics import MatrixTaskError,parse_matrix_task,solve_matrix_task,verify_matrix_result
from app.assistance.practice import TIERS,candidate,eligible,fingerprint
from app.assistance.practice_corpus import corpus_candidate,load_sections
from test_assistance_s1 import classroom,call,SCOPE_B
from test_assistance_s3 import _enable_s3
from test_assistance_s11 import action,start,wait

TOPIC='two-by-two-matrix-skills'
SOURCE='cayley-1858-matrix-determinants'
def task(kind,*rows):return {'kind':kind,'matrix':[list(map(str,r)) for r in rows]}
DET=task('determinant',(2,-1),(3,4))
INV=task('inverse',('1/2',1),(0,3))
DISTINCT=task('eigen',(4,1),(2,3))
JORDAN=task('eigen',(2,3),(0,2))
SCALAR=task('eigen',(2,0),(0,2))
NONREAL=task('eigen',(1,-2),(2,1))

@pytest.mark.parametrize('data,kind',[(DET,'determinant'),(INV,'inverse'),(DISTINCT,'eigen'),(JORDAN,'eigen'),(SCALAR,'eigen'),(NONREAL,'no_real'),(task('inverse',('1/2',1),(1,2)),'singular')])
def test_matrix_truth_and_wrong_proofs(data,kind):
    t=parse_matrix_task(data);p=solve_matrix_task(t);r=p['result']
    assert verify_matrix_result(t,p)==p and r['kind']==kind
    check_oracle(t,r)
    altered={**r}
    for key,value in [('value','0'),('matrix',[['1','0'],['0','1']]),('roots',[{'value':'1','multiplicity':2,'dimension':2}])]:
        if key in altered and altered[key]!=value:
            altered[key]=value
            break
    else:altered['bad']='foreign'
    with pytest.raises(MatrixTaskError):verify_matrix_result(t,{**p,'result':altered})

@pytest.mark.parametrize('data',[task('determinant',('1/2',0),(0,2)),task('inverse',(1,0),(0,2)),task('eigen',(0,1),(2,0)),task('eigen',(1,0,0),(0,1,0)),task('inverse',('1/0',0),(0,1)),{**DET,'text':'anything'}])
def test_refuse_out_of_scope(data):
    with pytest.raises(MatrixTaskError):parse_matrix_task(data)

def check_oracle(t,r):
    m=Matrix([[Rational(c.numerator,c.denominator) for c in row] for row in t.matrix])
    d=m.det()
    if t.kind=='determinant':
        assert r['kind']=='determinant' and Rational(r['value'])==d
    elif t.kind=='inverse':
        if d==0:assert r['kind']=='singular'
        else:
            inv=Matrix([list(map(Rational,row)) for row in r['matrix']])
            assert inv==m.inv() and m*inv==eye(2)
    else:
        values=m.eigenvals()
        real=sorted((x,mult) for x,mult in values.items() if x.is_real)
        if not real:assert r['kind']=='no_real'
        else:
            got=[(Rational(x['value']),x['multiplicity'],x['dimension']) for x in r['roots']]
            assert got==[(x,mult,len((m-x*eye(2)).nullspace())) for x,mult in real]
    return r['kind']

@pytest.mark.parametrize('tier',TIERS)
@pytest.mark.parametrize('book',[False,True])
def test_independent_seeded_matrix_families(tier,book):
    classes=set()
    for seed in (0,1,137,20261228):
        used=set()
        for index in range(10):
            for attempt in range(8):
                item=corpus_candidate(load_sections()[SOURCE],tier,seed,index,0,attempt) if book else candidate('matrix-basics',tier,seed,index,0,attempt)
                f=fingerprint(item)
                if f not in used:break
            else:pytest.fail('matrix family exhausted')
            used.add(f);assert eligible(item,'matrix-basics',tier) and not eligible(item,'system',tier)
            t=item.matrix_task;r=verify_matrix_result(t,solve_matrix_task(t))['result'];classes.add(check_oracle(t,r))
            if tier=='Challenge' and r['kind']=='eigen':
                classes.add(tuple(x['dimension'] for x in r['roots']))
    assert classes==({'determinant'} if tier=='Easy' else {'inverse','singular'} if tier=='Standard' else {'eigen','no_real',(1,1),(1,),(2,)})

@pytest.mark.parametrize('tier,data',[('Easy',DET),('Standard',INV),('Challenge',DISTINCT)])
def test_real_private_matrix_generation_and_edit(client,classroom,monkeypatch,tier,data):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=['matrix-basics'],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for person,code in ((writer,403),(viewer,403),(outsider,404)):assert call(client,room,person,'practice',request).status_code==code
    response=call(client,room,owner,'practice',request)
    assert response.status_code==200 and response.headers['cache-control']=='private, no-store'
    job=wait(client,room,owner,response.json())
    assert job['status']=='ready' and job['verified_count']==5 and job['source_section_id']==SOURCE
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    item=job['items'][0];ids=dict(item_id=item['item_id'],revision=item['revision'])
    assert call(client,room,owner,'practice',action(job,'edit',**ids,matrix_task={**data,'roots':[7]})).status_code==422
    edited=call(client,room,owner,'practice',action(job,'edit',**ids,matrix_task=data))
    assert edited.status_code==200 and not edited.json()['items'][0]['keys']
    result=wait(client,room,owner,edited.json())
    assert result['status']=='ready' and result['items'][0]['keys'][0]['matrix_task_checked']==solve_matrix_task(parse_matrix_task(data))
    assert call(client,room,owner,'practice',action(result,'cancel')).json()['status']=='cancelled'
