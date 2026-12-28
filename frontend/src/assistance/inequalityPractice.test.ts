import {describe,expect,it} from 'vitest'
import {decodeInequalityInput,decodeInequalityProof,draftFromInequality,normalizeInequalityDraft,inequalityProofLines,inequalityQuestionLines,type InequalityInput,type InequalityProof} from './inequalityPractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'

const point:InequalityInput={kind:'intersection',clauses:[{op:'>=',left:['1','0'],right:['0','2']},{op:'<=',left:['1','0'],right:['0','2']}]}
const proof:InequalityProof={schema_version:1,kind:'linear_inequality_checked',engine_version:'inkplot-linear-inequalities-v1',task:point,solution:{kind:'interval',lower:'2',upper:'2',lower_closed:true,upper_closed:true}}
const both:InequalityInput={kind:'both_sides',clauses:[{op:'<=',left:['1/2','1'],right:['3/2','-2/13']}]}
const answer:InequalityProof={...proof,task:both,solution:{kind:'interval',lower:'15/13',upper:null,lower_closed:true,upper_closed:false}}
describe('private exact affine inequality review',()=>{
  it('checks reversal through a negative coefficient and a one-point intersection',()=>{
    expect(inequalityProofLines(proof,false)).toEqual(['Solution: x = 2.'])
    expect(inequalityProofLines(answer,true).join(' ')).toContain('Solution interval: [15/13, infinity).')
    expect(inequalityQuestionLines(point)).toEqual(['Solve over the reals. State the exact solution set.','x >= 2 AND x <= 2.'])
  })
  it('distinguishes strict exclusion and refuses forged bounds',()=>{
    const empty:InequalityInput={kind:'intersection',clauses:[{...point.clauses[0],op:'>'},point.clauses[1]]}
    expect(inequalityProofLines({...proof,task:empty,solution:{kind:'empty'}},false)).toEqual(['No real solutions.'])
    for(const s of [{kind:'empty'},{...proof.solution,lower_closed:false},{...proof.solution,upper:'4'},{...proof.solution,extra:'bad'}]){
      expect(()=>decodeInequalityProof({...proof,solution:s},point)).toThrow()
    }
    expect(()=>decodeInequalityProof(proof,both)).toThrow()
  })
  it('rejects noncanonical server data and normalizes approved draft digits',()=>{
    const d=draftFromInequality(both)
    expect(normalizeInequalityDraft({...d,clauses:[{...d.clauses[0],left:['2/4','1']}]})).toEqual(both)
    for(const left of [['1/0','1'],['x+2','1']] as [string,string][]){
      expect(normalizeInequalityDraft({...d,clauses:[{...d.clauses[0],left}]})).toBeNull()
    }
    expect(()=>decodeInequalityInput({...both,clauses:[{...both.clauses[0],left:['2/4','1']}] })).toThrow()
  })
  it('keeps solved interval and attribution out of student output',()=>{
    const data:PracticeSnapshot={schema_version:1,job_id:'inequality_job_01',start_id:'inequality_start_01',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:1000,
      curriculum_topic_id:'linear-inequality-intervals',curriculum_revision:curriculumRevision,source_section_id:'hardy-1921-order-and-division',source_section_revision:practiceSectionRevision,
      items:Array.from({length:5},(_,i)=>({item_id:'inequality_item_'+i,index:i,family:'linear-inequalities',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'linear_inequality',mode:'inequality',expressions:[],parameter_base:[],parameter_values:[],inequality:point,wording:'Private raw text'},keys:[{inequality_checked:proof,discriminant:null}]}))}
    const checked=decodePractice(data),teacher=projectTeacherKey(checked,new Set([1])),student=projectStudentWorksheet(checked)
    expect(teacher.questions[0].keyLines.join(' ')).toMatch(/Solution: x = 2.*Hardy/)
    expect(JSON.stringify(student)).not.toMatch(/Hardy|Solution:|negative coefficient|Private raw text|inequality_job|137/)
  })
})
