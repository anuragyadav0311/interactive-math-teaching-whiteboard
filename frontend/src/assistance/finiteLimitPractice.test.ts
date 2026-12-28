import {describe,expect,it} from 'vitest'
import {decodeLimitInput,decodeLimitProof,draftFromLimit,normalizeLimitDraft,limitTierSuitable,limitQuestionLines,limitProofLines,type LimitInput,type LimitProof} from './finiteLimitPractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'

const polynomial:LimitInput={kind:'polynomial',at:'-2',coefficients:['1','-3','2']}
const hole:LimitInput={kind:'removable',at:'2',coefficients:['-6','1','1'],denominator_scale:'2'}
const piece:LimitInput={kind:'piecewise',at:'1/2',left:['1','2'],right:['3','-2'],at_value:'5/2'}
const proof=(task:LimitInput,left:string,right:string,limit:string|null,value:string|null,continuous:boolean):LimitProof=>
  ({schema_version:1,kind:'finite_limit_checked',engine_version:'inkplot-finite-limits-v1',task,left,right,limit,value,continuous})

describe('faithful finite-point limits browser contract',()=>{
  it('accepts exact polynomial, removable, jump, continuous, wrong and unset junction values',()=>{
    for(const p of [
      proof(polynomial,'15','15','15','15',true),
      proof(hole,'5/2','5/2','5/2',null,false),
      proof({...hole,at:'3',coefficients:['9','-6','1'],denominator_scale:'-2'},'0','0','0',null,false),
      proof(piece,'2','2','2','5/2',false),
      proof({...piece,at_value:'2'},'2','2','2','2',true),
      proof({...piece,at_value:null},'2','2','2',null,false),
      proof({...piece,right:['0','-2']},'2','-1',null,'5/2',false),
    ])expect(decodeLimitProof(p,p.task)).toEqual(p)
  })

  it('checks bounded canonical inputs, tier suitability and forged results',()=>{
    const good=proof(hole,'5/2','5/2','5/2',null,false)
    for(const bad of [{...good,left:'5'},{...good,limit:'10/4'},{...good,value:'0'},{...good,continuous:true},{...good,extra:'injected'}]){
      expect(()=>decodeLimitProof(bad,good.task)).toThrow()
    }
    for(const raw of [{...hole,at:'1/0'},{...hole,at:'2\n'},{...hole,coefficients:['-7','1','1']},{...hole,denominator_scale:'0'},{...polynomial,coefficients:['1','0']},{...piece,at_value:'6/4'}]){
      expect(()=>decodeLimitInput(raw)).toThrow()
    }
    expect(normalizeLimitDraft({...draftFromLimit(piece),at:' 2/4 ',value:''})).toEqual({...piece,at_value:null})
    expect(normalizeLimitDraft({...draftFromLimit(piece),first:'x+1'})).toBeNull()
    expect(limitTierSuitable(polynomial,'Easy')).toBe(true)
    expect(limitTierSuitable(hole,'Easy')).toBe(false)
    expect(limitTierSuitable(hole,'Standard')).toBe(true)
    expect(limitTierSuitable(piece,'Challenge')).toBe(true)
  })

  it('projects only structured finite-limit questions to students and keeps answer provenance private',()=>{
    const good=proof(piece,'2','2','2','5/2',false)
    const job:PracticeSnapshot={schema_version:1,job_id:'finite_limit_job_001',start_id:'finite_limit_start_01',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:60_000,source_section_id:'whitehead-1911-finite-limits',source_section_revision:practiceSectionRevision,curriculum_topic_id:'limits-and-continuity',curriculum_revision:curriculumRevision,
      items:Array.from({length:5},(_,i)=>({item_id:'finite_limit_item_'+i,index:i,family:'finite-limits',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'finite_limit',mode:'limit',expressions:[],parameter_base:[],parameter_values:[],wording:'UNTRUSTED_PRIVATE_ANSWER',limit:good.task},keys:[{limit_checked:good,discriminant:null}]}))}
    const checked=decodePractice(job),student=JSON.stringify(projectStudentWorksheet(checked)),teacher=JSON.stringify(projectTeacherKey(checked,new Set([1])))
    expect(limitQuestionLines(piece)).toContain('f(1/2) is 5/2.')
    expect(limitProofLines(good,true)).toContain('Two-sided limit: 2.')
    for(const value of ['UNTRUSTED_PRIVATE_ANSWER','Left limit =','Two-sided limit: 2','Whitehead','source_url','engine_version','limit_checked'])expect(student).not.toContain(value)
    for(const value of ['Two-sided limit: 2.', 'not continuous', 'Whitehead','1911'])expect(teacher).toContain(value)
    const clone=structuredClone(job)
    ;(clone.items[0].keys[0] as {limit_checked:LimitProof}).limit_checked.continuous=true
    expect(()=>decodePractice(clone)).toThrow()
  })
})
