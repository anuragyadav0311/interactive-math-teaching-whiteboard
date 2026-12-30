"""New teacher notation is explicit; persisted native v1 keeps its old tree."""
import json
from pathlib import Path
import pytest

from app.assistance.exact import ExactInputError, prepare_exact
from app.assistance.checker import check
from app.assistance.recheck import independent_calculation
from app.assistance.semantic_protocol import ambiguous_math_span,source_meaning,is_explicit_math
from app.assistance.handwriting_gateway import normalize_ocr_latex,HandwritingRejected
from app.graphs.grammar import authoring_notation_error,ambiguous_math_span as graph_ambiguous_math_span
from app.graphs.parser import parse_expression
from app.graph3d.evaluate import evaluate as native_evaluate
from app.graphs.validate import legacy_notation_fields, validate_graph_spec
from graph_helpers import curve,graph_spec
from test_graph_validate_api import _teacher
from api_helpers import auth_headers
from test_assistance_s1 import classroom,call,payload

ROWS=json.loads((Path(__file__).parent/"fixtures/math-notation-v1.json").read_text())

@pytest.mark.parametrize("row",ROWS,ids=[row["raw"] for row in ROWS])
def test_authoring_guard_and_untouched_legacy_parser(row):
    raw,span=row["raw"],row["span"]
    assert ambiguous_math_span(raw)==(tuple(span) if span else None)
    assert graph_ambiguous_math_span(raw)==ambiguous_math_span(raw)
    err=authoring_notation_error(raw)
    if span:
        assert err.code=="AMBIGUOUS_NOTATION" and [err.position,err.position+err.length]==span
        assert is_explicit_math(raw)  # never use ambiguity to route to a provider
        with pytest.raises(ExactInputError,match="AMBIGUOUS_NOTATION"):
            prepare_exact(raw,operation="simplify",variables=tuple(row["variables"]),domain={"kind":"reals"})
    else:
        assert err is None
        parsed=parse_expression(raw,variables=tuple(row["variables"]))
        assert parsed.sexpr==row["sexpr"]
        assert native_evaluate(parsed.ast,{"x":2})==pytest.approx(row["valueAtX2"])
    if "legacySexpr" in row:
        parsed=parse_expression(raw,variables=tuple(row["variables"]))
        assert parsed.sexpr==row["legacySexpr"]
        assert native_evaluate(parsed.ast,{"x":2})==pytest.approx(row["legacyValueAtX2"])

def test_checked_explicit_math_and_original_single_script_spans():
    for text,want in (("2^23","8388608"),("2^2^3","256"),("2²","4"),("10^23","100000000000000000000000")):
        p=prepare_exact(text,operation="evaluate",variables=(),domain={"kind":"reals"})
        assert check(p,[])["claims"][0]["value"]==want
        assert independent_calculation(p,[])["verdict"]=="confirmed"
    p=prepare_exact("x^23",operation="differentiate",variables=("x",),domain={"kind":"reals"})
    assert "23*x^22" in check(p,[])["claims"][0]["relation"]
    p=prepare_exact("  x²",operation="differentiate",variables=("x",),domain={"kind":"reals"})
    assert any(t.value=="2" and p.original[t.start:t.end]=="²" for t in p.sides[0].tokens)

def test_bounds_points_and_semantic_sources_refuse_unsafe_powers():
    with pytest.raises(ExactInputError,match="AMBIGUOUS_NOTATION"):
        prepare_exact("x+1",operation="evaluate",variables=("x",),domain={"kind":"reals"},evaluation_point={"variable":"x","value":"2²³"})
    with pytest.raises(ExactInputError,match="AMBIGUOUS_NOTATION"):
        prepare_exact("x=1",operation="solve",variables=("x",),domain={"kind":"interval","variable":"x","lower":"2²3","upper":"10","lower_closed":True,"upper_closed":True})
    with pytest.raises(ValueError,match="full exponent"):source_meaning("Differentiate x²³")
    assert source_meaning("Differentiate x^23")["formula"]=="x^23"
    assert source_meaning("Differentiate x².")["formula"]=="x^2"
    assert normalize_ocr_latex("x¹³")=="x^(13)"
    for text in ("x¹3","x².5","2³^2","x^2²"):
        with pytest.raises(HandwritingRejected):normalize_ocr_latex(text)

def test_validated_authoring_endpoint_does_not_reinterpret_legacy(client):
    headers=auth_headers(_teacher(client)["access_token"])
    for row in ROWS:
        response=client.post("/graphs/validate",json={"expression":row["raw"]},headers=headers)
        assert response.status_code==200
        assert response.json()["valid"] is (row["span"] is None),row
        if row["span"]:assert response.json()["errors"][0]["code"]=="AMBIGUOUS_NOTATION"
    spec=graph_spec(curves=[curve("x²³")])
    assert not validate_graph_spec(spec)  # old read/export/persistence contract
    assert len(legacy_notation_fields(spec))==1
    assert not legacy_notation_fields({**spec,"schemaVersion":999})
    assert not legacy_notation_fields({**spec,"definition":{"curves":[None]}})
    assert not legacy_notation_fields(None)
    spec["definition"]["curves"][0]["expression"]="x^23"
    assert not legacy_notation_fields(spec)

def test_actual_preparation_verification_and_recheck_refuse_unresolved_unicode(client,classroom,monkeypatch):
    from test_assistance_s3 import _api_ready,_api_verify
    from test_assistance_s7 import enabled,recheck
    owner,room,*_=classroom
    enabled(monkeypatch)
    bad=payload(text="2²³");bad.update(operation="evaluate",variables=[])
    refused,_=_api_ready(client,room,owner,bad)
    assert refused["outcome"]["status"]=="clarification_needed"
    assert "full exponent" in refused["outcome"]["missing"][0]
    assert "claims" not in refused["outcome"]
    good=payload(text="2^23");good.update(operation="evaluate",variables=[])
    ready,_=_api_ready(client,room,owner,good)
    assert ready["outcome"]["status"]=="reading_ready"
    badverify=_api_verify(good,ready)
    badverify["source"]={**badverify["source"],"text":"2²³"}
    assert call(client,room,owner,"verify",badverify).status_code==409
    answer,old=_api_ready(client,room,owner,_api_verify(good,ready),"verify")
    assert answer["outcome"]["status"]=="exact_checked" and answer["outcome"]["claims"][0]["value"]=="8388608"
    recon=recheck(good,answer,"reading",source={**good["source"],"source_version":2,"text":"2²³"})
    revised,_=_api_ready(client,room,owner,recon,"recheck")
    assert revised["outcome"]["status"]=="clarification_needed" and "claims" not in revised["outcome"]
    assert call(client,room,owner,"status",old).json()["outcome"]=={"status":"stale"}

def test_legacy_saved_native_graph_exact_history_roundtrip_and_fresh_refusal(client):
    from copy import deepcopy
    from uuid import uuid4
    from app.database import session
    from app.database.models import Lesson
    from app.graphs.validate import build_meta,canonical_graph,graph_model,utc_now_iso
    from test_graph_events import _setup,_snapshot
    from ws_helpers import room_socket,receive_until_type
    owner,room,student=_setup(client)
    token=owner["access_token"];headers=auth_headers(token)
    spec=graph_spec(curves=[curve("x²³")])
    # Synthetic pre-upgrade database fixture; the old v1 parser/canonical
    # function retains the original raw expression. No mutation of live data.
    canonical=canonical_graph(graph_model(spec),meta=build_meta(created_by=owner["user"]["id"],created_at=utc_now_iso(),updated_by=None,updated_at=None,revision=1))
    with session.SessionLocal() as db:
        db.add(Lesson(room_id=room["id"],title="Legacy formula fixture",created_by=owner["user"]["id"],schema_version=3,revision=1,board_state_json="[]",equations_json="[]",graphs_json=json.dumps([canonical]),graph_annotations_json="[]",notes=""))
        db.commit()
    url=f"/rooms/{room['room_code']}/lesson"
    original=client.get(url,headers=headers).json()
    assert original["graphs"][0]["definition"]["curves"][0]["expression"]=="x²³"
    with room_socket(client,room["room_code"],token) as host:
        initial=receive_until_type(host,"BOARD_SNAPSHOT")["payload"]
        raw=initial["graphs"][0]
        assert raw["definition"]["curves"][0]["expression"]=="x²³"
        with room_socket(client,room["room_code"],student["access_token"]) as peer:
            receive_until_type(peer,"BOARD_SNAPSHOT")
            fresh=graph_spec(curves=[curve("x²³")])
            host.send_json({"type":"GRAPH_CREATED","payload":{"graph":fresh}})
            assert receive_until_type(host,"ERROR")["payload"]["errors"][0]["code"]=="AMBIGUOUS_NOTATION"
            explicit=deepcopy(raw);explicit["definition"]["curves"][0]["expression"]="x^23"
            host.send_json({"type":"GRAPH_UPDATED","payload":{"graph":explicit,"baseRevision":raw["meta"]["revision"],"operationId":uuid4().hex}})
            updated=receive_until_type(peer,"GRAPH_UPDATED")["payload"]["graph"]
            assert updated["definition"]["curves"][0]["expression"]=="x^23"
            _=receive_until_type(host,"GRAPH_UPDATE_ACK")
            bad=deepcopy(updated);bad["definition"]["curves"][0]["expression"]="x³²"
            host.send_json({"type":"GRAPH_UPDATED","payload":{"graph":bad,"baseRevision":updated["meta"]["revision"]}})
            assert receive_until_type(host,"ERROR")["payload"]["errors"][0]["code"]=="AMBIGUOUS_NOTATION"
            host.send_json({"type":"GRAPH_UPDATED","payload":{"graph":raw,"baseRevision":updated["meta"]["revision"],"operationId":uuid4().hex}})
            undone=receive_until_type(peer,"GRAPH_UPDATED")["payload"]["graph"]
            assert undone["definition"]["curves"][0]["expression"]=="x²³"
            assert _snapshot(peer)["graphs"][0]["meta"]["revision"]==undone["meta"]["revision"]
            badsave=client.put(url,headers=headers,json={"schema_version":3,"elements":[],"equations":[],"graphs":[fresh],"notes":"","base_revision":1})
            assert badsave.status_code==422
            saved=client.put(url,headers=headers,json={"schema_version":3,"elements":[],"equations":[],"graphs":[undone],"notes":"","base_revision":1})
            assert saved.status_code==200,saved.text
    reopened=client.get(url,headers=headers).json()
    assert reopened["graphs"][0]["definition"]["curves"][0]["expression"]=="x²³"
