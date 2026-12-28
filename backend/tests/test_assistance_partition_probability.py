"""Independent equal-ticket enumeration for bounded conditional probabilities."""
from fractions import Fraction as F
from math import lcm

import pytest

from app.assistance.partition_probability import PartitionError,parse_partition,solve_partition,verify_partition_result
from app.assistance.practice import TIERS,candidate,eligible,fingerprint
from app.assistance.practice_corpus import corpus_candidate,load_sections
from test_assistance_s1 import classroom,call,SCOPE_B
from test_assistance_s3 import _enable_s3
from test_assistance_s11 import action,start,wait

TOPIC='conditional-and-bayes-probability'
SOURCE='laplace-1902-conditional-probability'
def example(kind,prior,marked,target):return {'kind':kind,'priors':prior,'rates':marked,'target':target}
JOINT=example('joint',['1/3','2/3'],['3/4','1/2'],0)
TOTAL=example('total',['1/3','2/3'],['3/4','1/2'],None)
BAYES=example('posterior',['1/6','1/3','1/2'],['1/2','1/4','3/4'],2)

@pytest.mark.parametrize('raw,answer',[ (JOINT,'1/4'),(TOTAL,'7/12'),(BAYES,'9/13'),
    ({**BAYES,'rates':['0','1/4','3/4'],'target':0},'0'),
    ({**TOTAL,'rates':['0','0']},'0'),({**TOTAL,'rates':['1','1']},'1')])
def test_exact_known_values(raw,answer):
    t=parse_partition(raw);p=solve_partition(t)
    assert p['answer']==answer and verify_partition_result(t,p)==p
    for bad in ({**p,'answer':'-1'},{**p,'marked':'5/2'},{**p,'schema_version':True},{**p,'untrusted':'yes'}):
        with pytest.raises(PartitionError):verify_partition_result(t,bad)

@pytest.mark.parametrize('raw',[
    {**JOINT,'target':True},{**TOTAL,'target':0},{**JOINT,'target':3},
    {**JOINT,'priors':['1/3','1/3']},{**JOINT,'rates':['1/0','1/2']},
    {**TOTAL,'priors':['0','1']},{**TOTAL,'rates':['1','2']},
    {**BAYES,'rates':['0','0','0']},{**BAYES,'rates':['1/2','2/3']},
    {**JOINT,'anything':'not a permitted field'},
])
def test_invalid_and_zero_evidence(raw):
    with pytest.raises(PartitionError):parse_partition(raw)

def independent_enumerator(t):
    selector=lcm(*(p.denominator for p in t.priors));sample=lcm(*(x.denominator for x in t.rates))
    pool=[i for i,p in enumerate(t.priors) for _ in range(int(p*selector))]
    observed=per_group=0
    for g in pool:
        for s in range(sample):
            if F(s,sample)<t.rates[g]:
                observed+=1
                if g==t.target:per_group+=1
    assert len(pool)==selector
    if t.kind=='joint':ans=F(per_group,selector*sample)
    elif t.kind=='total':ans=F(observed,selector*sample)
    else:ans=F(per_group,observed)
    return str(ans),str(F(observed,selector*sample))

@pytest.mark.parametrize('tier',TIERS)
@pytest.mark.parametrize('book',[False,True])
def test_exact_independent_tickets(tier,book):
    for seed in (0,1,137,20261228):
        used=set()
        for i in range(10):
            for attempt in range(8):
                item=corpus_candidate(load_sections()[SOURCE],tier,seed,i,0,attempt) if book else candidate('partition-probability',tier,seed,i,0,attempt)
                f=fingerprint(item)
                if not f in used:break
            else:pytest.fail('probability source exhausted')
            used.add(f);assert eligible(item,'partition-probability',tier) and not eligible(item,'probability',tier)
            t=item.partition;checked=verify_partition_result(t,solve_partition(t))
            assert (checked['answer'],checked['marked'])==independent_enumerator(t)

@pytest.mark.parametrize('tier,d',[('Easy',JOINT),('Standard',TOTAL),('Challenge',BAYES)])
def test_actual_private_tiers_and_edit(client,classroom,monkeypatch,tier,d):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    raw=start(families=['partition-probability'],tier=tier,seed=137,curriculum_topic_id=TOPIC)
    for person,status in ((writer,403),(viewer,403),(outsider,404)):assert call(client,room,person,'practice',raw).status_code==status
    initial=call(client,room,owner,'practice',raw)
    assert initial.status_code==200 and initial.headers['cache-control']=='private, no-store'
    job=wait(client,room,owner,initial.json())
    assert job['status']=='ready' and job['verified_count']==5 and job['source_section_id']==SOURCE
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    item=job['items'][0];ids=dict(item_id=item['item_id'],revision=item['revision'])
    assert call(client,room,owner,'practice',action(job,'edit',**ids,partition={**d,'answer':'fake'})).status_code==422
    changed=call(client,room,owner,'practice',action(job,'edit',**ids,partition=d))
    assert changed.status_code==200 and not changed.json()['items'][0]['keys']
    revised=wait(client,room,owner,changed.json())
    assert revised['status']=='ready' and revised['items'][0]['keys'][0]['partition_checked']==solve_partition(parse_partition(d))
    assert call(client,room,owner,'practice',action(revised,'cancel')).json()['status']=='cancelled'
