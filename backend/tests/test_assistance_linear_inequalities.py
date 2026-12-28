"""Affine inequality intervals and independent sign-cell certification."""
import asyncio
import json
from operator import ge, gt, le, lt

import pytest
from sympy import EmptySet, Interval, Rational, S, Symbol, oo, solve_univariate_inequality

from app.assistance.linear_inequalities import InequalityError, parse_inequality, solve_inequality, verify_inequality_result
from app.assistance.practice import Candidate, TIERS, candidate, eligible, fingerprint
from app.assistance.practice_corpus import corpus_candidate, load_sections
from test_assistance_s1 import classroom, call, SCOPE_B
from test_assistance_s3 import _enable_s3
from test_assistance_s11 import action, start, wait

SOURCE="hardy-1921-order-and-division"
TOPIC="linear-inequality-intervals"
def clause(op,a,b,c,d):return {"op":op,"left":[str(a),str(b)],"right":[str(c),str(d)]}
def task(kind,*clauses):return {"kind":kind,"clauses":list(clauses)}
EASY=task("single",clause("<",2,1,0,101))
STANDARD=task("both_sides",clause("<=","1/2",1,"3/2","-2/13"))
POINT=task("intersection",clause(">=",1,0,0,2),clause("<=",1,0,0,2))
EMPTY=task("intersection",clause(">",1,0,0,2),clause("<=",1,0,0,2))
ALL=task("intersection",clause("<=",3,1,3,1),clause(">",-1,5,-1,4))


@pytest.mark.parametrize("raw,bounds",[
    (EASY,(None,"50",False,False)),(STANDARD,("15/13",None,True,False)),
    (POINT,("2","2",True,True)),(EMPTY,None),(ALL,(None,None,False,False)),
    (task("intersection",clause(">=",2,3,1,3),clause("<",1,0,0,4)),("0","4",True,False)),
    (task("intersection",clause(">",1,2,1,2),clause("<",1,0,0,4)),None),
])
def test_exact_interval_and_bad_proof(raw,bounds):
    t=parse_inequality(raw);p=solve_inequality(t)
    s=p["solution"]
    assert s==({"kind":"empty"} if bounds is None else dict(zip(("kind","lower","upper","lower_closed","upper_closed"),("interval",*bounds))))
    assert verify_inequality_result(t,p)==p
    for bad in ({**p,"solution":{"kind":"interval","lower":"219","upper":None,"lower_closed":True,"upper_closed":False}},
                {**p,"solution":{**s,"extra":1}},{**p,"schema_version":True},{**p,"task":{**p["task"],"answer":"unsafe"}}):
        with pytest.raises(InequalityError):verify_inequality_result(t,bad)


@pytest.mark.parametrize("raw",[
    task("single",clause("<",0,1,0,2)),task("single",clause("<",-1,0,0,2)),
    task("single",clause("==",2,1,0,2)),task("both_sides",clause(">",3,1,2,"1/2")),
    task("both_sides",clause(">",1,1,2,2)),task("both_sides",clause(">",0,1,2,"1/2")),
    task("intersection",clause("<",1,1,0,2)),task("single",clause("<",2,"x",0,2)),
    task("single",clause("<",2,"1/0",0,2)),{**EASY,"solution":"(1,2)"},
])
def test_outside_qualified_family(raw):
    with pytest.raises(InequalityError):parse_inequality(raw)


def sympy_solution(t):
    x=Symbol("x",real=True);ops={"<":lt,"<=":le,">":gt,">=":ge}
    result=S.Reals
    for p in t.clauses:
        a,b=map(Rational,p.left);c,d=map(Rational,p.right)
        statement=ops[p.op](a*x+b,c*x+d)
        result=result.intersect(solve_univariate_inequality(statement,x,relational=False))
    return result


def proof_solution(p):
    if p["kind"]=="empty":return EmptySet
    lo=-oo if p["lower"] is None else Rational(p["lower"])
    hi=oo if p["upper"] is None else Rational(p["upper"])
    return Interval(lo,hi,left_open=not p["lower_closed"],right_open=not p["upper_closed"])


@pytest.mark.parametrize("tier",TIERS)
@pytest.mark.parametrize("source",[False,True])
def test_240_independent_sympy_set_intersections(tier,source):
    seen=set()
    for seed in (0,1,137,20261228):
        used=set()
        for i in range(10):
            for j in range(8):
                item=corpus_candidate(load_sections()[SOURCE],tier,seed,i,0,j) if source else candidate("linear-inequalities",tier,seed,i,0,j)
                sig=fingerprint(item)
                if sig not in used:break
            else:pytest.fail("Exhausted variants")
            assert eligible(item,"linear-inequalities",tier) and not eligible(item,"linear",tier)
            used.add(sig);t=item.inequality
            key=verify_inequality_result(t,solve_inequality(t))
            actual=proof_solution(key["solution"])
            assert actual==sympy_solution(t)
            seen.add("empty" if actual==EmptySet else "all" if actual==S.Reals else "point" if actual.is_FiniteSet else "interval")
    assert seen==({"empty","all","point","interval"} if tier=="Challenge" else {"interval"})


def test_same_compound_comparisons_swapped_are_not_new_questions():
    def it(raw):return Candidate("linear_inequality",(),mode="inequality",inequality=parse_inequality(raw))
    assert fingerprint(it(POINT))==fingerprint(it({**POINT,"clauses":POINT["clauses"][::-1]}))
    for i in range(72):
        for j in (0,2,3,7,8):
            t=candidate("linear-inequalities","Challenge",i,j,0,0).inequality
            assert verify_inequality_result(t,solve_inequality(t))


@pytest.mark.parametrize("tier,edited",[("Easy",EASY),("Standard",STANDARD),("Challenge",POINT)])
def test_actual_private_generator_edit_and_replay(client,classroom,monkeypatch,tier,edited):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    request=start(families=["linear-inequalities"],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for u,code in ((writer,403),(viewer,403),(outsider,404)):
        assert call(client,room,u,"practice",request).status_code==code
    response=call(client,room,owner,"practice",request)
    assert response.status_code==200 and response.headers["cache-control"]=="private, no-store"
    job=wait(client,room,owner,response.json())
    assert job["status"]=="ready" and job["verified_count"]==5 and job["source_section_id"]==SOURCE
    assert call(client,room,owner,"practice",action(job,"status",tab_scope=SCOPE_B)).status_code==404
    for item in job["items"]:
        assert verify_inequality_result(parse_inequality(item["problem"]["inequality"]),item["keys"][0]["inequality_checked"])
    before=job["items"][0];args=dict(item_id=before["item_id"],revision=before["revision"])
    assert call(client,room,owner,"practice",action(job,"edit",**args,inequality={**edited,"solution":{"kind":"empty"}})).status_code==422
    request=action(job,"edit",**args,inequality=edited)
    response=call(client,room,owner,"practice",request)
    assert response.status_code==200 and not response.json()["items"][0]["keys"]
    updated=wait(client,room,owner,response.json())
    assert updated["status"]=="ready" and updated["items"][0]["keys"][0]["inequality_checked"]==solve_inequality(parse_inequality(edited))
    assert call(client,room,owner,"practice",request).json()["items"][0]==updated["items"][0]
    assert call(client,room,owner,"practice",action(updated,"cancel")).json()["status"]=="cancelled"


def test_forged_worker_cannot_publish_wrong_solution_set(monkeypatch):
    from app.assistance.access import AccessIdentity
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    request=start(families=["linear-inequalities"],tier="Easy")
    scope=PrivateScope.from_access(AccessIdentity("owner","room",1),request["tab_scope"])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert payload["action"]=="check_inequality" and set(payload)=={"action","inequality"}
                proof=solve_inequality(parse_inequality(payload["inequality"]))
                proof["solution"]={"kind":"empty"}
                asyncio.create_task(complete({"status":"checked","checked":proof}))
        async def auth():return True
        store=PracticeStore()
        job=store.start(scope,parse(json.dumps(request).encode()),Forged(),auth)
        await next(iter(store.tasks))
        result=store.act(scope,parse(json.dumps(action(job,"status")).encode()),Forged(),auth)
        assert result["status"]=="partial" and result["verified_count"]==0 and all(not i["keys"] for i in result["items"])
        await store.close()
    asyncio.run(run())
