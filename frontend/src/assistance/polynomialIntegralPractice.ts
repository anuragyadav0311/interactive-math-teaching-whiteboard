/** Structured finite real polynomial integrals. No arbitrary expression parser.
 * Verify the exact derivative and both endpoints in bounded BigInt arithmetic.
 */
export type IntegralInput={coefficients:string[];bounds:[string,string]|null}
export type IntegralProof={schema_version:1;kind:'polynomial_integral_checked';engine_version:'inkplot-rational-polynomial-integral-v1';
  integral:IntegralInput;primitive:string[];constant:'arbitrary_real'|null;endpoints:[string,string]|null;value:string|null}
type Q=readonly [bigint,bigint]
const zero:Q=[0n,1n]
const abs=(x:bigint)=>x<0n?-x:x
const gcd=(a:bigint,b:bigint)=>{a=abs(a);while(b){const t=a%b;a=b;b=t}return a}
const fail=():never=>{throw Error('Invalid private polynomial integral proof.')}
function reduce(a:bigint,b:bigint):Q{
  if(b<=0n)return fail()
  const d=gcd(a,b),n=a/d,m=b/d
  if(abs(n).toString(2).length>256||m.toString(2).length>256)return fail()
  return [n,m]
}
const string=(v:Q)=>v[1]===1n?String(v[0]):v[0]+'/'+v[1]
const add=(a:Q,b:Q)=>reduce(a[0]*b[1]+a[1]*b[0],a[1]*b[1])
const multiply=(a:Q,b:Q)=>reduce(a[0]*b[0],a[1]*b[1])
const minus=(a:Q,b:Q)=>add(a,[-b[0],b[1]])
const eq=(a:Q,b:Q)=>a[0]===b[0]&&a[1]===b[1]
const less=(a:Q,b:Q)=>a[0]*b[1]<b[0]*a[1]
const vectorEqual=(a:readonly Q[],b:readonly Q[])=>a.length===b.length&&a.every((v,i)=>eq(v,b[i]))
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(key=>Object.hasOwn(v,key))
function q(value:unknown,proof=false):Q{
  const pattern=proof?/^(?:0|-?[1-9][0-9]{0,77})(?:\/[1-9][0-9]{0,77})?$/:/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/
  if(typeof value!=='string'||value.length>160||pattern.exec(value)?.[0]!==value)return fail()
  const [n,d='1']=value.split('/'),a=BigInt(n),b=BigInt(d),result=reduce(a,b)
  if(proof?(string(result)!==value||abs(a).toString(2).length>256||b.toString(2).length>256):(abs(a)>4096n||b>256n))return fail()
  return result
}
function trim(coefficients:Q[]){while(coefficients.length>1&&coefficients.at(-1)![0]===0n)coefficients.pop();return coefficients}
function parseIntegral(raw:unknown,canonical:boolean){
  if(!obj(raw)||!exact(raw,['coefficients','bounds'])||!Array.isArray(raw.coefficients)||raw.coefficients.length<1||raw.coefficients.length>7)return fail()
  const coefficients=trim(raw.coefficients.map(c=>q(c)))
  let bounds:[Q,Q]|null=null
  if(raw.bounds!==null){
    if(!Array.isArray(raw.bounds)||raw.bounds.length!==2)return fail()
    bounds=[q(raw.bounds[0]),q(raw.bounds[1])]
    if(bounds.some(v=>abs(v[0])>16n*v[1]))return fail()
  }
  const normalized:IntegralInput={coefficients:coefficients.map(string),bounds:bounds?[string(bounds[0]),string(bounds[1])]:null}
  if(canonical&&(raw.coefficients.length!==normalized.coefficients.length||raw.coefficients.some((v,i)=>v!==normalized.coefficients[i])||bounds&&(!Array.isArray(raw.bounds)||raw.bounds.some((v,i)=>v!==normalized.bounds![i]))))return fail()
  return {coefficients,bounds,normalized}
}
export function normalizeIntegralInput(raw:unknown):IntegralInput|null{try{return parseIntegral(raw,false).normalized}catch{return null}}
export function decodeIntegralInput(raw:unknown):IntegralInput{return parseIntegral(raw,true).normalized}
export function integralTierSuitable(input:IntegralInput,tier:'Easy'|'Standard'|'Challenge'):boolean{
  const {coefficients:c,bounds:b}=parseIntegral(input,true),ints=c.every(v=>v[1]===1n),nonzero=c.filter(v=>v[0]!==0n).length
  if(tier==='Easy')return b===null&&ints&&nonzero===1
  if(c.length<3||nonzero<2)return false
  if(tier==='Standard')return ints&&b!==null&&less(b[0],b[1])&&b.every(v=>v[1]===1n)
  return !ints&&(b===null||b.some(v=>v[1]>1n))
}
const evaluate=(c:readonly Q[],x:Q)=>[...c].reverse().reduce((v,a)=>add(multiply(v,x),a),zero)
export function decodeIntegralProof(raw:unknown,expected:IntegralInput):IntegralProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','integral','primitive','constant','endpoints','value'])||raw.schema_version!==1||raw.kind!=='polynomial_integral_checked'||raw.engine_version!=='inkplot-rational-polynomial-integral-v1'||!Array.isArray(raw.primitive)||raw.primitive.length<1||raw.primitive.length>8)return fail()
  const {coefficients,bounds}=parseIntegral(expected,true),actual=parseIntegral(raw.integral,true)
  if(!vectorEqual(coefficients,actual.coefficients)||Boolean(bounds)!==Boolean(actual.bounds)||bounds&&!vectorEqual(bounds,actual.bounds!))return fail()
  const primitive=raw.primitive.map(v=>q(v,true))
  if(primitive[0][0]!==0n||primitive.length>1&&primitive.at(-1)![0]===0n)return fail()
  const derivative=primitive.length===1?[zero]:trim(primitive.slice(1).map((v,i)=>multiply(v,[BigInt(i+1),1n])))
  if(!vectorEqual(derivative,coefficients))return fail()
  if(bounds===null){if(raw.constant!=='arbitrary_real'||raw.value!==null||raw.endpoints!==null)return fail()}
  else{
    if(raw.constant!==null||!Array.isArray(raw.endpoints)||raw.endpoints.length!==2)return fail()
    const endpoints=raw.endpoints.map(v=>q(v,true)),evaluated=bounds.map(x=>evaluate(primitive,x))
    if(!vectorEqual(endpoints,evaluated)||!eq(q(raw.value,true),minus(evaluated[1],evaluated[0])))return fail()
  }
  return raw as unknown as IntegralProof
}
function polynomial(coefficients:readonly string[],proof=false):string{
  const parts:string[]=[]
  for(let power=coefficients.length-1;power>=0;power--){
    const n=q(coefficients[power],proof);if(!n[0])continue
    const magnitude:Q=[abs(n[0]),n[1]],coefficient=power&&eq(magnitude,[1n,1n])?'':string(magnitude)
    const term=coefficient+(power?(coefficient?' ':'')+'x'+(power>1?'^'+power:''):'')
    parts.push((n[0]<0n?(parts.length?' - ':'-'):(parts.length?' + ':''))+term)
  }
  return parts.join('')||'0'
}
export function integralQuestionLines(input:IntegralInput):string[]{
  const {normalized}=parseIntegral(input,true),formula=polynomial(normalized.coefficients)
  return normalized.bounds===null?['Find the indefinite integral. Include the arbitrary constant.','Integral ('+formula+') dx']:
    ['Evaluate the exact signed definite integral.','Integral from '+normalized.bounds[0]+' to '+normalized.bounds[1]+' of ('+formula+') dx']
}
export function integralProofLines(proof:IntegralProof,includeSteps:boolean,expected:IntegralInput=proof.integral):string[]{
  const checked=decodeIntegralProof(proof,expected),primitive=polynomial(checked.primitive,true)
  if(checked.integral.bounds===null){
    const lines=['Antiderivative: '+primitive+' + C','C is an arbitrary real constant.']
    if(includeSteps)lines.push("Differentiate the primitive: P'(x) = "+polynomial(checked.integral.coefficients)+'. Exact coefficient identities agree on all real x.')
    return lines
  }
  const [a,b]=checked.integral.bounds,[atA,atB]=checked.endpoints!
  const lines=['Exact signed integral = '+checked.value]
  if(includeSteps)lines.push('P(x) = '+primitive,"P'(x) = "+polynomial(checked.integral.coefficients)+' (exact coefficient identity).','P('+a+') = '+atA+'; P('+b+') = '+atB,'P(b) - P(a) = '+checked.value+'. Exact endpoint substitution and independent integration agree.',
    'Real polynomial continuous throughout the finite interval. Endpoint order is preserved.')
  return lines
}
