"""Finite sequence closed-form/recurrence verification against stdlib oracle."""
from copy import deepcopy
from fractions import Fraction as F
from itertools import accumulate, repeat
from operator import add, mul
from pathlib import Path
from random import Random
import json
import pytest
from app.assistance.finite_sequences import parse_sequence,solve_sequence,verify_sequence_result,SequenceError
from app.assistance.practice import Candidate,candidate,eligible,fingerprint
from app.assistance.practice_corpus import load_sections,corpus_candidate

FIXTURE=Path(__file__).with_name('fixtures')/'assistance-finite-sequence-proofs.json'
KNOWN=[
    ('arithmetic','8','-3',5,'-4','10'),
    ('arithmetic','-5/7','3/2',3,'16/7','33/14'),
    ('arithmetic','-2/3','0',1,'-2/3','-2/3'),
    ('geometric','3','2',4,'24','45'),
    ('geometric','3/2','-1/2',4,'-3/16','15/16'),
    ('geometric','5/6','0',4,'0','5/6'),
    ('geometric','5/6','0',1,'5/6','5/6'),
    ('geometric','-5/6','1',4,'-5/6','-10/3'),
    ('geometric','0','-32/15',24,'0','0'),
    ('geometric','1','-1',12,'-1','0'),
]

@pytest.mark.parametrize('kind,first,step,n,nth,total',KNOWN)
def test_known_exact_answers(kind,first,step,n,nth,total):
    task=parse_sequence(dict(kind=kind,first=first,step=step,n=n));proof=solve_sequence(task)
    assert (proof['nth'],proof['sum'])==(nth,total)
    assert verify_sequence_result(task,proof)==proof


def test_independent_exact_accumulation_oracle():
    r=Random(20261228)
    for i in range(300):
        for kind in ('arithmetic','geometric'):
            a=F(r.randint(-4096,4096),r.randint(1,256))
            step=F(r.randint(-32,32),r.randint(1,16)) if kind=='geometric' else F(r.randint(-4096,4096),r.randint(1,256))
            n=r.randint(1,24)
            if i%7==0:step=F(0)
            if i%11==0:step=F(1)
            if i%17==0:a=F(0)
            task=parse_sequence(dict(kind=kind,first=str(a),step=str(step),n=n));proof=solve_sequence(task)
            independent=list(accumulate(repeat(step,n-1),mul if kind=='geometric' else add,initial=a))
            assert F(proof['nth'])==independent[-1] and F(proof['sum'])==sum(independent,F(0))
            assert verify_sequence_result(task,proof)==proof


@pytest.mark.parametrize('patch',[
 {'kind':'unknown'}, {'n':0}, {'n':25}, {'n':True}, {'n':'4'}, {'first':'3/0'}, {'first':'1.5'},
 {'first':'4097'}, {'first':'1/257'}, {'step':'33'}, {'step':'1/17'}, {'step':'2^3'}, {'sum':'4'},
])
def test_refuse_noncanonical_unsupported_requests(patch):
    with pytest.raises(SequenceError):parse_sequence(dict(kind='geometric',first='3',step='2',n=4,**{})|patch)


def test_forged_receipt_and_deduplication():
    a=parse_sequence(dict(kind='geometric',first='3/2',step='-1/2',n=4));p=solve_sequence(a)
    for field,v in [('nth','3/16'),('nth','-6/32'),('sum','-15/16'),('sum','30/32'),('schema_version',True),('engine_version','bogus'),('task',dict(kind='geometric',first='3/2',step='1/2',n=4))]:
        forged=deepcopy(p);forged[field]=v
        with pytest.raises(SequenceError):verify_sequence_result(a,forged)
    with pytest.raises(SequenceError):verify_sequence_result(a,{**p,'answer':'forged'})
    def sig(first,step,n):
        t=parse_sequence(dict(kind='geometric',first=first,step=step,n=n))
        return fingerprint(Candidate('finite_sequence',(),mode='sequence',sequence=t))
    assert sig('0','-3',4)==sig('0','1',4)
    assert sig('3','0',1)==sig('3','-1',1)
    assert sig('3','2',4)!=sig('3','3',4)


def test_original_seeded_sources_and_tier_limits():
    source=load_sections()['wentworth-1904-finite-sequences']
    for tier in ('Easy','Standard','Challenge'):
        for seed in range(20):
            seen=set();kinds=set();multipliers=set()
            for i in range(10):
                for attempt in range(8):
                    item=corpus_candidate(source,tier,seed,i,0,attempt);sig=fingerprint(item)
                    if set(sig)&seen:continue
                    assert eligible(item,source.family,tier) and eligible(candidate(source.family,tier,seed,i,0,attempt),source.family,tier)
                    assert verify_sequence_result(item.sequence,solve_sequence(item.sequence))
                    kinds.add(item.sequence.kind);seen.update(sig)
                    if item.sequence.kind=='geometric':multipliers.add(item.sequence.step)
                    break
                else:pytest.fail('Ten unique original finite sequence questions unavailable.')
            assert len(seen)==10
            if tier=='Challenge':assert kinds=={'arithmetic','geometric'} and {F(0),F(1),F(-2),F(-1,2)}<=multipliers


def test_frontend_fixture_matches_current_checker():
    rows=json.loads(FIXTURE.read_text());assert len(rows)==len(KNOWN)
    for proof in rows:
        task=parse_sequence(proof['task']);assert proof==solve_sequence(task)==verify_sequence_result(task,proof)
