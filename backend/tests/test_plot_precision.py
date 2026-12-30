"""Precise original-tree witnesses, actual native projection and private receipts."""
from copy import deepcopy
from fractions import Fraction as F
import json
import math
from pathlib import Path
import pytest

from app.assistance.exact import prepare_exact
from app.assistance.checker import check
from app.assistance.plot import build_plot,backend_spec,verify_native,PlotError
from app.assistance.recheck import independent_graph
from app.graphs.parser import parse_expression
from app.graph3d.evaluate import evaluate
from test_assistance_s4 import interval,_preview
from test_assistance_s1 import classroom,call,payload

def plot(text,op="create_graph",variables=("x",),domain=None,choice="residual"):
    p=prepare_exact(text,operation=op,variables=variables,domain=domain or {"kind":"reals"})
    checked=None if op=="create_graph" else check(p,[])
    return p,checked,build_plot(p,choice=choice,checked=checked)

def native_values(proposal,bindings,series=0):
    p=proposal["plot"];spec=backend_spec(p)
    if p["kind"]=="3d":
        ast=parse_expression(spec["definition"]["objects"][0]["expression"],variables=("x","y")).ast
    else:
        var="x" if p["orientation"]=="y=f(x)" else "y"
        ast=parse_expression(spec["definition"]["curves"][series]["expression"],variables=(var,)).ast
    return [evaluate(ast,at) for at in bindings]

@pytest.mark.parametrize("power",[16,17])
@pytest.mark.parametrize("choice",["residual","two_curves"])
def test_cancelled_large_constant_checked_roots_and_actual_first_preview(power,choice):
    p,answer,proposal=plot(f"(x^2+10^{power})-10^{power}=1","solve_and_graph",choice=choice)
    assert [r["value"] for r in answer["claims"][0]["roots"]]==["-1","1"]
    assert proposal["status"]=="plotted",proposal
    at=[{"x":v} for v in (-2.5,-1,0,1,2.5)]
    want=[float(F(str(v))**2-(1 if choice=="residual" else 0)) for v in (-2.5,-1,0,1,2.5)]
    assert native_values(proposal,at)==pytest.approx(want)
    marks=proposal["plot"]["markers"]
    assert [(m["x"],m["y"]) for m in marks]==[(-1,0 if choice=="residual" else 1),(1,0 if choice=="residual" else 1)]
    if choice=="two_curves":assert native_values(proposal,at,1)==[1]*5
    independent_graph(p,proposal)

@pytest.mark.parametrize("text,variable,slope",[("y=(10^20+x)-10^20","x",1),("x=(10^20+2*y)-10^20","y",2)])
def test_stable_linear_native_orientation(text,variable,slope):
    p,_,proposal=plot(text,variables=(variable,))
    assert proposal["status"]=="plotted"
    at=[{variable:v} for v in (-2.5,-1,0,1,2.5)]
    assert native_values(proposal,at)==pytest.approx([slope*x[variable] for x in at])
    assert proposal["plot"]["orientation"]==("y=f(x)" if variable=="x" else "x=f(y)")
    independent_graph(p,proposal)

def test_small_nonzero_witnesses_cannot_be_approved_as_a_flat_zero_curve():
    p,_,g=plot("y=(10^20+0.000000000001*x)-10^20")
    assert g["status"]=="plotted",g
    at=[{"x":v} for v in (-2,1,2)]
    assert native_values(g,at)==pytest.approx([-2e-12,1e-12,2e-12],rel=1e-10,abs=1e-24)
    independent_graph(p,g)

def test_stable_surface_non_symmetric_and_independent_recheck():
    domain={"kind":"rectangle","first":interval(-2,2,"x"),"second":interval(-2,2,"y")}
    p,_,proposal=plot("z=(10^20+x+2*y)-10^20",variables=("x","y"),domain=domain)
    assert proposal["status"]=="plotted",proposal
    at=[dict(x=x,y=y) for x,y in [(-2,2),(2,-2),(0,1),(1,0),(-1,-2),(2,1)]]
    assert native_values(proposal,at)==pytest.approx([x["x"]+2*x["y"] for x in at])
    independent_graph(p,proposal)

def test_unstable_guarded_rational_and_nested_trig_withhold_graph_only():
    p,answer,proposal=plot("((x+10^17)-10^17)/x=1","solve_and_graph")
    assert answer["status"]=="checked" and answer["claims"][0]["set_kind"]=="all_allowed_reals"
    assert answer["claims"][0]["exclusions"]
    assert proposal=={"status":"no_suitable_graph","reason":"precision_loss"}
    _,_,g=plot("y=sin((10^20+x)-10^20)")
    assert g=={"status":"no_suitable_graph","reason":"precision_loss"}
    _,_,g=plot("y=exp(-750+x)",domain=interval(-1,1))
    assert g=={"status":"no_suitable_graph","reason":"precision_loss"}

def test_normal_trig_holes_poles_distinct_roots_and_domain_controls():
    p,_,g=plot("y=sin(x)",domain=interval(-math.pi,math.pi))
    assert g["status"]=="plotted"
    assert native_values(g,[{"x":x} for x in (-1,.5,2)])==pytest.approx([math.sin(x) for x in (-1,.5,2)])
    for text,expected_hole in (("y=(x^2-1)/(x-1)",True),("y=1/x",False)):
        p,_,g=plot(text,domain=interval(-2,2))
        assert g["status"]=="plotted",g
        point=1 if expected_hole else 0
        assert all(not c["restriction"]["min"]<=point<=c["restriction"]["max"] for c in g["plot"]["curves"])
        holes=[m for m in g["plot"]["markers"] if m["meaning"]=="hole"]
        assert bool(holes)==expected_hole
        if holes:assert (holes[0]["x"],holes[0]["y"])==(1,2)
        independent_graph(p,g)
    _,_,closed=plot("y=sqrt(x^2-1)",domain=interval(-2,2))
    assert closed["status"]=="plotted" and len(closed["plot"]["curves"])==2
    assert closed["plot"]["curves"][0]["restriction"]["max"]==-1 and closed["plot"]["curves"][1]["restriction"]["min"]==1
    assert native_values(closed,[{"x":-1},{"x":1}])==[0,0]
    p,answer,g=plot("(x-1)*(x-1.0000000001)=0","solve_and_graph")
    assert g["status"]=="plotted" and len(answer["claims"][0]["roots"])==2
    assert len({m["x"] for m in g["plot"]["markers"]})==2
    independent_graph(p,g)
    p,answer,g=plot("(x-1)^2=0","solve_and_graph",domain=interval(1,2,lc=False))
    assert answer["claims"][0]["set_kind"]=="empty" and not g["plot"]["markers"]
    assert g["plot"]["curves"][0]["restriction"]["min"]>1
    p,answer,g=plot("x^4-2*x^3-x^2+6*x-12=0","solve_and_graph")
    assert g["status"]=="plotted" and len(answer["claims"][0]["roots"])==2
    assert all(m["label"].endswith("(approx. position)") for m in g["plot"]["markers"])
    independent_graph(p,g)
    p,_,g=plot("(x^2-1)/(x-1)=2","solve_and_graph")
    assert g["status"]=="plotted" and g["plot"]["exclusions"]==["x ≠ 1"] and not g["plot"]["markers"]
    independent_graph(p,g)

def test_final_native_projection_cannot_change_geometry_or_marker_truth():
    _,_,g=plot("x^2=1","solve_and_graph")
    good=g["plot"];spec=backend_spec(good)
    altered=deepcopy(spec);altered["definition"]["curves"][0]["expression"]="0"
    with pytest.raises(PlotError):verify_native(good,altered)
    altered=deepcopy(good);altered["markers"][0]["y"]=-1
    with pytest.raises(PlotError,match="precision_loss"):verify_native(altered,backend_spec(altered))
    fabricated=deepcopy(good);fabricated["expressions"]=["-1"];fabricated["curves"][0]["expression"]="-1"
    for row in fabricated["points"]:row["y"]=-1
    for row in fabricated["markers"]:row["y"]=-1
    with pytest.raises(PlotError,match="precision_loss"):verify_native(fabricated,backend_spec(fabricated))
    _,_,g=plot("x^2=1","solve_and_graph",choice="two_curves")
    g["plot"]["markers"][0]["y"]=0
    with pytest.raises(PlotError,match="precision_loss"):verify_native(g["plot"],backend_spec(g["plot"]))
    _,_,g=plot("y=(x^2-1)/(x-1)",domain=interval(-2,2))
    g["plot"]["points"]=[pt for pt in g["plot"]["points"] if pt["x"]<1]
    with pytest.raises(PlotError,match="precision_loss"):verify_native(g["plot"],backend_spec(g["plot"]))

def test_historical_plot_receipt_cannot_authorize_new_native_placement():
    from app.assistance.contracts import DraftSnapshot,PlacementPosition
    from app.assistance.placement import _graph
    from app.assistance.state import AssistanceError
    from app.assistance.plot import PLOT_VERSION
    fixture=json.loads((Path(__file__).parent/"fixtures/assistance-s4-plot-fixtures.json").read_text())["valid"][0]["value"]
    old=DraftSnapshot.model_validate_json(json.dumps(fixture)).outcome
    assert old.status=="plot_only" and all(r.engine_version!=PLOT_VERSION for r in old.receipts)
    pos=PlacementPosition(x=100,y=100,width=480,height=360)
    with pytest.raises(AssistanceError):_graph(old,pos,"synthetic-user",0)

def test_real_preview_receipt_and_no_graph_preserves_checked_answer(client,classroom,monkeypatch):
    from test_assistance_s3 import _api_ready,_api_verify,_enable_s3
    from test_assistance_s7 import enabled
    owner,room,*_=classroom
    enabled(monkeypatch);_enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PLOT","1")
    data=payload(text="((x+10^17)-10^17)/x=1");data.update(operation="solve_and_graph")
    ready,_=_api_ready(client,room,owner,data)
    checked,lookup=_api_ready(client,room,owner,_api_verify(data,ready),"verify")
    assert checked["outcome"]["status"]=="exact_checked"
    unsuitable,_=_api_ready(client,room,owner,_preview(data,checked),"preview")
    assert unsuitable["outcome"]["status"]=="no_suitable_graph" and unsuitable["outcome"]["reason"]=="precision_loss"
    assert call(client,room,owner,"status",lookup).json()==checked
    good=payload(text="(x^2+10^17)-10^17=1");good.update(operation="solve_and_graph")
    ready,_=_api_ready(client,room,owner,good)
    checked,_=_api_ready(client,room,owner,_api_verify(good,ready),"verify")
    result,_=_api_ready(client,room,owner,_preview(good,checked),"preview")
    assert result["outcome"]["status"]=="plot_only"
    assert native_values({"plot":result["outcome"]["plot"]},[{"x":-1},{"x":1},{"x":2.5}])==pytest.approx([0,0,5.25])
