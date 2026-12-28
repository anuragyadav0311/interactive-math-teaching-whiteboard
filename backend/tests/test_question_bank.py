"""Verified static question-bank and actual owner-only route coverage."""
from copy import deepcopy
from hashlib import sha256
import importlib.util
import json
from pathlib import Path

import pytest
from app.assistance import question_bank as bank
from app.assistance.state import AssistanceError
from api_helpers import auth_headers
from test_assistance_s1 import classroom
from test_assistance_s3 import _enable_s3

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location("review_question_bank_compiler",ROOT/"docs/question-bank/compile.py")
compiler=importlib.util.module_from_spec(spec)
spec.loader.exec_module(compiler)


def enable(monkeypatch):
    _enable_s3(monkeypatch)
    monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    monkeypatch.setenv("ASSISTANCE_QUESTION_BANK","1")


def test_entire_bank_reproducible_and_independently_certified():
    source=compiler.read_json(compiler.SOURCE)
    actual=compiler.compile_bank(source)
    raw=compiler.canonical_bytes(actual)
    assert raw==compiler.OUTPUT.read_bytes()
    assert sha256(raw).hexdigest()==bank.REVISION
    assert len(actual["questions"])==235
    assert len({r["fingerprint"] for r in actual["questions"]})==235
    assert all(r["answer"] and r["verification"] and r["locator"] for r in actual["questions"])
    assert all("Domain exclusions:" not in " ".join(r["question"]) for r in actual["questions"])
    correction=next(q for q in actual["questions"] if q["id"]=="thompson-1914-xv-1")
    assert correction["review_note"] and all("inconsistent" not in line for line in correction["question"])


def small_bank():
    source=compiler.read_json(compiler.SOURCE)
    source["questions"]=[next(r for r in source["questions"] if r["id"]=="wentworth-1904-72-01")]
    return source


def test_ingestion_rejects_wrong_solutions_unknown_rights_and_unsafe_formulas():
    for key,data in [("expected",["4","8"]),("expressions",["__import__('os')","0"]),
                     ("expressions",["x^2-12*x+27","1"])]:
        source=small_bank();source["questions"][0][key]=data
        with pytest.raises(compiler.ReviewError):compiler.compile_bank(source)
    source=small_bank();source["sources"][0]["rights_url"]="https://example.invalid/not-approved"
    with pytest.raises(compiler.ReviewError):compiler.compile_bank(source)


def test_ingestion_equivalent_equations_dedupe_and_duplicate_locator_rejected():
    source=small_bank();copy=deepcopy(source["questions"][0]);copy.update(id=copy["id"]+"-other",locator="Synthetic duplicate test, not an approved original",expressions=["2*(x^2-12*x+27)","0"])
    source["questions"].append(copy)
    actual=compiler.compile_bank(source)
    assert len(actual["questions"])==1 and actual["duplicate_ids"]==[copy["id"]]
    source["questions"][1]["locator"]=source["questions"][0]["locator"]
    with pytest.raises(compiler.ReviewError):compiler.compile_bank(source)


def test_extended_source_certificates_and_wrong_keys_fail_closed():
    bank=compiler.read_json(compiler.SOURCE)
    review=bank["questions"]
    modes={"limit","area-mean","area-between","improper-area","extrema","projection","prism-volume",
           "pyramid-volume","gcd","lcm","word-vowels","word-same","word-draw","word-cross","positions",
           "binomial","multinomial","dice-match","choose","arrange","choose-product","count-product","multiset","parity"}
    for kind in modes:
        doc=deepcopy(bank)
        row=deepcopy(next(q for q in review if q["kind"]==kind))
        doc["questions"]=[row]
        actual=compiler.compile_bank(doc)
        assert len(actual["questions"])==1
        row["expected"][0]="999999"
        with pytest.raises(compiler.ReviewError):compiler.compile_bank(doc)
    record=next(q for q in review if q["id"]=="whitworth-1886-265")
    assert record["expected"]==["1/6"]
    assert next(q for q in review if q["id"]=="thompson-1914-xviii-5")["expected"]==["4/7","1/21"]


def test_tampered_artifact_rejected_without_loading(monkeypatch,tmp_path):
    bad=tmp_path/"bad.json";bad.write_bytes(compiler.OUTPUT.read_bytes()+b" ")
    monkeypatch.setattr(bank,"FILE",bad)
    with pytest.raises(AssistanceError) as err:bank._read_pinned()
    assert err.value.status==503


def test_exact_coverage_index_and_unique_exclusions():
    cat=bank.catalogue()
    assert cat["count"]==len(cat["matching"])==235 and cat["sources"]==6
    assert sum(r["count"] for r in cat["branches"])==235
    assert not any("answer" in m or "verification" in m for m in cat["matching"])
    assert {b["id"]:b["count"] for b in cat["branches"]}=={'calculus': 95, 'algebra': 61, 'linear-algebra': 37, 'proofs': 24, 'statistics': 18}
    query={"schema_version":1,"revision":cat["revision"],"topic":"geometric-series","tier":"Easy","count":10,"exclude_ids":[]}
    got=bank.select(bank.Query.model_validate(query))
    assert got["available"]==1 and len(got["questions"])==1
    assert got["questions"][0]["id"]=="thompson-1914-xvi-1"
    assert "4/3" in got["questions"][0]["answer"][0]
    query["exclude_ids"]=[got["questions"][0]["id"]]
    empty=bank.select(bank.Query.model_validate(query))
    assert empty["available"]==0 and not empty["questions"]
    query["exclude_ids"]=[];query["topic"]="quadratic-equations";query["tier"]="Easy";query["count"]=5
    first=bank.select(bank.Query.model_validate(query))
    assert len({r["id"] for r in first["questions"]})==5
    query["exclude_ids"]=[r["id"] for r in first["questions"]]
    second=bank.select(bank.Query.model_validate(query))
    assert not set(query["exclude_ids"]) & {r["id"] for r in second["questions"]}
    assert len(second["questions"])==4


def test_private_room_route_flags_auth_strict_payload_and_saved_board(client,classroom,monkeypatch):
    owner,room,writer,viewer,outsider,*_=classroom
    prefix=f"/rooms/{room['room_code']}/assistance/v1/"
    path=prefix+"question-bank"
    host=auth_headers(owner["access_token"])
    cat=bank.catalogue();query={"schema_version":1,"revision":cat["revision"],"topic":"powers","tier":"Challenge","count":5,"exclude_ids":[]}
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    monkeypatch.delenv("ASSISTANCE_QUESTION_BANK",raising=False)
    assert client.get(prefix+"practice",headers=host).json()=={"schema_version":1,"practice":True}
    assert client.get(path,headers=host).status_code==503
    enable(monkeypatch)
    assert client.get(prefix+"practice",headers=host).json()=={"schema_version":1,"practice":True,"question_bank":True}
    for actor,expected in [(writer,403),(viewer,403),(outsider,404)]:
        headers=auth_headers(actor["access_token"])
        assert client.get(path,headers=headers).status_code==expected
        assert client.post(path,headers=headers,json=query).status_code==expected
    receipt=client.get(path,headers=host)
    assert receipt.status_code==200 and receipt.headers["cache-control"]=="private, no-store"
    assert receipt.json()==cat
    for patch in [{"teacher_text":"private slide"},{"schema_version":True},{"count":True},{"count":11},
                  {"exclude_ids":["fake-id"]},{"exclude_ids":["thompson-1914-i-1","thompson-1914-i-1"]},{"topic":"invented"}]:
        assert client.post(path,headers=host,json={**query,**patch}).status_code==422
    assert client.post(path,headers=host,json={**query,"revision":"0"*64}).status_code==409
    assert client.post(path+"?student_name=x",headers=host,json=query).status_code==422
    # Retrieval must not accidentally use the existing generator or mutate room state.
    from app.assistance.practice_jobs import PracticeStore
    def unexpected(*_,**__):raise AssertionError("Generator called by direct retrieval")
    monkeypatch.setattr(PracticeStore,"start",unexpected)
    got=client.post(path,headers=host,json=query)
    assert got.status_code==200,got.text
    assert got.headers["cache-control"]=="private, no-store" and len(got.json()["questions"])==5
    assert not any(q["id"]=="thompson-1914-i-1" for q in got.json()["questions"])
    # Owner's saved lesson remains read-only and usable for the stored bank.
    base=f"/rooms/{room['room_code']}"
    assert client.post(base+"/end/prepare",headers=host).status_code==200
    assert client.post(base+"/end/confirm",headers=host,json={'final_lesson':{'elements':[],'equations':[],'notes':'','base_revision':0}}).status_code==200
    before=client.get(base+"/lesson",headers=host).json()
    assert client.post(path,headers=host,json=query).status_code==200
    assert client.get(base+"/lesson",headers=host).json()==before
    monkeypatch.delenv("ASSISTANCE_QUESTION_BANK",raising=False)
    assert client.post(path,headers=host,json=query).status_code==503
