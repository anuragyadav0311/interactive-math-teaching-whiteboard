"""Analytical, independent statistical-library oracle and bounded proof tests."""
from copy import deepcopy
from fractions import Fraction as F
from random import Random
from pathlib import Path
import json,statistics
import pytest
from app.assistance.descriptive_stats import parse_stats,solve_stats,verify_stats_result,StatsError
from app.assistance.practice import Candidate,eligible,fingerprint,candidate
from app.assistance.practice_corpus import load_sections,corpus_candidate

FIXTURE=Path(__file__).with_name('fixtures')/'assistance-descriptive-stats-proofs.json'

@pytest.mark.parametrize('kind,values,expected',[
    ('center_range',['8','-3','4','8','6'],('23/5','6','11',None,None)),
    ('center_range',['-1','4','6','2'],('11/4','3','7',None,None)),
    ('population_variance',['2','4','6'],('4','4','4','8/3',3)),
    ('sample_variance',['2','4','6'],('4','4','4','4',2)),
    ('sample_variance',['1/2','-1/2','3/2','-3/2'],('0','0','3','5/3',3)),
    ('population_variance',['-5/7'],('-5/7','-5/7','0','0',1)),
    ('sample_variance',['-2/3','-2/3'],('-2/3','-2/3','0','0',1)),
])
def test_known_answers_and_distinct_denominators(kind,values,expected):
    task=parse_stats({'kind':kind,'values':values});proof=solve_stats(task)
    assert tuple(proof[k] for k in ('mean','median','range','variance','variance_divisor'))==expected
    assert verify_stats_result(task,proof)==proof


def test_independent_python_statistics_oracle_signed_ties_rationals_extreme():
    r=Random(20261228)
    for i in range(300):
        n=r.randrange(2,13)
        values=[F(r.randint(-4096,4096),r.randint(1,256)) for _ in range(n)]
        if i%5==0:values[-1]=values[0]
        if i%11==0:values=[values[0]]*n
        for kind in ('center_range','population_variance','sample_variance'):
            t=parse_stats({'kind':kind,'values':list(map(str,values))});p=solve_stats(t)
            assert F(p['mean'])==statistics.mean(values)
            assert F(p['median'])==statistics.median(values)
            assert F(p['range'])==max(values)-min(values)
            if kind!='center_range':
                expected=(statistics.pvariance if kind=='population_variance' else statistics.variance)(values)
                assert F(p['variance'])==expected
            assert verify_stats_result(t,p)==p

@pytest.mark.parametrize('bad',[
    {'kind':'sample_variance','values':['1']},{'kind':'center_range','values':[]},
    {'kind':'population_variance','values':['1']*13},{'kind':'variance','values':['3','4']},
    {'kind':'population_variance','values':['1/0','2']},{'kind':'center_range','values':['1.5','2']},
    {'kind':'center_range','values':['4097','1']},{'kind':'center_range','values':['1/257','2']},
    {'kind':'center_range','values':[True,'2']},{'kind':'center_range','values':['2^3','1']},
    {'kind':'sample_variance','values':['1','2'],'denominator':'n-1'}
])
def test_invalid_input_refuses(bad):
    with pytest.raises(StatsError):parse_stats(bad)


def test_forged_receipts_fail_closed_and_middle_witness_rank_is_unique():
    t=parse_stats({'kind':'sample_variance','values':['1/2','-1/2','3/2','-3/2']});proof=solve_stats(t)
    for key,bad in [('mean','1'),('median','1/2'),('middle',['-3/2','3/2']),('middle',['1/2','-1/2']),('count',True),('variance','5/4'),('variance_divisor',4),('minimum','-4'),('maximum','4'),('range','1'),('range','6/2'),('task',{'kind':'sample_variance','values':['1/2','-1/2','3/2','3/2']})]:
        forged=deepcopy(proof);forged[key]=bad
        with pytest.raises(StatsError):verify_stats_result(t,forged)
    with pytest.raises(StatsError):verify_stats_result(t,{**proof,'answer':'forged'})
    equivalent=parse_stats({'kind':'sample_variance','values':['3/2','-1/2','1/2','-3/2']})
    assert fingerprint(Candidate('descriptive_stats',(),mode='stats',stats=t))==fingerprint(Candidate('descriptive_stats',(),mode='stats',stats=equivalent))
    with pytest.raises(StatsError):verify_stats_result(equivalent,proof)


def test_source_generation_is_diverse_and_valid_for_every_tier():
    source=load_sections()['yule-1911-descriptive-statistics']
    for tier in ('Easy','Standard','Challenge'):
        for seed in range(20):
            seen=set();parity=set()
            for i in range(10):
                for attempt in range(8):
                    item=corpus_candidate(source,tier,seed,i,0,attempt)
                    sig=fingerprint(item)
                    if set(sig)&seen:continue
                    assert eligible(item,source.family,tier)
                    assert verify_stats_result(item.stats,solve_stats(item.stats))
                    parity.add(len(item.stats.values)%2);seen.update(sig)
                    assert eligible(candidate(source.family,tier,seed,i,0,attempt),source.family,tier)
                    break
                else:pytest.fail('Ten unique original questions unavailable.')
            assert len(seen)==10 and parity=={0,1}


def test_frontend_fixture_exactly_generated_by_current_checker():
    rows=json.loads(FIXTURE.read_text())
    assert len(rows)==7
    for result in rows:
        t=parse_stats(result['task'])
        assert result==solve_stats(t)==verify_stats_result(t,result)
