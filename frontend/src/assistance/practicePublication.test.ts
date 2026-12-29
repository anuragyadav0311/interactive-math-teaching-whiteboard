import {describe,expect,it} from 'vitest'
import cases from '../../../backend/tests/fixtures/assistance-v1-contract.json' with {type:'json'}
import {decodeExactChecked} from './contracts.ts'
import type {PracticeSnapshot} from './practiceClient.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {planPublicationPages,wrapPublicationLines} from './practicePublicationPdf.ts'

const solution='S12_SOLUTION_ONLY_CANARY_981274',meta='S12_PRIVATE_METADATA_CANARY_728194'
const checked=decodeExactChecked(cases.valid_responses.find(c=>c.name.startsWith('exact_checked'))!.value.outcome)
const formula=checked.reading.expressions[0]
function makeJob(count:5|10):PracticeSnapshot {
  return {schema_version:1,job_id:meta+'_job',start_id:meta+'_start',seed:918274,tier:'Standard',requested_count:count,verified_count:count,status:'ready',reason:null,expires_in_ms:2000,
    items:Array.from({length:count},(_,i)=>({item_id:meta+'_item_'+i,index:i,family:'quadratic',revision:1,locked:i===0,status:'verified',reason:null,
      problem:{operation:'solve',expressions:[formula],mode:'ordinary',parameter_base:[],parameter_values:[],wording:'Do not trust hidden prose '+solution},
      keys:[{checked:{...structuredClone(checked),steps:checked.steps.map(s=>({...s,explanation:solution}))},discriminant:'17'}]}))}
}

describe('separate S12 public-question and teacher-key projections',()=>{
  it('includes exact historical section attribution only in the private teacher projection',()=>{
    const job={...makeJob(5),source_section_id:'dickson-1922-quadratic',source_section_revision:practiceSectionRevision}
    const teacher=projectTeacherKey(job,new Set([1])),student=projectStudentWorksheet(job)
    expect(teacher.questions[0].keyLines.join(' ')).toContain('Leonard E. Dickson')
    expect(teacher.questions[0].keyLines.join(' ')).toContain('Original 1922 edition')
    expect(teacher.questions[0].keyLines.join(' ')).toContain('gutenberg.org/files/29785')
    expect(JSON.stringify(student)).not.toMatch(/Dickson|gutenberg|source_section|1922/)
    expect(()=>projectTeacherKey({...job,source_section_revision:'old'},new Set())).toThrow()
  })
  it('refuses stale or unknown generated-source provenance for student publication as well as the private key',()=>{
    const job={...makeJob(5),source_section_id:'dickson-1922-quadratic',source_section_revision:practiceSectionRevision}
    expect(projectStudentWorksheet(job).questions).toHaveLength(5)
    for(const invalid of [{...job,source_section_revision:'stale'},{...job,source_section_id:'unreviewed-edition'},{...job,source_section_id:undefined},{...job,source_section_id:''}]){
      expect(()=>projectStudentWorksheet(invalid)).toThrow()
      expect(()=>projectTeacherKey(invalid,new Set())).toThrow()
    }
  })
  it.each(['family','tier'] as const)('refuses a known but incompatible guide %s at both pure projection boundaries',(mismatch)=>{
    const source_section_revision=practiceSectionRevision
    const wrongFamily={...makeJob(5),source_section_id:'wentworth-1904-systems',source_section_revision}
    const wrongTier={...makeJob(5),source_section_id:'thompson-1914-power',source_section_revision,items:makeJob(5).items.map(i=>({...i,family:'derivative' as const}))}
    const invalid=mismatch==='family'?wrongFamily:wrongTier
    expect(()=>projectStudentWorksheet(invalid)).toThrow()
    expect(()=>projectTeacherKey(invalid,new Set())).toThrow()
  })
  it('accepts only the matching exact generated guide and curriculum revision without exposing it in student projection',()=>{
    const valid={...makeJob(5),source_section_id:'dickson-1922-quadratic',source_section_revision:practiceSectionRevision,curriculum_topic_id:'quadratic-equations',curriculum_revision:curriculumRevision}
    expect(projectTeacherKey(valid,new Set()).questions[0].keyLines.join(' ')).toContain('Public domain in the USA')
    expect(JSON.stringify(projectStudentWorksheet(valid))).not.toMatch(/Dickson|gutenberg|source_section|curriculum/)
    for(const invalid of [{...valid,curriculum_revision:'stale'},{...valid,curriculum_topic_id:'unreviewed-topic'},{...valid,curriculum_topic_id:''},{...valid,source_section_id:'wentworth-1904-systems'}]){
      expect(()=>projectStudentWorksheet(invalid)).toThrow()
      expect(()=>projectTeacherKey(invalid,new Set())).toThrow()
    }
  })
  it.each([5,10] as const)('student %s stable numbers never carry solution, claims, IDs, seed or raw wording',count=>{
    const job=makeJob(count),student=projectStudentWorksheet(job),teacher=projectTeacherKey(job,new Set([1]))
    expect(student.questions.map(q=>q.number)).toEqual(Array.from({length:count},(_,i)=>i+1))
    expect(teacher.questions.map(q=>q.number)).toEqual(student.questions.map(q=>q.number))
    expect(Object.keys(student)).toEqual(['kind','questions'])
    expect(student.questions.every(q=>Object.keys(q).sort().join(',')==='lines,number')).toBe(true)
    const publicText=JSON.stringify(student),key=JSON.stringify(teacher)
    for(const secret of [solution,meta,'918274','claim_id','checked','Do not trust hidden prose'])expect(publicText).not.toContain(secret)
    expect(publicText).toContain(formula)
    expect(key).toContain(solution);expect(key).not.toContain(meta)
    expect(JSON.stringify(teacher.questions[1])).not.toContain(solution)
    expect(JSON.stringify(teacher.questions[0].questionLines)).toEqual(JSON.stringify(student.questions[0].lines))
    const regenerated=structuredClone(job);regenerated.items[1].revision++
    expect(projectStudentWorksheet(regenerated).questions.map(q=>q.number)).toEqual(student.questions.map(q=>q.number))
  })
  it('refuses incomplete or retired student sets, while partial teacher review has explicit missing number and no key',()=>{
    const job=makeJob(5);job.status='partial';job.verified_count=4;job.items[1]={...job.items[1],status:'unverified',problem:null,keys:[],reason:'exhausted_candidates'}
    expect(()=>projectStudentWorksheet(job)).toThrow()
    const teacher=projectTeacherKey(job,new Set([1]));expect(teacher.questions[1].number).toBe(2);expect(teacher.questions[1].keyLines.join(' ')).toContain('NOT VERIFIED')
    expect(teacher.questions[1].keyLines.join(' ')).not.toContain(solution)
    job.status='cancelled';expect(()=>projectTeacherKey(job,new Set())).toThrow()
  })
  it('packs five short complete questions onto one page without losing work lines and wraps exact prose/formulas at boundaries',()=>{
    const pages=planPublicationPages(Array.from({length:5},(_,i)=>({number:i+1,lines:['Solve over the reals:','x+7=11'],work:true})),s=>Array.from(s).length<=60)
    expect(pages).toHaveLength(1);expect(pages[0].filter(r=>r.kind==='number')).toHaveLength(5);expect(pages[0].filter(r=>r.kind==='work')).toHaveLength(15)
    const text='Reduce both sides by exact rational coefficients on the original allowed domain.'
    const wraps=wrapPublicationLines([text],s=>Array.from(s).length<=22)
    expect(wraps.join('')).toBe(text);expect(wraps.slice(0,-1).every(row=>row.endsWith(' '))).toBe(true)
    const formula='1/234567+2/345678-3/456789=4/567890',parts=wrapPublicationLines([formula],s=>Array.from(s).length<=14)
    expect(parts.join('')).toBe(formula);expect(parts.slice(1).every(row=>['+','-','='].includes(row[0]))).toBe(true)
  })
  it('paginates 10 long formula sections with work space and preserves every glyph',()=>{
    const long='(1234567890/(x^2+1)) + '.repeat(28)+'≤ −2'
    const rows=planPublicationPages(Array.from({length:10},(_,i)=>({number:i+1,lines:[long],work:true})),s=>Array.from(s).length<=60)
    expect(rows.length).toBeGreaterThan(1)
    const texts=rows.flatMap(page=>page.filter(row=>row.kind==='line').map(row=>row.text))
    expect(texts.join('')).toBe(long.repeat(10))
    expect(rows.flatMap(page=>page.filter(row=>row.kind==='number').map(row=>row.number))).toEqual(Array.from({length:10},(_,i)=>i+1))
    expect(rows.flatMap(page=>page.filter(row=>row.kind==='work')).length).toBeGreaterThanOrEqual(10)
  })
})
