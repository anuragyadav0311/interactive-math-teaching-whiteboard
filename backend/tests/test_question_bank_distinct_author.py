"""Exact three new source editions, 86 eligible parts and six diagram holds."""
from collections import Counter
from copy import deepcopy
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import pytest
import sympy as s
from app.assistance import question_bank as legacy, question_bank_indexed as indexed

ROOT=Path(__file__).resolve().parents[2]
SPEC=importlib.util.spec_from_file_location('distinct_author_compiler',ROOT/'docs/question-bank/build_distinct_author_pack.py')
COMPILER=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(COMPILER)


def test_complete_three_book_excerpts_and_independent_replay():
    COMPILER.replay_certificates()
    rows=COMPILER.origin_rows()
    assert len(rows)==92 and sum(r['author_key_confirmed'] for r,_,_,_ in rows)==62
    assert len({(r['source_id'],u) for r,u,_,_ in rows})==38
    assert all(r['wrong_key_control_refused'] and not r['active'] for r,_,_,_ in rows)


def test_exact_pack_prior_790_unchanged_and_diagram_holds():
    pack=COMPILER.build()
    fn=indexed.PACKS/'reviewed-distinct-author-86.json'
    assert COMPILER.canonical(pack)==fn.read_bytes()
    assert sha256(fn.read_bytes()).hexdigest()=='68d050295994904e268dedf60a70f1084ea28b2ecbcdbc56fcb065a639d8fbba'
    assert not pack['duplicate_ids']
    assert Counter(q['source_id'] for q in pack['questions'])=={'levin-discrete-3e-2019':49,'active-multi2-2026':30,'schultz-rostock-signals-2025-v06':7}
    assert Counter(q['tier'] for q in pack['questions'])=={'Easy':25,'Standard':46,'Challenge':15}
    assert Counter(q['branch'] for q in pack['questions'])=={'proofs':49,'calculus':30,'engineering':7}
    assert len(pack['topics'])==11 and len(pack['sources'])==3
    old=[]
    for path,h in COMPILER.PRIOR.items():
        assert sha256(path.read_bytes()).hexdigest()==h
        old.extend(json.loads(path.read_bytes())['questions'])
    merged=old+pack['questions']
    assert len(old)==790 and len(json.loads(legacy.FILE.read_bytes())['questions'])==544
    assert len(merged)==len({q['id'] for q in merged})==len({q['fingerprint'] for q in merged})==len({(q['source_id'],q['locator']) for q in merged})==876
    assert not any(q['id'].startswith('schultz-signals-z-94a7a6d9e9') or q['id']=='schultz-signals-z-f0ef9c3fa6a' for q in pack['questions'])
    assert len(COMPILER.HELD)==6
    for q in pack['questions']:
        assert 1<=len(q['question'])<=4 and 1<=len(q['answer'])<=10
        assert q['match_expressions']==q['question'] and q['question']!=q['answer']
        assert all(0<len(d)<=512 and '\\begin' not in d and '\\end' not in d and not any(ord(c)<32 for c in d) for d in q['question']+q['answer'])
        assert 'No generated variant' in q['review_note']
    new={q['id']:q for q in pack['questions']}
    assert 'Assume the intended model' in ' '.join(new['levin-discrete-seq-recurrence-1']['question'])
    assert 'a_0=1; a_n=1+3*4^(n-1) for n>=1.' in new['levin-discrete-addtops-genfun-9']['answer']
    assert 'Let a,b,c,d be integers' in ' '.join(new['levin-discrete-addtops-numbth-5']['question'])
    assert 'Labor x=600,000 dollars; equipment y=900,000 dollars.' in ' '.join(new['active-multi2-lagrange-12']['answer'])
    assert 'rho^2*sin(phi)' in ' '.join(new['active-multi2-change-variables-18']['answer'])
    assert 'All ROCs |z|>1.' in ' '.join(new['schultz-signals-z-542fa69517']['answer'])
    assert 'Nonzero stem values: h[0]=1, h[2]=-1' in ' '.join(new['schultz-signals-z-f0ef9c3fa6d']['answer'])
    # Additional explicit coefficient formula added to the presentation of a
    # source key with n=0 exception, independently replay every coefficient.
    x=s.Symbol('x')
    a=s.series(3*x/(1-4*x)+1/(1-x),x,0,16).removeO().expand()
    assert [a.coeff(x,n) for n in range(16)]==[1]+[1+3*4**(n-1) for n in range(1,16)]
    # Additional numeric first-moment and exact displayed centroid check.
    z=s.Symbol('z');mass=s.integrate(s.pi*(4-z*z),(z,1,2));moment=s.integrate(s.pi*z*(4-z*z),(z,1,2))
    assert mass==5*s.pi/3 and moment==9*s.pi/4 and moment/mass==s.Rational(27,20)


def test_distinct_receipts_and_source_rights_refuse_tampering(tmp_path):
    for name,(h,_,_) in COMPILER.PINNED.items():
        original=COMPILER.REVIEW/name;doc=json.loads(original.read_bytes());records_key='records' if 'records' in doc else 'reviewed_parts'
        for field,bad in [('source_id','unknown'),('rights','unreviewed'),('source_prompt','invented'),('author_key_confirmed','no'),('task',{'prompt':'false'})]:
            changed=deepcopy(doc);changed[records_key][0][field]=bad
            file=tmp_path/(name+'-'+field);file.write_bytes(COMPILER.canonical(changed))
            with pytest.raises(ValueError,match='Exact reviewed file differs'):COMPILER.pinned(file,h)
    data=json.loads((COMPILER.REVIEW/'source-excerpts.json').read_bytes());data['rights']['active-multi2-2026']['license_url']='unknown'
    broken=tmp_path/'source-excerpts.json';broken.write_bytes(COMPILER.canonical(data))
    with pytest.raises(ValueError,match='Exact reviewed file differs'):COMPILER.pinned(broken,COMPILER.SOURCE_SHA)
