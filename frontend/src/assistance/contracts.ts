/** Private contracts. S3 has isolated checked typed algebra; no board integration or automatic model calls.
 *
 * Match the backend's generated strict wire shape and its cross-field rules.
 * Never mistake a structurally valid response for mathematical certification.
 */
import { wireSchema } from './contracts.generated.ts'
import type { AssistanceRequest, DraftSnapshot, PlacementReview, PlacementReceipt, ExactChecked } from './contracts.generated.ts'
export type * from './contracts.generated.ts'

type RecordValue = Record<string, unknown>
type Schema = {
  $ref?: string
  type?: 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean' | 'null'
  const?: unknown
  enum?: unknown[]
  oneOf?: Schema[]
  anyOf?: Schema[]
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: false
  items?: Schema
  minItems?: number
  maxItems?: number
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  pattern?: string
  format?: 'date-time'
}
const schema = wireSchema as { defs: Record<string, Schema>; request: Schema; response: Schema; placementReview: Schema; placementReceipt: Schema }
const MAX_WIRE_BYTES = 32 * 1024
const obj = (value: unknown): value is RecordValue => value !== null && typeof value === 'object' &&
  !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
const owned = (value: RecordValue, key: string) => Object.hasOwn(value, key)

function validDate(value: string): boolean {
  // Python validates RFC3339 calendar fields; Date.parse alone can normalize
  // a nonexistent day into the next month. Reject that instead.
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d{1,6})?(?:Z|([+-])(\d\d):(\d\d))$/.exec(value)
  if (!m) return false
  const y=Number(m[1]), month=Number(m[2]), day=Number(m[3])
  const leap=y%4===0&&(y%100!==0||y%400===0)
  const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31]
  return y>0&&month>=1&&month<=12&&day>=1&&day<=days[month-1]&&
    Number(m[4])<24&&Number(m[5])<60&&Number(m[6])<60&&
    (!m[7]||(Number(m[8])<24&&Number(m[9])<60))&&Number.isFinite(Date.parse(value))
}
function validText(value: string): boolean {
  for(const c of value) {
    const cp=c.codePointAt(0)!
    if((cp<32&&!['\t','\r','\n'].includes(c))||(cp>=0xd800&&cp<=0xdfff)) return false
  }
  return true
}
function matches(s: Schema, v: unknown, depth=0): boolean {
  if(depth>32) return false
  const next=(part:Schema,value:unknown)=>matches(part,value,depth+1)
  if(s.$ref) {
    const name=s.$ref.split('/').at(-1)!
    return Object.hasOwn(schema.defs,name)&&next(schema.defs[name],v)
  }
  if(s.oneOf) return s.oneOf.filter(part=>next(part,v)).length===1
  if(s.anyOf) return s.anyOf.some(part=>next(part,v))
  if(Object.hasOwn(s,'const') && v!==s.const) return false
  if(s.enum && !s.enum.includes(v)) return false
  switch(s.type) {
    case 'object':
      return obj(v) && (s.required??[]).every(key=>owned(v,key)) &&
        Object.keys(v).every(key=>Object.hasOwn(s.properties??{},key)&&next(s.properties![key],v[key]))
    case 'array':
      return Array.isArray(v)&&v.length>=(s.minItems??0)&&v.length<=(s.maxItems??Infinity)&&
        v.every(item=>next(s.items!,item))
    case 'string': {
      if(typeof v!=='string'||v.length>2*(s.maxLength??Infinity)||!validText(v))return false
      const length=Array.from(v).length
      if(length<(s.minLength??0)||length>(s.maxLength??Infinity))return false
      if(s.pattern){
        const found=new RegExp(s.pattern).exec(v)
        if(!found||(s.pattern.startsWith('^')&&s.pattern.endsWith('$')&&found[0]!==v))return false
      }
      return s.format!=='date-time'||validDate(v)
    }
    case 'integer':
    case 'number':
      return typeof v==='number'&&Number.isFinite(v)&&(s.type!=='integer'||Number.isSafeInteger(v))&&
        v>=(s.minimum??-Infinity)&&v<=(s.maximum??Infinity)
    case 'boolean': return typeof v==='boolean'
    case 'null': return v===null
    default: return false
  }
}
const distinct=(items:unknown[])=>new Set(items).size===items.length
const canonical=(value:unknown):string=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':obj(value)?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':(JSON.stringify(value)??'null')
const records=(items:unknown)=>items as RecordValue[]
function receiptInvariants(outcome:RecordValue):boolean {
  const claims=records(outcome.claims??[]), receipts=records(outcome.receipts), steps=records(outcome.steps??[])
  const ids=claims.map(claim=>claim.claim_id)
  if(!distinct(ids)||!distinct(receipts.map(receipt=>receipt.check_id)))return false
  if(outcome.status==='exact_checked'&&claims.some(c=>c.check_type==='numerical_bound'||c.check_type==='plot_validation'))return false
  const covered=new Set<unknown>()
  let plotChecked=false
  for(const receipt of receipts){
    if(receipt.claim_id===null){
      if(receipt.check_type!=='plot_validation'||!outcome.plot)return false
      plotChecked=true
    }else{
      const claim=claims.find(c=>c.claim_id===receipt.claim_id)
      if(!claim)return false
      const extras:Record<string,string[]>={exact_set:['substitution','domain','derivative'],
        exact_value:['substitution','identity','domain'],exact_relation:['identity','derivative','domain'],
        critical_point:['derivative','substitution','domain']}
      if(claim.check_type!==receipt.check_type&&!(extras[String(claim.kind)]??[]).includes(String(receipt.check_type)))return false
      if(claim.check_type===receipt.check_type)covered.add(receipt.claim_id)
    }
  }
  return covered.size===ids.length&&(!outcome.plot||plotChecked)&&
    steps.every(step=>(step.claim_ids as unknown[]).every(id=>ids.includes(id)))
}
/** Invariants not expressible in the generator's JSON Schema subset. Shape
 * has already been validated, so these are checks of related typed fields.
 */
function invariants(v:unknown):boolean {
  if(Array.isArray(v))return v.every(invariants)
  if(!obj(v))return true
  if(typeof v.created_at==='string'&&typeof v.expires_at==='string'){
    const window=Date.parse(v.expires_at)-Date.parse(v.created_at)
    if(window<=0||window>900_000)return false
  }
  if(Array.isArray(v.variables)&&!distinct(v.variables))return false
  if(Array.isArray(v.units)&&!distinct(records(v.units).map(u=>u.variable)))return false
  if(v.kind==='rectangle'&&(v.first as RecordValue).variable===(v.second as RecordValue).variable)return false
  if(v.kind==='ink'&&!distinct(records(v.references).map(ref=>ref.object_id)))return false
  if(v.kind==='image_crop'){
    const c=v.crop as {x:number;y:number;width:number;height:number}
    if(c.width<=0||c.height<=0||c.x+c.width>1||c.y+c.height>1)return false
  }
  if(owned(v,'alternatives')&&Number(v.end)<=Number(v.start))return false
  if(owned(v,'min')&&owned(v,'max')&&Number(v.max)<=Number(v.min))return false
  if(v.kind==='steps'&&(!distinct(v.claim_ids as unknown[])||Array.isArray(v.step_indices)&&(!distinct(v.step_indices)||v.step_indices.some((x,i,a)=>i>0&&Number(x)<=Number(a[i-1])))))return false
  if(v.kind==='placement_preview'&&!distinct(records(v.sources).map(s=>s.kind+':'+s.object_id)))return false
  if(v.kind==='place'&&(v.ticket_id==null)!==(v.public_digest==null))return false
  if(Array.isArray(v.items)&&owned(v,'public_digest')){
    const items=records(v.items),kind=items[0]?.kind
    if(v.schema_version!==1||!distinct(items.map(i=>i.object_id))||items.some(i=>i.kind!==kind)||
      v.projection==='graph'&&(kind!=='graph'||items.length!==1)||v.projection==='steps'&&kind!=='text'||v.projection==='answer'&&kind==='graph'||kind==='equation'&&items.length!==1)return false
  }
  if(Array.isArray(v.object_ids)&&owned(v,'accepted_revision')){
    if(v.schema_version!==1||!distinct(v.object_ids)||v.status==='discarded'&&(v.object_ids.length||v.accepted_revision!==0||v.duplicate)||v.status!=='discarded'&&(!v.object_ids.length||Number(v.accepted_revision)<1||v.layer!=='text'&&v.object_ids.length!==1))return false
  }
  if(obj(v.evaluation_point)&&(v.operation!=='evaluate'||!Array.isArray(v.variables)||v.variables.length!==1||v.variables[0]!==v.evaluation_point.variable))return false
  if(v.kind==='recheck'&&v.complex_requested===true&&(v.reason!=='reading'||(v.domain as RecordValue).kind!=='unspecified'))return false
  if(obj(v.revision)&&obj(v.outcome)){
    const review=v.revision,previous=review.previous as RecordValue,disposition=String(review.disposition),status=String(v.outcome.status)
    if(Number(previous.input_revision)>=Number(v.input_revision)||previous.request_id===v.request_id)return false
    if(disposition==='pending'&&!['pending','cancelled','stale'].includes(status)||['disagreement','ambiguous'].includes(disposition)&&['exact_checked','plot_only','numerical_estimate'].includes(status))return false
    const details:Record<string,string[]>={pending:['awaiting_check'],unchanged:['reading_unchanged','agreed'],corrected:['reading_changed'],ambiguous:['complex_unsupported','no_independent_method','clarification','timeout','error'],disagreement:['contradiction']}
    const methods:Record<string,string[]>={reading:['none','reading_comparison'],calculation:['none','polynomial_roots','polynomial_derivative','polynomial_identity','perfect_rational_value','rational_derivative','rational_identity','polynomial_critical_points'],graph:['none','native_graph']}
    if(!details[disposition]?.includes(String(review.detail))||!methods[String(review.reason)]?.includes(String(review.method))||review.detail==='agreed'&&review.method==='none'||['reading_changed','reading_unchanged'].includes(String(review.detail))&&review.method!=='reading_comparison')return false
  }
  if(v.status==='unresolved'&&(typeof v.reason!=='string'||!['undefined','domain_not_established','unsupported_set'].includes(v.reason)))return false
  if(v.kind==='critical_point'){
    if(v.classification==='endpoint'){
      if(typeof v.endpoint_included!=='boolean'||v.bounded_extremum==null||(v.bounded_extremum==='excluded')===v.endpoint_included)return false
    }else if(v.endpoint_included!=null||v.bounded_extremum==='excluded')return false
  }
  if(v.kind==='2d'||v.kind==='3d'){
    const group=[v.view_x,v.view_y,v.markers,v.points,v.summary,v.confirmation_required,v.transfer_notice,
      v.kind==='2d'?v.curves:v.view_z]
    const supplied=group.filter(x=>x!=null).length
    if(supplied!==0&&supplied!==group.length||supplied===0&&v.intersection_search!=null)return false
    if(supplied===group.length){
      const markers=records(v.markers),points=records(v.points),vx=v.view_x as {min:number;max:number},vy=v.view_y as {min:number;max:number}
      if(markers.some(m=>Number(m.x)<vx.min||Number(m.x)>vx.max||Number(m.y)<vy.min||Number(m.y)>vy.max))return false
      if(v.kind==='2d'){
        const curves=records(v.curves),exprs=v.expressions as string[],d=v.domain as {min:number;max:number}
        if(exprs.length>2||curves.some(c=>Number(c.series)>=exprs.length||c.expression!==exprs[Number(c.series)]||
          Number((c.restriction as RecordValue).min)<d.min||Number((c.restriction as RecordValue).max)>d.max))return false
        if(markers.some(m=>m.z!=null||m.transfer!=='private')||points.some(p=>p.z!=null||Number(p.series)>=exprs.length))return false
        if(v.intersection_search!=null){
          const search=v.intersection_search as {min:number;max:number}
          if(curves.length!==2||exprs.length!==2||curves[0].series!==0||curves[1].series!==1||
             curves.some(c=>Number((c.restriction as RecordValue).min)!==search.min||Number((c.restriction as RecordValue).max)!==search.max))return false
        }
      }else{
        const vz=v.view_z as {min:number;max:number}
        if(markers.some(m=>m.z==null||Number(m.z)<vz.min||Number(m.z)>vz.max||
          m.transfer==='scene_point'&&!['minimum','maximum'].includes(String(m.meaning)))||
          markers.filter(m=>m.transfer==='scene_point').length>3||points.some(p=>p.z==null||p.series!==0))return false
      }
    }
  }
  if(obj(v.outcome)&&v.outcome.status==='language_review'&&(v.operation!=='word_problem'||v.source_kind!=='typed'))return false
  if(v.status==='language_review'){
    const candidates=records(v.candidates),original=Array.from(String(v.original_text))
    if(!distinct(candidates.map(c=>canonical(c.reading))))return false
    if(v.disposition==='proposed'&&candidates.length===0||!['proposed','clarification'].includes(String(v.disposition))&&candidates.length!==0)return false
    if(v.disposition==='clarification'&&!(v.missing_details as unknown[]).length&&!candidates.some(c=>(c.missing_details as unknown[]).length||records((c.reading as RecordValue).uncertain_spans).length))return false
    for(const c of candidates){
      const spans=records(c.source_spans),reading=c.reading as RecordValue
      if(spans.some(p=>Number(p.end)<=Number(p.start)||Number(p.end)>original.length||original.slice(Number(p.start),Number(p.end)).join('')!==p.text))return false
      if(!distinct(spans.map(p=>String(p.start)+':'+String(p.end)+':'+String(p.role))))return false
      const operations:Record<string,string[]>={solving:['solve','solve_and_graph'],visualizing:['create_graph'],simplifying:['simplify'],evaluating:['evaluate'],differentiating:['differentiate'],analyzing:['critical_points']}
      if(!operations[String(c.intent)]?.includes(String(reading.operation))||(reading.expressions as string[]).some(e=>Array.from(e).length>512))return false
      const variables=reading.variables as string[],domain=reading.domain as RecordValue
      const bounds=domain.kind==='rectangle'?[(domain.first as RecordValue).variable,(domain.second as RecordValue).variable]:['interval','halfline'].includes(String(domain.kind))?[domain.variable]:[]
      const units=records(reading.units)
      if(bounds.some(x=>!variables.includes(String(x)))||units.some(u=>!variables.includes(String(u.variable)))||units.length&&!spans.some(p=>p.role==='unit'))return false
      if(records(reading.uncertain_spans).some(p=>Number(p.end)>original.length||new Set(p.alternatives as unknown[]).size<2))return false
      const visuals=c.suggested_visuals as string[]
      if(!distinct(visuals)||visuals.includes('none')&&visuals.length>1)return false
    }
    const meter=v.metering as RecordValue
    if(Number(meter.retries)!==Math.max(0,Number(meter.attempts)-1)||Number(meter.unmetered_attempts)>Number(meter.attempts)||!meter.attempts&&(meter.input_tokens||meter.output_tokens||meter.image_tokens||meter.charged_units))return false
  }
  if(v.kind==='exact_set'){
    const roots=records(v.roots)
    if((v.set_kind==='finite')!==(roots.length>0)||!distinct(roots.map(root=>root.value)))return false
  }
  if(['exact_checked','numerical_estimate','plot_only'].includes(String(v.status))&&!receiptInvariants(v))return false
  return Object.values(v).every(invariants)
}
function validate(value:unknown, shape:Schema, message:string):void {
  // Nothing from the actual input is interpolated into an error.
  if(!matches(shape,value)||!invariants(value))throw new Error(message)
  if(new TextEncoder().encode(JSON.stringify(value)).length>MAX_WIRE_BYTES)throw new Error(message)
}

export function decodeAssistanceRequest(value:unknown):AssistanceRequest {
  validate(value,schema.request,'Invalid private assistance request.')
  return value as AssistanceRequest
}
export function decodeAssistanceResponse(value:unknown):DraftSnapshot {
  validate(value,schema.response,'Invalid private assistance response.')
  return value as DraftSnapshot
}

/** S11 embeds only independently checked S3 outcomes in its private keys. */
export function decodeExactChecked(value:unknown):ExactChecked {
  validate(value,schema.defs.ExactChecked,'Invalid private checked key.')
  return value as ExactChecked
}

export function decodePlacementReview(value:unknown):PlacementReview{
  validate(value,schema.placementReview,'Invalid public placement review.')
  return value as PlacementReview
}
export function decodePlacementReceipt(value:unknown):PlacementReceipt{
  validate(value,schema.placementReceipt,'Invalid public placement receipt.')
  return value as PlacementReceipt
}

const actions=['placement_preview','placement_discard','interpret','verify','preview','recheck','status','cancel','place','capabilities','image_source','ink_tidy','hosted_visual','same_host_readers','same_host_visual','hosted_word_problem','same_host_word_problem'] as const
export function privateAssistancePath(roomId:string,action:AssistanceRequest['kind']|'capabilities'|'image_source'|'ink_tidy'|'hosted_visual'|'same_host_readers'|'same_host_visual'|'hosted_word_problem'|'same_host_word_problem'):string {
  if(!actions.includes(action)||!/^[A-Za-z0-9_-]{1,128}$/.test(roomId)||/[^A-Za-z0-9_-]/.test(roomId))throw new Error('Invalid private assistance route.')
  return '/rooms/'+encodeURIComponent(roomId)+'/assistance/v1/'+action
}
/** Fresh per-workspace scope; caller must retain ONLY in volatile tab memory.
 * Normal auth is still required. Never copy to URL, web storage or logs.
 */
export function createPrivateTabScope():string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')
}
