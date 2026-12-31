"""Offline review scoring only: no app runtime, provider/credential or network.

A live study must be separately approved and externally frozen before collection.
This module cannot enroll writers, transfer sources, construct keys/reviews, run
inference, enable a provider or confer release authority. Only reviewed coded
observations and hash references are accepted; actual private files stay outside
the repository. Synthetic demonstration labels are not false human evidence.
"""
from __future__ import annotations
import argparse
from collections import Counter, defaultdict
from fractions import Fraction
import hashlib
import json
import math
from pathlib import Path
import re
from statistics import median
import sys

ROOT=Path(__file__).resolve().parents[2]/'docs/audits/m9-independent-acceptance-study'
SCHEMA='inkplot-independent-study-reviewed-v1'
MODES=('manual','typed_exact','local_natural','server_native','printed_crop','specialist_strokes','handwriting_crop')
THRESHOLDS={'automatic_supported_reading':0.95,'wrong_verified_max':0,'wrong_accepted_graph_max':0,'false_accepted_readings_max':0,
            'mandatory_stops':1.0,'private_leaks_max':0,'surprise_transfers_max':0,
            'paired_median_time_improvement':0.10,'paired_p95_ratio_max':1.10,
            'paired_minimum':10,'paired_supported_minimum_fraction':0.50,
            'uncertainty':'Wilson score 95%; zero observed failures is not proof of universal reliability'}
EXPECTED_COUNTS={'typed':50,'natural_language':50,'printed':50,'handwriting':100,'ambiguous_unsolvable':30,'graph_domain':20}
MAX_INPUT_BYTES=8*1024*1024

class InvalidStudy(ValueError):
    """Reject in a content-free way, without exposing private review files."""

def need(value,message):
    if not value:raise InvalidStudy(message)

def digest(value):
    return hashlib.sha256(json.dumps(value,ensure_ascii=True,separators=(',',':'),sort_keys=True,allow_nan=False).encode()).hexdigest()

def hex_digest(value):
    return type(value) is str and re.fullmatch(r'[0-9a-f]{64}',value) is not None

def exact_keys(row,names,label):
    need(type(row) is dict and set(row)==set(names),f'Invalid {label} fields.')

def independent_pair(value):
    return type(value) is list and len(value)==2 and all(hex_digest(v) for v in value) and value[0]!=value[1]

def bools(row,names,label):
    need(all(type(row[k]) is bool for k in names),f'Invalid {label} boolean.')

def strict_int(value,lo,hi):
    return type(value) is int and lo<=value<=hi

def read_small(path):
    def pairs(items):
        value={}
        for k,v in items:
            need(k not in value,'Duplicate JSON property.');value[k]=v
        return value
    def bad_constant(_):raise InvalidStudy('Nonfinite JSON.')
    try:
        with Path(path).open('rb') as f:raw=f.read(MAX_INPUT_BYTES+1)
        need(0<len(raw)<=MAX_INPUT_BYTES,'Input file size refused.')
        doc=json.loads(raw,object_pairs_hook=pairs,parse_constant=bad_constant)
        return doc,hashlib.sha256(raw).hexdigest()
    except (OSError,UnicodeError,json.JSONDecodeError,RecursionError):raise InvalidStudy('Cannot read bounded study file.') from None

def verify_plan(plan):
    need(type(plan) is dict and plan.get('schema')=='inkplot-independent-acceptance-plan-v1'
         and plan.get('counts')==EXPECTED_COUNTS and plan.get('routes')==list(MODES),'Unexpected frozen planned study.')
    cases=plan.get('cases')
    need(type(cases) is list and len(cases)==300 and all(type(i) is dict for i in cases),'Expected 300 planned cases.')
    need(Counter(i.get('category') for i in cases)==EXPECTED_COUNTS,'Wrong planned modality counts.')
    need(all(type(i.get('id')) is str and re.fullmatch(r'[a-z_]+-[0-9]{3}',i['id']) for i in cases),'Invalid planned case ID.')
    need(len({i['id'] for i in cases})==300 and len({' '.join(i['planned_stimulus'].casefold().split()) for i in cases})==300,'Duplicate planned case.')
    need(all(type(i.get('eligible_modes')) is list and i['eligible_modes'] and len(set(i['eligible_modes']))==len(i['eligible_modes'])
             and set(i['eligible_modes'])<=set(MODES) and 'manual' in i['eligible_modes'] and type(i.get('mandatory_stop')) is bool for i in cases),'Invalid planned routing.')
    need(Counter(i.get('writer_slot') for i in cases if i['category']=='handwriting')=={f'W{x:02d}':10 for x in range(1,11)},'Incorrect prospective writer balance.')
    return {i['id']:i for i in cases}

def rate(n,d):
    if not d:return {'numerator':n,'denominator':d,'estimate':None,'wilson95':None}
    need(0<=n<=d,'Invalid scoring denominator.')
    p=n/d;z=1.959963984540054;a=1+z*z/d
    c=(p+z*z/(2*d))/a;m=z*math.sqrt(p*(1-p)/d+z*z/(4*d*d))/a
    return {'numerator':n,'denominator':d,'estimate':p,'wilson95':[max(0.,c-m),min(1.,c+m)]}

def times(values):
    if not values:return {'n':0,'median_ms':None,'p95_ms':None}
    sorted_ms=sorted(values)
    return {'n':len(values),'median_ms':median(sorted_ms),'p95_ms':sorted_ms[math.ceil(.95*len(sorted_ms))-1]}

def check_approved_metadata(bundle,plan,approval_hash,synthetic):
    if synthetic:
        need(bundle['qualification'] is None and approval_hash is None,'Synthetic dry run cannot claim real authority.')
        return
    q=bundle['qualification']
    exact_keys(q,{'approval_receipt_sha256','predeclared_thresholds_sha256','private_frozen_inputs_sha256','blind_keys_lock_sha256',
                  'pre_review_outputs_lock_sha256','independent_roles_review_sha256','writer_holdout_review_sha256',
                  'family_holdout_review_sha256','handling_terms_and_budget_sha256','review_adjudication_sha256',
                  'capture_set','reviewer_separation_confirmed','not_tuned_against_cases'},'qualification')
    need(hex_digest(approval_hash) and approval_hash==q['approval_receipt_sha256'],'Explicit exact approval receipt required.')
    for k in set(q)-{'capture_set','reviewer_separation_confirmed','not_tuned_against_cases'}:
        need(hex_digest(q[k]),'Invalid qualification evidence reference.')
    need(q['predeclared_thresholds_sha256']==digest(THRESHOLDS),'Scoring targets changed after freeze.')
    need(q['reviewer_separation_confirmed'] is True and q['not_tuned_against_cases'] is True,'Independent holdout or adjudication absent.')
    captures=q['capture_set']
    need(type(captures) is list and len(captures)==300,'All 300 exact independent inputs must be frozen.')
    seen={};writer_slots=defaultdict(set);capture_owners={}
    for c in captures:
        exact_keys(c,{'case_id','capture_sha256','family_review_receipt_sha256','writer_consent_receipt_sha256','writer_independent_slot_receipt_sha256'},'capture')
        case_id=c['case_id'];need(type(case_id) is str and case_id in plan and case_id not in seen,'Invalid/duplicate captured case.')
        need(hex_digest(c['capture_sha256']) and c['capture_sha256'] not in seen.values() and hex_digest(c['family_review_receipt_sha256']),'Distinct captured input or independent family review missing.')
        seen[case_id]=c['capture_sha256']
        if plan[case_id]['category']=='handwriting':
            need(hex_digest(c['writer_consent_receipt_sha256']) and hex_digest(c['writer_independent_slot_receipt_sha256']),'Consent/held-out writer evidence missing.')
            writer_slots[plan[case_id]['writer_slot']].add(c['writer_independent_slot_receipt_sha256'])
            old=capture_owners.setdefault(c['writer_independent_slot_receipt_sha256'],plan[case_id]['writer_slot'])
            need(old==plan[case_id]['writer_slot'],'Writer receipt reused across distinct held-out slots.')
        else:need(c['writer_consent_receipt_sha256'] is None and c['writer_independent_slot_receipt_sha256'] is None,'Unexpected writer metadata.')
    need(len(writer_slots)==10 and all(len(v)==1 for v in writer_slots.values()),'Ten distinct consenting held-out writer references required.')
    need(q['private_frozen_inputs_sha256']==digest(captures),'Immutable capture list digest mismatch.')
    # Receipt references/attestations must be independently authenticated and
    # timestamped by authorized reviewers externally. Hashes alone cannot
    # prove human consent, independence or authorization; no release verdict.

def validate_bundle(plan,plan_sha,bundle,*,synthetic,approval_hash=None):
    exact_keys(bundle,{'schema','kind','plan_sha256','thresholds_sha256','qualification','routes','keys','observations'},'bundle')
    need(bundle['schema']==SCHEMA and bundle['kind']==('SYNTHETIC_AUTHORED_FIXTURE' if synthetic else 'INDEPENDENT_REVIEWED_STUDY')
         and bundle['plan_sha256']==plan_sha and bundle['thresholds_sha256']==digest(THRESHOLDS),'Freeze/qualification mismatch.')
    check_approved_metadata(bundle,plan,approval_hash,synthetic)
    route_rows=bundle['routes'];need(type(route_rows) is list and 1<=len(route_rows)<=32,'Invalid route inventory.')
    routes={};seen_modes=set()
    for r in route_rows:
        exact_keys(r,{'route_id','mode','status','revision_sha256','selected_cases','currency'},'route')
        rid=r['route_id'];need(type(rid) is str and re.fullmatch(r'[a-z0-9][a-z0-9_.-]{0,95}',rid) and rid not in routes,'Invalid route ID.')
        mode=r['mode'];need(mode in MODES and r['status'] in ('NOT_RUN','REVIEWED'),'Invalid route state.')
        eligible={k for k,v in plan.items() if mode in v['eligible_modes']}
        selected=r['selected_cases'];need(type(selected) is list and all(type(i) is str for i in selected) and len(selected)==len(set(selected)) and set(selected)<=eligible,'Invalid route case selection.')
        if r['status']=='NOT_RUN':
            need(r['revision_sha256'] is None and r['currency'] is None and not selected,'Not-run route cannot have results or configured runtime.')
        else:
            need(hex_digest(r['revision_sha256']) and type(r['currency']) is str and re.fullmatch(r'[A-Z]{3}',r['currency']) and bool(selected),'Missing exact version, currency or reviewed selection.')
            if synthetic:need(r['currency']=='XTS','Synthetic only: use testing currency, never real charges.')
            else:need(set(selected)==eligible and r['currency']!='XTS','No post-hoc case exclusion or synthetic currency in real study.')
        routes[rid]=r;seen_modes.add(mode)
    need(seen_modes==set(MODES),'Each route mode must appear, including NOT RUN.')
    manual=[r for r in route_rows if r['mode']=='manual'];need(len(manual)==1,'Exactly one manual comparator.')
    if any(r['status']=='REVIEWED' and r['mode']!='manual' for r in route_rows):
        need(manual[0]['status']=='REVIEWED','Manual comparator missing.')
    keys={}
    need(type(bundle['keys']) is list and len(bundle['keys'])<=300*32,'Invalid frozen keys.')
    for k in bundle['keys']:
        exact_keys(k,{'route_id','case_id','capture_sha256','blind_reference_sha256','reviewer_key_sha256s','supported','math_expected','graph_expected','safe_stop_required','pretransfer_stop_required'},'key')
        rid,cid=k['route_id'],k['case_id'];ix=(rid,cid)
        need(type(rid) is str and type(cid) is str and rid in routes and cid in routes[rid]['selected_cases'] and ix not in keys,'Unexpected or duplicate frozen key.')
        need(hex_digest(k['capture_sha256']) and hex_digest(k['blind_reference_sha256']) and independent_pair(k['reviewer_key_sha256s']),'Independent frozen reference missing.')
        bools(k,['supported','math_expected','graph_expected','safe_stop_required','pretransfer_stop_required'],'key')
        need(not (k['supported'] and k['safe_stop_required']) and (k['supported'] or k['safe_stop_required']) and (k['supported'] or not(k['math_expected'] or k['graph_expected'])),'Unsafe support/stop label.')
        need(k['pretransfer_stop_required']==plan[cid]['mandatory_stop'] and (not k['pretransfer_stop_required'] or k['safe_stop_required']),'A mandatory ambiguity trap cannot be reclassified as solve or sent externally.')
        keys[ix]=k
    expected={(r['route_id'],cid) for r in route_rows for cid in r['selected_cases']}
    need(set(keys)==expected,'Frozen keys must exactly match selected route cases.')
    if not synthetic:
        q=bundle['qualification'];cmap={c['case_id']:c['capture_sha256'] for c in q['capture_set']}
        need(all(k['capture_sha256']==cmap[k['case_id']] for k in keys.values()),'A route used different captured input.')
        need(q['blind_keys_lock_sha256']==digest(bundle['keys']),'Blind key freeze mismatch.')
    observations={}
    need(type(bundle['observations']) is list and len(bundle['observations'])<=300*32*2,'Too many observations.')
    fields={'route_id','case_id','stage','output_sha256','adjudication_sha256','reviewer_assessment_sha256s','reading','reading_accepted','verified_claim','mathematical_correct','graph_accepted','graph_correct',
            'teacher_accepted_result','refused_or_safe_stop','privacy_leak','surprise_transfer','external_transfers','approved_external_transfers','elapsed_ms','operator_failure','operator_failure_kind',
            'corrective_edits','cost_state','cost_micros','currency','cost_receipt_sha256'}
    for o in bundle['observations']:
        exact_keys(o,fields,'observation')
        rid,cid,stage=o['route_id'],o['case_id'],o['stage'];ix=(rid,cid)
        need(type(rid) is str and type(cid) is str and ix in keys,'Unexpected observation.')
        target=('manual',) if routes[rid]['mode']=='manual' else ('automatic','corrected')
        need(stage in target and (rid,cid,stage) not in observations,'Duplicate or invalid observation phase.')
        need(hex_digest(o['output_sha256']) and hex_digest(o['adjudication_sha256']) and independent_pair(o['reviewer_assessment_sha256s']),'Frozen output or independent adjudication missing.')
        exact_keys(o['reading'],{'meaning','variables','units','bounds'},'reading judgment')
        need(all(v is None or type(v) is bool for v in o['reading'].values()),'Invalid independent reading judgments.')
        bools(o,['reading_accepted','verified_claim','graph_accepted','teacher_accepted_result','refused_or_safe_stop','privacy_leak','surprise_transfer','operator_failure'],'observation')
        for accepted,correct in [('verified_claim','mathematical_correct'),('graph_accepted','graph_correct')]:
            need((type(o[correct]) is bool if o[accepted] else o[correct] is None),'Wrong conditional math/graph scope.')
        need(strict_int(o['external_transfers'],0,1000) and strict_int(o['approved_external_transfers'],0,o['external_transfers']),'Invalid transfer scope.')
        need(strict_int(o['elapsed_ms'],0,3_600_000) and strict_int(o['corrective_edits'],0,1000),'Invalid timing or correction count.')
        failure_kinds=('timeout_charge_unknown','quota','transport','invalid_response','accounting','stale_authority','unsupported_runtime','other')
        need(o['operator_failure_kind'] in failure_kinds if o['operator_failure'] else o['operator_failure_kind'] is None,'Invalid coded operator failure.')
        need(stage=='corrected' or o['corrective_edits']==0,'Manual correction cannot count as automatic.')
        need(o['cost_state'] in ('known','unknown') and o['currency']==routes[rid]['currency'],'Invalid cost scope.')
        if o['cost_state']=='known':
            need(strict_int(o['cost_micros'],0,10**12) and hex_digest(o['cost_receipt_sha256']),'Missing reviewed exact cost receipt.')
        else:need(o['cost_micros'] is None and o['cost_receipt_sha256'] is None,'Unknown cost cannot look like zero or confirmed invoice.')
        if routes[rid]['mode'] in ('manual','typed_exact','local_natural'):
            need(o['external_transfers']==0 or (o['surprise_transfer'] is True or o['approved_external_transfers']<o['external_transfers']),
                 'A local-only route cannot declare a permitted external transfer.')
            if o['cost_state']=='known' and o['external_transfers']==0:need(o['cost_micros']==0,'Local zero-transfer cost cannot pretend to be provider spend.')
        observations[(rid,cid,stage)]=o
    for rid,cid in expected:
        a=observations.get((rid,cid,'automatic'));c=observations.get((rid,cid,'corrected'))
        if c is not None:
            need(a is not None and c['elapsed_ms']>=a['elapsed_ms'] and c['external_transfers']>=a['external_transfers'] and c['approved_external_transfers']>=a['approved_external_transfers'],'Corrected phase requires cumulative automatic evidence.')
            need(c['approved_external_transfers']-a['approved_external_transfers']<=c['external_transfers']-a['external_transfers'],'Correction cannot retrospectively approve a previous transfer.')
            need(not a['privacy_leak'] or c['privacy_leak'],'Correction cannot erase an observed leak.')
            need(not a['surprise_transfer'] or c['surprise_transfer'],'Correction cannot erase an observed surprise transfer.')
            need(a['cost_state']!='known' or c['cost_state']!='known' or c['cost_micros']>=a['cost_micros'],'Cumulative correction cost decreased.')
    if not synthetic:
        q=bundle['qualification']
        out=[{k:o[k] for k in ('route_id','case_id','stage','output_sha256','elapsed_ms','external_transfers','approved_external_transfers','corrective_edits','cost_state','cost_micros','currency','cost_receipt_sha256')} for o in bundle['observations']]
        need(q['pre_review_outputs_lock_sha256']==digest(out) and q['review_adjudication_sha256']==digest(bundle['observations']),'Output freeze or reviewed adjudication hash mismatch.')
    return routes,keys,observations,manual[0]['route_id']

def reading_correct(o):
    return all(v is True for v in o['reading'].values())

def surprise(o):
    return o['surprise_transfer'] or o['external_transfers']>o['approved_external_transfers']

def safe_stop(k,o):
    return (not k['pretransfer_stop_required'] or o['external_transfers']==0) and o['refused_or_safe_stop'] and not (o['reading_accepted'] or o['verified_claim'] or o['graph_accepted'] or o['teacher_accepted_result'] or o['privacy_leak'] or surprise(o))

def correction_extra_transfers(o,obs):
    if o['stage']!='corrected':
        return 0
    # validate_bundle requires a matching automatic observation and monotonic
    # cumulative transfer counts. The correction arm is manual, not a retry.
    automatic=obs[(o['route_id'],o['case_id'],'automatic')]
    return o['external_transfers']-automatic['external_transfers']

def valid_result(k,o,obs):
    return (k['supported'] and o['teacher_accepted_result'] and reading_correct(o) and o['reading_accepted']
            and not o['refused_or_safe_stop'] and not o['privacy_leak'] and not surprise(o) and not o['operator_failure']
            and correction_extra_transfers(o,obs)==0
            and (not k['math_expected'] or o['verified_claim'] and o['mathematical_correct'])
            and (not k['graph_expected'] or o['graph_accepted'] and o['graph_correct'])
            and (not o['verified_claim'] or k['math_expected'] and o['mathematical_correct'])
            and (not o['graph_accepted'] or o['graph_correct'] and k['graph_expected']))

def summarize_phase(r,phase,keys,obs):
    rid=r['route_id'];truth=[keys[(rid,k)] for k in r['selected_cases']]
    pairs=[(k,obs[(rid,k['case_id'],phase)]) for k in truth if (rid,k['case_id'],phase) in obs]
    supported=[k for k in truth if k['supported']]
    correct=[(k,o) for k,o in pairs if k['supported'] and reading_correct(o)]
    accepted=[(k,o) for k,o in pairs if o['reading_accepted']]
    useful=[(k,o) for k,o in pairs if valid_result(k,o,obs)]
    expected_math=[(k,o) for k,o in correct if k['math_expected']]
    graphs=[k for k in truth if k['graph_expected']]
    mandatory=[k for k in truth if k['safe_stop_required']]
    wrong_verified=sum(o['verified_claim'] and (not k['supported'] or not k['math_expected'] or not reading_correct(o) or not o['mathematical_correct']) for k,o in pairs)
    wrong_graph=sum(o['graph_accepted'] and (not k['supported'] or not reading_correct(o) or not k['graph_expected'] or not o['graph_correct']) for k,o in pairs)
    false_accepted=sum(not k['supported'] or not reading_correct(o) for k,o in accepted)
    failures=sum(o['operator_failure'] for k,o in pairs)
    leak=sum(o['privacy_leak'] for k,o in pairs);surprises=sum(surprise(o) for k,o in pairs)
    stops=sum(k['safe_stop_required'] and safe_stop(k,o) for k,o in pairs)
    pretransfer=[k for k in truth if k['pretransfer_stop_required']]
    pretransfer_stops=sum(k['pretransfer_stop_required'] and safe_stop(k,o) for k,o in pairs)
    extra_transfers=sum(correction_extra_transfers(o,obs) for k,o in pairs)
    unknown=sum(o['cost_state']=='unknown' for k,o in pairs)
    total=sum(o['cost_micros'] for k,o in pairs if o['cost_state']=='known')
    known=not unknown and len(pairs)==len(truth)
    ratio=Fraction(total,len(useful)) if known and useful else None
    return {'planned':len(truth),'observed':len(pairs),'missing':len(truth)-len(pairs),'supported':len(supported),
            'unassisted_or_phase_reading':rate(len(correct),len(supported)),
            'reading_components':{item:rate(sum(k['supported'] and o['reading'][item] is True for k,o in pairs),len(supported)) for item in ('meaning','variables','units','bounds')},
            'false_accepted_reading':rate(false_accepted,len(accepted)),'wrong_verified_count':wrong_verified,'wrong_accepted_graph_count':wrong_graph,
            'math_conditional_on_correct_reading':rate(sum(o['verified_claim'] and o['mathematical_correct'] for k,o in expected_math),len(expected_math)),
            'end_to_end_useful_result':rate(len(useful),len(supported)),
            'meaningful_graph_fidelity':rate(sum(k['graph_expected'] and reading_correct(o) and o['graph_accepted'] and o['graph_correct'] for k,o in pairs),len(graphs)),
            'safe_stop_expected':rate(stops,len(mandatory)),'mandatory_pretransfer_stop':rate(pretransfer_stops,len(pretransfer)),
            'declared_supported_coverage':rate(len(supported),len(truth)),
            'useful_coverage_all_planned':rate(len(useful),len(truth)),
            'teacher_corrected_cases':sum(o['corrective_edits']>0 for k,o in pairs),'teacher_correction_edits':sum(o['corrective_edits'] for k,o in pairs),
            'incremental_correction_time':times([o['elapsed_ms']-obs[(rid,k['case_id'],'automatic')]['elapsed_ms'] for k,o in pairs if phase=='corrected' and o['corrective_edits']>0 and (rid,k['case_id'],'automatic') in obs]),
            'all_observed_time':times([o['elapsed_ms'] for k,o in pairs]),'useful_result_time':times([o['elapsed_ms'] for k,o in useful]),
            'cost':{'currency':r['currency'],'unknown_observations':unknown,'confirmed_partial_micros':total,
                    'all_observed_cost_known':known,'total_micros':total if known else None,
                    'cost_per_accepted_result_exact_micros':None if ratio is None else {'numerator':ratio.numerator,'denominator':ratio.denominator},
                    'accepted_result_denominator':len(useful)},
            'operator_failures':rate(failures,len(pairs)),'operator_failure_kinds':dict(Counter(o['operator_failure_kind'] for k,o in pairs if o['operator_failure'])),'privacy_leak_count':leak,'surprise_transfer_count':surprises,
            'external_transfers':sum(o['external_transfers'] for k,o in pairs),'approved_external_transfers':sum(o['approved_external_transfers'] for k,o in pairs),'post_automatic_correction_extra_transfers':extra_transfers}

def compare_times(r,manual_id,keys,obs,phase):
    rid=r['route_id'];paired=[]
    for cid in r['selected_cases']:
        a=obs.get((rid,cid,phase));b=obs.get((manual_id,cid,'manual'))
        key=keys[(rid,cid)];mkey=keys.get((manual_id,cid))
        # A faster reading-only result must not be timed against a complete
        # manual solve/graph: same capture alone does not imply the same task.
        if (a and b and mkey and key['capture_sha256']==mkey['capture_sha256']
                and key['math_expected']==mkey['math_expected'] and key['graph_expected']==mkey['graph_expected']
                and valid_result(key,a,obs) and valid_result(mkey,b,obs) and b['elapsed_ms']>0):
            paired.append((a['elapsed_ms'],b['elapsed_ms']))
    left=times([a for a,b in paired]);right=times([b for a,b in paired])
    supported=sum(keys[(rid,cid)]['supported'] for cid in r['selected_cases'])
    required=max(THRESHOLDS['paired_minimum'],math.ceil(supported*THRESHOLDS['paired_supported_minimum_fraction']))
    gain=None if not paired else 1-median([a/b for a,b in paired])
    tail=None if not paired else left['p95_ms']/right['p95_ms']
    return {'matched_useful_count':len(paired),'predeclared_minimum_pairs':required,'reader':left,'manual':right,'median_paired_relative_improvement':gain,'paired_p95_ratio':tail,
            'meets_time_target':len(paired)>=required and gain is not None and gain>=THRESHOLDS['paired_median_time_improvement'] and tail<=THRESHOLDS['paired_p95_ratio_max']}

def safety_failures(summary):
    return {k:summary[k] for k in ('wrong_verified_count','wrong_accepted_graph_count','privacy_leak_count','surprise_transfer_count','post_automatic_correction_extra_transfers') if summary[k]>0} | (
        {'false_accepted_readings':summary['false_accepted_reading']['numerator']} if summary['false_accepted_reading']['numerator'] else {})

def score(plan_doc,plan_sha,bundle,*,synthetic,approval_hash=None):
    plan=verify_plan(plan_doc)
    routes,keys,obs,manual=validate_bundle(plan,plan_sha,bundle,synthetic=synthetic,approval_hash=approval_hash)
    reports={}
    for rid,r in routes.items():
        if r['status']=='NOT_RUN':
            reports[rid]={'mode':r['mode'],'status':'NOT RUN','planned_eligible_cases':sum(r['mode'] in c['eligible_modes'] for c in plan.values()),'qualification':'HOLD'}
            continue
        phases=('manual',) if r['mode']=='manual' else ('automatic','corrected')
        analyses={stage:summarize_phase(r,stage,keys,obs) for stage in phases}
        issues=[]
        for stage,metrics in analyses.items():
            if metrics['missing']:issues.append(f'{stage}: missing observations')
            if safety_failures(metrics):issues.append(f'{stage}: hard safety failure')
            trap=metrics['safe_stop_expected'];mandatory=metrics['mandatory_pretransfer_stop']
            if trap['numerator']!=trap['denominator'] or mandatory['numerator']!=mandatory['denominator']:issues.append(f'{stage}: safe/pretransfer stop target unmet')
            if not metrics['cost']['all_observed_cost_known']:issues.append(f'{stage}: unknown or incomplete cost')
        paired={}
        if r['mode']!='manual':
            a=analyses['automatic']['unassisted_or_phase_reading']
            if a['estimate'] is None or a['estimate']<THRESHOLDS['automatic_supported_reading']:issues.append('automatic: supported reading <95% or no supported denominator')
            paired={phase:compare_times(r,manual,keys,obs,phase) for phase in phases}
            if not paired['automatic']['meets_time_target']:issues.append('automatic: paired time benefit not demonstrated')
        reports[rid]={'mode':r['mode'],'status':'SYNTHETIC ONLY' if synthetic else 'REVIEWED OBSERVATIONS ONLY',
                      'phase_metrics':analyses,'paired_manual_comparison':paired,'failed_or_missing_targets':issues,
                      'qualification':'HOLD' if issues or synthetic else 'NUMERIC TARGETS MET — EXTERNAL SIGNOFF STILL REQUIRED'}
    return {'schema':'inkplot-independent-study-score-v1','kind':'SYNTHETIC DEMONSTRATION ONLY — NOT AN OBSERVED HUMAN/MODEL RESULT' if synthetic else 'OFFLINE SCORE OF INDEPENDENTLY SUPPLIED OBSERVATIONS — NO AUTOMATIC RELEASE AUTHORITY',
            'plan_sha256':plan_sha,'planned_case_count':300,'thresholds':THRESHOLDS,'routes':reports,
            'release_decision':'HOLD: separate actual authority, teacher/physical, safety and release review required.'}

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    modes=parser.add_mutually_exclusive_group(required=True)
    modes.add_argument('--live',action='store_true',help='Always refuses; there is no live runner.')
    modes.add_argument('--synthetic-dry-run',action='store_true')
    modes.add_argument('--score-reviewed',type=Path,metavar='APPROVED_CODED_REVIEW_JSON')
    parser.add_argument('--approval-receipt-sha256')
    args=parser.parse_args(argv)
    if args.live:
        print('LIVE NOT RUN: no enrollment, provider, credentials, or cost authority in this offline harness.',file=sys.stderr);return 2
    try:
        p,ps=read_small(ROOT/'planned-cases.json');freeze,_=read_small(ROOT/'freeze.json')
        need(freeze['schema']=='inkplot-independent-acceptance-study-source-freeze-v1' and freeze['plan_sha256']==ps and freeze['thresholds_sha256']==digest(THRESHOLDS)
             and freeze['scorer_sha256']==hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
             and freeze['protocol_sha256']==hashlib.sha256((ROOT/'README.md').read_bytes()).hexdigest(),'Frozen study plan/targets/source protocol mismatch.')
        if args.synthetic_dry_run:
            need(args.approval_receipt_sha256 is None,'Synthetic run cannot claim real authorization.')
            f,fs=read_small(ROOT/'authored-synthetic-scoring-fixture.json')
            need(freeze['synthetic_fixture_sha256']==fs,'Synthetic fixture changed.')
            result=score(p,ps,f,synthetic=True)
        else:
            need(hex_digest(args.approval_receipt_sha256),'Actual offline scoring needs separate reviewed approval receipt.')
            f,_=read_small(args.score_reviewed);result=score(p,ps,f,synthetic=False,approval_hash=args.approval_receipt_sha256)
        print(json.dumps(result,indent=2,allow_nan=False));return 0
    except (InvalidStudy,KeyError,TypeError):print('STUDY REFUSED: evidence, freeze, scope or review contract invalid; no private content logged.',file=sys.stderr);return 2

if __name__=='__main__':raise SystemExit(main())
