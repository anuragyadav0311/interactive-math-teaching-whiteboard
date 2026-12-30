"""Actual optional v2 ownership, sealed-index, page and privacy contracts."""
from hashlib import sha256
from collections import Counter
from copy import deepcopy
from pathlib import Path
import json

from app.assistance import question_bank as legacy, question_bank_indexed as bank
from app.assistance import practice_router
from app.assistance.state import AssistanceError
from dataclasses import replace
from api_helpers import auth_headers
from test_assistance_s1 import classroom
from test_question_bank import enable,compiler
import pytest


@pytest.fixture
def indexed(monkeypatch):
    enable(monkeypatch)
    monkeypatch.setenv('ASSISTANCE_QUESTION_BANK_INDEXED','1')
    monkeypatch.setattr(bank,'_runtime',None)
    yield
    if bank._runtime is not None:
        bank._runtime.directory.cleanup()


def expected_v2():
    base=json.loads(legacy.FILE.read_bytes())
    ext=json.loads((bank.PACKS/'reviewed-author-64.json').read_bytes())
    authored=json.loads((bank.PACKS/'reviewed-engineering-114.json').read_bytes())
    more=json.loads((bank.PACKS/'reviewed-engineering-68.json').read_bytes())
    distinct=json.loads((bank.PACKS/'reviewed-distinct-author-86.json').read_bytes())
    questions=[*base['questions'],*ext['questions'],*authored['questions'],*more['questions'],*distinct['questions']]
    topics={t['id']:t for t in [*base['topics'],*ext['topics'],*authored['topics'],*more['topics'],*distinct['topics']]}
    sources={r['id']:r for r in [*base['sources'],*ext['sources'],*authored['sources'],*more['sources'],*distinct['sources']]}
    assert len(questions)==len({r['id'] for r in questions})==len({r['fingerprint'] for r in questions})==876
    result={'branches':[{'id':b,'title':title,'count':sum(q['branch']==b for q in questions)} for b,title in legacy.BRANCHES.items()],
        'topics':[dict(t,counts={k:sum(q['topic']==t['id'] and q['tier']==k for q in questions) for k in legacy.TIERS}) for t in topics.values()],
        'matching':[{'id':q['id'],'topic':q['topic'],'expressions':q['match_expressions']} for q in questions],
        'sources':[{'id':i,'count':sum(q['source_id']==i for q in questions),'branches':{b:sum(q['source_id']==i and q['branch']==b for q in questions) for b in legacy.BRANCHES},
                    'source':{k:r[k] for k in ('title','author','edition','rights')}|{'url':r['source_url']}} for i,r in sources.items()]}
    return result,{r['id']:r for r in questions}


def test_exact_index_manifest_roundtrip_and_private_bounded_pages(indexed):
    before=legacy.FILE.read_bytes()
    expected,exact_questions=expected_v2()
    meta=bank.catalogue()
    assert meta['schema_version']==2 and meta['revision']==bank.REVISION
    assert meta['count']==876 and meta['sources']==19 and meta['topics']==122
    assert meta['branches']==expected['branches']
    assert {b['id']:b['count'] for b in meta['branches']}=={'calculus':178,'algebra':61,'linear-algebra':219,'statistics':53,'proofs':73,'engineering':292}
    assert set(meta)=={'schema_version','revision','count','sources','topics','branches','page_limits'}
    assert bank._runtime is not None
    initial=bank._runtime
    assert bank.catalogue()==meta and bank._runtime is initial
    assert not (initial.index.path.parent/'base-544.json').exists()
    assert not (initial.index.path.parent/'reviewed-author-64.json').exists()
    assert not (initial.index.path.parent/'reviewed-engineering-114.json').exists()
    assert not (initial.index.path.parent/'reviewed-engineering-68.json').exists()
    assert not (initial.index.path.parent/'reviewed-distinct-author-86.json').exists()
    with initial.index.open() as store:
        assert {i:json.loads(doc) for i,doc in store.db.execute('SELECT id,doc FROM q')}==exact_questions
    assert sha256(bank.MANIFEST.read_bytes()).hexdigest()==bank.REVISION
    for kind,limit in [('topics',17),('sources',7),('matching',37)]:
        expected_rows={r['id']:r for r in expected[kind]}
        after='';seen={}
        while True:
            receipt=bank.page(kind,bank.Page(bank.REVISION,after,limit))
            assert receipt['schema_version']==2 and receipt['revision']==bank.REVISION
            records=receipt[kind]
            assert len(records)<=limit
            for row in records:
                assert row['id'] not in seen and row==expected_rows[row['id']]
                assert 'answer' not in row and 'verification' not in row
                seen[row['id']]=row
            if receipt['next'] is None:break
            assert receipt['next']>after and receipt['next']==records[-1]['id']
            after=receipt['next']
        assert seen==expected_rows
    for t in expected['topics']:
        for tier,n in t['counts'].items():
            q={'schema_version':2,'revision':bank.REVISION,'topic':t['id'],'tier':tier,'count':10,'exclude_ids':[]}
            result=bank.select(bank.parse_select(json.dumps(q).encode()))
            assert result['available']==n and len(result['questions'])==min(n,10)
            actual_ids={r['id'] for r in result['questions']}
            assert len(actual_ids)==len(result['questions'])
            assert all(r['topic']==t['id'] and r['tier']==tier and r['answer']==exact_questions[r['id']]['answer'] for r in result['questions'])
            q['exclude_ids']=list(actual_ids)
            second=bank.select(bank.parse_select(json.dumps(q).encode()))
            assert second['available']==n-len(actual_ids) and not actual_ids&{r['id'] for r in second['questions']}
    assert legacy.FILE.read_bytes()==before and legacy.catalogue()['count']==544


def test_exact_extension_compiler_independent_wrong_keys_and_legacy_identity():
    path=Path(__file__).resolve().parents[2]/'docs/question-bank/indexed-v2-review-64.json'
    review=compiler.read_json(path);compiled=compiler.compile_bank(review)
    artifact=bank.PACKS/'reviewed-author-64.json'
    assert compiler.canonical_bytes(compiled)==artifact.read_bytes()
    assert sha256(artifact.read_bytes()).hexdigest()=='8ad8c96c6b50db01c00580722f37bb4f7c5e0ef160d0e8e17ba464819d23d590'
    assert len(compiled['questions'])==64 and not compiled['duplicate_ids']
    assert Counter(q['source_id'] for q in compiled['questions'])=={'lebl-diffyqs-2026':43,'boelkins-active-calculus-2e-2025':21}
    assert Counter(q['tier'] for q in compiled['questions'])=={'Easy':11,'Standard':37,'Challenge':16}
    topics={t['id']:t for t in review['topics']}
    for row in review['questions']:
        wrong=deepcopy(row)
        if row['kind']=='boelkins-domain-antiderivative':wrong['expected'][0]+='+x'
        else:
            key=json.loads(wrong['expected'][0]);op=row['expressions'][0]
            if op in ('system','inverse-system'):
                if key['kind']=='no-solution':key['rank']+=1
                else:key['particular'][0]='999999'
            elif op=='rank-nullity':key['result']+=1
            elif op=='kernel':key['nullity']+=1
            else:key['basis'][0][0]='999999'
            wrong['expected'][0]=json.dumps(key,separators=(',',':'))
        with pytest.raises(compiler.ReviewError):compiler.verify(wrong,topics[row['topic']])
    for k,v in [('locator','Exercise made up'),('source_id','unknown'),('expressions',['system','{}'])]:
        bad=deepcopy(review['questions'][0]);bad[k]=v
        with pytest.raises(compiler.ReviewError):compiler.verify(bad,topics[bad['topic']])
    expected_v2()
    assert sha256(legacy.FILE.read_bytes()).hexdigest()==legacy.REVISION


def test_index_off_and_actual_owner_only_saved_room_route(client,classroom,monkeypatch):
    owner,room,writer,viewer,outsider,*_=classroom
    base=f"/rooms/{room['room_code']}/assistance/v1/"
    url=base+'question-bank/v2'
    headers=auth_headers(owner['access_token'])
    enable(monkeypatch)
    monkeypatch.delenv('ASSISTANCE_QUESTION_BANK_INDEXED',raising=False)
    monkeypatch.setattr(bank,'_runtime',None)
    assert client.get(base+'practice',headers=headers).json()=={'schema_version':1,'practice':True,'question_bank':True}
    assert client.get(url,headers=headers).status_code==503 and bank._runtime is None
    monkeypatch.setenv('ASSISTANCE_QUESTION_BANK_INDEXED','1')
    assert client.get(base+'practice',headers=headers).json()=={'schema_version':1,'practice':True,'question_bank':True,'question_bank_indexed':True}
    query={'schema_version':2,'revision':bank.REVISION,'topic':'powers','tier':'Challenge','count':5,'exclude_ids':[]}
    for actor,status in [(writer,403),(viewer,403),(outsider,404)]:
        h=auth_headers(actor['access_token'])
        assert client.get(url,headers=h).status_code==status
        assert client.get(url+'/matching',params={'revision':bank.REVISION},headers=h).status_code==status
        assert client.post(url,json=query,headers=h).status_code==status
    assert bank._runtime is None
    try:
        receipt=client.get(url,headers=headers);assert receipt.status_code==200 and 'no-store' in receipt.headers['Cache-Control']
        assert receipt.json()['count']==876 and 'matching' not in receipt.json()
        for kind in ['sources','topics','matching']:
            r=client.get(url+'/'+kind,params={'revision':bank.REVISION,'limit':'2'},headers=headers)
            assert r.status_code==200 and len(r.json()[kind])==2 and 'no-store' in r.headers['Cache-Control']
            assert all('answer' not in v and 'review_note' not in v for v in r.json()[kind])
        r=client.post(url,json=query,headers=headers)
        assert r.status_code==200 and r.json()['questions'] and all(x['answer'] for x in r.json()['questions'])
        assert client.get(base+'question-bank',headers=headers).json()['count']==544
        for suffix in ('?revision='+bank.REVISION,'/catalogue','/matching?revision='+bank.REVISION+'&excerpt=PRIVATE','/matching?revision='+bank.REVISION+'&revision='+bank.REVISION,'/matching?revision='+bank.REVISION+'&limit=129','/topics?revision='+bank.REVISION+'&branch=unknown','/matching?revision='+bank.REVISION+'&topic=unknown','/matching?revision='+bank.REVISION+'&after=unknown-id'):
            assert client.get(url+suffix,headers=headers).status_code==422,suffix
        assert client.get(url+'/matching?revision='+'0'*64,headers=headers).status_code==409
        for payload in [{**query,'excerpt':'PRIVATE'},{**query,'schema_version':1},{**query,'exclude_ids':['unknown-id']},{**query,'revision':'0'*64}]:
            assert client.post(url,json=payload,headers=headers).status_code in (409,422)
        # Role/flag must be rechecked after the indexed read; no data disclosed
        # if the authorized actor's private access changes mid-operation.
        original=bank.page
        def disable_after_read(*args):
            answer=original(*args)
            monkeypatch.delenv('ASSISTANCE_QUESTION_BANK_INDEXED',raising=False)
            return answer
        monkeypatch.setattr(bank,'page',disable_after_read)
        denied=client.get(url+'/matching',params={'revision':bank.REVISION},headers=headers)
        assert denied.status_code==403 and 'matching' not in denied.json()
    finally:
        if bank._runtime is not None:bank._runtime.directory.cleanup()


def test_stale_scope_and_seal_fail_closed(indexed,monkeypatch):
    bank.catalogue()
    with pytest.raises(AssistanceError) as stale:
        bank.page('matching',bank.Page('0'*64,'',3))
    assert stale.value.status==409
    with pytest.raises(AssistanceError) as closed:
        bank.page('matching',bank.Page(bank.REVISION,'thompson-1914-xvi-1',3,topic='powers'))
    assert closed.value.status==422
    path=bank._runtime.index.path
    path.touch()
    with pytest.raises(AssistanceError) as tampered:
        bank.page('matching',bank.Page(bank.REVISION,'',3))
    assert tampered.value.status==503


def test_metadata_is_not_a_fresh_export_receipt_after_sealed_index_changes(indexed,client,classroom):
    owner,room,*_=classroom;url=f"/rooms/{room['room_code']}/assistance/v1/question-bank/v2"
    headers=auth_headers(owner['access_token']);assert client.get(url,headers=headers).status_code==200
    active=bank._runtime.index.path;active.touch()
    result=client.get(url,headers=headers)
    assert result.status_code==503 and result.json()['detail']['code']=='QUESTION_BANK_UNAVAILABLE'


def test_exact_availability_256_exclusion_limit_257_rejected_without_fallback(indexed,client,classroom):
    owner,room,*_=classroom;url=f"/rooms/{room['room_code']}/assistance/v1/question-bank/v2/availability"
    headers=auth_headers(owner['access_token']);bank.catalogue()
    with bank._runtime.index.open() as store:
        ids=[i for (i,) in store.db.execute("SELECT id FROM q WHERE topic != 'powers' ORDER BY id LIMIT 257")]
    assert len(ids)==257
    query={'schema_version':2,'revision':bank.REVISION,'topic':'powers','tier':'Easy','count':10,'exclude_ids':ids[:256]}
    r=client.post(url,headers=headers,json=query);assert r.status_code==200 and r.json()['available']==1
    r=client.post(url,headers=headers,json={**query,'exclude_ids':ids});assert r.status_code==422 and 'available' not in r.json()
    r=client.post(url,headers=headers,json={**query,'exclude_ids':[]});assert r.status_code==200 and r.json()['available']==1


def test_owner_identity_change_after_selection_discards_answer_receipt(client,classroom,indexed,monkeypatch):
    owner,room,*_=classroom
    url=f"/rooms/{room['room_code']}/assistance/v1/question-bank/v2"
    headers=auth_headers(owner['access_token'])
    query={'schema_version':2,'revision':bank.REVISION,'topic':'powers','tier':'Challenge','count':1,'exclude_ids':[]}
    original_read=bank.select;original_auth=practice_router._auth
    def after_read(q):
        result=original_read(q)
        assert result['questions'] and result['questions'][0]['answer']
        def changed(*args,**kwargs):
            identity=original_auth(*args,**kwargs)
            return replace(identity,token_version=identity.token_version+1)
        monkeypatch.setattr(practice_router,'_auth',changed)
        return result
    monkeypatch.setattr(bank,'select',after_read)
    result=client.post(url,headers=headers,json=query)
    assert result.status_code==403 and 'questions' not in result.json()


def test_corrupt_requested_index_reports_operator_failure_without_legacy_downgrade(client,classroom,indexed,monkeypatch,tmp_path,caplog):
    owner,room,*_=classroom
    base=f"/rooms/{room['room_code']}/assistance/v1/"
    headers=auth_headers(owner["access_token"])
    corrupt=tmp_path/"manifest.json"
    corrupt.write_text('{"untrusted":"no raw contents in logs"}')
    monkeypatch.setattr(bank,"MANIFEST",corrupt)
    cap=client.get(base+"practice",headers=headers)
    assert cap.json().get("question_bank_indexed") is True
    response=client.get(base+"question-bank/v2",headers=headers)
    assert response.status_code==503 and response.json()["detail"]["code"]=="QUESTION_BANK_UNAVAILABLE"
    assert "questions" not in response.json() and bank._runtime is None
    assert "indexed_question_bank_unavailable" in caplog.text and bank.REVISION in caplog.text
    assert "no raw contents in logs" not in caplog.text and str(corrupt) not in caplog.text
    # A separately requested explicit legacy route remains legacy, not a silent substitute for v2.
    assert client.get(base+"question-bank",headers=headers).json()["count"]==len(json.loads(legacy.FILE.read_bytes())["questions"])


def test_explicit_index_rollback_retires_old_identity_without_silent_source_substitution(indexed,client,classroom,monkeypatch):
    owner,room,*_=classroom
    base=f"/rooms/{room['room_code']}/assistance/v1/question-bank"
    headers=auth_headers(owner["access_token"])
    rev2=client.get(base+"/v2",headers=headers).json()
    assert rev2["count"]==876 and rev2["revision"]==bank.REVISION
    query={"schema_version":2,"revision":bank.REVISION,"topic":"powers","tier":"Easy","count":1,"exclude_ids":[]}
    assert client.post(base+"/v2",headers=headers,json=query).status_code==200
    monkeypatch.delenv("ASSISTANCE_QUESTION_BANK_INDEXED",raising=False)
    for response in (client.get(base+"/v2",headers=headers),client.post(base+"/v2",headers=headers,json=query)):
        assert response.status_code==503 and "questions" not in response.json()
    explicit=client.get(base,headers=headers).json()
    assert explicit["count"]==544 and explicit["revision"]==legacy.REVISION
    wrong_v1=client.post(base,headers=headers,json={**query,"schema_version":1})
    assert wrong_v1.status_code==409 and "questions" not in wrong_v1.json()
    monkeypatch.setenv("ASSISTANCE_QUESTION_BANK_INDEXED","1")
    wrong_v2=client.post(base+"/v2",headers=headers,json={**query,"revision":legacy.REVISION})
    assert wrong_v2.status_code==409 and "questions" not in wrong_v2.json()
    assert client.get(base+"/v2",headers=headers).json()==rev2
