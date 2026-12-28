import { describe,expect,it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { families,tiers } from './practiceClient.ts'
import { findTopics,generationPlan,mathTopics,practiceSourceBranch,referenceBooks,referencesFor } from './mathTopicLibrary.ts'
import PracticeTopicBrowser from './PracticeTopicBrowser.tsx'
import {sectionById} from './practiceSections.ts'
describe('reference bibliography and verified original-topic mapping',()=>{
  it('covers each implemented family and difficulty exactly once, leaving other topics unavailable',()=>{
    const ready=mathTopics.filter(topic=>topic.generator)
    expect(ready).toHaveLength(66)
    expect(new Set(ready.map(topic=>topic.generator!.family+':'+topic.generator!.tier))).toEqual(new Set(families.flatMap(family=>tiers.map(tier=>family+':'+tier))))
    for(const topic of mathTopics)expect(generationPlan(topic.id)).toEqual(topic.generator)
    expect(generationPlan('calculus-integrals')).toBeNull()
    expect(generationPlan('calculus-limits')).toBeNull()
    expect(generationPlan('limit-piecewise')).toEqual({family:'finite-limits',tier:'Challenge'})
    expect(generationPlan('linear-algebra-systems')).toEqual({family:'system',tier:'Easy'})
    expect(generationPlan('linear-algebra-matrices')).toBeNull()
    expect(generationPlan('counting-multiset')).toEqual({family:'counting',tier:'Challenge'})
    expect(generationPlan('probability-subset')).toEqual({family:'probability',tier:'Challenge'})
    expect(generationPlan('number-powers')).toEqual({family:'number-theory',tier:'Challenge'})
    expect(generationPlan('stats-sample-variance')).toEqual({family:'descriptive-statistics',tier:'Challenge'})
    expect(generationPlan('statistics-inference')).toBeNull()
    expect(generationPlan('statistics-probability')).toBeNull()
    expect(generationPlan('critical-challenge')).toEqual({family:'critical',tier:'Challenge'})
    expect(generationPlan('unlisted')).toBeNull()
    expect(generationPlan('__proto__')).toBeNull()
  })
  it('searches local catalogue metadata and never confuses a reference topic with a supported generator',()=>{
    expect(findTopics('chain rule','calculus').map(topic=>topic.id)).toEqual(['derivative-chain'])
    expect(findTopics('linear systems','linear-algebra').map(topic=>topic.id)).toContain('linear-algebra-systems')
    expect(findTopics('integrals','calculus').filter(topic=>topic.generator).map(topic=>topic.id)).toEqual(['integral-polynomial-easy','integral-polynomial-standard','integral-polynomial-challenge'])
    expect(generationPlan('integral-polynomial-challenge')).toEqual({family:'integral',tier:'Challenge'})
    expect(findTopics('Boelkins','calculus').some(topic=>topic.id==='derivative-power')).toBe(true)
    expect(findTopics('no-such-math-skill')).toEqual([])
  })
  it('all catalogue references resolve to reviewed HTTPS publisher/author metadata, not imported content',()=>{
    expect(new Set(referenceBooks.map(book=>book.id)).size).toBe(referenceBooks.length)
    for(const topic of mathTopics)expect(referencesFor([topic])).toHaveLength(topic.referenceIds.length)
    for(const book of referenceBooks){
      expect(book.officialUrl).toMatch(/^https:\/\//);expect(book.licenseUrl).toMatch(/^https:\/\//)
      expect(book.verified).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(book.edition&&book.license&&book.rights).toBeTruthy()
    }
    expect(referenceBooks.filter(book=>book.id.startsWith('openstax-')&&book.id!=='openstax-statistics-2e').every(book=>book.rights==='permission_required')).toBe(true)
    expect(referenceBooks.find(book=>book.id==='hammack-book-of-proof')?.rights).toBe('restricted')
  })
  it('renders bibliography, provenance and explicit unavailable topic labels, without a form endpoint or embedded source',()=>{
    const html=renderToStaticMarkup(<PracticeTopicBrowser onChoose={()=>{}} onChooseSection={()=>{}} disabled={false}/>)
    expect(html).toContain('metadata only')
    expect(html).toContain('Generate from reviewed textbook sections')
    expect(html).toContain('First Course in the Theory of Equations')
    expect(html).toContain('The First Steps in Algebra')
    expect(html).toContain('Simultaneous linear systems and elimination')
    expect(html).toContain('Polynomial antiderivatives and the fundamental theorem')
    expect(html).toContain('Ordered selections, combinations and repeated-group arrangements')
    expect(html).toContain('Finite equally likely sample spaces and exact probability')
    expect(html).toContain('Chain rule for composite functions')
    expect(html).toContain('Rights evidence')
    expect(html).toContain('Reference only')
    expect(html).toContain('Show more topics')
    expect(generationPlan('algebra-functions')).toBeNull()
    expect(practiceSourceBranch(sectionById('blackburn-1871-exact-unit-circle')!)).toBe('algebra')
    expect(practiceSourceBranch(sectionById('whitehead-russell-1910-propositional-equivalence')!)).toBe('proofs')
    expect(practiceSourceBranch(sectionById('laplace-1902-conditional-probability')!)).toBe('statistics')
    expect(practiceSourceBranch(sectionById('cayley-1858-matrix-determinants')!)).toBe('linear-algebra')
    expect(practiceSourceBranch(sectionById('wilson-1901-vector-products')!)).toBe('linear-algebra')
    for(const id of ['whitehead-1911-finite-limits','hardy-1921-geometric-area','hardy-1921-p-series','love-1911-surface-partials']){
      expect(practiceSourceBranch(sectionById(id)!)).toBe('calculus')
    }
    expect(html).toContain('License source')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('<form')
    expect(html).not.toContain('<img')
  })
})
