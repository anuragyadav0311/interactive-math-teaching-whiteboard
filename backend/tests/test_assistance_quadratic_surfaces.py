"""Independent exact checks for bounded multivariable calculus practice."""
import asyncio
import json

import pytest
from sympy import Rational, symbols, diff

from app.assistance.practice import Candidate, TIERS, candidate, eligible, fingerprint
from app.assistance.practice_corpus import corpus_candidate, load_sections
from app.assistance.quadratic_surfaces import SurfaceError, parse_surface, solve_surface, verify_surface_result
from test_assistance_s1 import classroom, call, SCOPE_B
from test_assistance_s3 import _enable_s3
from test_assistance_s11 import action, start, wait

SOURCE="love-1911-surface-partials"
TOPIC="quadratic-surface-calculus"
EASY=dict(kind="partial_x",coefficients=["1","2","3","4","5","6"],at=["1","2"])
STANDARD={**EASY,"kind":"gradient","at":["1/2","2"]}
HORIZONTAL=dict(kind="plane",coefficients=["2","-1","0","1","0","1"],at=["1/2","0"])
PLANE={**STANDARD,"kind":"plane"}


@pytest.mark.parametrize("raw,metrics",[
    (EASY,("20",None,None,None)),(STANDARD,("16","59/2",None,None)),
    (HORIZONTAL,("0","0","7/4","7/4")),(PLANE,("16","59/2","38","-29")),
])
def test_partial_gradient_plane_and_forged_receipt(raw,metrics):
    task=parse_surface(raw);proof=solve_surface(task)
    assert tuple(proof[k] for k in ("dx","dy","z","plane_constant"))==metrics
    assert verify_surface_result(task,proof)==proof
    for bad in ({**proof,"dx":"999/17"},{**proof,"dy":"999/19"},{**proof,"z":"999/23"},
                {**proof,"plane_constant":"999/29"},{**proof,"task":{**proof["task"],"at":["3","4"]}},
                {**proof,"schema_version":True},{**proof,"raw_expression":"x"}):
        with pytest.raises(SurfaceError):verify_surface_result(task,bad)


@pytest.mark.parametrize("raw",[
    {**EASY,"coefficients":["1","2","3","0","0","0"]},{**EASY,"coefficients":["1","2","3","1","0","1"]},
    {**EASY,"coefficients":["1","2","3","4","5"]},{**EASY,"coefficients":["1","2","3","4","5","6","7"]},
    {**EASY,"at":["1/2","2"]},{**EASY,"at":["1","2","3"]},{**EASY,"at":["9","2"]},
    {**STANDARD,"at":["1","2"]},{**PLANE,"at":["1/0","2"]},{**PLANE,"line":"0"},
])
def test_invalid_inputs_are_not_acknowledged(raw):
    with pytest.raises(SurfaceError):parse_surface(raw)


@pytest.mark.parametrize("tier",TIERS)
@pytest.mark.parametrize("source",[False,True])
def test_240_original_tasks_independently_verified_with_sympy(tier,source):
    x,y=symbols("x y",real=True);known=set()
    for seed in (0,1,137,20261228):
        used=set()
        for i in range(10):
            for j in range(8):
                it=corpus_candidate(load_sections()[SOURCE],tier,seed,i,0,j) if source else candidate("quadratic-surfaces",tier,seed,i,0,j)
                sig=fingerprint(it)
                if sig not in used:break
            else:pytest.fail("Duplicate surface variant")
            used.add(sig)
            assert eligible(it,"quadratic-surfaces",tier) and not eligible(it,"derivative",tier)
            task=it.surface;at={x:Rational(task.at[0]),y:Rational(task.at[1])}
            p=sum(Rational(c)*m for c,m in zip(task.coefficients,(1,x,y,x*x,x*y,y*y),strict=True))
            dx,dy,z=diff(p,x).subs(at),diff(p,y).subs(at),p.subs(at)
            got=verify_surface_result(task,solve_surface(task))
            assert got["dx"]==str(dx)
            if tier!="Easy":assert got["dy"]==str(dy)
            if tier=="Challenge":
                assert got["z"]==str(z) and got["plane_constant"]==str(z-dx*at[x]-dy*at[y])
                known.add(dx==dy==0)
    if tier=="Challenge":assert known=={True,False}


def test_irrelevant_fixed_terms_do_not_count_as_new_partial_problem():
    def it(t):return Candidate("quadratic_surface",(),mode="surface",surface=parse_surface(t))
    other={**EASY,"coefficients":["14","2","15","4","5","16"]}
    assert fingerprint(it(EASY))==fingerprint(it(other))
    for seed in range(72):
        task=candidate("quadratic-surfaces","Challenge",seed,0,0,0).surface
        proof=verify_surface_result(task,solve_surface(task))
        assert proof["dx"]==proof["dy"]=="0" and proof["z"]==proof["plane_constant"]


@pytest.mark.parametrize("tier,edit,dx",[("Easy",EASY,"20"),("Standard",STANDARD,"16"),("Challenge",HORIZONTAL,"0")])
def test_actual_owner_edit_and_worksheet_receipt(client,classroom,monkeypatch,tier,edit,dx):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    request=start(families=["quadratic-surfaces"],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for actor,code in ((writer,403),(viewer,403),(outsider,404)):
        assert call(client,room,actor,"practice",request).status_code==code
    response=call(client,room,owner,"practice",request);assert response.status_code==200,response.text
    assert response.headers["cache-control"]=="private, no-store"
    job=wait(client,room,owner,response.json())
    assert job["status"]=="ready" and job["verified_count"]==5 and job["source_section_id"]==SOURCE
    assert call(client,room,owner,"practice",action(job,"status",tab_scope=SCOPE_B)).status_code==404
    for item in job["items"]:
        assert verify_surface_result(parse_surface(item["problem"]["surface"]),item["keys"][0]["surface_checked"])
    first=job["items"][0];args=dict(item_id=first["item_id"],revision=first["revision"])
    assert call(client,room,owner,"practice",action(job,"edit",**args,surface={**edit,"dx":"1"})).status_code==422
    request=action(job,"edit",**args,surface=edit)
    response=call(client,room,owner,"practice",request)
    assert response.status_code==200 and not response.json()["items"][0]["keys"]
    after=wait(client,room,owner,response.json())
    assert after["status"]=="ready" and after["items"][0]["keys"][0]["surface_checked"]["dx"]==dx
    assert call(client,room,owner,"practice",request).json()["items"][0]==after["items"][0]
    assert call(client,room,owner,"practice",action(after,"cancel")).json()["status"]=="cancelled"


def test_forged_worker_cannot_slope_horizontal_plane(monkeypatch):
    from app.assistance.access import AccessIdentity
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    request=start(families=["quadratic-surfaces"],tier="Challenge")
    scope=PrivateScope.from_access(AccessIdentity("owner","room",1),request["tab_scope"])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert payload["action"]=="check_surface" and set(payload)=={"action","surface"}
                proof=solve_surface(parse_surface(payload["surface"]))
                proof["plane_constant"]="65537"
                asyncio.create_task(complete({"status":"checked","checked":proof}))
        async def auth():return True
        store=PracticeStore()
        job=store.start(scope,parse(json.dumps(request).encode()),Forged(),auth)
        await next(iter(store.tasks))
        result=store.act(scope,parse(json.dumps(action(job,"status")).encode()),Forged(),auth)
        assert result["status"]=="partial" and result["verified_count"]==0 and all(not i["keys"] for i in result["items"])
        await store.close()
    asyncio.run(run())
