"""Unsigned polynomial area, exact roots, decisive teacher-only workflow."""
import asyncio
import json
from copy import deepcopy
from fractions import Fraction as F

import pytest
from sympy import Rational, Symbol, integrate, solve

from app.assistance.polynomial_area import AreaError, parse_area, solve_area, verify_area_result
from app.assistance.practice import Candidate, TIERS, candidate, eligible, fingerprint
from app.assistance.practice_corpus import corpus_candidate, load_sections
from test_assistance_s1 import classroom, call, SCOPE_B
from test_assistance_s3 import _enable_s3
from test_assistance_s11 import action, start, wait

SOURCE="hardy-1921-geometric-area"
TOPIC="area-between-curves"
EASY=dict(kind="no_crossing",first=["0","1"],second=["0"],bounds=["0","4"])
STANDARD=dict(kind="one_crossing",first=["0","1"],second=["1"],bounds=["0","2"])
CHALLENGE=dict(kind="two_crossings",first=["-1","0","1"],second=["0"],bounds=["-2","2"])


@pytest.mark.parametrize("task,total,cuts,parts",[
    (EASY,"8",[],["8"]),
    (STANDARD,"1",["1"],["1/2","1/2"]),
    (CHALLENGE,"4",["-1","1"],["4/3","4/3","4/3"]),
    (dict(kind="no_crossing",first=["0"],second=["3"],bounds=["1","4"]),"9",[],["9"]),
    (dict(kind="two_crossings",first=["1/4","0","-1"],second=["0"],bounds=["-1","1"]),"1/2",["-1/2","1/2"],["1/6","1/6","1/6"]),
])
def test_exact_strips_and_tampering(task,total,cuts,parts):
    t=parse_area(task);proof=solve_area(t)
    assert proof["area"]==total and proof["crossings"]==cuts and [p["area"] for p in proof["parts"]]==parts
    assert verify_area_result(t,proof)==proof
    for bad in ({**proof,"area":"0"},{**proof,"crossings":["-1/3","1/3"]},
                {**proof,"parts":proof["parts"][1:]},{**proof,"schema_version":True},
                {**proof,"task":{**proof["task"],"bounds":["0","12"]}},{**proof,"private":True}):
        with pytest.raises(AreaError):verify_area_result(t,bad)
    for k,v in (("area","-1"),("from","-12"),("to","12"),("upper","private-sentinel")):
        bad=deepcopy(proof);bad["parts"][0][k]=v
        with pytest.raises(AreaError):verify_area_result(t,bad)


@pytest.mark.parametrize("task",[
    {**EASY,"bounds":["4","0"]},{**EASY,"bounds":["2","2"]},{**EASY,"bounds":["-13","3"]},
    {**EASY,"bounds":["0/0","4"]},{**EASY,"first":["0","1","0"]},{**EASY,"first":["0"]},
    {**EASY,"first":["0","1/2"]},{**STANDARD,"bounds":["1","2"]},
    {**CHALLENGE,"first":["-2","0","1"]},{**CHALLENGE,"first":["0","0","1"]},
    {**CHALLENGE,"bounds":["-1","2"]},{**CHALLENGE,"upper":"g"},
])
def test_unsupported_inputs_do_not_pass(task):
    with pytest.raises(AreaError):parse_area(task)


@pytest.mark.parametrize("tier",TIERS)
@pytest.mark.parametrize("source",[False,True])
def test_240_exact_area_receipts_equal_independent_sympy_oracle(tier,source):
    x=Symbol("x",real=True); observed=set()
    for seed in (0,1,137,20261228):
        used=set()
        for i in range(10):
            for j in range(8):
                item=corpus_candidate(load_sections()[SOURCE],tier,seed,i,0,j) if source else candidate("polynomial-area",tier,seed,i,0,j)
                sig=fingerprint(item)
                if sig not in used:break
            else:pytest.fail("Original question exhausted")
            assert eligible(item,"polynomial-area",tier) and not eligible(item,"integral",tier)
            used.add(sig)
            t=item.area
            p=lambda a:sum(Rational(c)*x**i for i,c in enumerate(a))
            d=p(t.first)-p(t.second);lo,hi=map(Rational,t.bounds)
            cuts=sorted(root for root in solve(d,x) if root.is_real and lo<root<hi)
            points=[lo,*cuts,hi]
            values=[integrate(d,(x,l,r)) for l,r in zip(points,points[1:])]
            got=verify_area_result(t,solve_area(t))
            assert got["crossings"]==list(map(str,cuts))
            assert got["area"]==str(sum(map(abs,values)))
            assert [i["upper"] for i in got["parts"]]==["f" if v>0 else "g" for v in values]
            observed.update(i["upper"] for i in got["parts"])
    assert observed=={"f","g"}


def test_swap_and_shared_translation_do_not_fill_unique_slots():
    def item(raw):return Candidate("polynomial_area",(),mode="area",area=parse_area(raw))
    swapped={**STANDARD,"first":STANDARD["second"],"second":STANDARD["first"]}
    translated={**STANDARD,"first":["5","1"],"second":["6"]}
    assert fingerprint(item(STANDARD))==fingerprint(item(swapped))==fingerprint(item(translated))
    for s in range(70):
        for i in (0,1,2,8,9):
            t=candidate("polynomial-area","Challenge",s,i,0,0).area
            assert F(verify_area_result(t,solve_area(t))["area"])>0


@pytest.mark.parametrize("tier,edit,total",[("Easy",EASY,"8"),("Standard",STANDARD,"1"),("Challenge",CHALLENGE,"4")])
def test_owner_scope_edit_reverify_cancel(client,classroom,monkeypatch,tier,edit,total):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    request=start(families=["polynomial-area"],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for user,code in ((writer,403),(viewer,403),(outsider,404)):
        assert call(client,room,user,"practice",request).status_code==code
    response=call(client,room,owner,"practice",request)
    assert response.status_code==200 and response.headers["cache-control"]=="private, no-store"
    job=wait(client,room,owner,response.json())
    assert job["status"]=="ready" and job["verified_count"]==5 and job["source_section_id"]==SOURCE
    assert call(client,room,owner,"practice",action(job,"status",tab_scope=SCOPE_B)).status_code==404
    for item in job["items"]:assert verify_area_result(parse_area(item["problem"]["area"]),item["keys"][0]["area_checked"])
    first=job["items"][0];args=dict(item_id=first["item_id"],revision=first["revision"])
    for bad in ({**edit,"bounds":["0","0"]},{**edit,"area":"1"},{**edit,"first":["<x>"]}):
        assert call(client,room,owner,"practice",action(job,"edit",**args,area=bad)).status_code==422
    authored=action(job,"edit",**args,area=edit)
    response=call(client,room,owner,"practice",authored)
    assert response.status_code==200 and not response.json()["items"][0]["keys"]
    checked=wait(client,room,owner,response.json())
    assert checked["status"]=="ready" and checked["items"][0]["keys"][0]["area_checked"]["area"]==total
    assert call(client,room,owner,"practice",authored).json()["items"][0]==checked["items"][0]
    assert call(client,room,owner,"practice",action(checked,"cancel")).json()["status"]=="cancelled"


def test_forged_worker_signed_cancellation_never_releases_key(monkeypatch):
    from app.assistance.access import AccessIdentity
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    request=start(families=["polynomial-area"],tier="Challenge")
    scope=PrivateScope.from_access(AccessIdentity("owner","room",1),request["tab_scope"])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert payload["action"]=="check_area" and set(payload)=={"action","area"}
                proof=solve_area(parse_area(payload["area"]))
                proof["area"]="0"
                asyncio.create_task(complete({"status":"checked","checked":proof}))
        async def auth():return True
        store=PracticeStore()
        job=store.start(scope,parse(json.dumps(request).encode()),Forged(),auth)
        await next(iter(store.tasks))
        result=store.act(scope,parse(json.dumps(action(job,"status")).encode()),Forged(),auth)
        assert result["status"]=="partial" and result["verified_count"]==0 and all(not item["keys"] for item in result["items"])
        await store.close()
    asyncio.run(run())
