import { describe,it,expect,vi } from 'vitest'
import { apiRequest } from '../services/api.ts'
import { setStoredAuthToken,clearStoredAuthToken } from '../services/session.ts'
import { decodePractice,startPractice,resumePractice,amendPractice,practiceMutation,practiceSnapshotCurrent,type PracticeSnapshot,type PracticeStart } from './practiceClient.ts'
vi.mock('../services/api.ts',async load=>({...await load<typeof import('../services/api.ts')>(),apiRequest:vi.fn()}))
import { practiceSectionRevision } from './practiceSections.ts'
import { practiceReviewLines } from './practiceReview.ts'
import cases from '../../../backend/tests/fixtures/assistance-v1-contract.json' with { type:'json' }
import { decodeExactChecked } from './contracts.ts'
import {curriculumRevision} from './practiceCurriculum.ts'
const checked=decodeExactChecked(cases.valid_responses.find(c=>c.name.startsWith('exact_checked'))!.value.outcome)
const formula=checked.reading.expressions[0]
const snapshot=():PracticeSnapshot=>({schema_version:1,job_id:'private_practice_job_001',start_id:'private_practice_start_1',seed:137,tier:'Easy',requested_count:5,verified_count:1,status:'partial',reason:'Some requested questions could not be checked.',expires_in_ms:5000,items:Array.from({length:5},(_,i)=>({item_id:'private_practice_item_'+i,index:i,family:'quadratic',revision:1,locked:i===0,status:i===0?'verified':'unverified',reason:i===0?null:'exhausted_candidates',problem:i===0?{operation:'solve',mode:'ordinary',expressions:[formula],parameter_base:[],parameter_values:[],wording:'Solve over the reals: '+formula}:null,keys:i===0?[{checked,discriminant:'1'}]:[]}))})
describe('private teacher practice response and review',()=>{
  it('validates exact independent key and honest missing slots',()=>{const s=snapshot();expect(decodePractice(s)).toEqual(s);const text=practiceReviewLines(s).join('\n');expect(text).toContain('1 of 5 independently checked');expect(text).toContain(formula);expect(text).toContain('Discriminant: 1');expect(text.match(/NOT VERIFIED — no answer key/g)).toHaveLength(4);expect(text).toContain('not human-calibrated');expect(text).toContain('Teacher review: Similarity');expect(text).not.toContain(s.job_id);expect(text).not.toContain(s.start_id);for(const item of s.items)expect(text).not.toContain(item.item_id)})
  it('validates exact source receipt revision, compatible family and tier, and rejects arbitrary source fields',()=>{
    const valid={...snapshot(),source_section_id:'dickson-1922-quadratic',source_section_revision:practiceSectionRevision}
    expect(decodePractice(valid)).toEqual(valid)
    for(const invalid of [{...valid,source_section_revision:'old'}, {...valid,source_section_id:'some-url'}, {...valid,source_section_id:'thompson-1914-power'}, {...valid,source_section_revision:undefined}, {...valid,book_content:'untrusted'}])expect(()=>decodePractice(invalid)).toThrow()
  })
  it('binds the exact curriculum revision, source and family; rejects forged or unsupported topic receipts',()=>{
    const valid={...snapshot(),source_section_id:'dickson-1922-quadratic',source_section_revision:practiceSectionRevision,curriculum_topic_id:'quadratic-equations',curriculum_revision:curriculumRevision}
    expect(decodePractice(valid)).toEqual(valid)
    for(const bad of [{...valid,curriculum_revision:'old'},{...valid,curriculum_topic_id:'derivatives'},{...valid,curriculum_topic_id:'calculus-series'},{...valid,curriculum_revision:undefined},{...valid,source_section_id:'thompson-1914-power'},{...valid,source_section_revision:undefined}])expect(()=>decodePractice(bad)).toThrow()
  })
  it('requires complete matching real stationary point claims in checked critical practice keys',()=>{
    const expression='x^2-4*x+5',rootId='critical_roots_fixture_1',pointId='critical_point_fixture_1'
    const proof=decodeExactChecked({status:'exact_checked',reading:{...checked.reading,operation:'critical_points',expressions:[expression]},claims:[
      {kind:'exact_set',claim_id:rootId,check_type:'completeness',exclusions:[],units:[],set_kind:'finite',roots:[{value:'2',multiplicity:1}]},
      {kind:'critical_point',claim_id:pointId,check_type:'classification',exclusions:[],units:[],x:'2',y:'1',classification:'minimum',bounded_extremum:null,endpoint_included:null},
    ],steps:[],receipts:[
      {check_id:'critical_roots_receipt_1',claim_id:rootId,check_type:'completeness',engine_version:'synthetic-v1'},
      {check_id:'critical_point_receipt_1',claim_id:pointId,check_type:'classification',engine_version:'synthetic-v1'},
    ],plot:null})
    const value=snapshot();value.items=value.items.map(item=>({...item,family:'critical'}));value.items[0].problem={operation:'critical_points',expressions:[expression],mode:'ordinary',parameter_base:[],parameter_values:[],wording:'Find and classify stationary points: '+expression}
    value.items[0].keys=[{checked:proof,discriminant:null}]
    value.source_section_id='thompson-1914-critical';value.source_section_revision=practiceSectionRevision
    expect(decodePractice(value)).toEqual(value)
    const wrong=structuredClone(value);const wrongPoint=wrong.items[0].keys[0].checked.claims[1];if(wrongPoint.kind==='critical_point')wrongPoint.x='99'
    expect(()=>decodePractice(wrong)).toThrow()
    const omitted=structuredClone(value);omitted.items[0].keys[0].checked.claims.pop();omitted.items[0].keys[0].checked.receipts.pop()
    expect(()=>decodePractice(omitted)).toThrow()
    const wrongOperation=structuredClone(value);wrongOperation.items[0].problem!.operation='differentiate';expect(()=>decodePractice(wrongOperation)).toThrow()
  })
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

const ready=(startId:string):PracticeSnapshot=>{
  const s=snapshot();s.start_id=startId;s.expires_in_ms=60_000;s.status='ready';s.verified_count=5;s.reason=null
  const first=s.items[0];s.items=s.items.map((item,i)=>({...structuredClone(first),item_id:item.item_id,index:i,locked:false,status:'verified'}));return s
}
const startBody:PracticeStart={count:5,tier:'Easy',families:['quadratic'],seed:137,examples:[],confirmed:true}
async function start(room:string){
  vi.mocked(apiRequest).mockImplementationOnce(async (_path,options)=>ready(JSON.parse(options!.body as string).request_id) as never)
  return startPractice(room,startBody)
}
function deferred<T>(){let resolve!:(v:T)=>void,reject!:(e:unknown)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
const nextRevision=(value:PracticeSnapshot):PracticeSnapshot=>{const copy=structuredClone(value);copy.items[0].revision++;return copy}
describe('S12 same-tab practice mutation publication authority',()=>{
  it('rejects a source selection silently removed or substituted in a subsequent receipt',async()=>{
    setStoredAuthToken('synthetic-source-owner')
    const room='MATH-SOURCE-RECEIPT',body={...startBody,source_section_id:'dickson-1922-quadratic'}
    vi.mocked(apiRequest).mockImplementationOnce(async (_path,options)=>({...ready(JSON.parse(options!.body as string).request_id),source_section_id:body.source_section_id,source_section_revision:practiceSectionRevision}) as never)
    const job=await startPractice(room,body);expect(practiceSnapshotCurrent(room,job)).toBe(true)
    const {source_section_id:_id,source_section_revision:_rev,...missing}=job
    vi.mocked(apiRequest).mockResolvedValueOnce(missing)
    await expect(resumePractice(room)).rejects.toThrow('reviewed practice section changed')
    expect(practiceSnapshotCurrent(room,job)).toBe(false)
    vi.mocked(apiRequest).mockResolvedValueOnce(job);const refreshed=await resumePractice(room)
    expect(practiceSnapshotCurrent(room,refreshed)).toBe(true)
    clearStoredAuthToken()
  })
  it('automatically expects the exact resolved source and rejects a topic silently dropped after start',async()=>{
    setStoredAuthToken('synthetic-curriculum-owner');const room='MATH-CURRICULUM-RECEIPT',body={...startBody,curriculum_topic_id:'quadratic-equations'}
    vi.mocked(apiRequest).mockImplementationOnce(async (_path,options)=>({...ready(JSON.parse(options!.body as string).request_id),source_section_id:'dickson-1922-quadratic',source_section_revision:practiceSectionRevision,curriculum_topic_id:body.curriculum_topic_id,curriculum_revision:curriculumRevision}) as never)
    const value=await startPractice(room,body);expect(practiceSnapshotCurrent(room,value)).toBe(true)
    const {curriculum_topic_id:_topic,curriculum_revision:_revision,...dropped}=value
    vi.mocked(apiRequest).mockResolvedValueOnce(dropped);await expect(resumePractice(room)).rejects.toThrow('reviewed practice section changed');expect(practiceSnapshotCurrent(room,value)).toBe(false)
    vi.mocked(apiRequest).mockResolvedValueOnce(value);expect(practiceSnapshotCurrent(room,await resumePractice(room))).toBe(true)
    const calls=vi.mocked(apiRequest).mock.calls.length;await expect(startPractice('MATH-INVALID', {...body,examples:[{operation:'solve',expression:'x=2'}]})).rejects.toThrow('Choose a supported topic');expect(vi.mocked(apiRequest).mock.calls).toHaveLength(calls)
    clearStoredAuthToken()
  })
  it('keeps held/lost mutation identity across read-only reopen and allows only the exact idempotent retry',async()=>{
    setStoredAuthToken('synthetic-s12-first-owner')
    const room='MATH-S12-RECEIPT',job=await start(room),action={kind:'regenerate'} as const,id='synthetic_exact_mutation_1234',held=deferred<PracticeSnapshot>()
    expect(practiceSnapshotCurrent(room,job)).toBe(true)
    vi.mocked(apiRequest).mockReturnValueOnce(held.promise);const attempt=amendPractice(room,job,job.items[0],action,id);const refused=expect(attempt).rejects.toThrow('lost response')
    expect(practiceMutation(room)?.id).toBe(id);expect(practiceSnapshotCurrent(room,job)).toBe(false)
    vi.mocked(apiRequest).mockResolvedValueOnce(job);const reopened=await resumePractice(room)
    expect(reopened?.items[0].revision).toBe(job.items[0].revision);expect(practiceMutation(room)?.id).toBe(id);expect(practiceSnapshotCurrent(room,reopened)).toBe(false)
    held.reject(new Error('lost response'));await refused
    const calls=vi.mocked(apiRequest).mock.calls.length;await expect(amendPractice(room,job,job.items[0],action,'different_request_1234')).rejects.toThrow();expect(vi.mocked(apiRequest).mock.calls).toHaveLength(calls)
    const next=nextRevision(job);vi.mocked(apiRequest).mockResolvedValueOnce(next);const confirmed=await amendPractice(room,job,job.items[0],action,id)
    expect(JSON.parse(vi.mocked(apiRequest).mock.calls.at(-1)![1]!.body as string).request_id).toBe(id)
    expect(practiceMutation(room)).toBeNull();expect(practiceSnapshotCurrent(room,confirmed)).toBe(true);expect(practiceSnapshotCurrent(room,reopened)).toBe(false)
    clearStoredAuthToken();expect(practiceSnapshotCurrent(room,confirmed)).toBe(false);expect(practiceMutation(room)).toBeNull()
  })
  it('rejects old delayed status after exact matching newer mutation acknowledgment and does not revive a retired account',async()=>{
    setStoredAuthToken('synthetic-s12-second-owner')
    const room='MATH-S12-INTERLEAVE',job=await start(room),action={kind:'regenerate'} as const,heldMutation=deferred<PracticeSnapshot>(),heldStatus=deferred<PracticeSnapshot>()
    vi.mocked(apiRequest).mockReturnValueOnce(heldMutation.promise).mockReturnValueOnce(heldStatus.promise)
    const change=amendPractice(room,job,job.items[0],action,'synthetic_interleave_1234'),oldStatus=resumePractice(room),stale=expect(oldStatus).rejects.toThrow('newer private revision')
    heldMutation.resolve(nextRevision(job));const confirmed=await change;expect(practiceSnapshotCurrent(room,confirmed)).toBe(true)
    heldStatus.resolve(job);await stale;expect(practiceSnapshotCurrent(room,job)).toBe(false);expect(practiceSnapshotCurrent(room,confirmed)).toBe(true)
    setStoredAuthToken('synthetic-s12-other-account');expect(practiceSnapshotCurrent(room,confirmed)).toBe(false);expect(practiceMutation(room)).toBeNull();clearStoredAuthToken()
  })
})
