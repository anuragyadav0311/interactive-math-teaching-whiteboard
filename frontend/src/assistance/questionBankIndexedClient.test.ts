import {afterEach,describe,expect,it,vi} from 'vitest'
import {ApiError,apiRequest} from '../services/api.ts'
import {clearStoredAuthToken,setStoredAuthToken} from '../services/session.ts'
import {BankContractError,bankAccessInvalidated,decodeIndexedMetadata,decodeIndexedPage,decodeIndexedSelection,questionBankCatalogue,indexedSourceSummary,retrieveBank,type BankCatalogue,type BankMatch} from './questionBankClient.ts'
import {reviewBankExamples} from './bankExampleClient.ts'
import {practiceFeatures} from './practiceClient.ts'
import {bankStudentProjection} from './questionBankPublication.ts'
vi.mock('../services/api.ts',async load=>({...await load<typeof import('../services/api.ts')>(),apiRequest:vi.fn()}))
const revision='a'.repeat(64),room='MATH-V2'
const branches=['calculus','algebra','linear-algebra','statistics','proofs','engineering'].map(id=>({id,title:id,count:id==='calculus'?129:0}))
const topic={id:'powers',branch:'calculus',title:'Power rule',description:'Exact powers',counts:{Easy:129,Standard:0,Challenge:0}}
const meta={schema_version:2,revision,count:129,sources:1,topics:1,branches,page_limits:{topics:100,sources:100,matching:128}}
const cat:BankCatalogue={schema_version:2,revision,count:129,sources:1,branches,topics:[topic],matching:[]}
const source={title:'Calculus Made Easy',author:'Silvanus P. Thompson (1851–1916)',edition:'Macmillan, second enlarged edition (1914)',rights:'Public domain in the USA; underlying historical work',url:'https://www.gutenberg.org/files/33283/33283-src/33283-src.htm'}
const sourceRow={id:'source',count:129,branches:Object.fromEntries(branches.map(b=>[b.id,b.count])),source}
const matches=Array.from({length:129},(_,i)=>({id:'source-'+String(i).padStart(3,'0'),topic:'powers',expressions:[`x^${i+3}`]}))
const examples=matches.map(m=>({...m,tier:'Easy',question:['Differentiate with respect to x.',m.expressions[0]],source:{title:source.title,author:source.author,edition:source.edition,locator:'Exercise 1'}}))
const page=(kind:string,rows:unknown[],next:string|null=null)=>({schema_version:2,revision,[kind]:rows,next})
const selection={schema_version:2,revision,topic:'powers',tier:'Easy',requested:1,available:129,questions:[{id:'source-000',topic:'powers',tier:'Easy',question:['Differentiate x^3.'],answer:['PRIVATE_KEY'],verification:'Exact',review_note:'',locator:'Exercise 1',source}]}
const query={revision,topic:'powers',tier:'Easy' as const,count:1,exclude_ids:[]}
const validMatch=(v:unknown):v is BankMatch=>typeof v==='object'&&v!==null&&Object.keys(v).length===3&&'id' in v&&'topic' in v&&'expressions' in v
afterEach(()=>{vi.mocked(apiRequest).mockReset();clearStoredAuthToken()})
describe('default-off indexed source-bank transport',()=>{
  it('retires stale or explicitly unavailable bank access without treating transient failure as a revision',()=>{
    for(const status of [401,403,404,409,503])expect(bankAccessInvalidated(new ApiError(status,'Synthetic bank refusal'))).toBe(true)
    for(const status of [0,422,429,500])expect(bankAccessInvalidated(new ApiError(status,'Synthetic bank retry'))).toBe(false)
    expect(bankAccessInvalidated(new Error('Temporary network failure'))).toBe(false);expect(bankAccessInvalidated(new BankContractError('Malformed private index receipt'))).toBe(true)
  })
  it('accepts compact bounded metadata and rejects wrong revision, counts, page limits or answer fields',()=>{
    expect(decodeIndexedMetadata(meta).topics).toBe(1)
    for(const wrong of [{...meta,count:130},{...meta,revision:'not-digest'},{...meta,page_limits:{...meta.page_limits,matching:129}},{...meta,matching:[]}]){
      expect(()=>decodeIndexedMetadata(wrong)).toThrow()
    }
  })
  it('rejects unsorted, stale, overfull, answer-leaking and inconsistent cursors',()=>{
    const p=page('matching',matches.slice(0,2),matches[1].id)
    expect(decodeIndexedPage(p,'matching',revision,'',2,validMatch).rows).toHaveLength(2)
    for(const wrong of [{...p,revision:'b'.repeat(64)},{...p,matching:[matches[1],matches[0]]},{...p,next:matches[0].id},{...p,matching:[{...matches[0],answer:'LEAK'},matches[1]]},{...p,matching:matches.slice(0,3)}]){
      expect(()=>decodeIndexedPage(wrong,'matching',revision,'',2,validMatch)).toThrow()
    }
  })
  it('loads only small metadata and topic pages at opening; source catalogue and answer-free matching remain opt-in',async()=>{
    setStoredAuthToken('synthetic-indexed-owner')
    const api=vi.mocked(apiRequest)
    api.mockResolvedValueOnce(meta).mockResolvedValueOnce(page('topics',[topic]))
    const value=await questionBankCatalogue(room,undefined,true)
    expect(value).toEqual(cat);expect(api.mock.calls).toHaveLength(2)
    expect(api.mock.calls.every(([url])=>!url.includes('matching')&&!url.includes('sources'))).toBe(true)
    api.mockResolvedValueOnce(page('sources',[sourceRow]))
    expect(await indexedSourceSummary(room,value)).toEqual([sourceRow])
    api.mockResolvedValueOnce(page('examples',examples.slice(0,128),examples[127].id)).mockResolvedValueOnce(page('examples',examples.slice(128))).mockResolvedValueOnce(meta)
    const progress:number[]=[]
    const result=await reviewBankExamples(room,value,'PRIVATE_TEACHER_TEXT\n\nDifferentiate: x^131',undefined,seen=>progress.push(seen))
    expect(result.candidates.map(row=>row.id)).toEqual(['source-128']);expect(progress).toEqual([128,129])
    expect(JSON.stringify(api.mock.calls)).not.toContain('PRIVATE_TEACHER_TEXT')
    const scans=api.mock.calls.filter(([url])=>url.includes('/examples?'))
    expect(scans).toHaveLength(2);expect(scans.every(([,opts])=>!opts?.body)).toBe(true)
  })
  it('does not resolve partial matches if the scan is cancelled or a final page is incomplete',async()=>{
    setStoredAuthToken('synthetic-indexed-owner')
    const api=vi.mocked(apiRequest),ctrl=new AbortController()
    api.mockResolvedValueOnce(page('examples',examples.slice(0,128),examples[127].id)).mockResolvedValueOnce(page('examples',examples.slice(128)))
    await expect(reviewBankExamples(room,cat,'x^3',ctrl.signal,seen=>{if(seen===129)ctrl.abort()})).rejects.toThrow()
    expect(api.mock.calls).toHaveLength(2)
    api.mockResolvedValueOnce(page('examples',examples.slice(0,128),null))
    await expect(reviewBankExamples(room,cat,'x^3')).rejects.toThrow()
  })
  it('rejects a revision change specifically at page seven, auth logout, mismatched tier and extra answer content',async()=>{
    setStoredAuthToken('synthetic-indexed-owner');const api=vi.mocked(apiRequest)
    const many=Array.from({length:876},(_,i)=>({id:'source-'+String(i).padStart(4,'0'),topic:'powers',tier:'Easy',expressions:[`x^${i+3}`],question:['Differentiate with respect to x.',`x^${i+3}`],source:{title:source.title,author:source.author,edition:source.edition,locator:'Exercise 1'}}))
    const large:BankCatalogue={...cat,count:876,topics:[{...topic,counts:{Easy:876,Standard:0,Challenge:0}}]}
    for(let i=0;i<6;i++)api.mockResolvedValueOnce(page('examples',many.slice(i*128,(i+1)*128),many[(i+1)*128-1].id))
    api.mockResolvedValueOnce({...page('examples',many.slice(768)),revision:'b'.repeat(64)})
    await expect(reviewBankExamples(room,large,'x^3')).rejects.toThrow();expect(api.mock.calls).toHaveLength(7)
    api.mockReset();api.mockResolvedValueOnce(page('examples',examples.slice(0,128),examples[127].id)).mockResolvedValueOnce(page('examples',examples.slice(128)))
    await expect(reviewBankExamples(room,cat,'x^3',undefined,seen=>{if(seen===129)clearStoredAuthToken()})).rejects.toThrow();expect(api.mock.calls).toHaveLength(2)
    setStoredAuthToken('synthetic-indexed-owner');api.mockReset();api.mockResolvedValueOnce(page('examples',[{...examples[0],answer:'LEAK'}]))
    await expect(reviewBankExamples(room,cat,'x^3')).rejects.toThrow()
    api.mockReset();api.mockResolvedValueOnce(page('examples',examples.slice(0,128),examples[127].id)).mockResolvedValueOnce(page('examples',[{...examples[128],tier:'Challenge'}]))
    await expect(reviewBankExamples(room,cat,'x^3')).rejects.toThrow()
    api.mockReset();api.mockResolvedValueOnce(page('examples',[{...examples[0],source:{...examples[0].source,author:'Wrong author'}}]))
    await expect(reviewBankExamples(room,cat,'x^3')).rejects.toBeInstanceOf(BankContractError)
  })
  it('checks exact per-question topic/tier and no duplicate/excluded IDs without eagerly downloading all IDs',async()=>{
    const receipt=decodeIndexedSelection(selection,query,cat)
    expect(receipt.questions).toHaveLength(1)
    expect(JSON.stringify(bankStudentProjection(receipt))).not.toContain('PRIVATE_KEY')
    for(const wrong of [{...selection,questions:[{...selection.questions[0],topic:'other'}]},{...selection,questions:[{...selection.questions[0],tier:'Challenge'}]},{...selection,questions:[{...selection.questions[0],source:{...source,url:'https://invalid.example/'}}]}]){
      expect(()=>decodeIndexedSelection(wrong,query,cat)).toThrow()
    }
    setStoredAuthToken('synthetic-indexed-owner')
    vi.mocked(apiRequest).mockResolvedValueOnce(selection)
    expect((await retrieveBank(room,cat,'powers','Easy',1,[])).questions[0].id).toBe('source-000')
    expect(JSON.parse(vi.mocked(apiRequest).mock.calls[0][1]!.body as string)).toEqual({schema_version:2,...query})
    const ctrl=new AbortController();vi.mocked(apiRequest).mockImplementationOnce(async()=>{ctrl.abort();return selection});await expect(retrieveBank(room,cat,'powers','Easy',1,[],ctrl.signal)).rejects.toBeInstanceOf(BankContractError)
  })
  it('accepts only the three exact newly reviewed editions and preserves their distinct redistribution terms in student worksheets',async()=>{
    const share='CC BY-SA 4.0 International; adapted question and checked key licensed CC BY-SA 4.0; https://creativecommons.org/licenses/by-sa/4.0/'
    const by='CC BY 4.0 International; translated question and independently checked key; https://creativecommons.org/licenses/by/4.0/'
    const exactSources=[
      {title:'Discrete Mathematics: An Open Introduction',author:'Oscar Levin',edition:'Third edition (2019), exact dmoi3 edition',rights:share,url:'https://discrete.openmathbooks.org/dmoi3.html'},
      {title:'Active Calculus Multivariable',author:'Nicholas Long, Mitchel T. Keller, Steven Schlicker',edition:'Second edition, August 2026, published author HTML',rights:share,url:'https://activecalculus.org/multi2e/'},
      {title:'Continuous- and Discrete-Time Signals and Systems – A Tutorial Featuring Computational Examples',author:'Frank Schultz (main author), Robert Hauser, University of Rostock',edition:'Author release v0.6 (2025)',rights:by,url:'https://github.com/spatialaudio/signals-and-systems-exercises/tree/d2d9357c6ebe1c0b9e7cb23498f7e219bdf9c42e'},
    ]
    const withSource=(source:typeof exactSources[number])=>({...selection,questions:[{...selection.questions[0],source}]})
    setStoredAuthToken('synthetic-indexed-owner')
    for(const approved of exactSources){
      const exactReceipt=decodeIndexedSelection(withSource(approved),query,cat)
      expect(exactReceipt.questions[0].source).toEqual(approved)
      const printable=JSON.stringify(bankStudentProjection(exactReceipt))
      expect(printable).toContain(approved.url)
      expect(printable).not.toContain('PRIVATE_KEY')
      expect(printable).toContain(approved.rights===by?'https://creativecommons.org/licenses/by/4.0/':'https://creativecommons.org/licenses/by-sa/4.0/')
      if(approved.rights===by){
        expect(printable).toContain('Translated exercise | CC BY 4.0 International')
        expect(printable).not.toContain('CC BY 3.0 HK')
      }
      vi.mocked(apiRequest).mockResolvedValueOnce(page('sources',[{...sourceRow,source:approved}]))
      expect((await indexedSourceSummary(room,cat))[0].source).toEqual(approved)
      for(const bad of [{...approved,edition:'Other edition'},{...approved,author:'Unreviewed author'},{...approved,title:'Other title'},{...approved,rights:'CC BY-NC-SA 4.0'},{...approved,url:approved.url+'?unverified=1'},{...approved,url:'https://github.com/spatialaudio/unrelated'}]){
        expect(()=>decodeIndexedSelection(withSource(bad),query,cat)).toThrow()
      }
    }
  })
  it('negotiates explicit indexed capability only; retains the old exact off/v1 responses',async()=>{
    setStoredAuthToken('synthetic-indexed-owner')
    const api=vi.mocked(apiRequest)
    api.mockResolvedValueOnce({schema_version:1,practice:true,question_bank:true})
    expect(await practiceFeatures(room)).toEqual({practice:true,questionBank:true})
    api.mockResolvedValueOnce({schema_version:1,practice:true,question_bank:true,question_bank_indexed:true})
    expect(await practiceFeatures(room)).toEqual({practice:true,questionBank:true,questionBankIndexed:true})
    api.mockResolvedValueOnce({schema_version:1,practice:true,question_bank_indexed:true})
    expect(await practiceFeatures(room)).toEqual({practice:false,questionBank:false})
  })
})
