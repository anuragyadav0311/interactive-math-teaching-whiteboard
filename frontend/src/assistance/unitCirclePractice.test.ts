import {describe,expect,it} from 'vitest'
import {decodeUnitCircleInput,decodeUnitCircleProof,draftFromUnitCircle,normalizeUnitCircleDraft,unitCircleProofLines,unitCircleQuestionLines,unitCircleTierSuitable,type UnitCircleInput,type UnitCircleProof} from './unitCirclePractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'

const one:UnitCircleInput={kind:'one_turn',function:'sin',target:'1/2'}
const undefinedTan:UnitCircleInput={kind:'signed_angle',function:'tan',angle_degrees:-270}
const proof:UnitCircleProof={schema_version:1,kind:'unit_circle_checked',engine_version:'inkplot-unit-circle-v1',task:one,value:null,angles_degrees:[30,150]}
const tan:UnitCircleProof={...proof,task:undefinedTan,value:'undefined',angles_degrees:[]}

describe('checked exact unit-circle trig',()=>{
  it('shows an exact radical or every bounded turn solution',()=>{
    expect(unitCircleProofLines(proof,false)).toEqual(['All solutions: pi/6, 5*pi/6.'])
    expect(unitCircleProofLines(tan,true).join(' ')).toContain('cosine coordinate is zero')
    const exact:UnitCircleInput={kind:'signed_angle',function:'tan',angle_degrees:-30}
    expect(unitCircleProofLines({...tan,task:exact,value:'-sqrt(3)/3'},false)).toEqual(['Exact value: -sqrt(3)/3.'])
    expect(unitCircleQuestionLines(exact)).toEqual(['Find the exact value of tan(-pi/6), or state that it is undefined.'])
  })
  it('rejects one root missing, extra full-turn endpoint, stale task, and false surd',()=>{
    for(const p of [{...proof,angles_degrees:[30]},{...proof,angles_degrees:[150,30]},{...proof,angles_degrees:[30,150,360]}]){
      expect(()=>decodeUnitCircleProof(p,one)).toThrow()
    }
    expect(()=>decodeUnitCircleProof({...tan,value:'0'},undefinedTan)).toThrow()
    expect(()=>decodeUnitCircleProof(proof,undefinedTan)).toThrow()
  })
  it('limits editor to supported family and exact integer angles',()=>{
    const d=draftFromUnitCircle(undefinedTan)
    expect(unitCircleTierSuitable(undefinedTan,'Standard')).toBe(true)
    expect(unitCircleTierSuitable(undefinedTan,'Easy')).toBe(false)
    expect(normalizeUnitCircleDraft({...d,angle:'-270'})).toEqual(undefinedTan)
    for(const angle of ['-270.1','9e1','15','3000','0/0','30']){
      expect(normalizeUnitCircleDraft({...d,angle})).toBeNull()
    }
    expect(()=>decodeUnitCircleInput({...one,target:'undefined'})).toThrow()
  })
  it('only includes exact solution and source in the teacher projection',()=>{
    const data:PracticeSnapshot={schema_version:1,job_id:'unit_circle_job_01',start_id:'unit_circle_start_01',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:1000,
      curriculum_topic_id:'exact-unit-circle',curriculum_revision:curriculumRevision,source_section_id:'blackburn-1871-exact-unit-circle',source_section_revision:practiceSectionRevision,
      items:Array.from({length:5},(_,i)=>({item_id:'unit_circle_item_'+i,index:i,family:'unit-circle',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'unit_circle',mode:'unit_circle',expressions:[],parameter_base:[],parameter_values:[],unit_circle:one,wording:'Private raw text'},keys:[{unit_circle_checked:proof,discriminant:null}]}))}
    const checked=decodePractice(data),teacher=projectTeacherKey(checked,new Set([1])),student=projectStudentWorksheet(checked)
    expect(teacher.questions[0].keyLines.join(' ')).toMatch(/All solutions: pi\/6, 5\*pi\/6.*Blackburn/)
    expect(JSON.stringify(student)).not.toMatch(/Blackburn|All solutions|pi\/6|Private raw text|unit_circle_job|137/)
  })
})
