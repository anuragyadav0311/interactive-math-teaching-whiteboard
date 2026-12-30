import {describe,it,expect,vi,afterEach} from 'vitest'
import {decodeSemanticReviewV2,decodeSemanticProposal,proposalToForm,type SemanticProposal,type SemanticReviewV2} from './semanticProblem.ts'
import {HINT_CLARIFICATION,safeUnverifiedCandidate,validHintManualFormula} from './semanticMeaning.ts'
import {decodeHostedReaders,decodeSameHostReaders} from './hostedVisual.ts'
import {decodeLocalModels,LocalCompanionSession,type LocalModel} from './localCompanion.ts'
const text='A box holds 18 pens split into 3 identical packets. How many in each packet?'
const candidate:SemanticProposal={disposition:'proposed',goal:'solve',formula:'3*x=18',variable:'x',domain:'unspecified',lower:'',upper:'',include_lower:false,include_upper:false,point:'',evidence:[text],reason:'none'}
const proposal:SemanticProposal={disposition:'clarification',goal:'',formula:'',variable:'',domain:'',lower:'',upper:'',include_lower:false,include_upper:false,point:'',evidence:[],reason:'unrepresented_constraint'}
const packet:SemanticReviewV2={schema_version:2,proposal,unverified_hint:{schema_version:2,disposition:'unverified_private_hint',candidate,clarification:HINT_CLARIFICATION}}
const caps={schema_version:1 as const,exact:true,checked:true,plot:true,language:false as const}
afterEach(()=>vi.unstubAllGlobals())
describe('P07 explicitly unverified private hint',()=>{
 it('safe bounded relation is editable but never source-verified or an exact authority',()=>{
  expect(decodeSemanticReviewV2(text,packet)).toEqual(packet);expect(()=>decodeSemanticProposal(text,candidate)).toThrow();expect(()=>proposalToForm(packet.proposal,caps)).toThrow();expect(validHintManualFormula('3*x=18')).toBe(true)
  for(const formula of ['x=6','x=3+18','x=sin(3)','3*x=19','3*x+3=18','3*x=-18','3*x=18;exec()','3*x=18+evil(3)','3*x=18+z'])expect(safeUnverifiedCandidate(text,{...candidate,formula}),formula).toBe(false)
  for(const changed of [{...candidate,answer:'6'},{...candidate,evidence:['18']},{...candidate,evidence:['forged source']},{...candidate,goal:'create_graph',formula:'z=x+y'}])expect(safeUnverifiedCandidate(text,changed as SemanticProposal)).toBe(false)
  expect(()=>decodeSemanticReviewV2(text,{...packet,unverified_hint:{...packet.unverified_hint,clarification:'safe to solve'}})).toThrow();expect(()=>decodeSemanticReviewV2('Different question',packet)).toThrow()
 })
 it('requires exact advertised operator capability and retains legacy response shape',()=>{
  const h={id:'fixture_reader',label:'Test reader',revision:'a'.repeat(32),sources:['word_problem'],state:'configured'},l={...h,size_bytes:0},m={name:'fixture:1b',digest:'a'.repeat(64),size_bytes:1234,vision:false,eligible:true,engine:'ollama',semantic:true}
  expect(decodeHostedReaders([h])).toEqual([h]);expect(decodeHostedReaders([{...h,semantic_hint_version:2}])[0].semantic_hint_version).toBe(2);expect(()=>decodeHostedReaders([{...h,semantic_hint_version:1}])).toThrow()
  expect(decodeSameHostReaders([{...l,semantic_hint_version:2}])[0].semantic_hint_version).toBe(2);expect(()=>decodeSameHostReaders([{...l,semantic_hint_version:2,sources:['ink']}])).toThrow()
  expect(decodeLocalModels({schema_version:1,models:[{...m,semantic_hint_version:2}]})[0].semantic_hint_version).toBe(2);expect(()=>decodeLocalModels({schema_version:1,models:[{...m,semantic_hint_version:2,semantic:false}]})).toThrow()
 })
 it('device exact V2 selection sends once, guards local-reading source, holds stale response, legacy remains V1',async()=>{
  const model:LocalModel={name:'fixture:1b',digest:'a'.repeat(64),size_bytes:1234,vision:false,eligible:true,engine:'ollama',semantic:true,semantic_hint_version:2};const requests:Record<string,unknown>[]=[];let current=true
  const reply=(v:unknown)=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}})
  vi.stubGlobal('fetch',vi.fn(async(url:string,options:RequestInit)=>{const body=options.body?JSON.parse(String(options.body)):{};requests.push(body);if(url.endsWith('/pair'))return reply({schema_version:1,token:'b'.repeat(43),expires_in:900});if(url.endsWith('/interpret'))return reply({schema_version:body.schema_version,request_id:body.request_id,model:model.name,digest:model.digest,proposal,...(body.schema_version===2?{unverified_hint:packet.unverified_hint}:{})});return reply({schema_version:1,ok:true})}))
  const session=await LocalCompanionSession.pair('c'.repeat(43),()=>current),signal=new AbortController().signal
  await expect(session.interpretReview(model,'A number doubled is 14. Find the number.',signal)).rejects.toThrow();expect(requests).toHaveLength(1)
  expect(await session.interpretReview(model,text,signal)).toEqual(packet);expect(requests).toHaveLength(2);expect(requests[1]).toMatchObject({schema_version:2,source:'word_problem',text,consent:true})
  expect(await session.interpretReview({...model,semantic_hint_version:undefined},text,signal)).toEqual(proposal);expect(requests[2].schema_version).toBe(1)
  current=false;await expect(session.interpretReview(model,text,signal)).rejects.toThrow();expect(requests).toHaveLength(3)
 })
})
