import {describe,it,expect,vi,afterEach} from 'vitest'
import {decodeSemanticProposal,proposalToForm,validSemanticText,type SemanticProposal} from './semanticProblem.ts'
import {LocalCompanionSession,decodeLocalModels} from './localCompanion.ts'
import meaning from '../../../backend/tests/fixtures/semantic-meaning-v1.json' with {type:'json'}
import {isExplicitMath,sourceMeaning} from './semanticMeaning.ts'
import {buildIntent} from './workspaceIntent.ts'
const text='Solve and graph 2*x+3=7 over the real numbers.'
const proposal:SemanticProposal={disposition:'proposed',goal:'solve_and_graph',formula:'2*x+3=7',variable:'x',domain:'reals',lower:'',upper:'',include_lower:false,include_upper:false,point:'',evidence:[text],reason:'none'}
const capabilities={schema_version:1 as const,exact:true,checked:true,plot:true,language:false as const,word_problem:true as const}
afterEach(()=>vi.unstubAllGlobals())
describe('semantic proposal, distinct exact review authority',()=>{
  it('maps only reviewed formula and goal into new explicit inputs, not claims/placement',()=>{
    expect(decodeSemanticProposal(text,proposal)).toEqual(proposal)
    const form=proposalToForm(proposal,capabilities)
    expect(form).toMatchObject({text:'2*x+3=7',operation:'solve_and_graph',variables:'x',domain:'reals'})
    expect(buildIntent(form)).toMatchObject({operation:'solve_and_graph',variables:['x'],domain:{kind:'reals'},evaluation_point:null})
    expect(()=>proposalToForm(proposal,{...capabilities,plot:false})).toThrow()
  })
  it('rejects answer-shaped, forged evidence, extra fields, missing domains and stale original source',()=>{
    for(const bad of [{...proposal,formula:'x=2'},{...proposal,evidence:['not in source']},{...proposal,answer:'2'},{...proposal,goal:'differentiate'},{...proposal,disposition:'unsupported'},{...proposal,lower:'2'},{...proposal,include_lower:1}]){
      expect(()=>decodeSemanticProposal(text,bad)).toThrow()
    }
    expect(()=>decodeSemanticProposal('different',proposal)).toThrow()
    expect(validSemanticText('a'.repeat(2001))).toBe(false)
  })
  it('device-local text-only model is explicit, pinned, sends no room/image/key and rejects stale replies',async()=>{
    const model={name:'fixture:1b',digest:'a'.repeat(64),size_bytes:1234,vision:false,eligible:true,engine:'ollama' as const,semantic:true}
    expect(decodeLocalModels({schema_version:1,models:[model]})).toEqual([model])
    const reply=(v:unknown)=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}})
    let current=true
    const requests: {url:string;body:Record<string,unknown>;options:RequestInit}[]=[]
    vi.stubGlobal('fetch',vi.fn(async(url:string,options:RequestInit)=>{
      const body=options.body?JSON.parse(String(options.body)):{}
      requests.push({url,body,options})
      if(url.endsWith('/pair'))return reply({schema_version:1,token:'b'.repeat(43),expires_in:900})
      if(url.endsWith('/interpret'))return reply({schema_version:1,request_id:body.request_id,model:model.name,digest:model.digest,proposal})
      return reply({schema_version:1,ok:true})
    }))
    const session=await LocalCompanionSession.pair('c'.repeat(43),()=>current)
    const signal=new AbortController().signal
    await expect(session.interpret({...model,semantic:false},text,signal)).rejects.toThrow()
    expect(requests).toHaveLength(1)
    for(const raw of ['2*x+3=7','2x+3=7','x²−5x+6=0'])await expect(session.interpret(model,raw,signal)).rejects.toThrow()
    expect(requests).toHaveLength(1)
    expect(await session.interpret(model,text,signal)).toEqual(proposal)
    expect(requests[1].url).toBe('http://127.0.0.1:17643/v1/interpret')
    expect(Object.keys(requests[1].body).sort()).toEqual(['consent','digest','model','request_id','schema_version','source','text'])
    expect(requests[1].body.text).toBe(text);expect(requests[1].options.credentials).toBe('omit')
    current=false;await expect(session.interpret(model,text,signal)).rejects.toThrow()
    expect(requests).toHaveLength(2)
  })
})

describe('shared exact source meaning',()=>{
  for(const c of meaning.cases)it(c.name,()=>{
    if(c.valid)expect(decodeSemanticProposal(c.text,c.proposal)).toEqual(c.proposal)
    else expect(()=>decodeSemanticProposal(c.text,c.proposal)).toThrow()
  })
})

it('routes raw notation, including implicit products, to reviewed exact tools and retains all literal roles',()=>{
  for(const raw of ['2*x+3=7','2x+3=7','x²−5x+6=0','(x+1)(x-1)','-1/2','x','pi'])expect(isExplicitMath(raw),raw).toBe(true)
  for(const prose of meaning.cases.map(c=>c.text))expect(isExplicitMath(prose),prose).toBe(false)
  const source='Solve for real x: 2*x+3+3=8 with x<3.'
  const parsed=sourceMeaning(source),threes=parsed.spans.filter(s=>s.role==='quantity'&&s.text==='3')
  expect(threes).toHaveLength(3);expect(new Set(threes.map(s=>s.start)).size).toBe(3)
  expect(parsed.spans.some(s=>s.role==='domain'&&s.text.includes('x<3'))).toBe(true)
})
