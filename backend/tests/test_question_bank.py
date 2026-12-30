"""Verified static question-bank and actual owner-only route coverage."""
from copy import deepcopy
from collections import Counter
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
    assert len(actual["questions"])==544
    assert len({r["fingerprint"] for r in actual["questions"]})==544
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
    modes.update(compiler.ENGINEERING_KINDS,compiler.SIGNAL_KINDS,compiler.STAT_KINDS,{"continuity-nature","implicit-derivative","telescoping-series","determinant","determinant-proof","system3"})
    for kind in modes:
        doc=deepcopy(bank)
        row=deepcopy(next(q for q in review if q["kind"]==kind))
        doc["questions"]=[row]
        actual=compiler.compile_bank(doc)
        assert len(actual["questions"])==1
        row["expected"][0]="jump" if kind=="continuity-nature" else "9999.99" if "." in row["expected"][0] else "999999"
        with pytest.raises(compiler.ReviewError):compiler.compile_bank(doc)
    record=next(q for q in review if q["id"]=="whitworth-1886-265")
    assert record["expected"]==["1/6"]
    assert next(q for q in review if q["id"]=="thompson-1914-xviii-5")["expected"]==["4/7","1/21"]
    assert next(q for q in review if q["id"]=="lane-web-2-normal-12")["expected"]==["0.2037","0.2049"]


def test_exact_johnson_source_subparts_independently_certified_and_wrong_keys_refused():
    doc=compiler.read_json(compiler.SOURCE)
    records=[r for r in doc["questions"] if r["source_id"]=="johnson-ee-2016"]
    assert len(records)==16 and len({r["locator"] for r in records})==16
    assert {r["kind"] for r in records}==compiler.SIGNAL_KINDS
    assert Counter(r["topic"] for r in records)=={
        "eng-dtft":4,"eng-dft":2,"eng-discrete-transfer":4,"eng-discrete-impulse":3,"eng-discrete-filter-output":3}
    for record in records:
        case=deepcopy(doc);case["questions"]=[deepcopy(record)]
        assert len(compiler.compile_bank(case)["questions"])==1
        case["questions"][0]["expected"][0]="999999"
        with pytest.raises(compiler.ReviewError):compiler.compile_bank(case)
    # A numerically/algebraically canceled hole at another unit-circle
    # frequency is not the direct finite source spectrum or transfer.
    for row_id,hole in [("5-9a","z-1"),("5-15a","z+1"),("5-23a","z+1")]:
        case=deepcopy(doc)
        row=deepcopy(next(r for r in records if r["id"]=="johnson-ee-2016-"+row_id))
        row["expected"][0]+="+("+hole+")/("+hole+")-1"
        case["questions"]=[row]
        with pytest.raises(compiler.ReviewError):compiler.compile_bank(case)
    # Rights and author must not be treated as interchangeable with any
    # other already approved source. Existing source metadata is untouched.
    for field,value in [("rights_url","https://creativecommons.org/licenses/by/3.0/hk/"),
                        ("rights","Public domain"),("author","Other author"),("edition","other edition")]:
        case=deepcopy(doc);case["questions"]=[records[0]]
        next(r for r in case["sources"] if r["id"]=="johnson-ee-2016")[field]=value
        with pytest.raises(compiler.ReviewError):compiler.compile_bank(case)
    cat=bank.catalogue()
    actual={t["id"]:t["counts"] for t in cat["topics"] if t["id"] in {r["topic"] for r in records}}
    assert actual=={
        "eng-dtft":{"Easy":1,"Standard":2,"Challenge":1},
        "eng-dft":{"Easy":0,"Standard":0,"Challenge":2},
        "eng-discrete-transfer":{"Easy":1,"Standard":2,"Challenge":1},
        "eng-discrete-impulse":{"Easy":1,"Standard":2,"Challenge":0},
        "eng-discrete-filter-output":{"Easy":1,"Standard":2,"Challenge":0}}
    for t,counts in actual.items():
        for tier,count in counts.items():
            query={"schema_version":1,"revision":cat["revision"],"topic":t,"tier":tier,"count":10,"exclude_ids":[]}
            result=bank.select(bank.Query.model_validate(query))
            assert result["available"]==len(result["questions"])==count
            assert all(q["source"]["author"]=="Don H. Johnson" and q["source"]["rights"].startswith("CC BY 1.0 Generic") and q["answer"] for q in result["questions"])
            query["exclude_ids"]=[q["id"] for q in result["questions"]]
            refused=bank.select(bank.Query.model_validate(query))
            assert refused["available"]==0 and refused["questions"]==[]


def test_bulk_author_subparts_exact_answer_and_all_topic_tiers():
    doc=compiler.read_json(compiler.SOURCE)
    rows=[r for r in doc['questions'] if r['kind']=='bulk-linear-exact']
    assert len(rows)==118 and len({r['locator'] for r in rows})==118
    assert Counter(r['tier'] for r in rows)=={'Easy':24,'Standard':68,'Challenge':26}
    assert Counter(r['topic'] for r in rows)=={'bulk-vector-norm':20,'bulk-linear-matrix-arith':28,'bulk-linear-inverse':18,'bulk-linear-rref':22,'bulk-determinants-foundation':17,'bulk-linear-mapping':7,'bulk-vector-projection':6}
    topics={t['id']:t for t in doc['topics']}
    for r in rows:
        assert compiler.verify(r,topics[r['topic']])['answer']
        wrong=deepcopy(r);wrong['expected']=['999999']
        with pytest.raises(compiler.ReviewError):compiler.verify(wrong,topics[r['topic']])
    for key,value in [('source_id','thompson-1914'),('locator','Unknown source'),('note','Invented variant')]:
        wrong=deepcopy(rows[0]);wrong[key]=value
        with pytest.raises(compiler.ReviewError):compiler.verify(wrong,topics[wrong['topic']])
    cat=bank.catalogue();pools=Counter((r['topic'],r['tier']) for r in rows)
    for topic in {r['topic'] for r in rows}:
        for tier in bank.TIERS:
            query={'schema_version':1,'revision':cat['revision'],'topic':topic,'tier':tier,'count':10,'exclude_ids':[]}
            result=bank.select(bank.Query.model_validate(query));n=pools[topic,tier]
            assert result['available']==n and len(result['questions'])==min(10,n)
            assert all(q['source']['author']=='Jiří Lebl' and q['source']['rights'].startswith('CC BY-SA 4.0') and q['answer'] for q in result['questions'])
            query['exclude_ids']=[q['id'] for q in result['questions']]
            other=bank.select(bank.Query.model_validate(query))
            assert other['available']==n-len(query['exclude_ids']) and not {q['id'] for q in other['questions']} & set(query['exclude_ids'])


def test_tampered_artifact_rejected_without_loading(monkeypatch,tmp_path):
    bad=tmp_path/"bad.json";bad.write_bytes(compiler.OUTPUT.read_bytes()+b" ")
    monkeypatch.setattr(bank,"FILE",bad)
    with pytest.raises(AssistanceError) as err:bank._read_pinned()
    assert err.value.status==503


def test_loaded_legacy_catalogue_refuses_changed_file_and_verifies_exact_restoration(monkeypatch,tmp_path):
    original=bank.FILE.read_bytes();target=tmp_path/'legacy-copy.json';target.write_bytes(original)
    monkeypatch.setattr(bank,'FILE',target)
    assert bank.catalogue()['revision']==bank.REVISION
    target.write_bytes(original+b' ')
    with pytest.raises(AssistanceError) as err:bank.catalogue()
    assert err.value.status==503
    target.write_bytes(original)
    assert bank.catalogue()['revision']==bank.REVISION


def test_exact_coverage_index_and_unique_exclusions():
    cat=bank.catalogue()
    assert cat["count"]==len(cat["matching"])==544 and cat["sources"]==15
    assert sum(r["count"] for r in cat["branches"])==544
    assert {r["id"]:r["branches"]["engineering"] for r in cat["source_summary"] if r["branches"]["engineering"]}=={
        "chasnov-ode-2022":19,"chasnov-vector-2022":10,"chasnov-matrix-2022":16,"chasnov-numerical-2022":8,"lebl-diffyqs-2026":51,"lebl-ca-2026":8,"johnson-ee-2016":16}
    assert sum(r["count"] for r in cat["source_summary"])==544
    assert all(set(r)=={"id","count","branches","source"} and "answer" not in r["source"] for r in cat["source_summary"])
    assert not any("answer" in m or "verification" in m for m in cat["matching"])
    source=json.loads(compiler.OUTPUT.read_bytes())
    pools=Counter((q["topic"],q["tier"]) for q in source["questions"])
    for t in cat["topics"]:
        assert t["counts"]=={tier:pools[t["id"],tier] for tier in bank.TIERS}
    assert all(t["branch"] in bank.BRANCHES for t in cat["topics"])
    # Matrix matching strings must contain their actual operands, not the
    # generic instruction shared by other source problems.
    matched=next(m for m in cat["matching"] if m["id"]=="dickson-1922-126-3")
    assert "2, 7, 3" in matched["expressions"][0] and "Evaluate the determinant." not in matched["expressions"]
    assert len({tuple(m["expressions"]) for m in cat["matching"] if m["id"].startswith("dickson-1922-")})==13
    assert {b["id"]:b["count"] for b in cat["branches"]}=={'calculus': 110, 'algebra': 61, 'linear-algebra': 168, 'proofs': 24, 'statistics': 53, 'engineering': 128}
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


def test_review_only_pack_staging_does_not_activate_or_overwrite(tmp_path):
    spec=importlib.util.spec_from_file_location("review_stage_pack",ROOT/"docs/question-bank/stage_pack.py")
    stager=importlib.util.module_from_spec(spec);spec.loader.exec_module(stager)
    full=compiler.read_json(compiler.SOURCE);before=compiler.OUTPUT.read_bytes()
    base=deepcopy(full)
    last=base["questions"].pop()
    pack={"schema":1,"sources":[],"topics":[],"questions":[last]}
    candidate,receipt=stager.stage(base,pack)
    assert candidate==full and receipt["prior_count"]==len(full["questions"])-1
    assert receipt["new_count"]==1 and receipt["merged_count"]==len(full["questions"]) and receipt["activated"] is False
    target=tmp_path/"candidate-review.json";stager.save_new(target,candidate)
    assert compiler.read_json(target)==full
    with pytest.raises(FileExistsError):stager.save_new(target,candidate)
    alias=tmp_path/"alias.json";alias.symlink_to(compiler.OUTPUT)
    with pytest.raises(stager.compiler.ReviewError):stager.save_new(alias,candidate)
    with pytest.raises(stager.compiler.ReviewError):stager.stage(full,pack)
    changed=deepcopy(pack);changed["questions"][0]["expected"][0]="999999"
    with pytest.raises(stager.compiler.ReviewError):stager.stage(base,changed)
    changed=deepcopy(pack);changed["sources"]=[{**full["sources"][0],"title":"Changed edition"}]
    with pytest.raises(stager.compiler.ReviewError):stager.stage(base,changed)
    changed=deepcopy(pack);changed["questions"][0]["id"]+="duplicate";changed["questions"][0]["locator"]+=" altered"
    with pytest.raises(stager.compiler.ReviewError):stager.stage(full,changed)
    assert compiler.OUTPUT.read_bytes()==before
