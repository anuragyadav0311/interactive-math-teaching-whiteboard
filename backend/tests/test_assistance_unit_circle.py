"""Unit-circle provider-free exact radicals and all solutions in one turn."""
import asyncio
import json

import pytest
from sympy import cos, pi, sin, sqrt, sympify, tan, zoo

from app.assistance.practice import Candidate, TIERS, candidate, eligible, fingerprint
from app.assistance.practice_corpus import corpus_candidate, load_sections
from app.assistance.unit_circle import ACUTE, FUNCTIONS, SPECIAL, UnitCircleError, parse_unit_circle, solve_unit_circle, targets, verify_unit_circle_result
from test_assistance_s1 import classroom, call, SCOPE_B
from test_assistance_s3 import _enable_s3
from test_assistance_s11 import action, start, wait

SOURCE="blackburn-1871-exact-unit-circle"
TOPIC="exact-unit-circle"
EASY=dict(kind="first_quadrant",function="cos",angle_degrees=30)
STD=dict(kind="signed_angle",function="tan",angle_degrees=-270)
CHALLENGE=dict(kind="one_turn",function="sin",target="1/2")


@pytest.mark.parametrize("raw,expected,angles",[
    (EASY,"sqrt(3)/2",[]),(STD,"undefined",[]),(CHALLENGE,None,[30,150]),
    (dict(kind="signed_angle",function="cos",angle_degrees=-750),"sqrt(3)/2",[]),
    (dict(kind="signed_angle",function="tan",angle_degrees=-30),"-sqrt(3)/3",[]),
    (dict(kind="one_turn",function="tan",target="-1"),None,[135,315]),
    (dict(kind="one_turn",function="cos",target="1"),None,[0]),
    (dict(kind="one_turn",function="sin",target="-1"),None,[270]),
])
def test_exact_value_and_rejection_of_forged_values(raw,expected,angles):
    t=parse_unit_circle(raw)
    p=solve_unit_circle(t)
    assert p["value"]==expected and p["angles_degrees"]==angles
    assert verify_unit_circle_result(t,p)==p
    for bad in ({**p,"value":"23/7"},{**p,"angles_degrees":[True]},{**p,"angles_degrees":[1,361]},
                {**p,"task":{**p["task"],"untrusted":"x"}},{**p,"schema_version":True}):
        with pytest.raises(UnitCircleError):verify_unit_circle_result(t,bad)


@pytest.mark.parametrize("bad",[
    {**EASY,"angle_degrees":15},{**EASY,"angle_degrees":720},{**EASY,"angle_degrees":True},
    {**STD,"angle_degrees":1500},{**STD,"angle_degrees":30},{**STD,"function":"inv"},
    {**CHALLENGE,"target":"1/3"},{**CHALLENGE,"target":"1/0"},{**CHALLENGE,"target":"undefined"},
    {**CHALLENGE,"function":"tan","target":"sqrt(2)/2"},{**CHALLENGE,"angle_degrees":30},
])
def test_fail_closed_invalid_angle_or_target(bad):
    with pytest.raises(UnitCircleError):parse_unit_circle(bad)


def test_entire_supported_angle_set_and_all_roots_against_sympy():
    functions={"sin":sin,"cos":cos,"tan":tan}
    for fn in FUNCTIONS:
        for a in SPECIAL:
            for turn in (-2,-1,0,1,2):
                angle=a+360*turn
                t=parse_unit_circle(dict(kind="first_quadrant" if angle in ACUTE else "signed_angle",function=fn,angle_degrees=angle))
                p=verify_unit_circle_result(t,solve_unit_circle(t))
                ref=functions[fn](pi*angle/180)
                assert p["value"]=="undefined" if ref==zoo else sympify(p["value"],locals={"sqrt":sqrt})==ref
        for target in targets(fn):
            t=parse_unit_circle(dict(kind="one_turn",function=fn,target=target))
            p=verify_unit_circle_result(t,solve_unit_circle(t))
            exact=sympify(target,locals={"sqrt":sqrt})
            assert p["angles_degrees"]==[a for a in SPECIAL if functions[fn](pi*a/180)==exact]


@pytest.mark.parametrize("tier",TIERS)
@pytest.mark.parametrize("source",[False,True])
def test_original_seeded_ten_slot_curriculum_no_turn_duplicate(tier,source):
    for seed in (0,1,137,20261228):
        signatures=set()
        for i in range(10):
            it=corpus_candidate(load_sections()[SOURCE],tier,seed,i,0,0) if source else candidate("unit-circle",tier,seed,i,0,0)
            sig=fingerprint(it)
            assert sig not in signatures and eligible(it,"unit-circle",tier)
            assert not eligible(it,"derivative",tier)
            signatures.add(sig)
            assert verify_unit_circle_result(it.unit_circle,solve_unit_circle(it.unit_circle))
    a=Candidate("unit_circle",(),mode="unit_circle",unit_circle=parse_unit_circle(STD))
    b=Candidate("unit_circle",(),mode="unit_circle",unit_circle=parse_unit_circle({**STD,"angle_degrees":450}))
    assert fingerprint(a)==fingerprint(b)


@pytest.mark.parametrize("tier",TIERS)
def test_actual_owner_edit_and_no_answers_for_other_roles(client,classroom,monkeypatch,tier):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    initial=start(families=["unit-circle"],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for actor,code in ((writer,403),(viewer,403),(outsider,404)):
        assert call(client,room,actor,"practice",initial).status_code==code
    response=call(client,room,owner,"practice",initial);assert response.status_code==200,response.text
    assert response.headers["cache-control"]=="private, no-store"
    job=wait(client,room,owner,response.json())
    assert job["status"]=="ready" and job["verified_count"]==5 and job["source_section_id"]==SOURCE
    assert call(client,room,owner,"practice",action(job,"status",tab_scope=SCOPE_B)).status_code==404
    used=[]
    for item in job["items"]:
        t=parse_unit_circle(item["problem"]["unit_circle"])
        used.append(t);assert verify_unit_circle_result(t,item["keys"][0]["unit_circle_checked"])
    if tier=="Easy":
        task=next({**EASY,"function":f,"angle_degrees":a} for a in ACUTE for f in FUNCTIONS if parse_unit_circle({**EASY,"function":f,"angle_degrees":a}) not in used)
    elif tier=="Standard":
        task=STD
    else:
        task=next({**CHALLENGE,"target":v} for v in targets("sin") if parse_unit_circle({**CHALLENGE,"target":v}) not in used)
    first=job["items"][0];args=dict(item_id=first["item_id"],revision=first["revision"])
    assert call(client,room,owner,"practice",action(job,"edit",**args,unit_circle={**task,"value":"10"})).status_code==422
    request=action(job,"edit",**args,unit_circle=task)
    response=call(client,room,owner,"practice",request)
    assert response.status_code==200 and not response.json()["items"][0]["keys"]
    after=wait(client,room,owner,response.json())
    assert after["status"]=="ready" and after["items"][0]["keys"][0]["unit_circle_checked"]==solve_unit_circle(parse_unit_circle(task))
    assert call(client,room,owner,"practice",request).json()["items"][0]==after["items"][0]
    assert call(client,room,owner,"practice",action(after,"cancel")).json()["status"]=="cancelled"


def test_forged_worker_cannot_claim_missing_or_extra_angle(monkeypatch):
    from app.assistance.access import AccessIdentity
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    request=start(families=["unit-circle"],tier="Challenge")
    scope=PrivateScope.from_access(AccessIdentity("owner","room",1),request["tab_scope"])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert payload["action"]=="check_unit_circle" and set(payload)=={"action","unit_circle"}
                proof=solve_unit_circle(parse_unit_circle(payload["unit_circle"]))
                proof["angles_degrees"].append(360)
                asyncio.create_task(complete({"status":"checked","checked":proof}))
        async def auth():return True
        store=PracticeStore()
        job=store.start(scope,parse(json.dumps(request).encode()),Forged(),auth)
        await next(iter(store.tasks))
        result=store.act(scope,parse(json.dumps(action(job,"status")).encode()),Forged(),auth)
        assert result["status"]=="partial" and result["verified_count"]==0 and all(not i["keys"] for i in result["items"])
        await store.close()
    asyncio.run(run())
