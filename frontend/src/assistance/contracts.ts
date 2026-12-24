/** Private contracts. S3 has isolated checked typed algebra; no board integration or automatic model calls.
 *
 * Match the backend's generated strict wire shape and its cross-field rules.
 * Never mistake a structurally valid response for mathematical certification.
 */
import { wireSchema } from './contracts.generated.ts'
import type { AssistanceRequest, DraftSnapshot } from './contracts.generated.ts'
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
const schema = wireSchema as { defs: Record<string, Schema>; request: Schema; response: Schema }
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
  if(v.kind==='steps'&&!distinct(v.claim_ids as unknown[]))return false
  if(obj(v.evaluation_point)&&(v.operation!=='evaluate'||!Array.isArray(v.variables)||v.variables.length!==1||v.variables[0]!==v.evaluation_point.variable))return false
  if(v.status==='unresolved'&&(typeof v.reason!=='string'||!['undefined','domain_not_established','unsupported_set'].includes(v.reason)))return false
  if(v.kind==='critical_point'){
    if(v.classification==='endpoint'){
      if(typeof v.endpoint_included!=='boolean'||v.bounded_extremum==null||(v.bounded_extremum==='excluded')===v.endpoint_included)return false
    }else if(v.endpoint_included!=null||v.bounded_extremum==='excluded')return false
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

const actions=['interpret','verify','recheck','status','cancel','place'] as const
export function privateAssistancePath(roomId:string,action:AssistanceRequest['kind']):string {
  if(!actions.includes(action)||!/^[A-Za-z0-9_-]{1,128}$/.test(roomId)||/[^A-Za-z0-9_-]/.test(roomId))throw new Error('Invalid private assistance route.')
  return '/rooms/'+encodeURIComponent(roomId)+'/assistance/v1/'+action
}
/** Fresh per-workspace scope; caller must retain ONLY in volatile tab memory.
 * Normal auth is still required. Never copy to URL, web storage or logs.
 */
export function createPrivateTabScope():string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')
}
