"""Independent analytical acceptance of the bounded checked families."""
from __future__ import annotations

import pytest
from app.assistance.exact import ExactInputError, prepare_exact
from app.assistance.checker import check


def run(text, operation="solve", variables=("x",), domain=None, evaluation_point=None, units=()):
    problem=prepare_exact(text,operation=operation,variables=variables,
                          domain={"kind":"reals"} if domain is None else domain,
                          evaluation_point=evaluation_point)
    return check(problem,units=list(units))


@pytest.mark.parametrize("text,kind,roots", [
    ("x²−5x+6=0","finite",[("2",1),("3",1)]),
    ("(x-3)^2=0","finite",[("3",2)]),
    ("x²+1=0","empty",[]),
    ("0x=0","all_allowed_reals",[]),
    ("0x=3","empty",[]),
    ("0*x^2+3*x-6=0","finite",[("2",1)]),
    ("x^2=2","finite",[("-sqrt(2)",1),("sqrt(2)",1)]),
    ("(x^2-1)/(x-1)=2","empty",[]),
    ("(x^2-1)/(x-1)=x+1","all_allowed_reals",[]),
])
def test_real_set_completeness_and_multiplicity(text,kind,roots):
    out=run(text)
    assert out["status"]=="checked",out
    claim=out["claims"][0]
    assert claim["set_kind"]==kind
    assert [(r["value"],r["multiplicity"]) for r in claim["roots"]]==roots
    assert "completeness" in [c["check_type"] for c in out["checks"][0]]
    if roots:
        assert "substitution" in [c["check_type"] for c in out["checks"][0]]
    if "/" in text:
        assert "x != 1" in claim["exclusions"]


def interval(lower,upper,lc=True,uc=True):
    return {"kind":"interval","variable":"x","lower":lower,"upper":upper,
            "lower_closed":lc,"upper_closed":uc}


def test_explicit_open_domain_filters_exact_roots():
    out=run("x²-5x+6=0",domain=interval("2","3",False,True))
    assert out["claims"][0]["roots"]==[{"value":"3","multiplicity":1}]
    assert run("x^2=2",domain=interval("1.4142135623730950488","2"))["claims"][0]["roots"][0]["value"]=="sqrt(2)"


@pytest.mark.parametrize("text",["sqrt(x-1)=x-3","x^3=2","1/x=2","x+a=0"])
def test_outside_solve_family_abstains(text):
    try:out=run(text)
    except ExactInputError:return
    assert out["status"] in ("unsupported","unresolved") and not out.get("claims")


def test_exact_simplification_keeps_original_domain_and_undefined_evaluation():
    out=run("(x^2-1)/(x-1)","simplify")
    assert out["claims"][0]["relation"].endswith("x + 1")
    assert "x != 1" in out["claims"][0]["exclusions"]
    point={"variable":"x","value":"1"}
    out=run("1/(x-1)","evaluate",evaluation_point=point)
    assert out["status"]=="unresolved" and out["reason"]=="undefined"
    out=run("x^3-2*x+1","evaluate",evaluation_point={"variable":"x","value":"2"})
    assert out["claims"][0]["value"]=="5"
    assert run("0.10000000000000000001+0.2","evaluate",variables=())["claims"][0]["value"]=="30000000000000000001/100000000000000000000"


@pytest.mark.parametrize("source,answer",[
    ("x^3-3*x","3*x^2 - 3"),
    ("sin(2*x)","2*cos(2*x)"),
    ("exp(x^2)","2*x*exp(x^2)"),
    ("ln(1+x^2)","2*x/(x^2 + 1)"),
])
def test_derivative_rule_identity(source,answer):
    out=run(source,"differentiate")
    assert out["status"]=="checked",out
    assert out["claims"][0]["relation"].endswith(answer)


def test_derivative_boundaries_angles_and_cusps():
    out=run("sqrt(x)","differentiate")
    assert out["status"]=="checked"
    assert "x > 0" in out["claims"][0]["conditions"]
    assert run("abs(x)","differentiate")["status"] in ("unsupported","unresolved")
    assert run("sin(x)","differentiate",units=[{"variable":"x","unit":"degrees"}])["status"]=="clarification_needed"
    assert run("ln(x)+ln(-x)","differentiate")["status"]=="unresolved"


@pytest.mark.parametrize("source,classification",[
    ("x^3-3*x",[("-1","2","maximum"),("1","-2","minimum")]),
    ("x^3",[("0","0","stationary_inflection")]),
    ("x^2",[("0","0","minimum")]),
    ("-x^2",[("0","0","maximum")]),
    ("3*x+2",[]),
])
def test_classification_from_exact_sign_changes(source,classification):
    out=run(source,"critical_points")
    assert out["status"]=="checked",out
    assert [(c["x"],c["y"],c["classification"]) for c in out["claims"] if c["kind"]=="critical_point"]==classification


def test_bounded_endpoints_separate_and_constant_no_fabricated_points():
    out=run("x^2","critical_points",domain=interval("1","3"))
    assert out["claims"][0]["set_kind"]=="empty"
    pts=[c for c in out["claims"] if c["kind"]=="critical_point"]
    assert [(c["x"],c["y"],c["classification"],c["bounded_extremum"]) for c in pts]==[
        ("1","1","endpoint","minimum"),("3","9","endpoint","maximum")]
    const=run("5","critical_points")
    assert const["claims"][0]["set_kind"]=="all_allowed_reals"
    assert len(const["claims"])==1
    assert run("x^4","critical_points")["status"] in ("unsupported","unresolved")


@pytest.mark.parametrize("text,answer",[
    ("3*x-7=5","4"),
    ("0.10000000000000001*x=0.1","10000000000000000/10000000000000001"),
    ("2*x^2-7*x+3=0","1/2"),
])
def test_s0_remaining_exact_solve_cases(text,answer):
    out=run(text)
    assert out["status"]=="checked"
    assert answer in [r["value"] for r in out["claims"][0]["roots"]]


def test_s0_remaining_rational_domain_and_word_problem_confirmed_algebra():
    assert run("1/3+1/6","evaluate",variables=())["claims"][0]["value"]=="1/2"
    assert run("0.10000000000000001+0.2","evaluate",variables=())["claims"][0]["value"]=="30000000000000001/100000000000000000"
    assert "x != 0" in run("x/x","simplify")["claims"][0]["exclusions"]
    assert "x != 0" in run("x^0","simplify")["claims"][0]["exclusions"]
    assert run("-2^2","evaluate",variables=())["claims"][0]["value"]=="-4"
    assert run("2^3^2","evaluate",variables=())["claims"][0]["value"]=="512"
    assert run("(x+1)^2","simplify")["claims"][0]["relation"].endswith("x^2 + 2*x + 1")
    assert run("sqrt(x^2)","simplify")["status"]=="unsupported"
    with pytest.raises(ExactInputError,match="UNDEFINED_POWER"):
        run("0^0","evaluate",variables=())
    with pytest.raises(ExactInputError,match="VARIABLES_REQUIRED"):
        run("x+a=4")
    assert run("x^2-5*x+8=0")["claims"][0]["set_kind"]=="empty"
    assert run("x^2-1=0",domain=interval("0","2",False,False))["claims"][0]["roots"]==[{"value":"1","multiplicity":1}]
    # Explicit algebra is confirmed by the typed host; no claim that natural
    # language interpretation or units/dimensions were inferred by S3.
    nonnegative={"kind":"halfline","variable":"p","side":"lower","bound":"0","closed":True}
    result=run("3*p=90",variables=("p",),domain=nonnegative,units=[{"variable":"p","unit":"INR/notebook"}])
    assert result["claims"][0]["roots"]==[{"value":"30","multiplicity":1}]
    assert run("2*p=-10",variables=("p",),domain=nonnegative)["claims"][0]["set_kind"]=="empty"
    area=run("w*(6-w)","critical_points",variables=("w",),
             domain={**interval("0","6",False,False),"variable":"w"})
    interior=[p for p in area["claims"] if p["kind"]=="critical_point" and p["classification"]!="endpoint"]
    assert [(p["x"],p["y"],p["bounded_extremum"]) for p in interior]==[("3","9","maximum")]
    assert all(p["bounded_extremum"]=="excluded" for p in area["claims"] if p["kind"]=="critical_point" and p["classification"]=="endpoint")


def test_irrational_critical_coordinates_and_global_endpoint_comparison():
    out=run("x^3-2*x","critical_points")
    points=[p for p in out["claims"] if p["kind"]=="critical_point"]
    assert [(p["x"],p["y"],p["classification"]) for p in points]==[
        ("-sqrt(6)/3","4*sqrt(6)/9","maximum"),("sqrt(6)/3","-4*sqrt(6)/9","minimum")]
    assert run("x^3+x","critical_points")["claims"][0]["set_kind"]=="empty"
    half={"kind":"halfline","variable":"x","side":"lower","bound":"0","closed":True}
    derivative=run("sqrt(x)","differentiate",domain=half)
    assert derivative["status"]=="checked" and "x > 0" in derivative["claims"][0]["conditions"]


def test_independent_checks_detect_corrupted_engine_candidates(monkeypatch):
    import sympy as sp
    original=sp.solveset
    monkeypatch.setattr(sp,"solveset",lambda *a,**kw:sp.FiniteSet(sp.Integer(2)))
    assert run("x²-5x+6=0")["status"]=="conflicting_checks"
    monkeypatch.setattr(sp,"solveset",original)
    roots=sp.roots
    monkeypatch.setattr(sp,"roots",lambda *a,**kw:{sp.Integer(3):1})
    assert run("(x-3)^2=0")["status"]=="conflicting_checks"
    monkeypatch.setattr(sp,"roots",roots)
    diff=sp.diff
    monkeypatch.setattr(sp,"diff",lambda *a,**kw:sp.Integer(0))
    assert run("x^3-3*x","differentiate")["status"]=="conflicting_checks"
    monkeypatch.setattr(sp,"diff",diff)
    cancel=sp.cancel
    monkeypatch.setattr(sp,"cancel",lambda *a,**kw:sp.Integer(0))
    assert run("(x^2-1)/(x-1)","simplify")["status"]=="conflicting_checks"
    monkeypatch.setattr(sp,"cancel",cancel)


def test_isolated_s3_checked_worker_and_fallback():
    import asyncio,json
    from app.assistance.executor import run_subprocess
    from app.assistance.isolation import worker_command
    async def exercise():
        async def job(source):
            body=json.dumps(dict(text=source,operation="solve",variables=["x"],domain={"kind":"reals"},
                plot_cap=512,plot_literal=10**12,action="check",units=[],evaluation_point=None)).encode()
            return await run_subprocess(worker_command(),body,deadline=asyncio.get_running_loop().time()+4,active=lambda:True)
        result=await job("x^2-5*x+6=0")
        assert result["status"]=="checked",result
        assert result["checked"]["claims"][0]["roots"]==[{"value":"2","multiplicity":1},{"value":"3","multiplicity":1}]
        assert (await job("sqrt(x-1)=x-3"))["status"]=="unsupported"
        assert (await job("0x=3"))["checked"]["claims"][0]["set_kind"]=="empty"
    asyncio.run(exercise())


def _api_ready(client,room,owner,data,kind="interpret"):
    import time
    from test_assistance_s1 import call
    result=call(client,room,owner,kind,data)
    assert result.status_code==200,result.text
    snap=result.json()
    lookup={k:snap[k] for k in ("schema_version","request_id","job_id","input_revision")} | {"kind":"status","tab_scope":data["tab_scope"]}
    deadline=time.monotonic()+5
    while time.monotonic()<deadline:
        result=call(client,room,owner,"status",lookup)
        assert result.status_code==200,result.text
        assert result.headers["cache-control"]=="private, no-store"
        if result.json()["outcome"]["status"]!="pending":return result.json(),lookup
        time.sleep(.04)
    pytest.fail("Actual S3 worker did not finish")


def _api_verify(data,ready):
    from uuid import uuid4
    return {**data,"kind":"verify","request_id":uuid4().hex,
            "target":{k:ready[k] for k in ("request_id","job_id","input_revision")},
            "confirmed_reading":ready["outcome"]["reading"]}


def _enable_s3(monkeypatch):
    monkeypatch.setenv("ASSISTANCE_CORE","1")
    monkeypatch.setenv("ASSISTANCE_EXACT","1")
    monkeypatch.setenv("ASSISTANCE_CHECKED","1")


def test_private_api_confirmed_typed_reading_required_and_peer_denied(client,monkeypatch):
    from api_helpers import register_account,create_room
    from test_assistance_s1 import call,payload,admit
    from copy import deepcopy
    owner=register_account(client,name="Synthetic S3 host",email="s3-host@example.com")
    room=create_room(client,owner["access_token"])
    writer=register_account(client,name="Synthetic S3 writer",email="s3-writer@example.com")
    admit(client,room,owner,writer,write=True)
    _enable_s3(monkeypatch)
    data=payload(text="x^2-5*x+6=0")
    ready,lookup=_api_ready(client,room,owner,data)
    assert ready["outcome"]["status"]=="reading_ready",ready
    verify=_api_verify(data,ready)
    monkeypatch.delenv("ASSISTANCE_CHECKED")
    assert call(client,room,owner,"verify",verify).status_code==503
    _enable_s3(monkeypatch)
    assert call(client,room,writer,"verify",verify).status_code==403
    assert call(client,room,owner,"verify",{**verify,"tab_scope":"b"*64}).status_code==404
    changed=deepcopy(verify)
    changed["confirmed_reading"]["expressions"]=["x-1=0"]
    assert call(client,room,owner,"verify",changed).status_code==409
    changed={**verify,"source":{**verify["source"],"text":"x-1=0"}}
    assert call(client,room,owner,"verify",changed).status_code==409
    executor=client.app.state.symbolic_executor
    with monkeypatch.context() as blocked:
        blocked.setattr(executor,"available",lambda:False)
        assert call(client,room,owner,"verify",verify).status_code==429
        assert call(client,room,owner,"status",lookup).json()==ready
    checked,job=_api_ready(client,room,owner,verify,"verify")
    outcome=checked["outcome"]
    assert outcome["status"]=="exact_checked",outcome
    assert checked["provenance"]["engine_version"].startswith("inkplot-exact-checker")
    claim=outcome["claims"][0]
    assert claim["roots"]==[{"value":"2","multiplicity":1},{"value":"3","multiplicity":1}]
    assert all(r["claim_id"]==claim["claim_id"] for r in outcome["receipts"])
    assert {r["check_type"] for r in outcome["receipts"]}=={"completeness","substitution","domain"}
    assert outcome["steps"] and outcome["plot"] is None
    assert call(client,room,writer,"status",job).status_code==403
    assert call(client,room,owner,"status",lookup).json()["outcome"]=={"status":"stale"}
    assert call(client,room,owner,"verify",verify).json()==checked
    monkeypatch.delenv("ASSISTANCE_CHECKED")
    assert call(client,room,owner,"status",job).status_code==404


@pytest.mark.parametrize("text,operation,domain,point,units,status,reason",[
    ("1/(x-1)","evaluate",{"kind":"reals"},{"variable":"x","value":"1"},[],"unresolved","undefined"),
    ("sqrt(x-1)=x-3","solve",{"kind":"reals"},None,[],"unsupported","unsupported_family"),
    ("sin(x)","differentiate",{"kind":"reals"},None,[{"variable":"x","unit":"degrees"}],"clarification_needed",None),
    ("x^3","critical_points",interval("-1","1"),None,[],"exact_checked",None),
    ("3*p=90","solve",{"kind":"halfline","variable":"p","side":"lower","bound":"0","closed":True},None,
        [{"variable":"p","unit":"INR/notebook"}],"exact_checked",None),
])
def test_private_api_typed_statuses_and_units(client,monkeypatch,text,operation,domain,point,units,status,reason):
    from api_helpers import register_account,create_room
    from test_assistance_s1 import payload
    owner=register_account(client,name="Synthetic S3 host",email="s3-fixture@example.com")
    room=create_room(client,owner["access_token"])
    _enable_s3(monkeypatch)
    data=payload(text=text)
    data.update(operation=operation,domain=domain,evaluation_point=point,units=units,variables=["p" if "p" in text else "x"])
    ready,_=_api_ready(client,room,owner,data)
    assert ready["outcome"]["status"]=="reading_ready",ready
    checked,_=_api_ready(client,room,owner,_api_verify(data,ready),"verify")
    out=checked["outcome"]
    assert out["status"]==status,out
    if reason:assert out["reason"]==reason
    if status!="exact_checked":
        assert "claims" not in out and "steps" not in out
    else:
        assert all(c["units"]==units for c in out["claims"])
        if operation=="critical_points":
            pts=[(c["x"],c["classification"]) for c in out["claims"] if c["kind"]=="critical_point"]
            assert pts==[("0","stationary_inflection"),("-1","endpoint"),("1","endpoint")]
        if units:assert out["claims"][0]["roots"]==[{"value":"30","multiplicity":1}]


def _worksheet():
    import json
    from pathlib import Path
    doc=json.loads((Path(__file__).resolve().parents[2]/"docs/ai-design/s3-instructor-review-v1.json").read_text())
    assert doc["schema"]=="inkplot-s3-instructor-review/1"
    assert {c["id"] for c in doc["cases"]}=={*(f"Q{i:02}" for i in range(1,15)),*(f"R{i:02}" for i in range(1,12)),*(f"D{i:02}" for i in range(1,8)),*(f"C{i:02}" for i in range(1,11)),"W01","W02","W05"}
    return doc["cases"]


@pytest.mark.parametrize("case",_worksheet(),ids=lambda c:c["id"])
def test_versioned_instructor_review_worksheet(case):
    args={**case["typed"]}
    if case["expected_status"]=="preparation_refused":
        with pytest.raises(ExactInputError,match=case["expected_reason"]):run(**args)
        return
    result=run(**args)
    assert result["status"]==case["expected_status"],result
    if case["expected_status"]!="checked":
        assert result["reason"]==case["expected_reason"]
        assert "claims" not in result
        return
    expected=case["expected_claims"]
    assert len(result["claims"])==len(expected),result
    for observed,required in zip(result["claims"],expected):
        assert {k:observed[k] for k in required}==required,(required,observed)
    assert len(result["checks"])==len(expected)
    assert case["review"]["status"]=="pending"


def test_s3_route_requires_actual_operation_primary_and_both_oracles():
    from copy import deepcopy
    from test_assistance_s1 import payload
    from app.assistance.contracts import VerifyRequest
    from app.assistance.router import _checked_outcome
    from app.assistance.exact import GRAMMAR_VERSION
    from app.assistance.symbolic import ENGINE_VERSION
    from app.assistance.checker import CHECKER_VERSION
    from uuid import uuid4
    data=payload(text="x^2-5*x+6=0")
    proposed={k:data[k] for k in ("operation","variables","domain","assumptions","units")}
    proposed.update(expressions=[data["source"]["text"]],uncertain_spans=[])
    request=VerifyRequest.model_validate({**data,"kind":"verify","target":{"request_id":uuid4().hex,"job_id":uuid4().hex,"input_revision":1},
                                          "confirmed_reading":proposed})
    out=run(data["source"]["text"])
    raw={**out,"original":data["source"]["text"],"operation":"solve","variables":["x"],"domain":{"kind":"reals"},
         "evaluation_point":None,"units":[],"grammar_version":GRAMMAR_VERSION,"engine_version":ENGINE_VERSION,"checker_version":CHECKER_VERSION}
    assert _checked_outcome(request,raw).status=="exact_checked"
    bad=deepcopy(raw)
    bad["checks"][0]=[c for c in bad["checks"][0] if not (c["check_type"]=="completeness" and c["engine_version"].startswith("sympy-"))]
    with pytest.raises(ValueError):_checked_outcome(request,bad)
    bad=deepcopy(raw)
    bad["checks"][0]=[c for c in bad["checks"][0] if not (c["check_type"]=="substitution" and c["engine_version"].startswith("sympy-"))]
    with pytest.raises(ValueError):_checked_outcome(request,bad)
    bad=deepcopy(raw)
    bad["claims"][0]["check_type"]="domain"
    with pytest.raises(ValueError):_checked_outcome(request,bad)
    bad=deepcopy(raw)
    bad["claims"][0]["kind"]="exact_value"
    with pytest.raises(ValueError):_checked_outcome(request,bad)


def test_private_api_parameter_ambiguity_zero_power_and_explicit_point_domain(client,monkeypatch):
    from api_helpers import register_account,create_room
    from test_assistance_s1 import payload
    owner=register_account(client,name="Synthetic S3 host",email="s3-clarification@example.com")
    room=create_room(client,owner["access_token"])
    _enable_s3(monkeypatch)
    ready,_=_api_ready(client,room,owner,payload(text="x+a=4"))
    assert ready["outcome"]["status"]=="clarification_needed"
    assert "variables" in ready["outcome"]["missing"][0]
    zero=payload(text="0^0");zero.update(operation="evaluate",variables=[])
    unavailable,_=_api_ready(client,room,owner,zero)
    assert unavailable["outcome"]["status"]=="unsupported"
    outside=payload(text="x+1");outside.update(operation="evaluate",domain=interval("0","1"),evaluation_point={"variable":"x","value":"2"})
    accepted,_=_api_ready(client,room,owner,outside)
    checked,_=_api_ready(client,room,owner,_api_verify(outside,accepted),"verify")
    assert checked["outcome"]["status"]=="unresolved" and checked["outcome"]["reason"]=="undefined"
