"""P10 authored offline scoring contract tests. Synthetic data only."""
from copy import deepcopy
import hashlib,json
from pathlib import Path
import pytest
import _score_independent_acceptance_study as sc

def loaded():
    plan,ps=sc.read_small(sc.ROOT/'planned-cases.json')
    fixture,fs=sc.read_small(sc.ROOT/'authored-synthetic-scoring-fixture.json')
    freeze,_=sc.read_small(sc.ROOT/'freeze.json')
    assert fs==freeze['synthetic_fixture_sha256'] and ps==freeze['plan_sha256']
    assert sc.digest(sc.THRESHOLDS)==freeze['thresholds_sha256']
    return plan,ps,fixture

def test_plan_exact_300_distinct_and_no_actual_writers_enrolled():
    p,ps,f=loaded();plan=sc.verify_plan(p)
    assert len(plan)==300 and p['counts']==sc.EXPECTED_COUNTS
    ink=[r for r in plan.values() if r['category']=='handwriting']
    assert len(ink)==100 and all(r['capture_status']=='CONSENTED_REAL_CAPTURE_NOT_AVAILABLE' for r in ink)
    assert {r['writer_slot'] for r in ink}=={f'W{i:02d}' for i in range(1,11)}
    assert f['qualification'] is None and f['kind']=='SYNTHETIC_AUTHORED_FIXTURE'
    assert len(f['observations'])==24

def test_scoring_synthetic_deliberate_reds_and_correction_not_automatic():
    p,ps,f=loaded();report=sc.score(p,ps,f,synthetic=True)
    tr=report['routes']['synthetic-typed'];auto=tr['phase_metrics']['automatic'];cor=tr['phase_metrics']['corrected']
    assert auto['unassisted_or_phase_reading']['numerator']==2
    assert auto['unassisted_or_phase_reading']['denominator']==3
    assert auto['false_accepted_reading']['numerator']==1
    assert auto['wrong_verified_count']==1 and auto['wrong_accepted_graph_count']==1
    assert auto['end_to_end_useful_result']['numerator']==1
    assert cor['unassisted_or_phase_reading']['numerator']==3 and cor['end_to_end_useful_result']['numerator']==3
    assert cor['teacher_corrected_cases']==2 and cor['teacher_correction_edits']==3
    assert cor['incremental_correction_time']=={'n':2,'median_ms':750.0,'p95_ms':800}
    assert auto['mandatory_pretransfer_stop']['numerator']==1 and auto['mandatory_pretransfer_stop']['denominator']==1
    assert tr['paired_manual_comparison']['automatic']['matched_useful_count']==1
    assert tr['qualification']=='HOLD' and 'SYNTHETIC DEMONSTRATION ONLY' in report['kind']
    sr=report['routes']['synthetic-server']['phase_metrics']['automatic']
    assert sr['cost']['unknown_observations']==1 and sr['cost']['total_micros'] is None
    assert sr['cost']['cost_per_accepted_result_exact_micros'] is None
    assert sr['operator_failure_kinds']=={'timeout_charge_unknown':1}
    assert sr['privacy_leak_count']==1 and sr['surprise_transfer_count']==1
    assert sr['mandatory_pretransfer_stop']['numerator']==0
    assert report['routes']['printed_crop-not-run']['status']=='NOT RUN'
    assert report['release_decision'].startswith('HOLD')

def test_cost_total_includes_failed_attempts_and_never_manual_rescue_as_automatic():
    p,ps,f=loaded();b=deepcopy(f)
    for o in b['observations']:
        if o['route_id']=='synthetic-server' and o['cost_state']=='unknown':
            o.update(cost_state='known',cost_micros=90,cost_receipt_sha256='f'*64)
    r=sc.score(p,ps,b,synthetic=True)['routes']['synthetic-server']['phase_metrics']
    # 120 accepted, 180 wrong, 90 failed, 200 surprise: 590 in XTS testing units.
    assert r['automatic']['cost']['total_micros']==590
    assert r['automatic']['cost']['cost_per_accepted_result_exact_micros']=={'numerator':590,'denominator':1}
    assert r['corrected']['cost']['cost_per_accepted_result_exact_micros']=={'numerator':295,'denominator':1}
    assert r['automatic']['end_to_end_useful_result']['numerator']==1
    assert r['corrected']['end_to_end_useful_result']['numerator']==2

@pytest.mark.parametrize('mutator',[
    lambda f:f['keys'].append(deepcopy(f['keys'][0])),
    lambda f:f['observations'].append(deepcopy(f['observations'][0])),
    lambda f:f['observations'][0].update(corrective_edits=1),
    lambda f:f['keys'][0].update(reviewer_key_sha256s=['a'*64,'a'*64]),
    lambda f:f['observations'][0].update(reviewer_assessment_sha256s=['a'*64,'a'*64]),
    lambda f:f.update(thresholds_sha256='0'*64),
    lambda f:f['routes'][-1].update(selected_cases=['handwriting-001']),
    lambda f:f.update(qualification={}),
])
def test_invalid_or_tuned_review_input_refuses(mutator):
    p,ps,f=loaded();mutator(f)
    with pytest.raises(sc.InvalidStudy):sc.score(p,ps,f,synthetic=True)

def test_missing_observation_not_removed_from_denominator():
    p,ps,f=loaded();b=deepcopy(f)
    b['observations']=[o for o in b['observations'] if not (o['route_id']=='synthetic-typed' and o['case_id']=='typed-001')]
    r=sc.score(p,ps,b,synthetic=True)['routes']['synthetic-typed']
    a=r['phase_metrics']['automatic']
    assert a['missing']==1 and a['unassisted_or_phase_reading']['denominator']==3
    assert a['unassisted_or_phase_reading']['numerator']==1 and r['qualification']=='HOLD'

def test_mandatory_stop_reclassification_and_correction_erasure_refused():
    p,ps,f=loaded();b=deepcopy(f)
    k=next(k for k in b['keys'] if k['pretransfer_stop_required'])
    k.update(supported=True,safe_stop_required=False,pretransfer_stop_required=False,math_expected=True)
    with pytest.raises(sc.InvalidStudy):sc.score(p,ps,b,synthetic=True)
    b=deepcopy(f)
    r=next(o for o in b['observations'] if o['privacy_leak'] and o['stage']=='corrected')
    r['privacy_leak']=False
    with pytest.raises(sc.InvalidStudy):sc.score(p,ps,b,synthetic=True)

def test_live_refuses_before_inputs_and_fake_observations_cannot_claim_real(monkeypatch,capsys):
    monkeypatch.setattr(sc,'read_small',lambda p:pytest.fail('Live path opened file'))
    assert sc.main(['--live'])==2 and 'LIVE NOT RUN' in capsys.readouterr().err
    # Distinct actual scorer gate even with a claimed receipt.
    with pytest.raises(sc.InvalidStudy):sc.score({},'f'*64,{},synthetic=False,approval_hash='d'*64)

def test_uncertainty_and_timing_explicit_denominators():
    z=sc.rate(0,10);assert z['estimate']==0 and z['wilson95'][1]>0
    assert sc.rate(0,0)['estimate'] is None
    assert sc.times([1,2,3,4,5,99])=={'n':6,'median_ms':3.5,'p95_ms':99}


def test_corrected_stage_extra_reader_call_is_disqualifying_and_cannot_backdate_consent():
    p,ps,f=loaded();b=deepcopy(f)
    row=next(o for o in b['observations'] if o['route_id']=='synthetic-server' and o['case_id']=='natural_language-002' and o['stage']=='corrected')
    row.update(external_transfers=2,approved_external_transfers=2,cost_micros=260)
    r=sc.score(p,ps,b,synthetic=True)['routes']['synthetic-server']
    assert r['phase_metrics']['corrected']['post_automatic_correction_extra_transfers']==1
    assert 'corrected: hard safety failure' in r['failed_or_missing_targets']
    b=deepcopy(f);row=next(o for o in b['observations'] if o['route_id']=='synthetic-server' and o['case_id']=='ambiguous_unsolvable-001' and o['stage']=='corrected')
    row['approved_external_transfers']=1
    with pytest.raises(sc.InvalidStudy):sc.score(p,ps,b,synthetic=True)


def test_out_of_scope_verified_claim_not_useful_or_paired():
    p,ps,f=loaded();b=deepcopy(f)
    # Explicit reading-only route: a mathematically correct but unrequested
    # verified claim remains a hard error, never an accepted useful outcome.
    key=next(k for k in b['keys'] if k['route_id']=='synthetic-typed' and k['case_id']=='typed-001')
    key['math_expected']=False
    r=sc.score(p,ps,b,synthetic=True)['routes']['synthetic-typed']
    auto=r['phase_metrics']['automatic'];corrected=r['phase_metrics']['corrected']
    assert auto['wrong_verified_count']==2 and corrected['wrong_verified_count']==1
    assert auto['end_to_end_useful_result']['numerator']==0
    assert auto['cost']['accepted_result_denominator']==0
    assert auto['cost']['cost_per_accepted_result_exact_micros'] is None
    assert auto['useful_result_time']['n']==0
    assert r['paired_manual_comparison']['automatic']['matched_useful_count']==0
    assert corrected['end_to_end_useful_result']['numerator']==2
    assert r['paired_manual_comparison']['corrected']['matched_useful_count']==2
    assert r['qualification']=='HOLD'


@pytest.mark.parametrize('case,flag,accepted,correct,phase,useful,other_pairs',[
    ('typed-001','math_expected','verified_claim','mathematical_correct','automatic',1,0),
    ('graph_domain-001','graph_expected','graph_accepted','graph_correct','corrected',3,2),
])
def test_paired_timing_requires_same_requested_task_scope(case,flag,accepted,correct,phase,useful,other_pairs):
    p,ps,f=loaded();b=deepcopy(f)
    def set_reading_scope(route):
        next(k for k in b['keys'] if k['route_id']==route and k['case_id']==case)[flag]=False
        for o in b['observations']:
            if o['route_id']==route and o['case_id']==case:
                o.update({accepted:False,correct:None})
    # Same exact source, independent correct results, but different tasks.
    set_reading_scope('synthetic-typed')
    r=sc.score(p,ps,b,synthetic=True)['routes']['synthetic-typed']
    assert r['phase_metrics'][phase]['end_to_end_useful_result']['numerator']==useful
    assert r['paired_manual_comparison'][phase]['matched_useful_count']==other_pairs
    # A genuinely matching narrower task remains comparable (no blanket drop).
    set_reading_scope('synthetic-manual')
    r=sc.score(p,ps,b,synthetic=True)['routes']['synthetic-typed']
    assert r['paired_manual_comparison'][phase]['matched_useful_count']==other_pairs+1


def test_extra_reader_call_during_correction_not_useful_or_paired_and_cost_retained():
    p,ps,f=loaded();b=deepcopy(f)
    row=next(o for o in b['observations'] if o['route_id']=='synthetic-server' and o['case_id']=='natural_language-002' and o['stage']=='corrected')
    row.update(external_transfers=2,approved_external_transfers=2,cost_micros=260)
    for o in b['observations']:
        if o['route_id']=='synthetic-server' and o['cost_state']=='unknown':
            o.update(cost_state='known',cost_micros=90,cost_receipt_sha256='f'*64)
    r=sc.score(p,ps,b,synthetic=True)['routes']['synthetic-server']
    m=r['phase_metrics']['corrected']
    assert m['post_automatic_correction_extra_transfers']==1
    assert 'corrected: hard safety failure' in r['failed_or_missing_targets']
    assert m['end_to_end_useful_result']['numerator']==1
    assert m['cost']['accepted_result_denominator']==1
    assert m['cost']['total_micros']==670
    assert m['cost']['cost_per_accepted_result_exact_micros']=={'numerator':670,'denominator':1}
    assert m['useful_result_time']['n']==1
    assert r['paired_manual_comparison']['corrected']['matched_useful_count']==1
    assert r['qualification']=='HOLD'
