"""Offline bulk staging and future reviewed pack index; no source download."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import sqlite3
import unittest

import pytest

ROOT=Path(__file__).resolve().parents[2]
DOCS=ROOT/'docs/question-bank'
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
pack=load('reviewed_pack_store',DOCS/'reviewed_pack_store.py')
parser_tests=load('bulk_parser_test_receipts',DOCS/'test_bulk_stage.py')
cert=load('bulk_matrix_certifier',DOCS/'bulk_matrix_certificate.py')


def test_offline_bulk_parser_negative_and_pending_guards():
    suite=unittest.TestLoader().loadTestsFromTestCase(parser_tests.BulkParserTests)
    result=unittest.TestResult();suite.run(result)
    assert result.testsRun==6 and result.wasSuccessful(),(result.errors,result.failures)


def test_bulk_certificate_strict_source_numeric_grammar_and_fraction_results():
    fields,value=cert.parse_task('product',r'$\begin{bmatrix}1&2\\3&4\end{bmatrix}\begin{bmatrix}0&1\\1&0\end{bmatrix}$')
    assert fields==['product','1,2;3,4','0,1;1,0'] and value=='2,1;4,3'
    fields,value=cert.parse_task('inverse',r'$\begin{bmatrix}1&2\\2&4\end{bmatrix}$')
    assert value=='undefined'
    with pytest.raises(cert.Uncertified):cert.parse_task('inverse',r'$\begin{bmatrix}1&x\\2&4\end{bmatrix}$')
    with pytest.raises(cert.Uncertified):cert.parse_task('product',r'$\begin{bmatrix}1&2\\3&4\end{bmatrix}+\begin{bmatrix}0&1\\1&0\end{bmatrix}$')
    assert cert.compare_answer('1;2','1;2') and not cert.compare_answer('1;2','1,2')


def write_manifest(root,actual):
    root.mkdir(exist_ok=True);base={**actual,'questions':actual['questions'][:426]};new={**actual,'questions':actual['questions'][426:]}
    refs=[]
    for name,data in [('base.json',base),('extension.json',new)]:
        raw=pack.canonical(data);(root/name).write_bytes(raw);refs.append({'file':name,'bytes':len(raw),'sha256':pack.sha(raw),'count':len(data['questions'])})
    m={'schema':1,'kind':'independently-reviewed-compiled-packs','packs':refs};raw=pack.canonical(m);file=root/'manifest.json';file.write_bytes(raw);return file,pack.sha(raw),m,new


def test_exact_reviewed_two_pack_store_roundtrip_and_answer_free_pagination(tmp_path):
    actual=json.loads((ROOT/'backend/app/assistance/question_bank_catalogue.json').read_bytes())
    assert len(actual['questions'])==544
    file,rev,manifest,new=write_manifest(tmp_path/'packs',actual);out=tmp_path/'review.sqlite3';receipt=pack.build(file,rev,out);repeat=pack.build(file,rev,tmp_path/'repeat.sqlite3')
    assert receipt['questions']==544 and receipt['sources']==15 and receipt['topics']==73 and receipt['activated'] is False
    assert receipt['db_sha256']==repeat['db_sha256'] and out.read_bytes()==(tmp_path/'repeat.sqlite3').read_bytes()
    store=pack.Store(out,receipt['db_sha256'],rev)
    try:
        expected={q['id']:q for q in actual['questions']};assert {i:json.loads(q) for i,q in store.db.execute('SELECT id,doc FROM q')}==expected
        after='';seen=[]
        while True:
            page=store.matching_page(rev,after,limit=37);assert all(set(q)=={'id','topic','expressions'} for q in page['matching']);seen += [q['id'] for q in page['matching']]
            if page['next'] is None:break
            after=page['next']
        assert len(seen)==len(set(seen))==544 and set(seen)==set(expected)
        for topic in actual['topics']:
            for tier in pack.TIERS:
                result=store.retrieve(rev,topic['id'],tier,10);n=sum(q['topic']==topic['id'] and q['tier']==tier for q in actual['questions']);assert result['available']==n and len(result['questions'])==min(n,10)
                ids=[q['id'] for q in result['questions']];assert all(q['answer']==expected[q['id']]['answer'] for q in result['questions']);other=store.retrieve(rev,topic['id'],tier,10,ids);assert other['available']==n-len(ids) and not set(ids)&{q['id'] for q in other['questions']}
        with pytest.raises(sqlite3.OperationalError):store.db.execute("UPDATE q SET doc='x'")
        for f in [lambda:store.matching_page('0'*64),lambda:store.matching_page(rev,limit=129),lambda:store.retrieve(rev,'unknown','Easy',1),lambda:store.retrieve(rev,'bulk-linear-rref','Standard',1,['unknown-id'])]:
            with pytest.raises(pack.PackError):f()
    finally:store.close()
    for f in [lambda:pack.build(file,'0'*64,tmp_path/'bad.sqlite3'),lambda:pack.build(file,rev,out),lambda:pack.Store(out,'0'*64,rev)]:
        with pytest.raises(pack.PackError):f()
    bad=copy.deepcopy(new);bad['questions'].append(bad['questions'][0]);raw=pack.canonical(bad);path=file.parent/'duplicate.json';path.write_bytes(raw);dup=copy.deepcopy(manifest);dup['packs'][1]={'file':'duplicate.json','bytes':len(raw),'sha256':pack.sha(raw),'count':len(bad['questions'])};p=file.parent/'duplicate-manifest.json';p.write_bytes(pack.canonical(dup));bad_out=tmp_path/'must-not-exist.sqlite3'
    with pytest.raises(sqlite3.IntegrityError):pack.build(p,pack.sha(p.read_bytes()),bad_out)
    assert not bad_out.exists()
