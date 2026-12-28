import {describe,expect,it} from 'vitest'
import {decodeSurfaceInput,decodeSurfaceProof,draftFromSurface,normalizeSurfaceDraft,surfaceProofLines,surfaceQuestionLines,surfaceTierSuitable,type SurfaceInput,type SurfaceProof} from './quadraticSurfacePractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'

const horizontal:SurfaceInput={kind:'plane',coefficients:['2','-1','0','1','0','1'],at:['1/2','0']}
const sloped:SurfaceInput={kind:'plane',coefficients:['1','2','3','4','5','6'],at:['1/2','2']}
const proof:SurfaceProof={schema_version:1,kind:'quadratic_surface_checked',engine_version:'inkplot-quadratic-surfaces-v1',task:horizontal,dx:'0',dy:'0',z:'7/4',plane_constant:'7/4'}
const other:SurfaceProof={...proof,task:sloped,dx:'16',dy:'59/2',z:'38',plane_constant:'-29'}
describe('exact quadratic-surface practice',()=>{
  it('checks both slopes, point and plane incidence',()=>{
    expect(decodeSurfaceProof(proof,horizontal)).toEqual(proof)
    expect(decodeSurfaceProof(other,sloped)).toEqual(other)
    expect(surfaceProofLines(proof,true)).toContain('Tangent plane: z = 7/4.')
    expect(surfaceProofLines(proof,true).join(' ')).toContain('the tangent plane is horizontal')
    expect(surfaceProofLines(other,false)).toContain('Tangent plane: z = 16*x+59/2*y-29.')
    expect(surfaceQuestionLines(horizontal)).toEqual(['f(x, y) = 2-x+x^2+y^2.','At (x, y) = (1/2, 0), find the tangent plane to z = f(x, y).'])
  })
  it('refuses stale tasks, swapped partials, and wrong plane coefficients',()=>{
    for(const bad of [{...proof,dx:'1'},{...proof,z:'3/4'},{...other,dx:'59/2',dy:'16'},{...other,plane_constant:'-57/2'}]){
      expect(()=>decodeSurfaceProof(bad,bad.task)).toThrow()
    }
    expect(()=>decodeSurfaceProof(proof,sloped)).toThrow()
  })
  it('keeps draft values canonical, inside the tier and strictly quadratic',()=>{
    const draft=draftFromSurface(horizontal)
    expect(normalizeSurfaceDraft({...draft,x:'2/4'})).toEqual(horizontal)
    for(const bad of [{...draft,x:'9'},{...draft,x:'0/0'},{...draft,x:'1'},{...draft,coefficients:'1, 2, 3, 0, 0, 0'},{...draft,coefficients:'x, 0, 0, 1, 0, 0'}]){
      expect(normalizeSurfaceDraft(bad)).toBeNull()
    }
    expect(()=>decodeSurfaceInput({...horizontal,at:['2/4','0']})).toThrow()
    expect(surfaceTierSuitable(horizontal,'Challenge')).toBe(true)
    expect(surfaceTierSuitable(horizontal,'Standard')).toBe(false)
  })
  it('does not disclose slopes, checked plane or origin in the student projection',()=>{
    const data:PracticeSnapshot={schema_version:1,job_id:'surface_case_job_01',start_id:'surface_case_start_01',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:1000,
      curriculum_topic_id:'quadratic-surface-calculus',curriculum_revision:curriculumRevision,source_section_id:'love-1911-surface-partials',source_section_revision:practiceSectionRevision,
      items:Array.from({length:5},(_,i)=>({item_id:'surface_case_item_'+i,index:i,family:'quadratic-surfaces',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'quadratic_surface',mode:'surface',expressions:[],parameter_base:[],parameter_values:[],surface:horizontal,wording:'Private raw text'},keys:[{surface_checked:proof,discriminant:null}]}))}
    const checked=decodePractice(data),teacher=projectTeacherKey(checked,new Set([1])),student=projectStudentWorksheet(checked)
    expect(teacher.questions[0].keyLines.join(' ')).toMatch(/Tangent plane: z = 7\/4.*Love/)
    expect(teacher.questions[0].keyLines.join(' ')).toMatch(/Encyclopaedia Britannica.*Sections 39-44/)
    expect(teacher.questions[1].keyLines.join(' ')).not.toContain('the tangent plane is horizontal')
    expect(JSON.stringify(student)).not.toMatch(/Love|Tangent plane:|Gradient:|7\/4|Private raw text|surface_case|137/)
  })
})
