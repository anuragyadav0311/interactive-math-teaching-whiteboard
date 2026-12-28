"""Trusted section corpus: exact provenance, original deterministic candidates,
real independent keys, and private authenticated generation."""
from pathlib import Path
import json
from hashlib import sha256
from fractions import Fraction
import pytest
from app.assistance.linear_systems import solve_system,verify_system_result
from app.assistance.polynomial_integrals import solve_integral,verify_integral_result
from app.assistance.finite_math import solve_finite,verify_finite_result
from app.assistance.number_theory import solve_number,verify_number_result
from app.assistance.descriptive_stats import solve_stats,verify_stats_result
from app.assistance.propositional_logic import solve_logic,verify_logic_result
from app.assistance.partition_probability import solve_partition,verify_partition_result
from app.assistance.matrix_basics import solve_matrix_task,verify_matrix_result
from app.assistance.vector_geometry import solve_geometry,verify_geometry_result
from app.assistance.linear_inequalities import solve_inequality,verify_inequality_result
from app.assistance.unit_circle import solve_unit_circle,verify_unit_circle_result
from app.assistance.quadratic_surfaces import solve_surface,verify_surface_result
from app.assistance.infinite_series import solve_series,verify_series_result
from app.assistance.polynomial_area import solve_area,verify_area_result
from app.assistance.tangent_lines import solve_tangent,verify_tangent_result
from app.assistance.finite_limits import solve_limit,verify_limit_result
from app.assistance.finite_sequences import solve_sequence,verify_sequence_result
from app.assistance.practice_corpus import load_sections, validate_manifest, corpus_candidate, select_section, REVISION
from app.assistance.practice import candidate, eligible, fingerprint, Candidate, _facts
from test_assistance_s11 import start, action, wait, checked
from test_assistance_s1 import classroom,call,SCOPE_B
from test_assistance_s3 import _enable_s3

ROOT=Path(__file__).resolve().parents[2]
MANIFEST=ROOT/'backend/app/assistance/practice_sections.json'

def test_manifest_exact_reviewed_revision_and_frontend_projection():
    raw=MANIFEST.read_bytes();data=json.loads(raw);sections=load_sections()
    assert len(sections)==26 and sha256(raw).hexdigest()==REVISION
    # Byte-for-byte generated client public metadata must match server source.
    ts='// Generated from backend/app/assistance/practice_sections.json; verify with backend corpus tests.\nexport const practiceSections='+json.dumps(data['sections'],ensure_ascii=False,indent=2)+' as const\nexport const practiceSectionRevision='+json.dumps(REVISION)+'\nexport type PracticeSection=typeof practiceSections[number]\nexport const sectionById=(id:string):PracticeSection|undefined=>practiceSections.find(section=>section.id===id)\n'
    assert (ROOT/'frontend/src/assistance/practiceSections.ts').read_text()==ts
    for bad in (b'',raw+b' ',raw.replace(b'Original 1922',b'Original 2026'),b'x'*(16*1024+1)):
        with pytest.raises(ValueError):validate_manifest(bad)
    with pytest.raises(ValueError):select_section('unreviewed-web-url',['quadratic'],'Easy')
    with pytest.raises(ValueError):select_section('thompson-1914-power',['derivative'],'Challenge')
    with pytest.raises(ValueError):select_section('thompson-1914-power',['derivative','linear'],'Easy')

@pytest.mark.parametrize('id,tier',[(s.id,t) for s in load_sections().values() for t in s.tiers])
@pytest.mark.parametrize('seed',[0,137,20261226])
def test_source_original_deterministic_sets_real_independent_answers(id,tier,seed):
    section=load_sections()[id];used=set();classes=[];different=0
    for index in range(10):
        for attempt in range(8):
            item=corpus_candidate(section,tier,seed,index,0,attempt)
            assert item==corpus_candidate(section,tier,seed,index,0,attempt)
            sig=fingerprint(item)
            if set(sig)&used:continue
            assert eligible(item,section.family,tier)
            if item.system is not None:
                proof=solve_system(item.system)
                assert verify_system_result(item.system,proof)==proof
                classes.append(proof['classification'])
            elif item.integral is not None:
                proof=solve_integral(item.integral)
                assert verify_integral_result(item.integral,proof)==proof
                classes.append('indefinite' if item.integral.bounds is None else 'reversed' if item.integral.bounds[0]>item.integral.bounds[1] else 'equal' if item.integral.bounds[0]==item.integral.bounds[1] else 'ordered')
            elif item.finite is not None:
                proof=solve_finite(item.finite)
                assert verify_finite_result(item.finite,proof)==proof
                classes.append(item.finite.kind)
            elif item.number is not None:
                proof=solve_number(item.number)
                assert verify_number_result(item.number,proof)==proof
                classes.append(item.number.kind)
            elif item.logic is not None:
                proof=solve_logic(item.logic)
                assert verify_logic_result(item.logic,proof)['kind']=='propositional_logic_checked'
                classes.append(proof['result'])
            elif item.partition is not None:
                proof=solve_partition(item.partition)
                assert verify_partition_result(item.partition,proof)['kind']=='partition_probability_checked'
                classes.append(proof['answer'])
            elif item.matrix_task is not None:
                proof=solve_matrix_task(item.matrix_task)
                assert verify_matrix_result(item.matrix_task,proof)['kind']=='matrix_basics_checked'
                classes.append(proof['result']['kind'])
            elif item.geometry is not None:
                proof=solve_geometry(item.geometry)
                assert verify_geometry_result(item.geometry,proof)['kind']=='vector_geometry_checked'
                classes.append(proof['result']['kind'])
            elif item.inequality is not None:
                assert verify_inequality_result(item.inequality,solve_inequality(item.inequality))['kind']=='linear_inequality_checked'
            elif item.unit_circle is not None:
                assert verify_unit_circle_result(item.unit_circle,solve_unit_circle(item.unit_circle))['kind']=='unit_circle_checked'
            elif item.surface is not None:
                assert verify_surface_result(item.surface,solve_surface(item.surface))['kind']=='quadratic_surface_checked'
            elif item.series is not None:
                assert verify_series_result(item.series,solve_series(item.series))['kind']=='infinite_series_checked'
            elif item.area is not None:
                assert verify_area_result(item.area,solve_area(item.area))['kind']=='polynomial_area_checked'
            elif item.tangent is not None:
                assert verify_tangent_result(item.tangent,solve_tangent(item.tangent))['kind']=='tangent_lines_checked'
            elif item.limit is not None:
                assert verify_limit_result(item.limit,solve_limit(item.limit))['kind']=='finite_limit_checked'
            elif item.sequence is not None:
                proof=solve_sequence(item.sequence);assert verify_sequence_result(item.sequence,proof)==proof
                classes.append(item.sequence.kind)
            elif item.stats is not None:
                proof=solve_stats(item.stats);assert verify_stats_result(item.stats,proof)==proof
                classes.append(item.stats.kind)
            else:
                assert item.expressions and all(checked(expr,item.operation)['status']=='checked' for expr in item.expressions)
            different+=item!=candidate(section.family,tier,seed,index,0,attempt)
            if section.family=='quadratic':
                c,b,a=_facts(item.expressions[0],'solve')[1]
                d=b*b-4*a*c;classes.append((d>0)-(d<0))
                assert not (a==1 and b==-2)
                assert sig not in [fingerprint(Candidate('solve',(source,))) for source in ('x^2-2*x=0','x^2-2*x+1=0','x^2-2*x+2=0')]
            if section.recipe=='composite_chain':
                _,outer,inner=_facts(item.expressions[0],'differentiate')
                assert outer==('sin','cos','exp')[index%3] and len(inner)>=3 and inner[1] and inner[-1]
            if section.recipe in ('linear_transposition','linear_fraction_clearing'):
                _,poly,lhs,rhs=_facts(item.expressions[0],'solve')
                root=-poly[0]/poly[1]
                if section.recipe=='linear_fraction_clearing':
                    assert root.denominator>1 and lhs[1].denominator>1 and rhs[1].denominator>1
                else:
                    assert root.denominator==1 and root>=13
            if section.recipe=='positive_integer_powers':
                p=_facts(item.expressions[0],'differentiate')[1]
                assert 7<=len(p)-1<=24 and len(p)-1!=13 and abs(p[-1])>=2
            used.update(sig);break
        else:pytest.fail('Ten unique independently checked questions not generated.')
    assert len(used)==10 and different>=8
    if section.family=='quadratic' and tier=='Challenge':assert set(classes)=={-1,0,1} and classes==[1,0,-1,1,0,-1,1,0,-1,1]
    if section.family=='integral':assert classes==[('indefinite' if tier=='Easy' else 'ordered' if tier=='Standard' else ('indefinite','reversed','equal','ordered')[index%4]) for index in range(10)]
    if section.family=='counting':assert set(classes)=={dict(Easy='ordered_selection',Standard='unordered_selection',Challenge='multiset_arrangements')[tier]}
    if section.family=='probability':assert set(classes)=={dict(Easy='one_draw',Standard='with_replacement',Challenge='without_replacement')[tier]}
    if section.family=='finite-sequences':assert set(classes)==({'arithmetic'} if tier=='Easy' else {'geometric'} if tier=='Standard' else {'arithmetic','geometric'})
    if section.family=='descriptive-statistics':assert set(classes)=={dict(Easy='center_range',Standard='population_variance',Challenge='sample_variance')[tier]}
    if section.family=='number-theory':assert set(classes)=={dict(Easy='gcd_lcm',Standard='euclidean_remainder',Challenge='modular_power')[tier]}
    if section.family=='system':assert classes==['unique' if tier!='Challenge' else ('unique','underdetermined','inconsistent')[index%3] for index in range(10)]

def test_power_rule_regeneration_can_escape_all_original_ten_powers():
    # Initial contiguous ten powers intentionally stress retry diversity.
    section=load_sections()['thompson-1914-power']
    for seed in (0,137,20261226):
        items=[corpus_candidate(section,'Easy',seed,i,0,0) for i in range(10)]
        for index,previous in enumerate(items):
            blocked={s for item in items for s in fingerprint(item)}
            for attempt in range(8):
                new=corpus_candidate(section,'Easy',seed,index,1,attempt)
                if set(fingerprint(new))&blocked:continue
                assert eligible(new,'derivative','Easy') and new!=previous
                assert checked(new.expressions[0],new.operation)['status']=='checked'
                break
            else:pytest.fail('Power rule regeneration could not escape the existing ten concepts.')

def test_real_private_source_job_original_regeneration_and_authority(client,classroom,monkeypatch):
    owner,room,writer,viewer,outsider,*_=classroom
    _enable_s3(monkeypatch);monkeypatch.setenv('ASSISTANCE_PRACTICE','1')
    section='dickson-1922-quadratic'
    request=start(families=['quadratic'],tier='Challenge',source_section_id=section,seed=137)
    for bad in ({'source_section_id':'https://example.test/book'}, {'source_section_id':'unknown-reviewed-section'}, {'source_section_id':'thompson-1914-power'}, {'families':['linear']}, {'families':['quadratic','derivative']}, {'book_text':'untrusted text'}, {'source_section_revision':'forged'}):
        assert call(client,room,owner,'practice',{**request,**bad}).status_code==422
    for account,code in ((writer,403),(viewer,403),(outsider,404)):
        assert call(client,room,account,'practice',request).status_code==code
    response=call(client,room,owner,'practice',request);assert response.status_code==200,response.text
    job=response.json();assert response.headers['cache-control']=='private, no-store'
    assert job['source_section_id']==section and job['source_section_revision']==REVISION
    assert call(client,room,owner,'practice',request).json()['job_id']==job['job_id']
    assert call(client,room,owner,'practice',{k:v for k,v in request.items() if k!='source_section_id'}).status_code==409
    assert call(client,room,owner,'practice',action(job,'status',tab_scope=SCOPE_B)).status_code==404
    job=wait(client,room,owner,job);assert job['status']=='ready',job
    assert [int(Fraction(i['keys'][0]['discriminant'])>0)-int(Fraction(i['keys'][0]['discriminant'])<0) for i in job['items']]==[1,0,-1,1,0]
    first=job['items'][0];regenerate=action(job,'regenerate',item_id=first['item_id'],revision=first['revision'])
    job=wait(client,room,owner,call(client,room,owner,'practice',regenerate).json());assert job['status']=='ready' and job['source_section_id']==section
    assert job['items'][0]['revision']==first['revision']+1 and Fraction(job['items'][0]['keys'][0]['discriminant'])>0
    assert all(i['keys'][0]['checked']['status']=='exact_checked' for i in job['items'])
    assert 'excerpt' not in json.dumps(job) and 'source_url' not in json.dumps(job)
    cancelled=call(client,room,owner,'practice',action(job,'cancel')).json()
    assert cancelled['status']=='cancelled' and not any(i['keys'] or i['problem'] for i in cancelled['items'])
