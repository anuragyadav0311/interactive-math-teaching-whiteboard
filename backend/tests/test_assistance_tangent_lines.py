"""Exact points, tangent lines and normal lines through the private worker."""
import asyncio
import json
from copy import deepcopy
from fractions import Fraction as F

import pytest
from sympy import Rational, Symbol, diff

from app.assistance.practice import FAMILIES, TIERS, candidate, eligible, fingerprint
from app.assistance.practice_corpus import corpus_candidate, load_sections
from app.assistance.tangent_lines import TangentError, parse_tangent, solve_tangent, verify_tangent_result
from test_assistance_s1 import classroom, call, SCOPE_B
from test_assistance_s3 import _enable_s3
from test_assistance_s11 import action, start, wait

SOURCE = "whitehead-1911-tangent-lines"
TOPIC = "tangents-and-normals"
SLOPE = dict(kind="slope", at="2", coefficients=["1", "2", "3"])
TANGENT = dict(kind="tangent", at="1/2", coefficients=["1", "-2", "0", "3"])
VERTICAL = dict(kind="normal", at="1/2", coefficients=["1", "-2", "2"])
SLOPED = dict(kind="normal", at="3/2", coefficients=["2", "0", "1"])


@pytest.mark.parametrize("raw,expected", [
    (SLOPE, ("17", "14", None, None)),
    (TANGENT, ("3/8", "1/4", "1/4", None)),
    (VERTICAL, ("1/2", "0", "1/2", {"kind":"vertical","x":"1/2"})),
    (SLOPED, ("17/4","3","-1/4",{"kind":"sloped","slope":"-1/3","intercept":"19/4"})),
])
def test_exact_fractions_and_certificate_tampering(raw,expected):
    task=parse_tangent(raw); proof=solve_tangent(task)
    assert tuple(proof[k] for k in ("y","slope","tangent_intercept","normal"))==expected
    assert verify_tangent_result(task,proof)==proof
    for bad in ({**proof,"y":"17/7"},{**proof,"slope":"1001"},{**proof,"tangent_intercept":"777"},
                {**proof,"normal":{"kind":"vertical","x":"191"}},
                {**proof,"task":{**proof["task"],"at":"8"}},{**proof,"extra":[]},
                {**proof,"schema_version":True}):
        with pytest.raises(TangentError):
            verify_tangent_result(task,bad)
    if raw==SLOPED:
        for field,badval in (("slope","1/3"),("intercept","20/4"),("slope","-2/6")):
            bad=deepcopy(proof);bad["normal"][field]=badval
            with pytest.raises(TangentError):
                verify_tangent_result(task,bad)


@pytest.mark.parametrize("raw", [
    {**SLOPE,"at":"12/0"},{**SLOPE,"at":"13"},{**SLOPE,"at":"NaN"},{**SLOPE,"at":True},
    {**SLOPE,"kind":[]},{**SLOPE,"at":"x+2"},{**SLOPE,"coefficients":["1","2","0"]},
    {**SLOPE,"coefficients":["0","1"]},{**SLOPE,"coefficients":["0","1","1","1","1"]},{**SLOPE,"extra":1},
])
def test_invalid_never_enters_engine(raw):
    with pytest.raises(TangentError):
        parse_tangent(raw)


@pytest.mark.parametrize("mode",["original","reviewed"])
@pytest.mark.parametrize("tier",TIERS)
def test_independent_sympy_at_two_hundred_and_forty_original_and_source_points(mode,tier):
    x=Symbol("x",real=True); seen=set()
    for seed in (0,1,137,20261228):
        signatures=set()
        for i in range(10):
            it=candidate("tangent-lines",tier,seed,i,0,0) if mode=="original" else corpus_candidate(load_sections()[SOURCE],tier,seed,i,0,0)
            sig=fingerprint(it)
            assert eligible(it,"tangent-lines",tier) and sig not in signatures
            assert not eligible(it,"derivative",tier)
            signatures.add(sig)
            task=it.tangent; a=Rational(task.at)
            p=sum(Rational(c)*x**i for i,c in enumerate(task.coefficients))
            m=diff(p,x).subs(x,a);y=p.subs(x,a)
            proof=verify_tangent_result(task,solve_tangent(task))
            assert str(m)==proof["slope"] and str(y)==proof["y"]
            if task.kind!="slope":
                assert proof["tangent_intercept"]==str(y-m*a)
            if task.kind=="normal":
                seen.add(proof["normal"]["kind"])
                if m==0:
                    assert proof["normal"]=={"kind":"vertical","x":str(a)}
                else:
                    assert proof["normal"]=={"kind":"sloped","slope":str(-1/m),"intercept":str(y+a/m)}
    assert seen==({"sloped","vertical"} if tier=="Challenge" else set())


def test_many_seeds_keep_challenge_inputs_in_strict_bounds():
    for seed in range(72):
        for i in (0,1,2,8,9):
            it=candidate("tangent-lines","Challenge",seed,i,0,0)
            assert verify_tangent_result(it.tangent,solve_tangent(it.tangent))
            if i%3==0: assert F(solve_tangent(it.tangent)["slope"])==0


@pytest.mark.parametrize("tier,edit,exact",[("Easy",SLOPE,"14"),("Standard",TANGENT,"1/4"),("Challenge",VERTICAL,"0")])
def test_owner_only_request_edit_and_replay(client,classroom,monkeypatch,tier,edit,exact):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    request=start(families=["tangent-lines"],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for user,code in ((writer,403),(viewer,403),(outsider,404)):
        assert call(client,room,user,"practice",request).status_code==code
    for fields in ({"source_section_id":SOURCE},{"curriculum_topic_id":"calculus-series"},{"families":list(FAMILIES)}):
        assert call(client,room,owner,"practice",{**request,**fields}).status_code==422
    response=call(client,room,owner,"practice",request);assert response.status_code==200,response.text
    assert response.headers["cache-control"]=="private, no-store"
    job=wait(client,room,owner,response.json())
    assert job["status"]=="ready" and job["verified_count"]==5 and job["source_section_id"]==SOURCE
    assert call(client,room,owner,"practice",action(job,"status",tab_scope=SCOPE_B)).status_code==404
    for item in job["items"]:
        assert verify_tangent_result(parse_tangent(item["problem"]["tangent"]),item["keys"][0]["tangent_checked"])
    first=job["items"][0];args=dict(item_id=first["item_id"],revision=first["revision"])
    for bad in ({**edit,"at":"0/0"},{**edit,"normal":{"kind":"vertical","x":"5"}},{**edit,"expressions":["x"]}):
        assert call(client,room,owner,"practice",action(job,"edit",**args,tangent=bad)).status_code==422
    authored=action(job,"edit",**args,tangent=edit)
    response=call(client,room,owner,"practice",authored)
    assert response.status_code==200 and not response.json()["items"][0]["keys"]
    checked=wait(client,room,owner,response.json())
    assert checked["status"]=="ready" and checked["items"][0]["keys"][0]["tangent_checked"]["slope"]==exact
    assert call(client,room,owner,"practice",authored).json()["items"][0]==checked["items"][0]
    assert call(client,room,owner,"practice",action(checked,"cancel")).json()["status"]=="cancelled"


def test_forged_worker_perpendicular_claim_never_releases_key(monkeypatch):
    from app.assistance.access import AccessIdentity
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    request=start(families=["tangent-lines"],tier="Challenge")
    scope=PrivateScope.from_access(AccessIdentity("owner","room",1),request["tab_scope"])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert payload["action"]=="check_tangent" and set(payload)=={"action","tangent"}
                proof=solve_tangent(parse_tangent(payload["tangent"]))
                proof["normal"]={"kind":"vertical","x":"12"}
                asyncio.create_task(complete({"status":"checked","checked":proof}))
        async def auth():return True
        store=PracticeStore()
        job=store.start(scope,parse(json.dumps(request).encode()),Forged(),auth)
        await next(iter(store.tasks))
        result=store.act(scope,parse(json.dumps(action(job,"status")).encode()),Forged(),auth)
        assert result["status"]=="partial" and result["verified_count"]==0 and all(not item["keys"] for item in result["items"])
        await store.close()
    asyncio.run(run())
