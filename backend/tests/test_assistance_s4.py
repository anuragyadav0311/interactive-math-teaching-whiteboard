"""S4 independent mathematical/ordinary graph preview acceptance."""
from __future__ import annotations
import pytest
from app.assistance.exact import prepare_exact, ExactInputError
from app.assistance.plot import build_plot


def interval(lo,hi,variable="x",lc=True,uc=True):
    return {"kind":"interval","variable":variable,"lower":str(lo),"upper":str(hi),
            "lower_closed":lc,"upper_closed":uc}


def plot(text,operation="create_graph",variables=("x",),domain=None,choice="residual"):
    problem=prepare_exact(text,operation=operation,variables=variables,
                          domain=domain or {"kind":"reals"})
    return build_plot(problem,choice=choice,units=[])


def test_solved_quadratic_residual_and_two_curves():
    r=plot("x^2-5*x+6=0","solve_and_graph")
    assert r["status"]=="plotted",r
    p=r["plot"]
    assert p["orientation"]=="y=f(x)"
    assert [(m["x"],m["y"],m["meaning"]) for m in p["markers"] if m["meaning"]=="root"]==[(2,0,"root"),(3,0,"root")]
    other=plot("x^2-5*x+6=0","solve_and_graph",choice="two_curves")
    assert len(other["plot"]["curves"])==2
    assert [m["meaning"] for m in other["plot"]["markers"] if m["meaning"]=="intersection"]==["intersection","intersection"]


def test_removable_hole_and_restricted_sqrt_have_no_crossing_segments():
    r=plot("y=(x^2-1)/(x-1)",domain=interval(-2,2))
    assert r["status"]=="plotted",r
    p=r["plot"]
    assert len(p["curves"])==2
    assert p["curves"][0]["restriction"]["max"]<1<p["curves"][1]["restriction"]["min"]
    assert any(m["meaning"]=="hole" and m["x"]==1 and m["y"]==2 for m in p["markers"])
    sq=plot("y=sqrt(x)",domain=interval(-4,4))["plot"]
    assert sq["curves"][0]["restriction"]["min"]==0
    assert sq["curves"][0]["restriction"]["max"]==4


def test_transposed_graph_has_correct_axis_binding_and_steep_view():
    p=plot("x=y^2",variables=("y",),domain=interval(-3,3,"y"))["plot"]
    assert p["orientation"]=="x=f(y)"
    assert p["curves"][0]["expression"]=="y^2"
    assert p["view_x"]["max"]>9 and p["view_y"]["min"] < -3
    steep=plot("y=1000000*x",domain=interval("-.00001",".00001"))["plot"]
    assert steep["view_y"]["min"]< -10<10<steep["view_y"]["max"]
    assert steep["view_x"]["min"]<-.00001<.00001<steep["view_x"]["max"]


def test_actual_translated_paraboloid_range_and_independent_minimum():
    d={"kind":"rectangle","first":interval(-1,5,"x"),"second":interval(-4,2,"y")}
    r=plot("z=(x-2)^2+(y+1)^2+3",variables=("x","y"),domain=d)
    assert r["status"]=="plotted",r
    p=r["plot"];assert p["orientation"]=="z=f(x,y)"
    assert any((m["x"],m["y"],m["z"],m["meaning"])==(2,-1,3,"minimum") for m in p["markers"])
    assert p["view_z"]["min"]<3<p["view_z"]["max"]


def test_no_relation_and_implicit_shape_refuse_safely():
    problem=prepare_exact("1+2",operation="evaluate",variables=[],domain={"kind":"reals"})
    assert build_plot(problem,choice="residual",units=[])["status"]=="no_suitable_graph"
    with pytest.raises(ExactInputError):plot("x^2+y^2=4",variables=("x","y"))


# Appended acceptance coverage; first 64 lines are the original unchanged red fixture.
import math
from copy import deepcopy
from uuid import uuid4


def test_s0_trigonometric_exact_pi_bounds_constant_and_coincident():
    p=plot("y=sin(x)",domain=interval("-pi","pi"))["plot"]
    assert p["domain"]=={"min":-math.pi,"max":math.pi}
    roots=[m["x"] for m in p["markers"] if m["meaning"]=="root"]
    assert roots==pytest.approx([-math.pi,0,math.pi])
    assert {m["y"] for m in p["markers"] if m["meaning"] in ("minimum","maximum")}=={-1,1}
    assert all(-1<=spot["y"]<=1 for spot in p["points"])
    const=plot("y=5",domain=interval(-2,2))["plot"]
    assert all(s["y"]==5 for s in const["points"])
    assert not any(m["meaning"]=="root" for m in const["markers"])
    same=plot("x=x","solve_and_graph",domain=interval(-1,1),choice="two_curves")["plot"]
    assert same["expressions"]==["x","x"] and not same["markers"]
    assert "Coincident" in same["summary"]


def test_s0_reciprocal_no_bridge_pi_preserved_and_default_view_requires_confirmation():
    p=plot("y=1/x",domain=interval(-5,5))["plot"]
    assert len(p["curves"])==2 and p["curves"][0]["restriction"]["max"]<0<p["curves"][1]["restriction"]["min"]
    assert all(s["x"]*s["y"]==pytest.approx(1.) for s in p["points"])
    assert not any(m["meaning"]=="hole" for m in p["markers"])
    assert "x ≠ 0" in p["exclusions"]
    d=plot("y=x^2")["plot"]
    assert d["confirmation_required"] and d["domain"]=={"min":-5,"max":5}
    exact=plot("y=0.10000000000000001*x")["plot"]
    assert exact["expressions"]==["0.10000000000000001*x"]
    with pytest.raises(ExactInputError):plot("y=a*x")
    # π interval extension belongs to explicit graph reads, never changes
    # the previously supported rational checked-solver domain vocabulary.
    with pytest.raises(ExactInputError):
        prepare_exact("x=0",operation="solve",variables=["x"],domain=interval("-pi","pi"))


def test_explicit_offscreen_and_irrational_solution_critical_and_derivative():
    p=plot("x^2-100*x=0","solve_and_graph")["plot"]
    assert p["view_x"]["max"]>100 and p["view_x"]["min"]<0
    assert [m["x"] for m in p["markers"] if m["meaning"]=="root"]==[0,100]
    irrational=plot("x^2-2=0","solve_and_graph")["plot"]
    assert [m["x"] for m in irrational["markers"] if m["meaning"]=="root"]==pytest.approx([-math.sqrt(2),math.sqrt(2)])
    derivative=plot("x^3-3*x","differentiate",domain=interval(-3,3))["plot"]
    assert len(derivative["curves"])==2
    assert "Original" in derivative["curves"][0]["label"] and "Derivative" in derivative["curves"][1]["label"]
    for p in derivative["points"]:
        x=p["x"]
        assert p["y"]==pytest.approx(x**3-3*x if p["series"]==0 else 3*x*x-3)
    critical=plot("x^3-3*x","critical_points",domain=interval(-2,2))["plot"]
    assert {(m["x"],m["y"],m["meaning"]) for m in critical["markers"]}>={(-1,2,"maximum"),(1,-2,"minimum")}
    assert all(m["transfer"]=="private" for m in critical["markers"])


def test_guard_domains_log_tan_steps_reject_unknown_and_3d_points():
    ln=plot("y=ln(x)",domain=interval(-2,3))["plot"]
    assert ln["curves"][0]["restriction"]["min"]>0
    tangent=plot("y=tan(x)",domain=interval(-2,2))["plot"]
    assert len(tangent["curves"])==3
    assert tangent["curves"][0]["restriction"]["max"]< -math.pi/2<tangent["curves"][1]["restriction"]["min"]
    floor=plot("y=floor(x)",domain=interval(-1.5,1.5))["plot"]
    assert len(floor["curves"])==4
    assert floor["curves"][0]["restriction"]["max"] < -1 == floor["curves"][1]["restriction"]["min"]
    # Missing representable segment budget or unproved singular domain stays
    # a clear no-graph result; don't combine separated branches.
    assert plot("y=floor(x)",domain=interval(-10,10))["status"]=="no_suitable_graph"
    assert plot("y=1/sin(x)",domain=interval(-2,2))["status"]=="no_suitable_graph"
    d={"kind":"rectangle","first":interval(-3,3,"x"),"second":interval(-2,2,"y")}
    sphere=plot("z=x^2+y^2",variables=("x","y"),domain=d)["plot"]
    assert any(m["x"]==m["y"]==m["z"]==0 and m["transfer"]=="scene_point" for m in sphere["markers"])
    assert all(pt["z"]==pytest.approx(pt["x"]**2+pt["y"]**2) for pt in sphere["points"])
    from app.assistance.plot import backend_spec
    from app.graph3d.validate import validate_scene_spec
    native=backend_spec(sphere)
    assert not validate_scene_spec(native)
    assert native["definition"]["objects"][1]["kind"]=="point" and native["definition"]["objects"][1]["z"]=="0.0"
    assert plot("z=1/x",variables=("x","y"),domain=d)["status"]=="no_suitable_graph"
    with pytest.raises(ExactInputError):plot("x^2+y^2+z^2=1",variables=("x","y","z"))
    with pytest.raises(ExactInputError):plot("z=x*y",variables=("x","y"),domain=interval(0,1,"x"))


def _preview(data,parent,choice="residual"):
    return {**data,"kind":"preview","request_id":uuid4().hex,"target":{k:parent[k] for k in ("request_id","job_id","input_revision")},
            "confirmed_reading":parent["outcome"]["reading"],"choice":choice}


def test_actual_private_preview_flags_same_tab_checked_parent_and_cancellation(client,monkeypatch):
    from api_helpers import register_account,create_room
    from test_assistance_s1 import call,payload,admit
    from test_assistance_s3 import _api_ready,_api_verify,_enable_s3
    owner=register_account(client,name="Synthetic S4 host",email="s4-host@example.com")
    room=create_room(client,owner["access_token"])
    writer=register_account(client,name="Synthetic S4 writer",email="s4-writer@example.com")
    admit(client,room,owner,writer,write=True)
    _enable_s3(monkeypatch);monkeypatch.delenv("ASSISTANCE_PLOT",raising=False)
    data=payload(text="x^2-5*x+6=0");data["operation"]="solve_and_graph"
    ready,_=_api_ready(client,room,owner,data)
    checked,answer=_api_ready(client,room,owner,_api_verify(data,ready),"verify")
    assert checked["outcome"]["status"]=="exact_checked" and checked["outcome"]["plot"] is None
    req=_preview(data,checked,"two_curves")
    assert call(client,room,owner,"preview",req).status_code==503
    monkeypatch.setenv("ASSISTANCE_PLOT","1")
    assert call(client,room,writer,"preview",req).status_code==403
    assert call(client,room,owner,"preview",{**req,"tab_scope":"b"*64}).status_code==404
    wrong=deepcopy(req);wrong["confirmed_reading"]["domain"]={"kind":"interval","variable":"x","lower":"0","upper":"1","lower_closed":True,"upper_closed":True}
    assert call(client,room,owner,"preview",wrong).status_code==409
    snap,preview_lookup=_api_ready(client,room,owner,req,"preview")
    assert snap["outcome"]["status"]=="plot_only",snap
    assert snap["provenance"]["engine_version"]=="inkplot-private-plot-s4-v2"
    assert snap["expires_at"]<=checked["expires_at"]
    assert snap["outcome"]["plot"]["curves"][0]["expression"]=="x^2-5*x+6"
    assert all(r["claim_id"] is None and r["check_type"]=="plot_validation" for r in snap["outcome"]["receipts"])
    assert call(client,room,owner,"status",answer).json()==checked
    assert call(client,room,owner,"preview",req).json()==snap
    assert call(client,room,writer,"status",preview_lookup).status_code==403
    assert call(client,room,owner,"status",{**preview_lookup,"tab_scope":"b"*64}).status_code==404
    # Cancelling the source answer retires dependent preview, not vice versa.
    assert call(client,room,owner,"cancel",{**answer,"kind":"cancel"}).json()["outcome"]=={"status":"cancelled"}
    assert call(client,room,owner,"status",preview_lookup).status_code==404


def test_actual_private_preview_only_explicit_creation_no_graph_keeps_answer_and_flag(client,monkeypatch):
    from api_helpers import register_account,create_room
    from test_assistance_s1 import call,payload
    from test_assistance_s3 import _api_ready,_api_verify,_enable_s3
    owner=register_account(client,name="Synthetic S4 host",email="s4-host2@example.com")
    room=create_room(client,owner["access_token"])
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PLOT","1")
    data=payload(text="y=(x^2-1)/(x-1)");data.update(operation="create_graph",domain=interval(-2,2))
    ready,reading=_api_ready(client,room,owner,data)
    snap,job=_api_ready(client,room,owner,_preview(data,ready),"preview")
    assert snap["outcome"]["status"]=="plot_only",snap
    assert len(snap["outcome"]["plot"]["curves"])==2
    assert call(client,room,owner,"status",reading).json()==ready
    monkeypatch.delenv("ASSISTANCE_PLOT")
    assert call(client,room,owner,"status",job).status_code==404
    assert call(client,room,owner,"status",reading).json()==ready
    monkeypatch.setenv("ASSISTANCE_PLOT","1")
    d=payload(text="1+2");d.update(operation="evaluate",variables=[])
    r,_=_api_ready(client,room,owner,d)
    valid,lookup=_api_ready(client,room,owner,_api_verify(d,r),"verify")
    assert valid["outcome"]["claims"][0]["value"]=="3"
    unsuitable,_=_api_ready(client,room,owner,_preview(d,valid),"preview")
    assert unsuitable["outcome"]["status"]=="no_suitable_graph",unsuitable
    assert unsuitable["outcome"]["reason"]=="no_relation"
    assert call(client,room,owner,"status",lookup).json()==valid


def test_shared_s4_private_plot_wire_corpus():
    from pathlib import Path
    import json
    from app.assistance.contracts import DraftSnapshot
    fixtures=json.loads((Path(__file__).parent/"fixtures/assistance-s4-plot-fixtures.json").read_text())
    for c in fixtures["valid"]:
        snap=DraftSnapshot.model_validate_json(json.dumps(c["value"]))
        assert snap.outcome.status=="plot_only"
    for c in fixtures["invalid"]:
        with pytest.raises(ValueError):DraftSnapshot.model_validate_json(json.dumps(c["value"]))


def test_s4_exact_current_shared_plot_corpus_not_stale():
    from pathlib import Path
    import json
    from app.assistance.contracts import DraftSnapshot
    fixtures=json.loads((Path(__file__).parent/"fixtures/assistance-s4-plot-fixtures.json").read_text())
    for case in fixtures["valid"]:
        snap=DraftSnapshot.model_validate_json(json.dumps(case["value"]))
        reading=snap.outcome.reading
        p=prepare_exact(reading.expressions[0],operation=reading.operation,variables=reading.variables,
                        domain=reading.domain.model_dump(mode="json"))
        outcome=build_plot(p,choice="two_curves" if case["name"]=="two_sides" else "residual")
        assert outcome["status"]=="plotted"
        assert type(snap.outcome.plot).model_validate(outcome["plot"])==snap.outcome.plot


def test_s4_split_labels_and_open_domain_no_false_periodic_endpoint():
    p=plot("y=(x^2-1)/(x-1)",domain=interval(-2,2))["plot"]
    assert [c["label"] for c in p["curves"]]==["f(x) · x ∈ [-2, 1)","f(x) · x ∈ (1, 2]"]
    assert p["curves"][0]["restriction"]["max"]<1<p["curves"][1]["restriction"]["min"]
    near=plot("y=sin(x)",domain=interval("0.000000000000001",1))["plot"]
    assert not any(m["meaning"]=="root" and m["x"]==0 for m in near["markers"])
    q=plot("x^2-5*x+6=0","solve_and_graph",choice="two_curves")["plot"]
    assert q["intersection_search"]==q["curves"][0]["restriction"]
    repeated=plot("(x-2)^2=0","solve_and_graph",choice="two_curves")["plot"]
    assert "intersection_search" not in repeated


def test_plot_flag_requires_core_and_exact(monkeypatch):
    from app.assistance.flags import load_assistance_flags
    for name in ("CORE","EXACT","PLOT"):
        monkeypatch.delenv("ASSISTANCE_"+name,raising=False)
    assert not load_assistance_flags().plot
    monkeypatch.setenv("ASSISTANCE_PLOT","1")
    assert not load_assistance_flags().plot
    monkeypatch.setenv("ASSISTANCE_CORE","1")
    assert not load_assistance_flags().plot
    monkeypatch.setenv("ASSISTANCE_EXACT","1")
    assert load_assistance_flags().plot


def test_analytic_restricted_roots_independent_of_renderer():
    sq=plot("y=sqrt(x)",domain=interval(-4,4))["plot"]
    assert any(m["meaning"]=="root" and m["x"]==m["y"]==0 for m in sq["markers"])
    assert any(m["meaning"]=="minimum" and m["x"]==m["y"]==0 for m in sq["markers"])
    restricted=plot("y=sqrt(x)",domain=interval(0,4,lc=False))["plot"]
    assert not restricted["markers"] and restricted["curves"][0]["restriction"]["min"]>0
    absolute=plot("x=abs(y-2)",variables=("y",),domain=interval(-3,3,"y"))["plot"]
    assert any(m["meaning"]=="root" and (m["x"],m["y"])==(0,2) for m in absolute["markers"])
    logarithm=plot("y=ln(x)",domain=interval(0,4))["plot"]
    assert any(m["meaning"]=="root" and (m["x"],m["y"])==(1,0) for m in logarithm["markers"])


def test_api_revalidates_actual_server_native_limits_and_keeps_checked_answer(client,monkeypatch):
    from api_helpers import register_account,create_room
    from test_assistance_s1 import call,payload
    from test_assistance_s3 import _api_ready,_api_verify,_enable_s3
    from app.core import limits
    owner=register_account(client,name="Synthetic S4 strict cap",email="s4-cap@example.com")
    room=create_room(client,owner["access_token"])
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PLOT","1")
    data=payload(text="x^2-5*x+6=0");data["operation"]="solve_and_graph"
    ready,_=_api_ready(client,room,owner,data)
    checked,answer=_api_ready(client,room,owner,_api_verify(data,ready),"verify")
    monkeypatch.setattr(limits,"GRAPH_MAX_CURVES",1)
    unsuitable,_=_api_ready(client,room,owner,_preview(data,checked,"two_curves"),"preview")
    assert unsuitable["outcome"]["status"]=="no_suitable_graph",unsuitable
    assert unsuitable["outcome"]["reason"]=="native_validation"
    assert call(client,room,owner,"status",answer).json()==checked


def test_near_rounded_domain_bound_does_not_admit_excluded_math_root():
    almost=plot("y=x-1",domain=interval("1.00000000000000000001",2))["plot"]
    assert not any(m["meaning"]=="root" and m["x"]==1 for m in almost["markers"])
    assert plot("y=(x^2-1)/(x-1)",domain=interval(".99999999999999999999",2))=={"status":"no_suitable_graph","reason":"unsupported_domain"}


def test_actual_isolated_s4_worker_graph_and_recovery():
    import asyncio,json
    from app.assistance.executor import run_subprocess
    from app.assistance.isolation import worker_command
    async def exercise():
        async def job(text,domain,variables):
            body=json.dumps(dict(text=text,operation="create_graph",variables=variables,domain=domain,
                plot_cap=512,plot_literal=10**12,action="plot",choice="residual",units=[],evaluation_point=None)).encode()
            return await run_subprocess(worker_command(),body,deadline=asyncio.get_running_loop().time()+4,active=lambda:True)
        rejected=await job("y=floor(x)",interval(-10,10),["x"])
        assert rejected["status"]=="plot_complete" and rejected["proposal"]["status"]=="no_suitable_graph",rejected
        accepted=await job("y=(x^2-1)/(x-1)",interval(-2,2),["x"])
        assert accepted["status"]=="plot_complete" and accepted["proposal"]["status"]=="plotted",accepted
        assert len(accepted["proposal"]["plot"]["curves"])==2
        assert accepted["checked_claims"] is None
    asyncio.run(exercise())


def test_calculus_preview_preserves_both_curve_holes_and_never_bridges_a_pole():
    result=plot('x^2','differentiate',domain=interval(-2,2))
    assert result['status']=='plotted'
    assert result['plot']['expressions']==['x^2','2*x']
    assert {c['series'] for c in result['plot']['curves']}=={0,1}
    hole=plot('(x^2-1)/(x-1)','differentiate',domain=interval(-2,3))
    assert hole['status']=='plotted'
    p=hole['plot']
    assert p['expressions']==['(x^2-1)/(x-1)','1']
    assert len(p['curves'])==4 and {c['series'] for c in p['curves']}=={0,1}
    assert all(c['restriction']['max']<1 or c['restriction']['min']>1 for c in p['curves'])
    assert {(m['x'],m['y']) for m in p['markers'] if m['meaning']=='hole'}=={(1,2),(1,1)}
    assert all(m['transfer']=='private' for m in p['markers'] if m['meaning']=='hole')
    assert 'x ≠ 1' in p['exclusions']
    pole=plot('1/x','differentiate',domain=interval(-2,2))
    assert pole['status']=='plotted'
    assert all(c['restriction']['max']<0 or c['restriction']['min']>0 for c in pole['plot']['curves'])
    assert not any(m['x']==0 and m['meaning']=='hole' for m in pole['plot']['markers'])


def test_critical_preview_names_stationary_sets_and_excludes_open_endpoint():
    cubic=plot('x^3-3*x','critical_points',domain=interval(-2,2))['plot']
    assert {(m['x'],m['y'],m['meaning']) for m in cubic['markers']}>={(-1,2,'maximum'),(1,-2,'minimum')}
    inflection=plot('x^3','critical_points',domain=interval(-2,2))['plot']
    assert (0,0,'stationary_inflection') in {(m['x'],m['y'],m['meaning']) for m in inflection['markers']}
    linear=plot('2*x+1','critical_points')['plot']
    assert 'No stationary points' in linear['summary'] and not any(m['meaning'] in {'maximum','minimum','stationary_inflection'} for m in linear['markers'])
    constant=plot('4','critical_points')['plot']
    assert 'Every allowed real value is stationary' in constant['summary']
    opened=plot('x^2','critical_points',domain=interval(0,2,lc=False,uc=True))['plot']
    assert all(m['x']!=0 for m in opened['markers']) and any(m['x']==2 and m['meaning']=='endpoint' for m in opened['markers'])
    closed=plot('x^2','critical_points',domain=interval(0,2))['plot']
    assert any(m['x']==0 and m['meaning']=='minimum' for m in closed['markers'])
    assert plot('x^2','differentiate',choice='two_curves')['status']=='no_suitable_graph'
