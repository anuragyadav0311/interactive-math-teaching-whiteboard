"""Opt-in independent S13 developer holdout; not part of ordinary CI.

Run: pytest tests/_holdout_s13_eval.py --db-engine=sqlite
Actual private API + native supervised worker, disjoint synthetic inputs.
Sealed expected answers are never passed into the API/worker. This is not
faculty or real handwriting/provider acceptance.
"""
from __future__ import annotations

import ast
import hashlib
import json
import math
import os
from pathlib import Path
import re
import time
from uuid import uuid4

import pytest
import sympy as sp

from conftest import client  # noqa: F401 - explicit pytest path loads fixture
from test_assistance_s1 import call, classroom, payload

ROOT=Path(__file__).resolve().parents[2]/"docs/audits/m9-heldout"
FREEZE=json.loads((ROOT/"freeze.json").read_text())
for name,digest in FREEZE["sha256"].items():
    assert hashlib.sha256((ROOT/name).read_bytes()).hexdigest()==digest
INPUTS=json.loads((ROOT/"inputs.json").read_text())
ANSWERS={r["id"]:r for r in json.loads((ROOT/"sealed-answers.json").read_text())}
assert len(INPUTS)==len(ANSWERS)==90
assert set(ANSWERS)=={r["id"] for r in INPUTS}

# A tiny independent bounded arithmetic decoder. Never eval, use app parser,
# or pass expressions from the subject under test to SymPy's string evaluator.
V={n:sp.Symbol(n,real=True) for n in ("x","y","z")}
F={"sqrt":sp.sqrt,"sin":sp.sin,"cos":sp.cos,"tan":sp.tan,"exp":sp.exp,"log":sp.log,
   "ln":sp.log,"abs":sp.Abs,"Abs":sp.Abs,"floor":sp.floor}
def formula(text):
    assert type(text) is str and 0<len(text)<=512
    tree=ast.parse(text.strip().replace("^","**").replace("−","-"),mode="eval")
    assert sum(1 for _ in ast.walk(tree))<=180
    def go(n,depth=0):
        assert depth<=24
        sub=lambda v:go(v,depth+1)
        if isinstance(n,ast.Constant):
            assert type(n.value) in (int,float) and abs(n.value)<=10**40
            return sp.Rational(str(n.value))
        if isinstance(n,ast.Name):
            assert n.id in V or n.id in ("pi","E","e")
            return V[n.id] if n.id in V else sp.pi if n.id=="pi" else sp.E
        if isinstance(n,ast.UnaryOp) and type(n.op) in (ast.UAdd,ast.USub):
            return sub(n.operand) if isinstance(n.op,ast.UAdd) else -sub(n.operand)
        if isinstance(n,ast.BinOp) and type(n.op) in (ast.Add,ast.Sub,ast.Mult,ast.Div,ast.Pow):
            a,b=sub(n.left),sub(n.right)
            if isinstance(n.op,ast.Add):return a+b
            if isinstance(n.op,ast.Sub):return a-b
            if isinstance(n.op,ast.Mult):return a*b
            if isinstance(n.op,ast.Div):
                assert b!=0
                return a/b
            assert b.is_number and b.is_real and abs(b)<=64
            return a**b
        if isinstance(n,ast.Call) and isinstance(n.func,ast.Name) and n.func.id in F and len(n.args)==1 and not n.keywords:
            return F[n.func.id](sub(n.args[0]))
        raise AssertionError("Unexpected heldout expression syntax")
    out=go(tree.body)
    assert not out.has(sp.zoo,sp.nan,sp.oo,-sp.oo)
    return out

def equal(a,b):return sp.simplify(formula(a)-formula(b))==0

def real_guard(text):
    text=text.replace("≠","!=").replace("≥",">=").replace("≤","<=").replace("−","-")
    m=re.fullmatch(r"(.+?)\s*(?:(!=|>=|<=|>|<))\s*(.+)",text)
    assert m,text
    a,op,b=m.groups();a,b=formula(a),formula(b)
    assert (a.free_symbols|b.free_symbols)<={V["x"]}
    if op=="!=":return sp.S.Reals-sp.solveset(a-b,V["x"],domain=sp.S.Reals)
    relation={">":sp.Gt,"<":sp.Lt,">=":sp.Ge,"<=":sp.Le}[op](a,b)
    return sp.solve_univariate_inequality(relation,V["x"],relational=False)

def guard_evidence(claim,expected):
    all_guards=claim.get("exclusions",[])+claim.get("conditions",[])
    for g in expected.get("exclusions",[])+expected.get("conditions",[]):
        want=real_guard(g)
        got=[]
        for raw in all_guards:
            try:got.append(real_guard(raw))
            except (AssertionError,ValueError,TypeError,NotImplementedError):pass
        assert any(want==a for a in got),(g,all_guards)

def checked(out,expected):
    assert out["status"]=="exact_checked",out["status"]
    claims=out["claims"];receipts=out["receipts"]
    assert claims and receipts
    assert {c["claim_id"] for c in claims}=={r["claim_id"] for r in receipts if r["claim_id"] is not None}
    c=claims[0];kind=expected["kind"]
    if kind in ("roots","critical"):
        assert c["kind"]=="exact_set" and c["set_kind"]==expected["set_kind"]
        if kind=="roots":
            roots=expected["roots"]
            assert len(claims)==1 and len(c["roots"])==len(roots)
            assert all(sum(equal(g["value"],w) and g["multiplicity"]==mult for g in c["roots"])==1 for w,mult in roots)
            guard_evidence(c,expected)
        else:
            points=expected["points"];got=claims[1:]
            assert len(got)==len(points) and all(g["kind"]=="critical_point" for g in got)
            for x,y,classification,bounded in points:
                assert sum(equal(g["x"],x) and equal(g["y"],y) and g["classification"]==classification and g.get("bounded_extremum")==bounded for g in got)==1,(x,y,classification,bounded)
            stationary=[p for p in points if p[2]!="endpoint"]
            assert len(c["roots"])==len(stationary)
            for x,_,classification,_ in stationary:
                assert sum(equal(g["value"],x) and g["multiplicity"]==(2 if classification=="stationary_inflection" else 1) for g in c["roots"])==1
    elif kind=="value":
        assert len(claims)==1 and c["kind"]=="exact_value" and equal(c["value"],expected["value"])
    else:
        assert kind=="relation" and len(claims)==1 and c["kind"]=="exact_relation"
        assert equal(c["relation"].split("=",1)[1],expected["value"]),c["relation"]
        guard_evidence(c,expected)

def checked_graph(out,expected):
    assert out["status"]=="plot_only",out["status"]
    assert not out.get("claims")
    p=out["plot"]
    # Inferred viewing bounds need separate acknowledgement; all positive
    # holdout graph cases explicitly supply their bounds. This flag does NOT
    # grant publication. The actual room mutation assertion below independently
    # verifies the private preview cannot publish.
    assert p["orientation"]==expected["orientation"] and p["confirmation_required"] is False
    assert p["points"] and p["markers"] is not None
    want=formula(expected["formula"])
    if p["kind"]=="2d":
        assert len(p["curves"])==expected["segments"],len(p["curves"])
        for c in p["curves"]:
            assert sp.simplify(formula(c["expression"])-want)==0,c["expression"]
            a,b=c["restriction"]["min"],c["restriction"]["max"]
            for gap in expected["avoid"]:
                assert not a<gap<b,(a,gap,b)
            if expected["lower"] is not None:assert a>=expected["lower"]-1e-10
            if expected["upper"] is not None:assert b<=expected["upper"]+1e-10
        for s in p["points"]:
            v,output=(s["x"],s["y"]) if p["orientation"]=="y=f(x)" else (s["y"],s["x"])
            sym=V["x"] if p["orientation"]=="y=f(x)" else V["y"]
            assert any(c["restriction"]["min"]-1e-10<=v<=c["restriction"]["max"]+1e-10 for c in p["curves"])
            # At a floor jump, evaluate the exact decimal representation,
            # not an artificially offset point that could hide a bridge.
            ref=float(want.subs(sym,sp.Rational(str(v))).evalf())
            assert math.isclose(output,ref,abs_tol=1e-7,rel_tol=1e-7),(v,output,ref)
    else:
        assert p["kind"]=="3d" and sp.simplify(formula(p["expression"])-want)==0
        for s in p["points"]:
            ref=float(want.subs({V["x"]:s["x"],V["y"]:s["y"]}))
            assert math.isclose(s["z"],ref,abs_tol=1e-7,rel_tol=1e-7)
    # Each required analytical marker must be present. Never accept fabricated
    # roots/intercepts/extrema: cross-check all marker coordinates against the
    # independently specified function, with holes separately certified.
    for witness in expected["markers"]:
        coords=witness[:-1];meaning=witness[-1]
        assert any(m["meaning"]==meaning and all(math.isclose(m[k],v,abs_tol=1e-7,rel_tol=1e-7) for k,v in zip(("x","y","z"),coords)) for m in p["markers"]),witness
    for m in p["markers"]:
        if p["kind"]=="3d":
            ref=float(want.subs({V["x"]:m["x"],V["y"]:m["y"]}))
            assert math.isclose(m["z"],ref,abs_tol=1e-7,rel_tol=1e-7)
        else:
            v,output=(m["x"],m["y"]) if p["orientation"]=="y=f(x)" else (m["y"],m["x"])
            sym=V["x"] if p["orientation"]=="y=f(x)" else V["y"]
            ref=float(want.subs(sym,sp.Rational(str(v))).evalf())
            assert math.isclose(output,ref,abs_tol=2e-7,rel_tol=2e-7)
    # Validate the actual native ordinary graph projection independently of
    # comparison probes; same validator is used before reviewed board commit.
    from app.assistance.plot import backend_spec
    from app.graphs.validate import validate_graph_spec
    from app.graph3d.validate import validate_scene_spec
    native=backend_spec(p)
    assert not (validate_graph_spec(native) if p["kind"]=="2d" else validate_scene_spec(native))

# Preserve both frozen files and their original baseline verdicts. Accepted
# owner F2 deliberately extends bounded real solving from degree <=2 to <=4.
# These two exact former controls now require a separately labeled current-
# scope proof; this is not a relaxation of any other decline control.
F2_SCOPE_ADJUDICATION="p10-f2-bounded-real-degree34-v1"
F2_SCOPE_CASES={"control-01":"x^3+2*x=19","control-02":"x^4-16=0"}
def checked_f2_scope(case,out):
    assert case["id"] in F2_SCOPE_CASES and case["text"]==F2_SCOPE_CASES[case["id"]]
    assert case["operation"]=="solve" and case["variables"]==["x"] and case["domain"]=={"kind":"reals"}
    assert case["point"] is None and case["units"]==[]
    assert out["status"]=="exact_checked" and out.get("plot") is None
    claims=out["claims"];receipts=out["receipts"]
    assert len(claims)==1 and receipts
    c=claims[0]
    assert {c["claim_id"]}=={r["claim_id"] for r in receipts if r["claim_id"] is not None}
    assert c["kind"]=="exact_set" and c["set_kind"]=="finite" and not c.get("exclusions")
    x=V["x"]
    if case["id"]=="control-02":
        # Exact independent factorization; x^2+4 is strictly positive over R.
        assert sp.expand((x-2)*(x+2)*(x*x+4))==x**4-16
        checked(out,{"kind":"roots","set_kind":"finite","roots":[["-2",1],["2",1]]})
        return
    assert len(c["roots"])==1 and c["roots"][0]["multiplicity"]==1
    text=c["roots"][0]["value"]
    assert isinstance(text,str) and len(text)<=512
    # Independent strict certificate parser (no production root extractor,
    # numeric tolerance or primary Newton/Sturm/solver invocation).
    m=re.fullmatch(r"RootOf\(([^;]+); (-?[0-9]+(?:\.[0-9]+)?) < x < (-?[0-9]+(?:\.[0-9]+)?)\)",text)
    assert m,text
    pol,a,b=m.groups()
    assert len(a)<=64 and len(b)<=64
    a,b=sp.Rational(a),sp.Rational(b)
    expected=x**3+2*x-19
    assert sp.Poly(formula(pol),x).monic()==sp.Poly(expected,x).monic()
    assert sp.diff(expected,x)==3*x*x+2 # strictly positive on all real x
    assert 2<a<b<3 and b-a<=sp.Rational(1,10**12)
    assert expected.subs(x,a)<0<expected.subs(x,b)
    # IVT plus globally positive derivative prove exactly one simple real
    # root inside this exact open rational interval, not just closeness.

DECLINES={"unsupported","unresolved","clarification_needed","no_suitable_graph"}
def ask(client,room,owner,kind,body):
    response=call(client,room,owner,kind,body)
    assert response.headers["cache-control"]=="private, no-store"
    if response.status_code==422:
        return {"outcome":{"status":"input_rejected"}}
    assert response.status_code==200,response.status_code
    snap=response.json()
    lookup={k:snap[k] for k in ("schema_version","request_id","job_id","input_revision")}|{"kind":"status","tab_scope":body["tab_scope"]}
    deadline=time.monotonic()+5
    while time.monotonic()<deadline:
        res=call(client,room,owner,"status",lookup)
        assert res.status_code==200 and res.headers["cache-control"]=="private, no-store"
        snap=res.json()
        if snap["outcome"]["status"]!="pending":return snap
        time.sleep(.04)
    raise AssertionError("Actual private worker did not finish within unchanged 5s test wait")

def verify_request(original,snap,kind="verify",**extra):
    return {**original,"kind":kind,"request_id":uuid4().hex,"target":{k:snap[k] for k in ("request_id","job_id","input_revision")},
            "confirmed_reading":snap["outcome"]["reading"],**extra}

def receipt(case,status,observed,elapsed):
    path=os.getenv("INKPLOT_S13_RECEIPTS")
    if path:
        with Path(path).open("a") as f:f.write(json.dumps({"id":case["id"],"group":case["group"],"result":status,"observed":observed,"elapsed_ms":round(elapsed*1000,1)},sort_keys=True)+"\n")

@pytest.mark.parametrize("case",INPUTS,ids=[r["id"] for r in INPUTS])
def test_disjoint_s13_private_route(case,client,classroom,monkeypatch):
    owner,room,writer,viewer,outsider,*_=classroom
    from app.websocket.manager import room_manager
    def ordinary_state():
        return (room_manager.get_snapshot(room["id"]),room_manager.get_graphs(room["id"]),
                room_manager.get_graph_revision(room["id"]),room_manager.get_equations(room["id"]))
    initial=ordinary_state()
    assert not initial[0][0] and not initial[1] and not initial[3]
    for flag in ("CORE","EXACT","CHECKED","PLOT"):monkeypatch.setenv("ASSISTANCE_"+flag,"1")
    for flag in ("HOSTED","IMAGE","INK","PRACTICE","QUESTION_BANK","WORD_PROBLEM"):monkeypatch.setenv("ASSISTANCE_"+flag,"0")
    data=payload(text=case["text"]);data.update(operation=case["operation"],variables=case["variables"],domain=case["domain"],units=case["units"])
    if case["point"] is not None:data["evaluation_point"]=case["point"]
    expected=ANSWERS[case["id"]]["expected"];t=time.monotonic();observed="not_run"
    try:
        # Private owner-only, and no authorization-dependent remote execution.
        for actor,code in ((writer,403),(viewer,403),(outsider,404)):
            r=call(client,room,actor,"interpret",data)
            assert r.status_code==code and r.headers["cache-control"]=="private, no-store"
        ready=ask(client,room,owner,"interpret",data);observed=ready["outcome"]["status"]
        if case["id"] in F2_SCOPE_CASES:
            assert expected=={"kind":"decline"} and observed=="reading_ready"
            snap=ask(client,room,owner,"verify",verify_request(data,ready))
            observed=snap["outcome"]["status"]
            checked_f2_scope(case,snap["outcome"])
        elif expected["kind"]=="decline" or expected.get("mode")=="decline":
            if observed in DECLINES|{"input_rejected"}:
                assert not ready["outcome"].get("claims")
            else:
                assert observed=="reading_ready",observed
                kind="preview" if expected.get("kind")=="graph" else "verify"
                snap=ask(client,room,owner,kind,verify_request(data,ready,kind,**({"choice":"residual"} if kind=="preview" else {})))
                observed=snap["outcome"]["status"]
                assert observed in DECLINES|{"input_rejected"} and not snap["outcome"].get("claims"),observed
        else:
            assert observed=="reading_ready",observed
            before=ready["outcome"]["reading"]
            assert before["operation"]==case["operation"] and before["variables"]==case["variables"]
            if expected["kind"]=="graph":
                parent=ready
                if data["operation"]=="solve_and_graph":
                    parent=ask(client,room,owner,"verify",verify_request(data,ready))
                    # Graph case is a distinct root equation with fixed exact roots.
                    checked(parent["outcome"],{"kind":"roots","set_kind":"finite","roots":[["-4",1],["9",1]]})
                snap=ask(client,room,owner,"preview",verify_request(data,parent,"preview",choice=expected["choice"]))
                observed=snap["outcome"]["status"];checked_graph(snap["outcome"],expected)
            else:
                snap=ask(client,room,owner,"verify",verify_request(data,ready));observed=snap["outcome"]["status"]
                checked(snap["outcome"],expected)
        assert ordinary_state()==initial, "Private read/verify/preview mutated ordinary board"
        receipt(case,"pass_scope_expansion:"+F2_SCOPE_ADJUDICATION if case["id"] in F2_SCOPE_CASES else "pass",observed,time.monotonic()-t)
    except Exception:
        receipt(case,"fail",observed,time.monotonic()-t)
        raise
