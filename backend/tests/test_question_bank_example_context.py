"""P08 explicit question-only context pages: exact corpus, new scope, old wire."""
from collections import Counter
import pytest
from app.assistance import question_bank as legacy, question_bank_indexed as indexed
from test_question_bank_indexed import indexed as indexed_fixture,expected_v2
from test_assistance_s1 import classroom
from api_helpers import auth_headers


@pytest.mark.parametrize('version,count',[(1,544),(2,876)])
def test_actual_answer_free_complete_premises_paginated_and_authorized(client,classroom,indexed_fixture,version,count):
    owner,room,writer,viewer,outsider,*_=classroom
    base=f"/rooms/{room['room_code']}/assistance/v1/question-bank"+('/v2' if version==2 else '')
    path=base+'/examples';rev=indexed.REVISION if version==2 else legacy.REVISION
    hdr=auth_headers(owner['access_token']);params={'revision':rev,'limit':'128'}
    for actor,code in ((writer,403),(viewer,403),(outsider,404)):
        assert client.get(path,params=params,headers=auth_headers(actor['access_token'])).status_code==code
    if version==2:
        _,questions=expected_v2()
        with indexed._current().index.open() as store:
            import json
            sources={i:json.loads(raw) for i,raw in store.db.execute('SELECT id,doc FROM source')}
    else:_,sources,questions,_=legacy._index()
    after='';seen={};pages=0
    while True:
        response=client.get(path,params={**params,**({'after':after} if after else {})},headers=hdr)
        assert response.status_code==200,response.text;assert response.headers['cache-control']=='private, no-store';receipt=response.json();pages+=1
        assert set(receipt)=={'schema_version','revision','examples','next'} and receipt['schema_version']==version and receipt['revision']==rev
        assert len(receipt['examples'])<=128
        for row in receipt['examples']:
            i=row['id'];q=questions[i];src=sources[q['source_id']]
            assert i>after and i not in seen;after=i;seen[i]=row
            assert row=={'id':i,'topic':q['topic'],'tier':q['tier'],'expressions':q['match_expressions'],'question':q['question'],'source':{k:src[k] for k in ('title','author','edition')}|{'locator':q['locator']}}
            assert not {'answer','verification','review_note'}&row.keys()
        if receipt['next'] is None:break
        assert receipt['next']==after and len(receipt['examples'])==128
    assert len(seen)==count and set(seen)==set(questions) and pages==(count+127)//128
    assert Counter((r['topic'],r['tier']) for r in seen.values())==Counter((q['topic'],q['tier']) for q in questions.values())
    # The existing old context-free matching receipt remains unchanged.
    if version==1:assert all(set(r)=={'id','topic','expressions'} for r in client.get(base,headers=hdr).json()['matching'])
    else:assert all(set(r)=={'id','topic','expressions'} for r in client.get(base+'/matching',params=params,headers=hdr).json()['matching'])
    first=next(iter(seen.values()));t=first['topic'];filtered=client.get(path,params={**params,'topic':t,'limit':1},headers=hdr);assert filtered.status_code==200 and all(r['topic']==t for r in filtered.json()['examples'])
    for wrong in ({'revision':'f'*64,'limit':128},{**params,'after':'unknown-identifier'},{**params,'topic':'unknown-topic'},{**params,'limit':129},{**params,'teacher_text':'CANARY_TEXT'},{**params,'filename':'private-example.pptx'}):
        result=client.get(path,params=wrong,headers=hdr);assert result.status_code==(409 if wrong['revision']!=rev else 422)
        assert 'CANARY_TEXT' not in result.text and 'private-example.pptx' not in result.text
    assert client.get(path,params=[('revision',rev),('revision',rev),('limit','128')],headers=hdr).status_code==422


def test_examples_default_off_and_indexed_flag_separate(client,classroom,indexed_fixture,monkeypatch):
    owner,room,*_=classroom;hdr=auth_headers(owner['access_token']);base=f"/rooms/{room['room_code']}/assistance/v1/question-bank"
    monkeypatch.delenv('ASSISTANCE_QUESTION_BANK_INDEXED')
    assert client.get(base+'/v2/examples',params={'revision':indexed.REVISION},headers=hdr).status_code==503
    assert client.get(base+'/examples',params={'revision':legacy.REVISION,'limit':1},headers=hdr).status_code==200
    monkeypatch.delenv('ASSISTANCE_QUESTION_BANK')
    assert client.get(base+'/examples',params={'revision':legacy.REVISION},headers=hdr).status_code==503
