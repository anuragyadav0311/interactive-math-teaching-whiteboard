import {describe,it,expect} from 'vitest'
import proofs from '../../../backend/tests/fixtures/assistance-polynomial-integral-proofs.json' with {type:'json'}
import {normalizeIntegralInput,decodeIntegralInput,decodeIntegralProof,integralTierSuitable,integralQuestionLines,integralProofLines,type IntegralInput,type IntegralProof} from './polynomialIntegralPractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
const decoded=(index:number)=>decodeIntegralProof(proofs[index],proofs[index].integral as IntegralInput)

describe('bounded structured polynomial integral receipt and publication',()=>{
  it('independently verifies actual server derivative, endpoints, sign and arbitrary constant',()=>{
    const [indefinite,reversed,equal,ordered]=[0,1,2,3].map(decoded)
    expect(indefinite.primitive).toEqual(['0','1/2','0','1/2'])
    expect(indefinite.constant).toBe('arbitrary_real')
    expect([reversed.value,equal.value,ordered.value]).toEqual(['-11/4','0','11/4'])
    expect(integralProofLines(indefinite,true).join(' ')).toContain('arbitrary real constant')
    expect(integralProofLines(reversed,true).join(' ')).toContain('P(b) - P(a) = -11/4')
    expect(integralProofLines(reversed,false)).toEqual(['Exact signed integral = -11/4'])
  })
  it('rejects forged primitives, wrong endpoints, altered orientation, noncanonical fractions and absent constant',()=>{
    const valid=decoded(1)
    for(const edit of [
      (v:IntegralProof)=>{v.primitive[0]='1'},(v:IntegralProof)=>{v.primitive[1]='1'},(v:IntegralProof)=>{v.primitive[1]='2/4'},
      (v:IntegralProof)=>{v.primitive.push('0')},(v:IntegralProof)=>{v.endpoints![0]='0'},(v:IntegralProof)=>{v.value='11/4'},
      (v:IntegralProof)=>{v.integral.bounds!.reverse()},(v:IntegralProof)=>{v.constant='arbitrary_real'},(v:IntegralProof)=>{Object.assign(v,{extra:'untrusted'})}
    ]){const v=structuredClone(valid);edit(v);expect(()=>decodeIntegralProof(v,valid.integral)).toThrow()}
    const indefinite=decoded(0),bad=structuredClone(indefinite);bad.constant=null;expect(()=>decodeIntegralProof(bad,indefinite.integral)).toThrow()
  })
  it('normalizes only bounded rational coefficients and finite ordered endpoint input',()=>{
    expect(normalizeIntegralInput({coefficients:['2/4','0/2','1/2','0'],bounds:['32/2','-16']})).toEqual({coefficients:['1/2','0','1/2'],bounds:['16','-16']})
    for(const value of ['1/0','1e3','2.0','8192/2','1/257','01','-0','1\n','sqrt(3)','1/x','9'.repeat(1000)])expect(normalizeIntegralInput({coefficients:[value],bounds:null})).toBeNull()
    expect(normalizeIntegralInput({coefficients:['1'],bounds:['0','17']})).toBeNull()
    expect(normalizeIntegralInput({coefficients:['1'],bounds:['0','-17']})).toBeNull()
    expect(()=>decodeIntegralInput({coefficients:['2/4'],bounds:null})).toThrow()
    expect(()=>decodeIntegralInput({coefficients:['1','0'],bounds:null})).toThrow()
    expect(integralTierSuitable({coefficients:['0','3'],bounds:null},'Easy')).toBe(true)
    expect(integralTierSuitable({coefficients:['1','0','2'],bounds:['-1','5']},'Standard')).toBe(true)
    expect(integralTierSuitable(decoded(1).integral,'Challenge')).toBe(true)
    expect(integralTierSuitable(decoded(1).integral,'Standard')).toBe(false)
  })
  it('binds exact question and tier to proof and never projects answer or attribution to students',()=>{
    const job:PracticeSnapshot={schema_version:1,job_id:'integral_practice_job_1',start_id:'integral_practice_start',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:60_000,source_section_id:'demorgan-1899-polynomial-integrals',source_section_revision:practiceSectionRevision,
      items:Array.from({length:5},(_,i)=>{const key=decoded(i%4);return {item_id:'integral_practice_item_'+i,index:i,family:'integral',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'integrate_polynomial',mode:'integral',expressions:[],parameter_base:[],parameter_values:[],wording:'RAW_HIDDEN_ANSWER',integral:key.integral},keys:[{integral_checked:key,discriminant:null}]}})}
    expect(decodePractice(job)).toEqual(job)
    const student=projectStudentWorksheet(job),studentText=JSON.stringify(student)
    expect(student.questions[1].lines).toEqual(integralQuestionLines(decoded(1).integral))
    for(const secret of ['Antiderivative:','Exact signed integral =','P(b) - P(a)','-11/4','RAW_HIDDEN_ANSWER','De Morgan','integral_practice_job'])expect(studentText).not.toContain(secret)
    const teacher=projectTeacherKey(job,new Set([1,2,3]))
    expect(JSON.stringify(teacher)).toContain('P(b) - P(a) = -11/4')
    expect(JSON.stringify(teacher)).toContain('De Morgan')
    const modified=structuredClone(job),problem=modified.items[1].problem
    if(problem?.operation==='integrate_polynomial')problem.integral.bounds!.reverse()
    expect(()=>decodePractice(modified)).toThrow();expect(()=>projectTeacherKey(modified,new Set([2]))).toThrow()
    const wrong=structuredClone(job);wrong.tier='Easy';expect(()=>decodePractice(wrong)).toThrow()
    const missing=structuredClone(job);missing.items[0].keys=[];expect(()=>decodePractice(missing)).toThrow()
  })
})
