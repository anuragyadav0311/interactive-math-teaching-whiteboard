import {describe,it,expect} from 'vitest'
import proofs from '../../../backend/tests/fixtures/assistance-linear-system-proofs.json' with {type:'json'}
import {decodeSystemProof,decodeSystemInput,normalizeSystemInput,systemQuestionLines,systemProofLines,type SystemProof} from './linearSystemPractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'

function decoded(index:number){return decodeSystemProof(proofs[index],proofs[index].system)}
describe('bounded structured rational system proof and distinct publication',()=>{
  it('verifies actual deterministic solver certificates and complete classifications',()=>{
    const [unique,under,none]=[0,1,2].map(decoded)
    expect(unique.classification).toBe('unique')
    expect(unique.particular).toEqual(['3','1'])
    expect(under.classification).toBe('underdetermined')
    expect(under.basis).toEqual([['-2','1','0'],['-3','0','1']])
    expect(none.classification).toBe('inconsistent')
    expect(none.contradiction).not.toBeNull()
    expect(systemProofLines(unique,true).join(' ')).toContain('Unique solution: (x, y) = (3, 1)')
    expect(systemProofLines(under,true).join(' ')).toContain('All t parameters are arbitrary real numbers.')
    expect(systemProofLines(none,true).join(' ')).toContain('w^T b =')
    expect(systemProofLines(none,false).join(' ')).not.toContain('Contradiction witness')
  })
  it('fails closed on forged rank, transform, particular, dependent basis, contradiction, input and extra fields',()=>{
    const valid=decoded(0)
    for(const change of [
      (v:SystemProof)=>{v.rank_coefficient=1},
      (v:SystemProof)=>{v.transform[0][0]='0'},
      (v:SystemProof)=>{v.particular![0]='99'},
      (v:SystemProof)=>{v.particular![0]='6/2'},
      (v:SystemProof)=>{v.system.constants[0]='9'},
      (v:SystemProof)=>{v.rref[0][0]='2'},
      (v:SystemProof)=>{Object.assign(v,{untrusted:'data'})},
    ]){
      const v=structuredClone(valid);change(v)
      expect(()=>decodeSystemProof(v,valid.system)).toThrow()
    }
    const under=decoded(1),bad=structuredClone(under);bad.basis[1]=bad.basis[0]
    expect(()=>decodeSystemProof(bad,under.system)).toThrow()
    const none=decoded(2),falseWitness=structuredClone(none);falseWitness.contradiction=['0','0']
    expect(()=>decodeSystemProof(falseWitness,none.system)).toThrow()
  })
  it('normalizes approved editable fractions and rejects arbitrary text, malformed dimensions or input overflow',()=>{
    expect(normalizeSystemInput({coefficients:[['2/4','0'],['1','1']],constants:['3','7']})).toEqual({coefficients:[['1/2','0'],['1','1']],constants:['3','7']})
    for(const value of ['1/0','1e3','2.0','8192/2','1/257','01','-0','1\n','sqrt(3)','x','9'.repeat(1000)]){
      expect(normalizeSystemInput({coefficients:[['1','0'],['0','1']],constants:['1',value]})).toBeNull()
    }
    expect(()=>decodeSystemInput({coefficients:[['1','0'],['0']],constants:['1','2']})).toThrow()
    expect(()=>decodeSystemInput({coefficients:[['2/4','0'],['0','1']],constants:['1','2']})).toThrow()
  })
  it('requires a bound proof receipt for the exact matrix and produces question-only student output',()=>{
    const job:PracticeSnapshot={schema_version:1,job_id:'system_practice_job_001',start_id:'system_practice_start_1',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:60_000,source_section_id:'wentworth-1904-systems',source_section_revision:practiceSectionRevision,
      items:Array.from({length:5},(_,i)=>{const checked=decoded(i%3);return {item_id:'system_practice_item_'+i,index:i,family:'system',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'solve_system',mode:'system',expressions:[],parameter_base:[],parameter_values:[],wording:'Do not copy raw answer text',system:checked.system},keys:[{system_checked:checked,discriminant:null}]}})}
    expect(decodePractice(job)).toEqual(job)
    const student=projectStudentWorksheet(job)
    const studentText=JSON.stringify(student)
    expect(student.questions[0].lines).toEqual(systemQuestionLines(decoded(0).system))
    for(const secret of ['Unique solution:', 'Rank(A)', 'Contradiction witness','t1','Do not copy raw answer text','Wentworth','system_practice_job'])expect(studentText).not.toContain(secret)
    const teacher=projectTeacherKey(job,new Set([1,2,3]))
    expect(JSON.stringify(teacher)).toContain('Unique solution: (x, y) = (3, 1)')
    expect(JSON.stringify(teacher)).toContain('Wentworth')
    expect(JSON.stringify(teacher)).toContain('Contradiction witness')
    const wrong=structuredClone(job);const p=wrong.items[0].problem
    if(p?.operation==='solve_system')p.system.constants[0]='8'
    expect(()=>decodePractice(wrong)).toThrow()
    expect(()=>projectTeacherKey(wrong,new Set([1]))).toThrow()
    const missing=structuredClone(job);missing.items[0].keys=[];expect(()=>decodePractice(missing)).toThrow()
  })
})
