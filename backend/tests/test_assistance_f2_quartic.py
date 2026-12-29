"""Owner F2: independently checked bounded ordinary real polynomial solving."""
from fractions import Fraction as F
import pytest
import sympy as sp
from app.assistance.exact import prepare_exact
from app.assistance.checker import check
from app.assistance.recheck import independent_calculation
from test_assistance_s1 import classroom

OWNER="x^4−2x^3+6x−x^2=12"
REALS={"kind":"reals"}

def prepared(text=OWNER,domain=REALS,operation="solve"):
    return prepare_exact(text,operation=operation,variables=("x",),domain=domain)

def result(text=OWNER,domain=REALS,operation="solve"):
    out=check(prepared(text,domain,operation));assert out["status"]=="checked",out
    claim=out["claims"][0];assert claim["kind"]=="exact_set"
    return out,claim

def test_owner_exact_quartic_no_nonreal_answers():
    out,claim=result()
    assert claim["set_kind"]=="finite" and len(claim["roots"])==2
    assert [r["multiplicity"] for r in claim["roots"]]==[1,1]
    assert all("RootOf(" in r["value"] for r in claim["roots"])
    assert independent_calculation(prepared(),[])["verdict"]=="confirmed"

@pytest.mark.parametrize("text,roots",[
    ("(x-1)^4=0",[("1",4)]),
    ("x^2*(x-2)^2=0",[("0",2),("2",2)]),
    ("(x-1)*(x+2)*(2*x-1)*(3*x+1)=0",[("-2",1),("-1/3",1),("1/2",1),("1",1)]),
    ("(x^2+1)^2=0",[]),
    ("x^5=1",None),
])
def test_repeated_rational_and_nonreal_quartics(text,roots):
    if roots is None:
        out=check(prepared(text));assert out["status"]=="unsupported" and not out.get("claims");return
    _,claim=result(text)
    assert [(r["value"],r["multiplicity"]) for r in claim["roots"]]==roots
    assert claim["set_kind"]==("finite" if roots else "empty")
    assert independent_calculation(prepared(text),[])["verdict"]=="confirmed"

def test_domain_exact_open_and_closed_rational_boundary():
    domain={"kind":"interval","variable":"x","lower":"1/2","upper":"1","lower_closed":False,"upper_closed":True}
    _,claim=result("(x-1)*(x+2)*(2*x-1)*(3*x+1)=0",domain=domain)
    assert claim["roots"]==[{"value":"1","multiplicity":1}]
    assert independent_calculation(prepared("(x-1)*(x+2)*(2*x-1)*(3*x+1)=0",domain),[])["verdict"]=="confirmed"

def test_variable_denominator_unsupported_not_misreported_as_quartic():
    out=check(prepared("(x^4-1)/(x-1)=2"))
    assert out["status"]=="unsupported" and not out.get("claims")

@pytest.mark.parametrize("choice",["residual","two_curves"])
def test_owner_actual_graph_is_confirmed_and_never_labels_approx_as_exact(choice):
    from app.assistance.plot import build_plot
    from app.assistance.recheck import independent_graph
    from app.assistance.higher_polynomial import extract_root
    p=prepared(operation="solve_and_graph")
    out,claim=result(operation="solve_and_graph")
    proposed=build_plot(p,choice=choice,checked=out)
    assert proposed["status"]=="plotted",proposed
    plot=proposed["plot"]
    assert len(plot["markers"])==2
    for root,mark in zip(claim["roots"],sorted(plot["markers"],key=lambda m:m["x"])):
        _,_,lo,hi=extract_root(root["value"])
        assert lo<F(str(mark["x"]))<hi
        assert "approx." in mark["label"] and mark["transfer"]=="private"
    assert "approximate positions" in plot["summary"]
    independent_graph(p,proposed)
    # A missed root must not be accepted just because the remaining marker
    # independently evaluates near zero.
    import copy
    altered=copy.deepcopy(proposed);altered["plot"]["markers"].pop()
    from app.assistance.plot import PlotError
    with pytest.raises(PlotError):independent_graph(p,altered)

@pytest.mark.parametrize("choice",["residual","two_curves"])
@pytest.mark.parametrize("text",["x^4-16=0","(x-1)*(x+2)*(2*x-1)*(3*x+1)=0","(x^2-2)*(x-1)^2=0"])
def test_higher_degree_graph_recheck_rational_markers_exact_canonical_display(text,choice):
    from copy import deepcopy
    import math
    from app.assistance.plot import build_plot,PlotError
    from app.assistance.recheck import independent_graph
    p=prepared(text,operation="solve_and_graph")
    out,claim=result(text,operation="solve_and_graph")
    proposal=build_plot(p,choice=choice,checked=out)
    assert proposal["status"]=="plotted",proposal
    roots=claim["roots"]
    marks=sorted(proposal["plot"]["markers"],key=lambda m:m["x"])
    assert len(marks)==len(roots)
    rational=[(root,mark) for root,mark in zip(roots,marks) if not root["value"].startswith("RootOf(")]
    assert rational
    assert all(mark["x"]==float(F(root["value"])) for root,mark in rational)
    independent_graph(p,proposal)
    # Even a single-ULP change in an authored rational display position
    # does not match its own exact canonical real coordinate certificate.
    tampered=deepcopy(proposal)
    first=rational[0][1]
    wrong=next(mark for mark in tampered["plot"]["markers"] if mark==first)
    wrong["x"]=math.nextafter(wrong["x"],math.inf)
    with pytest.raises(PlotError):independent_graph(p,tampered)


def test_actual_private_rational_quartic_graph_recheck_worker(client,classroom,monkeypatch):
    from test_assistance_s1 import call,payload
    from test_assistance_s3 import _api_ready,_api_verify
    from test_assistance_s4 import _preview
    from test_assistance_s7 import enabled,recheck
    from app.websocket.manager import room_manager
    owner,room,writer,viewer,*_=classroom
    enabled(monkeypatch)
    original=room_manager.get_graphs(room["id"])
    base=payload(text="x^4-16=0");base["operation"]="solve_and_graph"
    ready,_=_api_ready(client,room,owner,base)
    checked,_=_api_ready(client,room,owner,_api_verify(base,ready),"verify")
    claim=checked["outcome"]["claims"][0]
    assert [(r["value"],r["multiplicity"]) for r in claim["roots"]]==[("-2",1),("2",1)]
    graph,_=_api_ready(client,room,owner,_preview(base,checked,"residual"),"preview")
    assert graph["outcome"]["status"]=="plot_only"
    request=recheck(base,graph,"graph")
    assert call(client,room,viewer,"recheck",request).status_code==403
    current,_=_api_ready(client,room,owner,request,"recheck")
    assert current["revision"]["disposition"]=="unchanged" and current["revision"]["provider_attempts"]==0
    assert sorted(m["x"] for m in current["outcome"]["plot"]["markers"])==[-2.0,2.0]
    assert room_manager.get_graphs(room["id"])==original


def test_bounded_cubic_intermediate_family_moved_from_old_unsupported_fixture():
    _,claim=result("x^3=2")
    assert len(claim["roots"])==1 and claim["roots"][0]["multiplicity"]==1
    assert "RootOf(" in claim["roots"][0]["value"]
    assert independent_calculation(prepared("x^3=2"),[])["verdict"]=="confirmed"

def test_actual_private_quartic_api_and_current_graph_recheck(client,classroom,monkeypatch):
    from test_assistance_s1 import call,payload
    from test_assistance_s3 import _api_ready,_api_verify
    from test_assistance_s4 import _preview
    from test_assistance_s7 import enabled,recheck
    owner,room,writer,viewer,*_=classroom
    enabled(monkeypatch)
    base=payload(text=OWNER);base["operation"]="solve_and_graph"
    ready,_=_api_ready(client,room,owner,base)
    verify=_api_verify(base,ready)
    assert call(client,room,writer,"verify",verify).status_code==403
    checked_answer,lookup=_api_ready(client,room,owner,verify,"verify")
    out=checked_answer["outcome"]
    assert out["status"]=="exact_checked" and len(out["claims"][0]["roots"])==2 and out["plot"] is None
    assert all("RootOf(" in v["value"] for v in out["claims"][0]["roots"])
    request=recheck(base,checked_answer,"calculation")
    assert call(client,room,writer,"recheck",request).status_code==403
    revised,_=_api_ready(client,room,owner,request,"recheck")
    assert revised["revision"]["method"]=="polynomial_roots" and revised["revision"]["disposition"]=="unchanged"
    assert revised["outcome"]["claims"][0]["roots"]==out["claims"][0]["roots"]
    assert call(client,room,owner,"status",lookup).json()["outcome"]=={"status":"stale"}
    source={**base,"input_revision":revised["input_revision"]}
    preview=_preview(source,revised,"residual")
    assert call(client,room,viewer,"preview",preview).status_code==403
    graph,_=_api_ready(client,room,owner,preview,"preview")
    assert graph["outcome"]["status"]=="plot_only"
    assert len(graph["outcome"]["plot"]["markers"])==2 and all("approx." in m["label"] for m in graph["outcome"]["plot"]["markers"])
    gcheck,_=_api_ready(client,room,owner,recheck(source,graph,"graph"),"recheck")
    assert gcheck["revision"]["disposition"]=="unchanged" and gcheck["revision"]["provider_attempts"]==0
    assert len(gcheck["outcome"]["plot"]["markers"])==2


def test_repeated_irrational_four_and_narrow_real_domain_boundaries():
    from app.assistance.higher_polynomial import extract_root
    _,claim=result("(x^2-2)^2=0")
    assert len(claim["roots"])==2 and [v["multiplicity"] for v in claim["roots"]]==[2,2]
    for i,r in enumerate(claim["roots"]):
        _,_,a,b=extract_root(r["value"])
        expected=sp.sqrt(2) if i else -sp.sqrt(2)
        assert sp.Rational(a.numerator,a.denominator)<expected<sp.Rational(b.numerator,b.denominator)
    assert independent_calculation(prepared("(x^2-2)^2=0"),[])["verdict"]=="confirmed"
    lo={"kind":"interval","variable":"x","lower":"-2","upper":"-1.90657852717230","lower_closed":True,"upper_closed":False}
    hi={**lo,"lower":"-1.90657852717230","upper":"0","upper_closed":True}
    for domain,expected in [(lo,1),(hi,0)]:
        _,claim=result(OWNER,domain)
        assert len(claim["roots"])==expected
        assert independent_calculation(prepared(OWNER,domain),[])["verdict"]=="confirmed"


def test_exact_rational_halfline_and_zero_root():
    for closed,expected in [(True,[("0",2),("2",2)]),(False,[("2",2)])]:
        domain={"kind":"halfline","variable":"x","side":"lower","bound":"0","closed":closed}
        _,claim=result("x^2*(x-2)^2=0",domain)
        assert [(r["value"],r["multiplicity"]) for r in claim["roots"]]==expected
        assert independent_calculation(prepared("x^2*(x-2)^2=0",domain),[])["verdict"]=="confirmed"


def test_independent_descartes_rejects_changed_polynomial_missed_duplicate_wrong_multiplicity_and_interval():
    from copy import deepcopy
    from app.assistance.higher_recheck import verify_higher
    from app.assistance.recheck import IndependentRational
    from app.assistance.rational import FamilyError
    p=prepared()
    _,claim=result()
    def verify(altered):
        engine=IndependentRational()
        residual=engine.add(engine.polynomial(p.sides[0].tree,"x"),engine.polynomial(p.sides[1].tree,"x"),F(-1))
        return verify_higher(p,altered,residual,engine,None)
    assert verify(claim)=="polynomial_roots"
    def missed(c):c["roots"].pop()
    def duplicate(c):c["roots"][1]=deepcopy(c["roots"][0])
    def multiplicity(c):c["roots"][0]["multiplicity"]=2
    def changed_poly(c):c["roots"][0]["value"]=c["roots"][0]["value"].replace(" - 12;"," - 13;")
    def changed_range(c):c["roots"][0]["value"]=c["roots"][0]["value"].replace("-1.90657852717231 < x < -1.90657852717230","-1.80657852717231 < x < -1.80657852717230")
    for alter in (missed,duplicate,multiplicity,changed_poly,changed_range):
        bad=deepcopy(claim);alter(bad)
        with pytest.raises(FamilyError):verify(bad)


def test_disjoint_small_coefficient_holdout_exact_values_and_independent_proof():
    from random import Random
    from app.assistance.higher_polynomial import extract_root
    x=sp.symbols("x");r=Random(62038)
    for i in range(24):
        n=3 if i%3==0 else 4
        coefficient=[r.randrange(-9,10) for _ in range(n)]+[r.choice([-3,-2,-1,1,2,3])]
        expr=sum(c*x**k for k,c in enumerate(coefficient))
        text=str(expr).replace("**","^")+"=0"
        _,claim=result(text)
        exact=sp.Poly(expr,x).real_roots(multiple=False,radicals=False)
        assert len(claim["roots"])==len(exact),text
        for root,(candidate,m) in zip(claim["roots"],exact):
            assert root["multiplicity"]==m
            if root["value"].startswith("RootOf("):
                _,_,lo,hi=extract_root(root["value"])
                assert sp.Rational(lo.numerator,lo.denominator)<candidate<sp.Rational(hi.numerator,hi.denominator)
            else:
                rational=F(root["value"]);assert sp.Rational(rational.numerator,rational.denominator)==candidate
        assert independent_calculation(prepared(text),[])["verdict"]=="confirmed",text

def test_valid_rational_affine_crootof_scaling_preserves_exact_factor_and_checked_domain():
    from app.assistance.higher_polynomial import extract_root
    text="x^4-4*x^3-4*x^2+48*x-192=0"
    _,claim=result(text)
    x=sp.symbols("x")
    expected=sp.Poly(x**4-4*x**3-4*x**2+48*x-192,x).real_roots(multiple=False,radicals=False)
    assert len(claim["roots"])==2 and all(r["multiplicity"]==1 for r in claim["roots"])
    for root,(candidate,_) in zip(claim["roots"],expected):
        _,_,lo,hi=extract_root(root["value"])
        assert sp.Rational(lo.numerator,lo.denominator)<candidate<sp.Rational(hi.numerator,hi.denominator)
    assert independent_calculation(prepared(text),[])["verdict"]=="confirmed"
