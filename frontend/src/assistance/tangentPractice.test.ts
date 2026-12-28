import {describe,expect,it} from 'vitest'
import {decodeTangentInput,decodeTangentProof,draftFromTangent,normalizeTangentDraft,tangentTierSuitable,tangentQuestionLines,tangentProofLines,type TangentInput,type TangentProof} from './tangentPractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'

const vertical:TangentInput={kind:'normal',at:'1/2',coefficients:['1','-2','2']}
const sloped:TangentInput={kind:'normal',at:'3/2',coefficients:['2','0','1']}
const proof:TangentProof={schema_version:1,kind:'tangent_lines_checked',engine_version:'inkplot-tangent-lines-v1',task:vertical,y:'1/2',slope:'0',tangent_intercept:'1/2',normal:{kind:'vertical',x:'1/2'}}
const other:TangentProof={...proof,task:sloped,y:'17/4',slope:'3',tangent_intercept:'-1/4',normal:{kind:'sloped',slope:'-1/3',intercept:'19/4'}}
describe('exact tangent and normal practice',()=>{
  it('checks vertical and sloped normal without division by zero',()=>{
    expect(decodeTangentProof(proof,vertical)).toEqual(proof)
    expect(decodeTangentProof(other,sloped)).toEqual(other)
    expect(tangentProofLines(proof,true)).toContain('Normal line: x = 1/2.')
    expect(tangentProofLines(other,false)).toContain('Normal line: y = -1/3*x + 19/4.')
    expect(tangentProofLines(other,false)).toContain('Tangent line: y = 3*x - 1/4.')
  })
  it('rejects wrong incidence, false perpendicularity, stale task and unreduced keys',()=>{
    for(const bad of [{...proof,tangent_intercept:'3/2'},{...proof,normal:{kind:'vertical',x:'1'}},{...proof,y:'2/4'},
      {...other,normal:{kind:'sloped',slope:'1/3',intercept:'15/4'}},{...other,normal:{kind:'sloped',slope:'-1/3',intercept:'18/4'}}]){
      expect(()=>decodeTangentProof(bad,bad.task)).toThrow()
    }
    expect(()=>decodeTangentProof(proof,sloped)).toThrow()
  })
  it('rejects oversized or nonpolynomial drafts and canonicalizes reviewed fractions',()=>{
    const draft=draftFromTangent(vertical)
    expect(normalizeTangentDraft({...draft,at:'2/4'})).toEqual(vertical)
    for(const bad of ['1/0','x/2','1e0','0/0','13','01','-0','1/257','1/2\n1']){
      expect(normalizeTangentDraft({...draft,at:bad})).toBeNull()
    }
    expect(normalizeTangentDraft({...draft,coefficients:'1, 0, 0'})).toBeNull()
    expect(()=>decodeTangentInput({...vertical,at:'2/4'})).toThrow()
    expect(tangentTierSuitable(vertical,'Challenge')).toBe(true)
    expect(tangentTierSuitable(vertical,'Standard')).toBe(false)
    expect(tangentQuestionLines(vertical)).toEqual(['f(x) = 2*x^2-2*x+1.','At x = 1/2, find both the tangent and normal line equations.'])
  })
  it('keeps proofs, provenance and source identifiers out of student projection',()=>{
    const data:PracticeSnapshot={schema_version:1,job_id:'tangent_case_job_01',start_id:'tangent_case_start_01',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:1000,
      curriculum_topic_id:'tangents-and-normals',curriculum_revision:curriculumRevision,source_section_id:'whitehead-1911-tangent-lines',source_section_revision:practiceSectionRevision,
      items:Array.from({length:5},(_,i)=>({item_id:'tangent_case_item_'+i,index:i,family:'tangent-lines',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'tangent_lines',mode:'tangent',expressions:[],parameter_base:[],parameter_values:[],tangent:vertical,wording:'Private raw text'},keys:[{tangent_checked:proof,discriminant:null}]}))}
    const checked=decodePractice(data)
    const teacher=projectTeacherKey(checked,new Set([1])), student=projectStudentWorksheet(checked)
    expect(teacher.questions[0].keyLines.join(' ')).toContain('Whitehead')
    expect(teacher.questions[0].keyLines.join(' ')).toContain('Normal line: x = 1/2.')
    expect(teacher.questions[1].keyLines.join(' ')).not.toContain('horizontal tangent')
    expect(JSON.stringify(student)).not.toMatch(/Whitehead|Normal line:|Private raw text|tangent_case|137/)
  })
})
