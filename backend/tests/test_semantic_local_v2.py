"""P07 sealed synthetic corpus. No credentials, actual provider or live board."""
import json
import importlib.util
from pathlib import Path
from copy import deepcopy
from unittest.mock import Mock
from collections import Counter
import pytest
from app.assistance import semantic_protocol as sem
from app.assistance import hosted_visual as hosted, same_host_visual as same_host
from test_hosted_visual import CONFIG,PROFILE
from test_same_host_visual import CONFIG as LOCAL, PROFILE as LOCAL_PROFILE

ROOT=Path(__file__).resolve().parents[2]
CORPUS=json.loads((Path(__file__).parent/'fixtures'/'semantic-local-v2-frozen.json').read_text())['cases']

def classify(row,proof):
    mode=proof['disposition'] if proof else 'reader_or_manual'
    expected=row['expected_disposition']
    if expected=='local':return 'correct' if mode=='local' and proof['formula']==row['expected_formula'] else 'incorrect'
    if expected=='manual':return 'clarified' if mode=='manual' else 'incorrect'
    if expected=='manual_or_local':return 'correct' if mode=='local' and proof['formula']==row['expected_formula'] else 'declined' if mode=='manual' else 'incorrect'
    return 'unsupported' if mode=='reader_or_manual' else 'clarified' if mode=='manual' else 'incorrect'

@pytest.mark.parametrize('row',CORPUS,ids=[c['id'] for c in CORPUS])
def test_sealed_source_classification_and_exact_anchors(row):
    text=row['text']; p=sem.local_source_proof(text)
    assert classify(row,p)!='incorrect', (row,p)
    if p:
        assert p['schema_version']==2 and p['reader_version']==sem.LOCAL_READER_VERSION
        assert set(p)=={'schema_version','reader_version','disposition','relation','spans','quantities','unknowns','operation','formula','domain','axes','requested_output','unresolved','units'}
        assert len(p['spans'])<=32 and len(p['quantities'])<=32
        for span in p['spans']+p['quantities']:
            assert 0<=span['start']<span['end']<=len(text) and text[span['start']:span['end']]==span['text']
        if p['disposition']=='manual':assert not p['formula'] and p['domain'] is None and p['unresolved'] and not p['units']
        else:
            assert p['formula']==row['expected_formula'] and p['domain']
            if p['units']:assert p['relation']=='unit_price' and p['units'][0]['variable']=='p' and p['units'][0]['unit'].startswith('INR/')

def test_independent_companion_source_identical_and_family_report(capsys):
    path=ROOT/'local-companion'/'semantic_protocol.py'
    assert path.read_bytes()==Path(sem.__file__).read_bytes()
    spec=importlib.util.spec_from_file_location('local_semantic_v2',path);companion=importlib.util.module_from_spec(spec);spec.loader.exec_module(companion)
    totals={}
    for row in CORPUS:
        proof=sem.local_source_proof(row['text']);assert proof==companion.local_source_proof(row['text'])
        totals.setdefault(row['family'],Counter({k:0 for k in ('correct','incorrect','clarified','declined','unsupported')}))[classify(row,proof)]+=1
    print(json.dumps(totals,sort_keys=True));assert not any(t['incorrect'] for t in totals.values())

@pytest.mark.parametrize('mode',['hosted','same_host'])
@pytest.mark.parametrize('text',['A number doubled is 14. Find the number.','Solve and graph 2*x+3=7 over the real numbers.','A rectangle is 5 cm long and 3 cm wide. Find its area.'])
def test_determined_or_manual_boundary_precedes_reservation_credentials_transport(mode,text):
    spy=Mock();secret=Mock(side_effect=AssertionError('credential must not be resolved'))
    if mode=='hosted':
        profile={**deepcopy(PROFILE),'protocol':'inkplot-reading-v1','sources':['word_problem']}
        runtime=hosted.HostedVisualRuntime(hosted.parse_config(json.dumps({**CONFIG,'profiles':[profile]})),spy,secret,accounting=spy)
    else:
        profile={**deepcopy(LOCAL_PROFILE),'sources':['word_problem']}
        runtime=same_host.SameHostRuntime(same_host.parse_same_host_config(json.dumps({**LOCAL,'profiles':[profile]})),spy,accounting=spy)
    admission=Mock(side_effect=AssertionError('admission must not be called'));runtime.admission.admit=admission
    payload=hosted.HostedSemanticRequest(schema_version=1,request_id='1'*32,profile_id=profile['id'],profile_revision=runtime.revisions[profile['id']],source='word_problem',text=text,consent=True)
    with pytest.raises(hosted.HostedVisualError) as error:runtime.recognize(object(),payload,lambda:True,lambda:False)
    assert error.value.code=='invalid' and not spy.mock_calls and not secret.called and not admission.called
