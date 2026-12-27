import {describe,it,expect} from 'vitest'
import proofs from '../../../backend/tests/fixtures/assistance-number-theory-proofs.json' with {type:'json'}
import {decodeNumberInput,normalizeNumberInput,decodeNumberProof,numberTierSuitable,numberQuestionLines,numberProofLines,draftFromNumber,normalizeNumberDraft,type NumberInput,type NumberProof} from './numberTheoryPractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'
const decoded=(i:number)=>decodeNumberProof(proofs[i],proofs[i].task as NumberInput)
describe('independently checked elementary number theory proof and publication',()=>{
  it('validates actual integer and modular receipts including signed residue and non-coprime prefix',()=>{
    const [g,l,negative,zero,power,transient,before,signed]=proofs.map((_,i)=>decoded(i))
    expect([g.gcd,g.lcm,l.lcm,negative.quotient,negative.remainder,zero.remainder,power.remainder,transient.remainder,before.remainder,signed.remainder]).toEqual([18,108,261632,-19,8,0,3,0,4,7])
    expect(numberProofLines(g,true)).toContain('Independent greatest-divisor and least-multiple enumeration agrees.')
    expect(numberProofLines(negative,true)).toContain('-239 = 13 × (-19) + 8')
    expect(numberProofLines(power,false)).toEqual(['Exact remainder = 3'])
    expect(numberProofLines(transient,true)).toContain('Cycle starts at exponent 3; cycle length = 1.')
    expect(numberProofLines(before,true).join(' ')).toContain('before the repeating cycle')
  })
  it('rejects forged, noncanonical and stale/unrelated proof fields',()=>{
    const p=decoded(5)
    for(const mutate of [(v:NumberProof)=>{v.remainder=8},(v:NumberProof)=>{v.cycle_start=0},(v:NumberProof)=>{v.cycle_length=2},(v:NumberProof)=>{v.quotient=0},(v:NumberProof)=>{Object.assign(v,{extra:'bad'})},(v:NumberProof)=>{if(v.task.kind==='modular_power')v.task.exponent=1}]){const bad=structuredClone(p);mutate(bad);expect(()=>decodeNumberProof(bad,p.task)).toThrow()}
    expect(()=>decodeNumberProof(decoded(4),p.task)).toThrow()
    const g=decoded(0),bad=structuredClone(g);bad.gcd=9;expect(()=>decodeNumberProof(bad,g.task)).toThrow()
    const neg=decoded(2),wrong=structuredClone(neg);wrong.remainder=-5;wrong.quotient=-18;expect(()=>decodeNumberProof(wrong,neg.task)).toThrow()
  })
  it('normalizes structured integer pairs, rejects unsupported entries and tier mismatch',()=>{
    expect(normalizeNumberInput({kind:'gcd_lcm',first:36,second:54})).toEqual({kind:'gcd_lcm',first:54,second:36})
    expect(()=>decodeNumberInput({kind:'gcd_lcm',first:36,second:54})).toThrow()
    for(const t of [{kind:'gcd_lcm',first:0,second:5},{kind:'gcd_lcm',first:true,second:3},{kind:'gcd_lcm',first:513,second:2},{kind:'euclidean_remainder',dividend:-10000,modulus:5},{kind:'euclidean_remainder',dividend:7,modulus:1},{kind:'modular_power',base:2,exponent:0,modulus:5},{kind:'modular_power',base:2,exponent:1000000001,modulus:5},{kind:'modular_power',base:2,exponent:'2^3',modulus:5},{kind:'crt',first:1,second:2}])expect(normalizeNumberInput(t)).toBeNull()
    const draft=draftFromNumber(decoded(5).task);expect(normalizeNumberDraft(draft)).toEqual(decoded(5).task)
    for(const value of ['1.0','01','-2','1\n','','2^3'])expect(normalizeNumberDraft({...draft,exponent:value})).toBeNull()
    expect(numberTierSuitable(decoded(0).task,'Easy')).toBe(true);expect(numberTierSuitable(decoded(2).task,'Standard')).toBe(true);expect(numberTierSuitable(decoded(5).task,'Challenge')).toBe(true);expect(numberTierSuitable(decoded(5).task,'Easy')).toBe(false)
  })
  it('binds actual checked proof to indexed topic/source, student projection excludes private proof and arbitrary wording',()=>{
    const job:PracticeSnapshot={schema_version:1,job_id:'number_practice_job_001',start_id:'number_practice_start_1',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:60_000,source_section_id:'demorgan-1858-number-theory',source_section_revision:practiceSectionRevision,curriculum_topic_id:'elementary-number-theory',curriculum_revision:curriculumRevision,
      items:Array.from({length:5},(_,i)=>{const key=decoded(i%2?4:5);return {item_id:'number_practice_item_'+i,index:i,family:'number-theory',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'number_theory',mode:'number',expressions:[],parameter_base:[],parameter_values:[],wording:'UNTRUSTED_PRIVATE_ANSWER',number:key.task},keys:[{number_checked:key,discriminant:null}]}})}
    expect(decodePractice(job)).toEqual(job)
    const student=projectStudentWorksheet(job),text=JSON.stringify(student)
    expect(student.questions[0].lines).toEqual(numberQuestionLines(decoded(5).task))
    for(const secret of ['Exact remainder =','Cycle starts','De Morgan','UNTRUSTED_PRIVATE_ANSWER','number_practice_job'])expect(text).not.toContain(secret)
    const teacher=projectTeacherKey(job,new Set([1,2]));expect(JSON.stringify(teacher)).toContain('Exact remainder = 0');expect(JSON.stringify(teacher)).toContain('De Morgan')
    const wrong=structuredClone(job),first=wrong.items[0].problem;if(first?.operation==='number_theory'&&first.number.kind==='modular_power')first.number.exponent=1
    expect(()=>decodePractice(wrong)).toThrow();expect(()=>projectTeacherKey(wrong,new Set([1]))).toThrow()
    const missing=structuredClone(job);missing.items[0].keys=[];expect(()=>decodePractice(missing)).toThrow()
    const wrongTier=structuredClone(job);wrongTier.tier='Standard';expect(()=>decodePractice(wrongTier)).toThrow()
    const fake=structuredClone(job);fake.curriculum_topic_id='finite-counting';expect(()=>decodePractice(fake)).toThrow()
  })
})
