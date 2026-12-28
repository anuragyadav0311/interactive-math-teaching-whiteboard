"""Disjoint finite truth oracle for introductory propositional logic."""
import pytest
from sympy import Symbol, true
from sympy.logic.boolalg import And, Equivalent, Implies, Not, Or

from app.assistance.propositional_logic import LogicError,parse_logic,solve_logic,verify_logic_result
from app.assistance.practice import TIERS,candidate,eligible,fingerprint
from app.assistance.practice_corpus import corpus_candidate,load_sections
from test_assistance_s1 import classroom,call,SCOPE_B
from test_assistance_s3 import _enable_s3
from test_assistance_s11 import action,start,wait

TOPIC='propositional-logic-and-truth-tables'
SOURCE='whitehead-russell-1910-propositional-equivalence'

def task(kind,left,right=None,assigned=None):return {'kind':kind,'left':left,'right':right,'assigned':assigned}
EVAL=task('evaluate','p implies q',assigned=[True,False])
CLASS=task('classify','p or not p or (q and r)')
SAME=task('equivalence','p and (q or r)','(p and q) or (p and r)')
DIFFERENT=task('equivalence','p implies (q or r)','(q or r) implies p')

@pytest.mark.parametrize('raw,result,counterexample',[
    (EVAL,'false',None),(CLASS,'tautology',None),(SAME,'equivalent',None),
    (DIFFERENT,'not_equivalent',[False,False,True]),
    (task('classify','(p and not p) and (q or r)'),'contradiction',None),
    (task('classify','p and (q or r)'),'contingent',None),
])
def test_known_results(raw,result,counterexample):
    t=parse_logic(raw);p=solve_logic(t)
    assert p['result']==result and p['counterexample']==counterexample and verify_logic_result(t,p)==p
    for bad in ({**p,'result':'invented'},{**p,'left_rows':'000'},{**p,'schema_version':True},{**p,'counterexample':[True,False,False]}):
        if bad!=p:
            with pytest.raises(LogicError):verify_logic_result(t,bad)

@pytest.mark.parametrize('bad',[
    {**EVAL,'assigned':[1,0]}, {**EVAL,'right':'p'}, {**EVAL,'left':'p alone q'},
    {**CLASS,'left':'p and (q or r'}, {**CLASS,'left':'p and q'}, {**SAME,'left':'p + q'},
    {**SAME,'right':None}, {**CLASS,'left':'p implies q implies r'},
    {**CLASS,'left':'not '*17+'(p and q and r)'}, {**CLASS,'math':'not allowed'},
])
def test_refuse_bad_scope_or_unparenthesized_implies(bad):
    with pytest.raises(LogicError):parse_logic(bad)

def symbolic(ast):
    if isinstance(ast,str):return Symbol(ast)
    if ast[0]=='not':return Not(symbolic(ast[1]))
    return {'and':And,'or':Or,'implies':Implies,'iff':Equivalent}[ast[0]](symbolic(ast[1]),symbolic(ast[2]))

@pytest.mark.parametrize('tier',TIERS)
@pytest.mark.parametrize('book',[False,True])
def test_independent_symbolic_truth_rows(tier,book):
    from itertools import product
    outcomes=set()
    for seed in (0,1,137,20261228):
        used=set()
        for i in range(10):
            for j in range(8):
                item=corpus_candidate(load_sections()[SOURCE],tier,seed,i,0,j) if book else candidate('propositional-logic',tier,seed,i,0,j)
                sig=fingerprint(item)
                if sig not in used:break
            else:pytest.fail('exhausted logic variants')
            used.add(sig)
            assert eligible(item,'propositional-logic',tier) and not eligible(item,'counting',tier)
            t=item.logic;proof=verify_logic_result(t,solve_logic(t));outcomes.add(proof['result'])
            vars=[Symbol(x) for x in ('pq' if t.kind=='evaluate' else 'pqr')]
            rows=[t.assigned] if t.assigned is not None else list(product((False,True),repeat=len(vars)))
            for statement,field in [(t.left_tree,'left_rows'),(t.right_tree,'right_rows')]:
                if statement is not None:
                    expr=symbolic(statement)
                    assert proof[field]==''.join('1' if expr.subs(dict(zip(vars,row,strict=True)))==true else '0' for row in rows)
    assert outcomes==({'true','false'} if tier=='Easy' else {'tautology','contradiction','contingent'} if tier=='Standard' else {'equivalent','not_equivalent'})

@pytest.mark.parametrize('tier,fixed',[('Easy',EVAL),('Standard',CLASS),('Challenge',DIFFERENT)])
def test_private_logic_generate_edit_and_revoke(client,classroom,monkeypatch,tier,fixed):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    data=start(families=['propositional-logic'],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for p,status in ((writer,403),(viewer,403),(outsider,404)):assert call(client,room,p,'practice',data).status_code==status
    response=call(client,room,owner,'practice',data)
    assert response.status_code==200 and response.headers['cache-control']=='private, no-store'
    job=wait(client,room,owner,response.json())
    assert job['status']=='ready' and job['verified_count']==5 and job['source_section_id']==SOURCE
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    item=job['items'][0];args=dict(item_id=item['item_id'],revision=item['revision'])
    assert call(client,room,owner,'practice',action(job,'edit',**args,logic={**fixed,'answer':'fake'})).status_code==422
    first=call(client,room,owner,'practice',action(job,'edit',**args,logic=fixed))
    assert first.status_code==200 and not first.json()['items'][0]['keys']
    changed=wait(client,room,owner,first.json())
    assert changed['status']=='ready' and changed['items'][0]['keys'][0]['logic_checked']==solve_logic(parse_logic(fixed))
    assert call(client,room,owner,'practice',action(changed,'cancel')).json()['status']=='cancelled'
