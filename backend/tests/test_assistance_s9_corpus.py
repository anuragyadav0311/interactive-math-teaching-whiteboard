"""S9 frozen synthetic held-out reference; fixture proposals are NOT OCR.
Keep structural transcription scoring separate from checker correctness."""
import json
from pathlib import Path
from uuid import uuid4
import pytest

from app.assistance.exact import prepare_exact, ExactInputError
from test_assistance_s1 import classroom,payload
from test_assistance_s3 import _enable_s3,_api_ready,_api_verify

CORPUS=json.loads((Path(__file__).parent/'fixtures/assistance_s9_visual_corpus.json').read_text())['cases']
SUPPORTED=[c for c in CORPUS if c['expected_notation'] is not None]


def strip_spans(node):
    """Exact tree structure and rational leaf values, not solving or approximate comparison."""
    kind=node[0]
    if kind=='bin':return (kind,node[1],strip_spans(node[2]),strip_spans(node[3]))
    if kind=='neg':return (kind,strip_spans(node[1]))
    if kind=='call':return (kind,node[1],strip_spans(node[2]))
    return tuple(node[:-2])


def fingerprint(text,row):
    problem=prepare_exact(text,operation=row['operation'],variables=row['variables'],domain={'kind':'reals'})
    return tuple(strip_spans(s.tree) for s in problem.sides)


def test_reference_corpus_separates_scripted_proposal_from_semantic_labels():
    assert len(CORPUS)==18 and len(SUPPORTED)==12
    matches=[];wrong=[]
    for row in SUPPORTED:
        truth=fingerprint(row['expected_notation'],row)
        try:proposal=fingerprint(row['proposal']['notation'],row)
        except ExactInputError:proposal=None
        (matches if proposal==truth else wrong).append(row['id'])
    assert set(matches)=={'x-times','handwritten-exponent','skew','exact-decimal'}
    assert len(wrong)==8
    ambiguous=[r for r in CORPUS if r['expected_notation'] is None]
    assert all(r['proposal']['disposition']=='selection_required' and r['expected_result'] is None and r['operation'] is None for r in ambiguous)
    # This count measures deliberately scripted proposals, never a model.
    print('OFFLINE_SCRIPTED_TRANSCRIPTION_ONLY 4/12; clarification 6/6; actual OCR not run')


@pytest.mark.parametrize('row',SUPPORTED,ids=[r['id'] for r in SUPPORTED])
def test_teacher_corrected_label_reaches_existing_checked_math(client,classroom,monkeypatch,row):
    _enable_s3(monkeypatch)
    owner,room,*_=classroom
    base=payload(text=row['expected_notation'],scope=uuid4().hex+uuid4().hex)
    base['operation']=row['operation'];base['variables']=row['variables']
    ready,_=_api_ready(client,room,owner,base)
    assert ready['outcome']['status']=='reading_ready'
    # Explicit independently labeled teacher-reviewed reading; no untrusted
    # output is supplied as a mathematical claim.
    assert ready['outcome']['reading']['expressions']==[row['expected_notation']]
    checked,_=_api_ready(client,room,owner,_api_verify(base,ready),'verify')
    if row['checker_expectation']=='unsupported_family':
        # The true radical value is still labeled 3. S0/S3 deliberately cover
        # rational/polynomial evaluation; a new unchecked radical claim would
        # be worse than a truthful refusal. Do not count this as accuracy.
        assert row['id']=='root' and row['expected_result']=='3'
        assert checked['outcome']['status']=='unsupported' and checked['outcome']['reason']=='unsupported_family'
        assert 'claims' not in checked['outcome']
        return
    assert row['checker_expectation']=='exact_checked'
    assert checked['outcome']['status']=='exact_checked',checked['outcome']
    claims=checked['outcome']['claims']
    if row['operation']=='solve':
        assert claims[0]['kind']=='exact_set'
        assert [r['value'] for r in claims[0]['roots']]==row['expected_result']
    else:
        assert claims[0]['kind']=='exact_value' and claims[0]['value']==row['expected_result']
