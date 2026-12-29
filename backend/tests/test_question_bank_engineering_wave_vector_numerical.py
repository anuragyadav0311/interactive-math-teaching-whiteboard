"""Exact source receipts, independently replayed solutions and all 722 earlier records."""
from collections import Counter
from copy import deepcopy
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import pytest
from app.assistance import question_bank as legacy, question_bank_indexed as indexed

ROOT=Path(__file__).resolve().parents[2]
SPEC=importlib.util.spec_from_file_location('engineering_author_68_compiler',ROOT/'docs/question-bank/build_engineering_wave_vector_numerical_pack.py')
COMPILER=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(COMPILER)


def test_complete_68_portable_independent_symbolic_replay():
    COMPILER.replay_certificates()
    rows=COMPILER.origin_rows()
    assert len(rows)==68 and sum(r['author_key_confirmed'] for r in rows)==56
    assert all(r['wrong_key_control_refused'] for r in rows)


def test_exact_checked_pack_standalone_and_older_722_identity():
    file=indexed.PACKS/'reviewed-engineering-68.json';pack=COMPILER.build()
    assert COMPILER.canonical(pack)==file.read_bytes()
    assert sha256(file.read_bytes()).hexdigest()=='9252d9981150058b754dc82c34b22ec27b03a7050da084e89eeab9ffe459d072'
    assert len(pack['questions'])==68 and not pack['duplicate_ids']
    assert Counter(q['source_id'] for q in pack['questions'])=={'lebl-diffyqs-2026':23,'chasnov-vector-2022':22,'chasnov-numerical-2022':23}
    assert Counter(q['tier'] for q in pack['questions'])=={'Easy':10,'Standard':41,'Challenge':17}
    assert len(pack['topics'])==14 and all(t['branch']=='engineering' for t in pack['topics'])
    originals=[];sources={}
    for p,h in COMPILER.PRIOR.items():
        assert sha256(p.read_bytes()).hexdigest()==h
        doc=json.loads(p.read_bytes());originals+=doc['questions'];sources.update({s['id']:s for s in doc['sources']})
    assert len(originals)==722 and len(json.loads(legacy.FILE.read_bytes())['questions'])==544
    assert all(s==sources[s['id']] for s in pack['sources'])
    merged=originals+pack['questions']
    assert len(merged)==len({q['id'] for q in merged})==len({q['fingerprint'] for q in merged})==len({(q['source_id'],q['locator']) for q in merged})==len({tuple(' '.join(q['question']).split()) for q in merged})==790
    assert len(pack['sources'])==3
    new={q['id']:q for q in pack['questions']}
    for q in new.values():
        assert 1<=len(q['question'])<=12 and 1<=len(q['answer'])<=10 and 1<=len(q['match_expressions'])<=4 and q['question']!=q['answer']
        assert all(len(line)<=512 and '\\begin' not in line and '\\end' not in line and not any(ord(c)<32 for c in line) for line in q['question']+q['answer'])
        assert 'No generated variant' in q['review_note']
    # Separate, actual authored targets with equivalent initial functions but
    # different speed and method; standalone subparts retain all premises.
    assert 'y_tt = y_xx' in ' '.join(new['lebl-diffyqs-4-7-101']['question'])
    assert 'y_tt = 4*y_xx' in ' '.join(new['lebl-diffyqs-4-8-2']['question'])
    assert new['lebl-diffyqs-4-8-2']['topic']=='eng-dalembert-reflections'
    assert len(new['lebl-diffyqs-4-8-4-b']['answer'])==9
    assert 'F(4)=0' in ' '.join(new['lebl-diffyqs-4-8-103-c']['question'])
    assert 'Singular' not in new['chasnov-vector-l48-3c']['answer'][0] and 'delta_3(position)' in ' '.join(new['chasnov-vector-l48-3c']['answer'])
    assert 'Gamma*delta(x)*delta(y)' in ' '.join(new['chasnov-vector-l51-3c']['answer'])
    assert 'abs(a1/(2*a0))' in ' '.join(new['chasnov-numerical-l17-1c']['answer'])
    assert 'source_visual_confirmation' not in ' '.join(new['chasnov-numerical-l17-1c']['answer'])
    assert '[f_x,f_y,f_z]' in ' '.join(new['chasnov-numerical-l33-1']['answer'])
    assert 'x^3/3 - 3*x^2/2 + 13*x/6' in ' '.join(new['chasnov-numerical-l45-1']['answer'])
    assert 'E1: -h^4/4' in new['chasnov-numerical-l41-1']['answer']


def test_tampered_answer_rights_source_locator_and_fixture_refused(tmp_path):
    for name,(h,_,_) in COMPILER.PINNED.items():
        original=COMPILER.REVIEW/(name+'.json');doc=json.loads(original.read_bytes())
        for field,bad in [('verified_key',{'wrong':'999'}),('source_id','unknown'),('locator','invented'),('source_prompt','fake'),('rights','unverified')]:
            changed=deepcopy(doc);changed['records'][0][field]=bad
            file=tmp_path/f'{name}-{field}.json';file.write_bytes(COMPILER.canonical(changed))
            with pytest.raises(ValueError,match='Exact checked input differs'):COMPILER.pinned(file,h)
    doc=json.loads((COMPILER.REVIEW/'source-excerpts.json').read_bytes())
    doc['sources']['chasnov-vector-2022']['license']='unknown';bad=tmp_path/'changed-license.json';bad.write_bytes(COMPILER.canonical(doc))
    with pytest.raises(ValueError,match='Exact checked input differs'):COMPILER.pinned(bad,COMPILER.SOURCE_SHA)
