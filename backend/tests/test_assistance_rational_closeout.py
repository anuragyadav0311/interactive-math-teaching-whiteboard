"""Narrow perfect-rational square-root and rational quotient checks.

New disjoint synthetic cases; no real model, grammar widening or hidden
domain assumptions. Red-first closure of two safe abstentions seen in S13.
"""
import pytest
import sympy as sp
from app.assistance.exact import ExactInputError
from test_assistance_s3 import run, _api_ready, _api_verify, _enable_s3, interval
from test_assistance_s1 import classroom, payload, call
from _holdout_s13_eval import equal

@pytest.mark.parametrize("source,expected",[
    ("sqrt(144)/5+sqrt(9/16)","63/20"),
    ("(sqrt(121)-sqrt(25))^2","36"),
    ("sqrt(0)+3/11","3/11"),
    ("sqrt(49/81)","7/9"),
])
def test_only_constant_perfect_rational_sqrt(source,expected):
    out=run(source,"evaluate",variables=())
    assert out["status"]=="checked"
    assert equal(out["claims"][0]["value"],expected)
    assert {"substitution","domain"}<={r["check_type"] for r in out["checks"][0]}

@pytest.mark.parametrize("source,operation,variables,point",[
    ("sqrt(-4)","evaluate",(),None),
    ("sqrt(2)","evaluate",(),None),
    ("sqrt(9)/0","evaluate",(),None),
    ("sqrt(16-16)^0","evaluate",(),None),
    ("sqrt((x+1)^2)","evaluate",("x",),{"variable":"x","value":"4"}),
    ("sqrt((x+8)^2)","simplify",("x",),None),
    ("sin(x)/(x+1)","differentiate",("x",),None),
])
def test_no_branch_assumptions_or_unsupported_general_functions(source,operation,variables,point):
    try:
        out=run(source,operation,variables=variables,evaluation_point=point)
    except ExactInputError:
        return
    assert out["status"] in ("unsupported","unresolved") and not out.get("claims")

@pytest.mark.parametrize("source,expected,guards",[
    ("(x^2+1)/(2*x-3)","(2*x^2-6*x-2)/(2*x-3)^2",["x != 3/2"]),
    ("(x^2-9)/(x-3)","1",["x != 3"]),
    ("1/(x^2+4)","-2*x/(x^2+4)^2",[]),
    ("1/(x-2)^2","-2/(x-2)^3",["x != 2"]),
])
def test_rational_quotient_original_domain(source,expected,guards):
    out=run(source,"differentiate")
    assert out["status"]=="checked"
    claim=out["claims"][0]
    assert equal(claim["relation"].split("=",1)[1],expected)
    assert claim["exclusions"]==guards
    assert {"derivative","domain"}<={r["check_type"] for r in out["checks"][0]}

def test_rational_quotient_bounded_and_corrupt_engine_refused(monkeypatch):
    out=run("(2*x+1)/(x-7)","differentiate",domain=interval("0","10",False,False))
    assert out["status"]=="checked"
    claim=out["claims"][0]
    assert equal(claim["relation"].split("=",1)[1],"-15/(x-7)^2")
    assert "x != 7" in claim["exclusions"] and "0 < x < 10" in claim["conditions"]
    monkeypatch.setattr(sp,"diff",lambda *_a,**_k:sp.S.Zero)
    assert run("(2*x+1)/(x-7)","differentiate")["status"]=="conflicting_checks"

@pytest.mark.parametrize("text,operation,variables,expected",[
    ("sqrt(225)+sqrt(16/25)","evaluate",[],"79/5"),
    ("(7*x+1)/(x+5)","differentiate",["x"],"34/(x+5)^2"),
])
def test_actual_private_exact_api(client,classroom,monkeypatch,text,operation,variables,expected):
    owner,room,writer,*_=classroom;_enable_s3(monkeypatch)
    data=payload(text=text);data.update(operation=operation,variables=variables)
    ready,_=_api_ready(client,room,owner,data)
    assert ready["outcome"]["status"]=="reading_ready"
    request=_api_verify(data,ready)
    assert call(client,room,writer,"verify",request).status_code==403
    answer,_=_api_ready(client,room,owner,request,"verify")
    out=answer["outcome"];assert out["status"]=="exact_checked"
    claim=out["claims"][0]
    assert equal(claim["value"] if operation=="evaluate" else claim["relation"].split("=",1)[1],expected)
