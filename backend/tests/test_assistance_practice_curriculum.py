"""Offline curriculum index, exact resolved source authority and live job."""
from hashlib import sha256
import json
from pathlib import Path
import time
import pytest

from app.assistance.practice import FAMILIES,TIERS,fingerprint,eligible
from app.assistance.practice_corpus import REVISION as CORPUS_REVISION,corpus_candidate
from app.assistance.practice_curriculum import REVISION,MAX_BYTES,load_index,select_curriculum,validate_index
from test_assistance_s11 import start,action,wait
from test_assistance_s1 import classroom,call,SCOPE_B
from test_assistance_s3 import _enable_s3

ROOT=Path(__file__).resolve().parents[2]
MANIFEST=ROOT/'backend/app/assistance/practice_curriculum.json'


def test_exact_pinned_index_complete_and_frontend_mirror():
    raw=MANIFEST.read_bytes();rows=json.loads(raw)['topics'];index=load_index()
    assert sha256(raw).hexdigest()==REVISION and len(index)==63
    assert {(v.family,v.tier) for v in index.values()}=={(f,t) for f in FAMILIES for t in TIERS}
    assert load_index() is index
    ts='// Generated from backend/app/assistance/practice_curriculum.json; verify in backend corpus tests.\nexport const curriculumTopics='+json.dumps(rows,ensure_ascii=False,indent=2)+' as const\nexport const curriculumRevision='+json.dumps(REVISION)+'\nexport type CurriculumTopic=typeof curriculumTopics[number]\nexport const curriculumTopicById=(id:string):CurriculumTopic|undefined=>curriculumTopics.find(topic=>topic.id===id)\n'
    assert (ROOT/'frontend/src/assistance/practiceCurriculum.ts').read_text()==ts
    for bad in (b'',raw+b' ',raw.replace(b'wentworth-1904-linear',b'thompson-1914-power'),b'x'*(MAX_BYTES+1)):
        with pytest.raises(ValueError):validate_index(bad)
    for topic,families,tier in (('calculus-series',['derivative'],'Easy'),('linear-equations',['quadratic'],'Easy'),('derivatives',['derivative','linear'],'Standard'),('linear-equations',['linear'],'Impossible'),('__proto__',['linear'],'Easy')):
        with pytest.raises(ValueError):select_curriculum(topic,families,tier)


@pytest.mark.parametrize('topic,tier',list(load_index()))
def test_every_indexed_selection_resolves_real_source_and_unique_original_candidates(topic,tier):
    selected=load_index()[(topic,tier)]
    assert select_curriculum(topic,[selected.family],tier)==selected
    used=set()
    for i in range(10):
        for attempt in range(8):
            proposed=corpus_candidate(selected.section,tier,137,i,0,attempt);sig=fingerprint(proposed)
            if set(sig)&used:continue
            assert eligible(proposed,selected.family,tier)
            used.update(sig);break
        else:pytest.fail('Indexed topic exhausted original unique candidates.')


@pytest.mark.parametrize('topic,tier,count,family,source',[
    ('linear-equations','Easy',5,'linear','wentworth-1904-linear'),
    ('derivatives','Challenge',10,'derivative','thompson-1914-chain'),
    ('linear-systems','Challenge',5,'system','wentworth-1904-systems'),
    ('polynomial-integrals','Standard',10,'integral','demorgan-1899-polynomial-integrals'),
    ('limits-and-continuity','Challenge',10,'finite-limits','whitehead-1911-finite-limits'),
])
def test_actual_topic_only_generation_receipt_and_unchanged_advanced_authority(client,classroom,monkeypatch,topic,tier,count,family,source):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    request=start(families=[family],tier=tier,count=count,seed=137,curriculum_topic_id=topic)
    for account,status in ((writer,403),(viewer,403),(outsider,404)):assert call(client,room,account,'practice',request).status_code==status
    for bad in ({'curriculum_topic_id':'calculus-series'},{'source_section_id':source},{'families':['critical']},{'examples':[{'operation':'solve','expression':'x=2'}]},{'curriculum_revision':REVISION}):
        assert call(client,room,owner,'practice',{**request,**bad}).status_code==422
    t0=time.monotonic();response=call(client,room,owner,'practice',request);start_ms=(time.monotonic()-t0)*1000
    assert response.status_code==200,response.text
    assert response.headers['cache-control']=='private, no-store'
    pending=response.json();assert pending['curriculum_topic_id']==topic and pending['curriculum_revision']==REVISION
    assert pending['source_section_id']==source and pending['source_section_revision']==CORPUS_REVISION
    assert pending['status']=='pending' and pending['verified_count']==0
    assert call(client,room,owner,'practice',request).json()['job_id']==pending['job_id']
    assert call(client,room,owner,'practice',action(pending,'status',tab_scope=SCOPE_B)).status_code==404
    job=wait(client,room,owner,pending);elapsed_ms=(time.monotonic()-t0)*1000
    assert job['status']=='ready' and job['verified_count']==count,job
    assert all(item['keys'] and item['family']==family for item in job['items'])
    assert job['curriculum_topic_id']==topic and job['source_section_id']==source
    print(f'INDEXED_LOCAL_TIMING topic={topic} tier={tier} count={count} start_ms={start_ms:.1f} ready_ms={elapsed_ms:.1f}')
    item=job['items'][0];before=item['revision']
    regenerated=call(client,room,owner,'practice',action(job,'regenerate',item_id=item['item_id'],revision=before))
    assert regenerated.status_code==200,regenerated.text
    regenerated=wait(client,room,owner,regenerated.json());assert regenerated['status']=='ready'
    assert regenerated['curriculum_topic_id']==topic and regenerated['source_section_id']==source and regenerated['items'][0]['revision']==before+1
    assert regenerated['items'][0]['problem']!=item['problem']
    assert call(client,room,owner,'practice',action(regenerated,'cancel')).json()['status']=='cancelled'
    # Explicit advanced selection still works separately and does not claim
    # curriculum metadata; no old route or consent was removed.
    advanced=call(client,room,owner,'practice',start(families=[family],tier=tier,source_section_id=source))
    assert advanced.status_code==200 and 'curriculum_topic_id' not in advanced.json()
    assert call(client,room,owner,'practice',action(advanced.json(),'cancel')).json()['status']=='cancelled'
