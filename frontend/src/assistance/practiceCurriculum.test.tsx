import {describe,expect,it} from 'vitest'
import {renderToStaticMarkup} from 'react-dom/server'
import PracticeCurriculumPicker from './PracticeCurriculumPicker.tsx'
import {topicsForBranch,firstTopic,curriculumSelection,defaultCurriculumChoice} from './practiceCurriculumSelection.ts'
import {curriculumTopics,curriculumTopicById} from './practiceCurriculum.ts'
import {sectionById} from './practiceSections.ts'
import {families,tiers} from './practiceClient.ts'
import {mathBranches} from './mathTopicLibrary.ts'

describe('teacher-first topic index selection',()=>{
  it('maps all active branch, topic and difficulty combinations to reviewed source recipes',()=>{
    expect(curriculumTopics).toHaveLength(22)
    expect(new Set(curriculumTopics.flatMap(topic=>tiers.map(tier=>topic.family+':'+tier)))).toEqual(new Set(families.flatMap(f=>tiers.map(t=>f+':'+t))))
    for(const topic of curriculumTopics)for(const tier of tiers){
      const source=sectionById(topic.tiers[tier].section_id)
      expect(source?.family).toBe(topic.family);expect(source?.tiers).toContain(tier)
      const selected=curriculumSelection({branch:topic.branch,topic:topic.id,tier,count:5});expect(selected?.topic).toBe(topic);expect(selected?.skill).toBe(topic.tiers[tier].skill)
    }
    expect(curriculumTopicById('calculus-series')).toBeUndefined()
    expect(curriculumTopicById('__proto__')).toBeUndefined()
    expect(curriculumSelection({...defaultCurriculumChoice,branch:'calculus'})).toBeNull()
    expect(curriculumSelection({branch:'statistics',topic:'statistics-probability',tier:'Challenge',count:10})).toBeNull()
  })
  it('filters branch and distinguishes supported and reference-only topics without fake availability',()=>{
    expect(topicsForBranch('algebra').map(t=>[t.id,t.available])).toEqual([['linear-equations',true],['quadratic-equations',true],['finite-sequences',true],['exact-unit-circle',true],['linear-inequality-intervals',true],['algebra-functions',false]])
    expect(topicsForBranch('calculus').filter(t=>t.available).map(t=>t.id)).toEqual(['derivatives','critical-points','polynomial-integrals','limits-and-continuity','tangents-and-normals','area-between-curves','geometric-and-p-series','quadratic-surface-calculus'])
    expect(topicsForBranch('linear-algebra').filter(t=>t.available).map(t=>t.id)).toEqual(['linear-systems','vector-products-and-planes','two-by-two-matrix-skills'])
    expect(topicsForBranch('statistics').filter(t=>t.available).map(t=>t.id)).toEqual(['finite-probability','descriptive-statistics','conditional-and-bayes-probability'])
    expect(topicsForBranch('proofs').filter(t=>t.available).map(t=>t.id)).toEqual(['finite-counting','elementary-number-theory','propositional-logic-and-truth-tables'])
    for(const branch of Object.keys(mathBranches) as (keyof typeof mathBranches)[])expect(topicsForBranch(branch).some(t=>t.id===firstTopic(branch))).toBe(true)
  })
  it('renders clean four-step local active state and fail-closed unsupported state, with no required book or user data',()=>{
    const props={onChange:()=>{},onGenerate:()=>{},busy:false}
    const html=renderToStaticMarkup(<PracticeCurriculumPicker {...props} choice={defaultCurriculumChoice}/>)
    for(const expected of ['1. Maths branch','2. Topic','3. Difficulty','4. Number of questions','Generate private questions','Local generator','One-step equations with integers'])expect(html).toContain(expected)
    expect(html).not.toContain('Reviewed formula');expect(html).not.toContain('Choose a book');expect(html).not.toContain('Wentworth');expect(html).not.toContain('source_url')
    const unsupported=renderToStaticMarkup(<PracticeCurriculumPicker {...props} choice={{...defaultCurriculumChoice,branch:'proofs',topic:'proof-logic'}}/>)
    expect(unsupported).toContain('Not yet available for generation');expect(unsupported).toMatch(/class="btn btn-primary practice-curriculum-generate" disabled=""/)
    const busy=renderToStaticMarkup(<PracticeCurriculumPicker {...props} busy={true} choice={defaultCurriculumChoice}/>);expect(busy).toContain('Preparing private questions');expect(busy).toContain('disabled')
  })
})
