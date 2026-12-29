"""P07 exact reviewed crosswalk and answer-free eligibility, actual role paths."""
from collections import Counter
from pathlib import Path
from copy import deepcopy
import json
import pytest
from app.assistance import bank_curriculum_crosswalk as crosswalk, question_bank as legacy, question_bank_indexed as indexed, practice_curriculum
from test_question_bank_indexed import indexed as indexed_fixture,expected_v2
from test_assistance_s1 import classroom
from api_helpers import auth_headers


def test_every_reviewed_bank_skill_cell_validates_exact_revisions_and_mirror(indexed_fixture):
    data=crosswalk.load();rows=data['rows'];assert len(rows)==122 and len(data['legacy_topics'])==73
    assert Counter(x['kind'] for r in rows for x in r['tiers'].values())=={'exact':10,'related':34,'unavailable':322}
    assert Counter(x['kind'] for r in rows if r['branch']=='engineering' for x in r['tiers'].values())=={'related':5,'unavailable':148}
    found={r['topic']:r['tiers'] for r in rows}
    assert found['chain-rule']['Easy']['kind']==found['chain-rule']['Standard']['kind']=='unavailable'
    assert found['chain-rule']['Challenge']['kind']=='related' and found['chain-rule']['Challenge']['target']=='derivatives'
    assert found['indefinite-integrals']['Easy']['kind']=='related' and found['indefinite-integrals']['Standard']['kind']=='unavailable' and found['indefinite-integrals']['Challenge']['kind']=='unavailable'
    assert found['linear-systems-fractions']['Standard']['kind']=='unavailable' and found['linear-systems-fractions']['Challenge']['kind']=='related'
    assert found['eng-second-order']['Challenge']['kind']=='unavailable'
    assert (Path(__file__).resolve().parents[2]/'frontend/src/assistance/bankCurriculumCrosswalk.generated.ts').read_text()==crosswalk.render_frontend(data)
    for change in ('wrong_revision','missing_topic','wrong_tier','bad_target','wrong_branch'):
        altered=deepcopy(data)
        if change=='wrong_revision':altered['bank_revisions']['2']='0'*64
        elif change=='missing_topic':altered['rows'].pop()
        elif change=='wrong_tier':altered['rows'][0]['tiers'].pop('Challenge')
        elif change=='bad_target':altered['rows'][0]['tiers']['Easy']={'kind':'exact','target':'invented','reason':'Unsafe example'}
        else:altered['rows'][0]['branch']='engineering'
        raw=json.dumps(altered).encode()
        with pytest.raises(ValueError):crosswalk.validate(raw,*crosswalk._all_topic_rows(),practice_curriculum.load_index())


@pytest.mark.parametrize('version',[1,2])
@pytest.mark.parametrize('topic,tier,n',[('powers','Challenge',7),('powers','Easy',1),('chain-rule','Standard',3),('polynomial-derivatives','Easy',4),('indefinite-integrals','Easy',5),('quadratic-equations','Easy',9),('collect-terms','Easy',10),('quadratic-equations','Standard',11),('eng-dft','Easy',0)])
def test_actual_eligible_counts_and_no_duplicate_second_draw(client,classroom,indexed_fixture,version,topic,tier,n):
    owner,room,writer,viewer,outsider,*_=classroom;service=legacy if version==1 else indexed;revision=service.REVISION
    base=f"/rooms/{room['room_code']}/assistance/v1/question-bank"+('/v2' if version==2 else '')
    payload={'schema_version':version,'revision':revision,'topic':topic,'tier':tier,'count':10,'exclude_ids':[]}
    headers=auth_headers(owner['access_token'])
    for actor,code in ((writer,403),(viewer,403),(outsider,404)):
        assert client.post(base+'/availability',json=payload,headers=auth_headers(actor['access_token'])).status_code==code
    response=client.post(base+'/availability',json=payload,headers=headers);assert response.status_code==200,response.text
    assert response.headers['cache-control']=='private, no-store'
    assert response.json()=={'schema_version':version,'revision':revision,'topic':topic,'tier':tier,'available':n}
    draw=client.post(base,json={**payload,'count':5},headers=headers);assert draw.status_code==200,draw.text
    first=draw.json();assert first['available']==n and len(first['questions'])==min(5,n)
    excluded=[q['id'] for q in first['questions']];next_query={**payload,'exclude_ids':excluded}
    after=client.post(base+'/availability',json=next_query,headers=headers);assert after.json()['available']==n-len(excluded)
    second=client.post(base,json=next_query,headers=headers).json();assert second['available']==n-len(excluded) and not set(excluded)&{q['id'] for q in second['questions']}
    assert len(second['questions'])==min(10,n-len(excluded))
    assert client.post(base+'/availability',json={**payload,'revision':'0'*64},headers=headers).status_code==409
    assert client.post(base+'/availability',json={**payload,'exclude_ids':['unknown-question-id']},headers=headers).status_code==422
    assert client.post(base+'/availability',json={**payload,'teacher_text':'private canary'},headers=headers).status_code==422
    assert client.post(base+'/availability?arbitrary=1',json=payload,headers=headers).status_code==422
