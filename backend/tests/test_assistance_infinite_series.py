"""Bounded real infinite series: exact sums and categorical divergence."""
import asyncio
import json
from fractions import Fraction as F

import pytest
from sympy import Rational, Symbol, limit, log, oo, summation

from app.assistance.infinite_series import SeriesError, parse_series, solve_series, verify_series_result
from app.assistance.practice import TIERS, candidate, eligible, fingerprint
from app.assistance.practice_corpus import corpus_candidate, load_sections
from test_assistance_s1 import classroom, call, SCOPE_B
from test_assistance_s3 import _enable_s3
from test_assistance_s11 import action, start, wait

GEO="hardy-1921-geometric-series"
PS="hardy-1921-p-series"
TOPIC="geometric-and-p-series"
EASY=dict(kind="positive_geometric",first="7",ratio="1/3")
STANDARD=dict(kind="signed_geometric",first="5",ratio="-1")
CHALLENGE=dict(kind="p_series",power="1")


@pytest.mark.parametrize("task,converges,reason,value",[
    (EASY,True,"geometric_converges","21/2"),
    ({**EASY,"ratio":"0"},True,"geometric_converges","7"),
    ({**STANDARD,"ratio":"-299/200"},False,"alternating_growing_terms",None),
    ({**STANDARD,"ratio":"1"},False,"constant_nonzero_terms",None),
    ({**STANDARD,"ratio":"9/8"},False,"growing_terms",None),
    (STANDARD,False,"alternating_unit_ratio",None),
    ({**STANDARD,"first":"-4","ratio":"-255/256"},True,"geometric_converges","-1024/511"),
    (CHALLENGE,False,"harmonic",None),
    ({**CHALLENGE,"power":"255/256"},False,"p_below_one",None),
    ({**CHALLENGE,"power":"0"},False,"terms_do_not_decay",None),
    ({**CHALLENGE,"power":"-1/8"},False,"terms_do_not_decay",None),
    ({**CHALLENGE,"power":"257/256"},True,"p_above_one",None),
])
def test_boundaries_and_false_receipt(task,converges,reason,value):
    t=parse_series(task);proof=solve_series(t)
    assert (proof["converges"],proof["reason"],proof["sum"])==(converges,reason,value)
    assert verify_series_result(t,proof)==proof
    for bad in ({**proof,"converges":not converges},{**proof,"converges":int(converges)},{**proof,"reason":"stale"},
                {**proof,"sum":"0"},{**proof,"task":{**proof["task"],"limit":100}},{**proof,"schema_version":True}):
        with pytest.raises(SeriesError):verify_series_result(t,bad)


@pytest.mark.parametrize("bad",[
    {**EASY,"first":"0"},{**EASY,"first":"65"},{**EASY,"ratio":"-1/2"},{**EASY,"ratio":"1"},
    {**EASY,"first":"1/2"},{**EASY,"ratio":"0/0"},{**STANDARD,"ratio":"9"},{**CHALLENGE,"power":"13"},
    {**CHALLENGE,"power":"3.1"},{**CHALLENGE,"first":"2"},{**CHALLENGE,"kind":[]},
])
def test_outside_exact_engine_rejected(bad):
    with pytest.raises(SeriesError):parse_series(bad)


@pytest.mark.parametrize("tier",TIERS)
@pytest.mark.parametrize("source",[False,True])
def test_original_and_source_sets_have_exact_independent_math(tier,source):
    x=Symbol("x",positive=True)
    used_reasons=set()
    for seed in (0,1,137,20261228):
        signatures=set()
        for i in range(10):
            for attempt in range(8):
                item=corpus_candidate(load_sections()[PS if tier=="Challenge" else GEO],tier,seed,i,0,attempt) if source else candidate("infinite-series",tier,seed,i,0,attempt)
                sig=fingerprint(item)
                if sig not in signatures:break
            else:pytest.fail("Duplicate model ran out of bounded variants")
            signatures.add(sig)
            assert eligible(item,"infinite-series",tier) and not eligible(item,"finite-sequences",tier)
            t=item.series;proof=verify_series_result(t,solve_series(t));used_reasons.add(proof["reason"])
            if t.kind=="p_series":
                p=Rational(t.parameter)
                integral=log(x) if p==1 else (x**(1-p)-1)/(1-p)
                # Exercise the indefinite upper bound with an external exact limit engine.
                # n=1 and nonpositive exponents are included as divergence controls.
                assert proof["converges"]==bool(limit(integral,x,oo).is_finite) and proof["sum"] is None
            else:
                m=8
                partial=sum((t.first*t.parameter**k for k in range(m)),F(0))
                if proof["converges"]:
                    # Partial sum plus the exact scaled tail matches the receipt.
                    assert F(proof["sum"])==partial/(1-t.parameter**m)
                else:
                    assert abs(t.first*t.parameter**m)>=abs(t.first) and proof["sum"] is None
    if tier=="Standard":assert used_reasons=={"geometric_converges","alternating_unit_ratio","constant_nonzero_terms","growing_terms","alternating_growing_terms"}
    if tier=="Challenge":assert used_reasons=={"p_above_one","harmonic","p_below_one","terms_do_not_decay"}


def test_independent_sympy_exact_geometric_summation_examples():
    n=Symbol("n",integer=True,nonnegative=True)
    for a,r in ((7,"1/3"),(-4,"-1/2"),(3,"0"),(2,"5/6")):
        got=solve_series(parse_series(dict(kind="signed_geometric",first=str(a),ratio=r)))
        assert got["sum"]==str(summation(Rational(a)*Rational(r)**n,(n,0,oo)))


@pytest.mark.parametrize("tier,task,reason",[("Easy",EASY,"geometric_converges"),("Standard",STANDARD,"alternating_unit_ratio"),("Challenge",{**CHALLENGE,"power":"255/256"},"p_below_one")])
def test_actual_owner_edits_and_replay(client,classroom,monkeypatch,tier,task,reason):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    request=start(families=["infinite-series"],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for user,code in ((writer,403),(viewer,403),(outsider,404)):
        assert call(client,room,user,"practice",request).status_code==code
    response=call(client,room,owner,"practice",request);assert response.status_code==200,response.text
    assert response.headers["cache-control"]=="private, no-store"
    job=wait(client,room,owner,response.json())
    assert job["status"]=="ready" and job["verified_count"]==5 and job["source_section_id"]==(PS if tier=="Challenge" else GEO)
    assert call(client,room,owner,"practice",action(job,"status",tab_scope=SCOPE_B)).status_code==404
    for item in job["items"]:
        assert verify_series_result(parse_series(item["problem"]["series"]),item["keys"][0]["series_checked"])
    first=job["items"][0];args=dict(item_id=first["item_id"],revision=first["revision"])
    assert call(client,room,owner,"practice",action(job,"edit",**args,series={**task,"sum":"0"})).status_code==422
    if tier=="Challenge":
        # The generated third slot is already p=1. A second identical
        # harmonic problem must be refused rather than silently counted.
        repeated=call(client,room,owner,"practice",action(job,"edit",**args,series=CHALLENGE))
        assert repeated.status_code==200
        job=wait(client,room,owner,repeated.json())
        first=job["items"][0];args=dict(item_id=first["item_id"],revision=first["revision"])
        assert job["status"]=="partial" and first["reason"]=="duplicate_or_source_copy" and not first["keys"]
    authored=action(job,"edit",**args,series=task)
    response=call(client,room,owner,"practice",authored)
    assert response.status_code==200 and not response.json()["items"][0]["keys"]
    checked=wait(client,room,owner,response.json())
    assert checked["status"]=="ready" and checked["items"][0]["keys"][0]["series_checked"]["reason"]==reason
    assert call(client,room,owner,"practice",authored).json()["items"][0]==checked["items"][0]
    assert call(client,room,owner,"practice",action(checked,"cancel")).json()["status"]=="cancelled"


def test_forged_worker_never_releases_harmonic_sum(monkeypatch):
    from app.assistance.access import AccessIdentity
    from app.assistance.practice_jobs import PracticeStore,parse
    from app.assistance.state import PrivateScope
    _enable_s3(monkeypatch);monkeypatch.setenv("ASSISTANCE_PRACTICE","1")
    request=start(families=["infinite-series"],tier="Challenge")
    scope=PrivateScope.from_access(AccessIdentity("owner","room",1),request["tab_scope"])
    async def run():
        class Forged:
            def submit(self,payload,active,complete):
                assert payload["action"]=="check_series" and set(payload)=={"action","series"}
                proof=solve_series(parse_series(payload["series"]))
                proof["sum"]="1"
                asyncio.create_task(complete({"status":"checked","checked":proof}))
        async def auth():return True
        store=PracticeStore()
        job=store.start(scope,parse(json.dumps(request).encode()),Forged(),auth)
        await next(iter(store.tasks))
        result=store.act(scope,parse(json.dumps(action(job,"status")).encode()),Forged(),auth)
        assert result["status"]=="partial" and result["verified_count"]==0 and all(not i["keys"] for i in result["items"])
        await store.close()
    asyncio.run(run())
