import {describe,it,expect} from 'vitest'
import proofs from '../../../backend/tests/fixtures/assistance-finite-math-proofs.json' with {type:'json'}
import {decodeFiniteInput,normalizeFiniteInput,decodeFiniteProof,finiteTierSuitable,finiteQuestionLines,finiteProofLines,draftFromFinite,normalizeFiniteDraft,type FiniteInput,type FiniteProof} from './finiteMathPractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'

const decoded=(i:number)=>decodeFiniteProof(proofs[i],proofs[i].task as FiniteInput)
describe('independently checked finite math proof and publication',()=>{
  it('validates actual all-six-kind exact receipts and max integer beyond JS safe integer',()=>{
    const [ordered,unordered,multiset,one,replacement,without,impossible,largest]=proofs.map((_,i)=>decoded(i))
    expect([ordered.count,unordered.count,multiset.count]).toEqual(['210','35','75075'])
    expect([one.probability,replacement.probability,without.probability,impossible.probability]).toEqual(['5/12','36/125','5/14','0'])
    expect(largest.count).toBe('263130836933693530167218012160000000')
    expect(finiteProofLines(multiset,true).join(' ')).toContain('Independent group-insertion count agrees')
    expect(finiteProofLines(without,true)).toContain('Favourable / total = 5/14 (exact reduced fraction).')
    expect(finiteProofLines(impossible,true)).toContain('The event is impossible in this valid sample space.')
    expect(finiteProofLines(without,false)).toEqual(['Exact probability = 5/14'])
  })
  it('rejects stale, forged, noncanonical, overflow and wrong sampling receipts',()=>{
    const p=decoded(5)
    for(const mutate of [
      (v:FiniteProof)=>{v.favourable='31'},(v:FiniteProof)=>{v.total='85'},(v:FiniteProof)=>{v.probability='10/28'},
      (v:FiniteProof)=>{v.probability='3/10'},(v:FiniteProof)=>{v.probability='0'},(v:FiniteProof)=>{v.probability='9'.repeat(1000)},
      (v:FiniteProof)=>{v.outcome='count'},(v:FiniteProof)=>{v.count='5'},(v:FiniteProof)=>{v.task.kind='with_replacement'},(v:FiniteProof)=>{Object.assign(v,{extra:'bad'})},
    ]){const bad=structuredClone(p);mutate(bad);expect(()=>decodeFiniteProof(bad,p.task)).toThrow()}
    expect(()=>decodeFiniteProof(decoded(4),p.task)).toThrow()
    const c=decoded(2),bad=structuredClone(c);bad.count='075075';expect(()=>decodeFiniteProof(bad,c.task)).toThrow()
    const l=decoded(7),overflow=structuredClone(l);overflow.count='9'.repeat(39);expect(()=>decodeFiniteProof(overflow,l.task)).toThrow()
  })
  it('normalizes bounded typed group inputs and refuses unsupported counts, invalid samples, extra fields or booleans',()=>{
    expect(normalizeFiniteInput({kind:'multiset_arrangements',groups:[2,9,4]})).toEqual({kind:'multiset_arrangements',groups:[9,4,2]})
    expect(()=>decodeFiniteInput({kind:'multiset_arrangements',groups:[2,9,4]})).toThrow()
    for(const t of [{kind:'ordered_selection',population:33,size:2},{kind:'unordered_selection',population:3,size:4},{kind:'one_draw',population:0,marked:0},{kind:'one_draw',population:3,marked:true},{kind:'one_draw',population:3,marked:'1'},{kind:'one_draw',population:3,marked:4},{kind:'without_replacement',population:3,marked:1,draws:4,exactly:1},{kind:'with_replacement',population:3,marked:1,draws:11,exactly:1},{kind:'one_draw',population:3,marked:1,extra:'x'},{kind:'multiset_arrangements',groups:[0,3,4]},{kind:'multiset_arrangements',groups:[13,12]}])expect(normalizeFiniteInput(t)).toBeNull()
    const draft=draftFromFinite(decoded(5).task);expect(normalizeFiniteDraft(draft)).toEqual(decoded(5).task)
    for(const value of ['3+2','3.0','01','-1','1\n',''])expect(normalizeFiniteDraft({...draft,marked:value})).toBeNull()
    expect(finiteTierSuitable(decoded(0).task,'counting','Easy')).toBe(true)
    expect(finiteTierSuitable(decoded(2).task,'counting','Challenge')).toBe(true)
    expect(finiteTierSuitable(decoded(5).task,'probability','Challenge')).toBe(true)
    expect(finiteTierSuitable(decoded(5).task,'probability','Standard')).toBe(false)
    expect(finiteTierSuitable(decoded(0).task,'probability','Easy')).toBe(false)
  })
  it('binds new finite proof to exact topic/source and never exposes answer or source to student',()=>{
    const job:PracticeSnapshot={schema_version:1,job_id:'finite_practice_job_001',start_id:'finite_practice_start_1',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:60_000,source_section_id:'jevons-1883-finite-probability',source_section_revision:practiceSectionRevision,curriculum_topic_id:'finite-probability',curriculum_revision:curriculumRevision,
      items:Array.from({length:5},(_,i)=>{const key=decoded(i%2?6:5);return {item_id:'finite_practice_item_'+i,index:i,family:'probability',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'finite_math',mode:'finite',expressions:[],parameter_base:[],parameter_values:[],wording:'UNTRUSTED_PRIVATE_ANSWER',finite:key.task},keys:[{finite_checked:key,discriminant:null}]}})}
    expect(decodePractice(job)).toEqual(job)
    const student=projectStudentWorksheet(job),text=JSON.stringify(student)
    expect(student.questions[0].lines).toEqual(finiteQuestionLines(decoded(5).task))
    for(const secret of ['5/14','Exact probability =','Favourable equally likely','Jevons','UNTRUSTED_PRIVATE_ANSWER','finite_practice_job'])expect(text).not.toContain(secret)
    const teacher=projectTeacherKey(job,new Set([1,2]));expect(JSON.stringify(teacher)).toContain('Exact probability = 5/14');expect(JSON.stringify(teacher)).toContain('Jevons')
    const wrong=structuredClone(job),first=wrong.items[0].problem;if(first?.operation==='finite_math'&&first.finite.kind==='without_replacement')first.finite.exactly=1
    expect(()=>decodePractice(wrong)).toThrow();expect(()=>projectTeacherKey(wrong,new Set([1]))).toThrow()
    const missing=structuredClone(job);missing.items[0].keys=[];expect(()=>decodePractice(missing)).toThrow()
    const wrongTier=structuredClone(job);wrongTier.tier='Standard';expect(()=>decodePractice(wrongTier)).toThrow()
    const fake=structuredClone(job);fake.curriculum_topic_id='finite-counting';expect(()=>decodePractice(fake)).toThrow()
  })
})
