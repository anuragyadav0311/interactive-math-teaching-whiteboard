"""Bounded exact source replay, compiler and cross-pack author-cohort gates."""
from collections import Counter
from copy import deepcopy
from hashlib import sha256
import importlib.util
import json
from pathlib import Path

import pytest
from app.assistance import question_bank as legacy, question_bank_indexed as bank

ROOT=Path(__file__).resolve().parents[2]
SPEC=importlib.util.spec_from_file_location('engineering_author_compiler',ROOT/'docs/question-bank/build_engineering_author_pack.py')
COMPILER=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(COMPILER)


def test_exact_author_114_independent_symbolic_replay():
    # Real symbolic proof code is replayed on precisely pinned source excerpts.
    # All 7 independently computed receipts (114 wrong-key controls) must be
    # byte-identical to earlier reviewed source outputs. No network or models.
    COMPILER.replay_certificates()


def test_exact_author_114_compiled_pack_no_old_record_changes():
    artifact=bank.PACKS/'reviewed-engineering-114.json'
    pack=COMPILER.build()
    assert COMPILER.canonical(pack)==artifact.read_bytes()
    assert sha256(artifact.read_bytes()).hexdigest()=='cf174a96c86795e694b5cb756ab98c18b033167bbcb2b8827100f73c3666a736'
    assert len(pack['questions'])==114 and pack['duplicate_ids']==[]
    assert Counter(r['branch'] for r in pack['questions'])=={'calculus':17,'linear-algebra':8,'engineering':89}
    assert Counter(r['tier'] for r in pack['questions'])=={'Easy':15,'Standard':69,'Challenge':30}
    assert len(pack['topics'])==15 and len(pack['sources'])==1
    base=json.loads(legacy.FILE.read_bytes());prior=json.loads((bank.PACKS/'reviewed-author-64.json').read_bytes())
    assert sha256(legacy.FILE.read_bytes()).hexdigest()=='c3688f8a50482491ab3b71133ef3a6e19eed4acd696f3cead165d4d72a6886ac'
    assert sha256((bank.PACKS/'reviewed-author-64.json').read_bytes()).hexdigest()=='8ad8c96c6b50db01c00580722f37bb4f7c5e0ef160d0e8e17ba464819d23d590'
    assert pack['sources'][0]==next(s for s in base['sources'] if s['id']==COMPILER.SOURCE_ID)
    all_rows=base['questions']+prior['questions']+pack['questions']
    assert len(all_rows)==len({r['id'] for r in all_rows})==len({r['fingerprint'] for r in all_rows})==len({(r['source_id'],r['locator']) for r in all_rows})==722
    new={r['id']:r for r in pack['questions']}
    assert 'lebl-diffyqs-4-6-11-a' not in new and {'lebl-diffyqs-4-6-11-b','lebl-diffyqs-4-6-11-c'}<=new.keys()
    assert 'partial' not in new['lebl-diffyqs-4-4-6']['question'][0]
    assert 'even half overlaps earlier Exercise 4.2.4' in new['lebl-diffyqs-4-4-6']['review_note']
    assert all(r['source_id']==COMPILER.SOURCE_ID and r['locator'].startswith('Exercise ') for r in new.values())
    for r in new.values():
        assert 1<=len(r['question'])<=12 and 1<=len(r['answer'])<=10 and 1<=len(r['match_expressions'])<=4
        assert all(len(x)<=512 and '\\begin' not in x and '\\end' not in x for x in r['question']+r['answer'])
        assert r['question']!=r['answer']
    assert 'Parameter r1,r2:' in ' '.join(new['lebl-diffyqs-6-3-3']['answer'])
    assert 'k>0 and L>0' in ' '.join(new['lebl-diffyqs-4-6-9']['question'])
    assert 'd_{j,k,ell} is the coefficient' in ' '.join(new['lebl-diffyqs-4-10-9-c']['answer'])
    assert '1 if n=1; 0 otherwise' in ' '.join(new['lebl-diffyqs-3-8-12-c']['answer'])
    assert 'Matrix A:' not in new['lebl-diffyqs-3-8-8-b']['question']


def test_changed_author_key_source_locator_and_provenance_refused(tmp_path):
    for cohort,(digest,_) in COMPILER.PINNED.items():
        original=COMPILER.receipt_path(cohort);source=json.loads(original.read_bytes())
        for field,value in [('verified_key',{'wrong':'999'}),('source_id','unknown'),('locator','4.6.999'),('source_prompt','not the original exercise')]:
            changed=deepcopy(source);changed['records'][0][field]=value
            bad=tmp_path/f'{cohort}-{field}.json'
            bad.write_bytes(COMPILER.canonical(changed))
            with pytest.raises(ValueError,match='Exact review input differs'):
                COMPILER.read_pinned(bad,digest)
    fixture=COMPILER.REVIEW/'source-excerpts.json'
    changed=json.loads(fixture.read_bytes());changed['license']='unknown'
    bad=tmp_path/'changed-source-rights.json';bad.write_bytes(COMPILER.canonical(changed))
    with pytest.raises(ValueError,match='Exact review input differs'):
        COMPILER.read_pinned(bad,COMPILER.SOURCE_SHA)
