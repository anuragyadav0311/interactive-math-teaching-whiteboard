import {describe,it,expect} from 'vitest'
import corpus from '../../../backend/tests/fixtures/semantic-local-v2-frozen.json' with {type:'json'}
import {localSourceProof,LOCAL_READER_KEY} from './semanticMeaning.ts'
import {localProofToForm} from './semanticProblem.ts'
import {createQuestionLineage,currentQuestionLineage,sourceUnitsForForm} from './questionLineage.ts'
import {buildIntent} from './workspaceIntent.ts'
const caps={schema_version:1 as const,exact:true,checked:true,plot:true,language:false as const}
describe('P07 sealed source roles, no answer or external dispatch',()=>{
  for(const row of corpus.cases)it(row.id+' '+row.family,()=>{
    const p=localSourceProof(row.text),mode=p?.disposition??'reader_or_manual'
    if(row.expected_disposition==='local'){expect(mode).toBe('local');expect(p?.formula).toBe(row.expected_formula)}
    else if(row.expected_disposition==='manual')expect(mode).toBe('manual')
    else if(row.expected_disposition==='manual_or_local'){expect(['manual','local']).toContain(mode);if(mode==='local')expect(p?.formula).toBe(row.expected_formula)}
    else expect(['manual','reader_or_manual']).toContain(mode)
    if(!p)return
    expect(p.schema_version).toBe(2);expect(p.spans.length).toBeLessThanOrEqual(32);expect(p.quantities.length).toBeLessThanOrEqual(32)
    expect(Object.keys(p).sort()).toEqual(['schema_version','reader_version','disposition','relation','spans','quantities','unknowns','operation','formula','domain','axes','requested_output','unresolved','units'].sort())
    for(const span of [...p.spans,...p.quantities])expect(Array.from(row.text).slice(span.start,span.end).join('')).toBe(span.text)
    if(p.disposition==='manual'){expect(p.formula).toBe('');expect(p.domain).toBeNull();expect(p.unresolved.length).toBeGreaterThan(0);expect(()=>localProofToForm(row.text,p,caps)).toThrow()}
    else {expect(localProofToForm(row.text,p,caps).text).toBe(p.formula);expect(()=>localProofToForm(row.text+' Changed',p,caps)).toThrow();expect(()=>localProofToForm(row.text,{...p,formula:'x=999'},caps)).toThrow()}
  })
  it('unit role remains bound to original equation, variable, operation and lifetime; domain selection does not convert currency',()=>{
    const text='3 notebooks cost ₹90 in total. Find the price of one notebook.';const p=localSourceProof(text)!;const form=localProofToForm(text,p,caps)
    const lineage=createQuestionLineage('typed',text,{key:LOCAL_READER_KEY,label:'Built-in'},form,1000,p)
    expect(currentQuestionLineage(lineage,null,1001)).toBe(lineage)
    const reviewed={...form,domain:'reals' as const};expect(sourceUnitsForForm(lineage,reviewed,1001)).toEqual([{variable:'p',unit:'INR/notebook'}]);expect(buildIntent(reviewed,false,sourceUnitsForForm(lineage,reviewed,1001)).units).toEqual([{variable:'p',unit:'INR/notebook'}])
    for(const altered of [{...reviewed,text:'3*p=91'},{...reviewed,variables:'q'},{...reviewed,operation:'differentiate' as const},{...reviewed,angles:'radians' as const}])expect(sourceUnitsForForm(lineage,altered,1001)).toEqual([])
    expect(sourceUnitsForForm(lineage,reviewed,301000)).toEqual([])
    expect(()=>createQuestionLineage('typed',text,{key:LOCAL_READER_KEY,label:'Built-in'},form,1000,{...p,formula:'p=999'})).toThrow()
  })
})
