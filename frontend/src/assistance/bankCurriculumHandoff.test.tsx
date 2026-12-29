import {describe,it,expect} from 'vitest'
import {reviewedBankCrosswalk} from './bankCurriculumCrosswalk.generated.ts'
import {bankHandoff,curriculumSelection,defaultCurriculumChoice,type BankHandoffRequest} from './practiceCurriculumSelection.ts'
import {curriculumTopicById} from './practiceCurriculum.ts'
import {bankTiers} from './questionBankClient.ts'
import {renderToStaticMarkup} from 'react-dom/server'
import PracticeCurriculumPicker from './PracticeCurriculumPicker.tsx'

const request=(topic:string,branch:string,tier:BankHandoffRequest['tier'],count:number,version:1|2=2):BankHandoffRequest=>({topic,branch,tier,count,version,title:topic,revision:reviewedBankCrosswalk.bank_revisions[version]})
describe('reviewed P07 bank to original variants handoff',()=>{
  it('all 366 exact indexed topic-tier pairs replace prior unrelated Algebra Easy5, count 5/10 exact, 1/3 require fresh selection',()=>{
    let cells=0,checks=0
    for(const row of reviewedBankCrosswalk.rows)for(const tier of bankTiers){
      cells++;const entry=row.tiers[tier]
      for(const n of [1,3,5,10]){
        const handoff=bankHandoff(request(row.topic,row.branch,tier,n));checks++
        expect(handoff.kind).toBe(entry.kind);expect(handoff.choice.tier).toBe(tier)
        expect(handoff.choice.count).toBe(n===5||n===10?n:'')
        if(entry.kind==='exact'){
          expect(handoff.choice.topic).toBe(entry.target);expect(handoff.related).toBeNull()
          expect(curriculumSelection(handoff.choice)?.topic.id).toBe(n===5||n===10?entry.target:undefined)
        }else{
          expect(handoff.choice.topic).toBe('');expect(handoff.choice.branch).toBe('');expect(curriculumSelection(handoff.choice)).toBeNull()
          expect(handoff.related?.topic??null).toBe(entry.kind==='related'?entry.target:null)
          if(handoff.related){expect(handoff.related.tier).toBe(tier);expect(handoff.skill).toBe(curriculumTopicById(handoff.related.topic)?.tiers[tier].skill)}
        }
        // Previous choice is immutable, not used by the handoff.
        expect(defaultCurriculumChoice).toEqual({branch:'algebra',topic:'linear-equations',tier:'Easy',count:5})
      }
    }
    expect(cells).toBe(366);expect(checks).toBe(1464)
  })
  it('both exact bank revisions and branch identities are required; no stale, fuzzy or inherited mapping',()=>{
    for(const id of reviewedBankCrosswalk.legacy_topics){const row=reviewedBankCrosswalk.rows.find(r=>r.topic===id)!;for(const tier of bankTiers)expect(bankHandoff(request(id,row.branch,tier,10,1)).kind).toBe(row.tiers[tier].kind)}
    const good=request('quadratic-equations','algebra','Easy',10)
    expect(bankHandoff(good).kind).toBe('exact')
    for(const bad of [{...good,revision:'0'.repeat(64)},{...good,branch:'engineering'},{...good,topic:'quadratic-equations-other'}])expect(bankHandoff(bad).kind).toBe('unavailable')
    expect(bankHandoff(request('eng-second-order','engineering','Challenge',10)).choice).toEqual({branch:'',topic:'',tier:'Challenge',count:10})
    expect(bankHandoff(request('chain-rule','calculus','Easy',5)).kind).toBe('unavailable')
    expect(bankHandoff(request('chain-rule','calculus','Challenge',5)).kind).toBe('related')
    expect(bankHandoff(request('indefinite-integrals','calculus','Standard',5)).kind).toBe('unavailable')
    expect(bankHandoff(request('linear-systems-fractions','linear-algebra','Standard',5)).kind).toBe('unavailable')
  })
  it('exact bank count 3 displays blank count and disables generation, not prior default 5',()=>{
    const choice=bankHandoff(request('quadratic-equations','algebra','Easy',3)).choice
    const html=renderToStaticMarkup(<PracticeCurriculumPicker choice={choice} onChange={()=>{}} busy={false} onGenerate={()=>{}}/>)
    expect(html).toContain('Select a fresh count of 5 or 10.');expect(html).toMatch(/class="btn btn-primary practice-curriculum-generate" disabled=""/)
    expect(curriculumSelection({...choice,count:10})?.count).toBe(10)
  })
})
