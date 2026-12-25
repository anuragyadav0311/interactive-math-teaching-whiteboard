import { describe,it,expect } from 'vitest'
import { decodePractice,type PracticeSnapshot } from './practiceClient.ts'
import { practiceReviewLines } from './practiceReview.ts'
import cases from '../../../backend/tests/fixtures/assistance-v1-contract.json' with { type:'json' }
import { decodeExactChecked } from './contracts.ts'
const checked=decodeExactChecked(cases.valid_responses.find(c=>c.name.startsWith('exact_checked'))!.value.outcome)
const formula=checked.reading.expressions[0]
const snapshot=():PracticeSnapshot=>({schema_version:1,job_id:'private_practice_job_001',start_id:'private_practice_start_1',seed:137,tier:'Easy',requested_count:5,verified_count:1,status:'partial',reason:'Some requested questions could not be checked.',expires_in_ms:5000,items:Array.from({length:5},(_,i)=>({item_id:'private_practice_item_'+i,index:i,family:'quadratic',revision:1,locked:i===0,status:i===0?'verified':'unverified',reason:i===0?null:'exhausted_candidates',problem:i===0?{operation:'solve',mode:'ordinary',expressions:[formula],parameter_base:[],parameter_values:[],wording:'Solve over the reals: '+formula}:null,keys:i===0?[{checked,discriminant:'1'}]:[]}))})
describe('private teacher practice response and review',()=>{
  it('validates exact independent key and honest missing slots',()=>{const s=snapshot();expect(decodePractice(s)).toEqual(s);const text=practiceReviewLines(s).join('\n');expect(text).toContain('1 of 5 independently checked');expect(text).toContain(formula);expect(text).toContain('Discriminant: 1');expect(text.match(/NOT VERIFIED — no answer key/g)).toHaveLength(4);expect(text).toContain('not human-calibrated');expect(text).toContain('Teacher review: Similarity');expect(text).not.toContain(s.job_id);expect(text).not.toContain(s.start_id);for(const item of s.items)expect(text).not.toContain(item.item_id)})
  it('rejects key on pending or unverified item, mismatched original, bad count, duplicate IDs and forged provider fields',()=>{
    for(const mutate of [
      (s:PracticeSnapshot)=>{s.items[0].status='unverified'},
      (s:PracticeSnapshot)=>{s.items[0].problem!.expressions[0]='x=999'},
      (s:PracticeSnapshot)=>{s.verified_count=5},
      (s:PracticeSnapshot)=>{s.items[4].item_id=s.items[0].item_id},
      (s:PracticeSnapshot)=>{Object.assign(s,{provider:'fake'})},
      (s:PracticeSnapshot)=>{s.items[0].keys[0].checked={...checked,receipts:[]}},
    ]){const s=structuredClone(snapshot());mutate(s);expect(()=>decodePractice(s)).toThrow()}
  })
})
