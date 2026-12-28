import {describe,expect,it} from 'vitest'
import {areaProofLines,areaQuestionLines,areaTierSuitable,decodeAreaInput,decodeAreaProof,draftFromArea,normalizeAreaDraft,type AreaInput,type AreaProof} from './areaPractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'

const area:AreaInput={kind:'two_crossings',first:['-1','0','1'],second:['0'],bounds:['-2','2']}
const proof:AreaProof={schema_version:1,kind:'polynomial_area_checked',engine_version:'inkplot-polynomial-area-v1',task:area,crossings:['-1','1'],parts:[
  {from:'-2',to:'-1',upper:'f',area:'4/3'},{from:'-1',to:'1',upper:'g',area:'4/3'},{from:'1',to:'2',upper:'f',area:'4/3'}],area:'4'}
describe('exact area rubric and private proof',()=>{
  it('recomputes ordered signed strips into exact positive area',()=>{
    expect(decodeAreaProof(proof,area)).toEqual(proof)
    expect(areaProofLines(proof,false)).toEqual(['Total geometric area: 4 square units.'])
    expect(areaProofLines(proof,true)).toContain('[-1, 1]: g is above; area = 4/3.')
    expect(areaQuestionLines(area)).toEqual(['f(x) = x^2-1; g(x) = 0.','Find the total geometric area between the curves on [-2, 2].'])
  })
  it('rejects unsupported roots, invalid endpoint/degree and out-of-tier edits',()=>{
    expect(areaTierSuitable(area,'Challenge')).toBe(true)
    expect(areaTierSuitable(area,'Standard')).toBe(false)
    const d=draftFromArea(area)
    expect(normalizeAreaDraft({...d,lower:'-4/2'})).toEqual(area)
    for(const a of [{...d,first:'-2, 0, 1'},{...d,first:'0, 0, 1'},{...d,first:'0, 0, 0, 1'},{...d,lower:'-1'},{...d,upper:'2/0'},{...d,upper:'13'}]){
      expect(normalizeAreaDraft(a)).toBeNull()
    }
    expect(()=>decodeAreaInput({...area,bounds:['-4/2','2']})).toThrow()
  })
  it('refuses fake crossing, swapped top and cancellation',()=>{
    for(const bad of [{...proof,crossings:['1','-1']},{...proof,area:'4/3'},{...proof,parts:[{...proof.parts[0],area:'-4/3'},...proof.parts.slice(1)]},
      {...proof,parts:[proof.parts[0],{...proof.parts[1],upper:'f'},proof.parts[2]]}]){
      expect(()=>decodeAreaProof(bad,area)).toThrow()
    }
  })
  it('does not include worked strips or textbook provenance in student output',()=>{
    const data:PracticeSnapshot={schema_version:1,job_id:'area_case_job_0001',start_id:'area_case_start_0001',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:1000,
      curriculum_topic_id:'area-between-curves',curriculum_revision:curriculumRevision,source_section_id:'hardy-1921-geometric-area',source_section_revision:practiceSectionRevision,
      items:Array.from({length:5},(_,i)=>({item_id:'area_case_item_000'+i,index:i,family:'polynomial-area',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'polynomial_area',mode:'area',expressions:[],parameter_base:[],parameter_values:[],area,wording:'Private raw text'},keys:[{area_checked:proof,discriminant:null}]}))}
    const checked=decodePractice(data)
    const teacher=projectTeacherKey(checked,new Set([1])),student=projectStudentWorksheet(checked)
    expect(teacher.questions[0].keyLines.join(' ')).toMatch(/geometric area: 4.*area = 4\/3.*Hardy/)
    expect(teacher.questions[1].keyLines.join(' ')).not.toContain('Interior intersections:')
    expect(JSON.stringify(student)).not.toMatch(/Hardy|Interior intersections:|Total geometric area:|Private raw text|area_case|137/)
  })
})
