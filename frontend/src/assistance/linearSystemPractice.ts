/** Private exact structured linear system wire, decoder and publication projection.
 * All coefficients are bounded rational strings, never executable expressions.
 * Independently verify server witnesses using bounded BigInt arithmetic.
 */
export type SystemInput={coefficients:string[][];constants:string[]}
export type SystemProof={
  schema_version:1;kind:'linear_system_checked';engine_version:'inkplot-rational-system-v1';
  system:SystemInput;classification:'unique'|'inconsistent'|'underdetermined';rank_coefficient:number;rank_augmented:number;
  rref:string[][];transform:string[][];particular:string[]|null;basis:string[][];contradiction:string[]|null
}
type Q=readonly [bigint,bigint]
const zero:Q=[0n,1n],one:Q=[1n,1n]
const abs=(n:bigint)=>n<0n?-n:n
const gcd=(a:bigint,b:bigint):bigint=>{a=abs(a);b=abs(b);while(b){const r=a%b;a=b;b=r}return a}
const reduce=(a:bigint,b:bigint):Q=>{if(!b)throw Error('Invalid exact fraction.');if(b<0n){a=-a;b=-b}const d=gcd(a,b);return [a/d,b/d]}
const add=(a:Q,b:Q)=>reduce(a[0]*b[1]+b[0]*a[1],a[1]*b[1])
const neg=(a:Q):Q=>[-a[0],a[1]]
const multiply=(a:Q,b:Q)=>reduce(a[0]*b[0],a[1]*b[1])
const stringify=(q:Q)=>q[1]===1n?String(q[0]):q[0]+'/'+q[1]
const eq=(a:Q,b:Q)=>a[0]===b[0]&&a[1]===b[1]
const sameVec=(a:readonly Q[],b:readonly Q[])=>a.length===b.length&&a.every((v,i)=>eq(v,b[i]))
const sameMat=(a:readonly (readonly Q[])[],b:readonly (readonly Q[])[])=>a.length===b.length&&a.every((v,i)=>sameVec(v,b[i]))
const dot=(a:readonly Q[],b:readonly Q[])=>a.reduce((sum,v,i)=>add(sum,multiply(v,b[i])),zero)
const cols=(a:readonly (readonly Q[])[])=>a[0].map((_,j)=>a.map(row=>row[j]))
const product=(a:readonly (readonly Q[])[],b:readonly (readonly Q[])[])=>a.map(row=>cols(b).map(col=>dot(row,col)))
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:Record<string,unknown>,keys:readonly string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const fail=():never=>{throw Error('Invalid private linear system proof.')}
function q(v:unknown,proof=false):Q{
  const pattern=proof?/^(?:0|-?[1-9][0-9]{0,77})(?:\/[1-9][0-9]{0,77})?$/:/^(?:0|-?[1-9][0-9]{0,3})(?:\/[1-9][0-9]{0,2})?$/
  if(typeof v!=='string'||v.length>160||pattern.exec(v)?.[0]!==v)return fail()
  const [a,b='1']=v.split('/'),num=BigInt(a),den=BigInt(b),result=reduce(num,den)
  if(proof?(stringify(result)!==v||abs(num).toString(2).length>256||den.toString(2).length>256):(abs(num)>4096n||den>256n))return fail()
  return result
}
function qvec(v:unknown,n:number,proof=false):Q[]{
  if(!Array.isArray(v)||v.length!==n)return fail()
  return v.map(x=>q(x,proof))
}
function qmatrix(v:unknown,rows:number,columns:number,proof=false):Q[][]{
  if(!Array.isArray(v)||v.length!==rows)return fail()
  return v.map(row=>qvec(row,columns,proof))
}
function parseSystem(value:unknown,canonical:boolean){
  if(!obj(value)||!exact(value,['coefficients','constants'])||!Array.isArray(value.constants)||![2,3].includes(value.constants.length))return fail()
  const n=value.constants.length,a=qmatrix(value.coefficients,n,n),b=qvec(value.constants,n)
  const normalized={coefficients:a.map(row=>row.map(stringify)),constants:b.map(stringify)}
  if(canonical&&(!Array.isArray(value.coefficients)||!value.coefficients.every((row,i)=>Array.isArray(row)&&row.every((v,j)=>v===normalized.coefficients[i][j]))||!value.constants.every((v,i)=>v===normalized.constants[i])))return fail()
  return {n,a,b,normalized}
}
/** User edits accept small unreduced fractions; canonicalize before submission. */
export function normalizeSystemInput(value:unknown):SystemInput|null{try{return parseSystem(value,false).normalized}catch{return null}}
export function decodeSystemInput(value:unknown):SystemInput{return parseSystem(value,true).normalized}
const combinations=(n:number,k:number):number[][]=>{
  const out:number[][]=[]
  const walk=(start:number,row:number[])=>{if(row.length===k){out.push(row);return}for(let i=start;i<n;i++)walk(i+1,[...row,i])}
  walk(0,[]);return out
}
function det(a:readonly (readonly Q[])[]):Q{
  // Bounded direct cofactor expansion, separate from Gaussian reduction.
  if(a.length===1)return a[0][0]
  return a[0].reduce((sum,v,j)=>{const minor=a.slice(1).map(row=>row.filter((_,i)=>i!==j)),term=multiply(v,det(minor));return add(sum,j%2?neg(term):term)},zero)
}
function rank(a:readonly (readonly Q[])[]):number{
  for(let k=Math.min(a.length,a[0].length);k>=1;k--)for(const rs of combinations(a.length,k))for(const cs of combinations(a[0].length,k)){
    if(det(rs.map(i=>cs.map(j=>a[i][j])))[0]!==0n)return k
  }
  return 0
}
function pivots(a:readonly (readonly Q[])[]):number[]{
  const out:number[]=[];let sawZero=false
  a.forEach((row,i)=>{
    const p=row.findIndex(v=>v[0]!==0n)
    if(p<0){sawZero=true;return}
    if(sawZero||(out.length&&p<=out[out.length-1])||!eq(row[p],one)||a.some((other,j)=>i!==j&&other[p][0]!==0n))return fail()
    out.push(p)
  });return out
}
export function decodeSystemProof(raw:unknown,expected:SystemInput):SystemProof{
  if(!obj(raw)||!exact(raw,['schema_version','kind','engine_version','system','classification','rank_coefficient','rank_augmented','rref','transform','particular','basis','contradiction'])||raw.schema_version!==1||raw.kind!=='linear_system_checked'||raw.engine_version!=='inkplot-rational-system-v1')return fail()
  const {n,a,b}=parseSystem(expected,true),actual=parseSystem(raw.system,true)
  if(!sameMat(a,actual.a)||!sameVec(b,actual.b))return fail()
  const augmented=a.map((row,i)=>[...row,b[i]]),ra=rank(a),rb=rank(augmented)
  if(raw.rank_coefficient!==ra||raw.rank_augmented!==rb)return fail()
  const rref=qmatrix(raw.rref,n,n+1,true),transform=qmatrix(raw.transform,n,n,true),ps=pivots(rref)
  if(!det(transform)[0]||!sameMat(product(transform,augmented),rref)||ps.length!==rb||ps.filter(p=>p<n).length!==ra)return fail()
  const classification=rb>ra?'inconsistent':ra===n?'unique':'underdetermined'
  if(raw.classification!==classification)return fail()
  if(classification==='inconsistent'){
    if(raw.particular!==null||!Array.isArray(raw.basis)||raw.basis.length)return fail()
    const w=qvec(raw.contradiction,n,true)
    if(cols(a).some(col=>dot(w,col)[0]!==0n)||dot(w,b)[0]===0n||!sameVec(w,transform[ps.indexOf(n)]))return fail()
  }else{
    if(raw.contradiction!==null)return fail()
    const part=qvec(raw.particular,n,true),basis=qmatrix(raw.basis,n-ra,n,true)
    if(!sameVec(a.map(row=>dot(row,part)),b)||basis.some(v=>a.some(row=>dot(row,v)[0]!==0n))||rank(Array.from({length:n},(_,i)=>basis.map(v=>v[i])))!==n-ra)return fail()
    const free=Array.from({length:n},(_,j)=>j).filter(j=>!ps.includes(j))
    const canonical=Array.from({length:n},(_,j)=>ps.includes(j)?rref[ps.indexOf(j)][n]:zero)
    if(!sameVec(part,canonical))return fail()
    for(let i=0;i<free.length;i++){
      const f=free[i],v=Array.from({length:n},(_,j)=>j===f?one:ps.includes(j)?neg(rref[ps.indexOf(j)][f]):zero)
      if(!sameVec(v,basis[i]))return fail()
    }
  }
  return raw as unknown as SystemProof
}

const variableOrder=['x','y','z']
export function systemQuestionLines(system:SystemInput):string[]{
  const {n,normalized}=parseSystem(system,true)
  return ['Classify and solve this real linear system. If inconsistent, state no solution; otherwise give the complete solution.',
    'Variable order: '+variableOrder.slice(0,n).join(', '),
    ...normalized.coefficients.map((row,i)=>'['+row.join(', ')+' | '+normalized.constants[i]+']')]
}
export function systemProofLines(proof:SystemProof,includeSteps:boolean,expected:SystemInput=proof.system):string[]{
  const checked=decodeSystemProof(proof,expected),{n,b}=parseSystem(checked.system,true)
  const vector=(v:string[])=>'('+v.join(', ')+')'
  const vars=vector(variableOrder.slice(0,n))
  const lines=['Rank(A) = '+checked.rank_coefficient+'; rank([A|b]) = '+checked.rank_augmented]
  if(checked.classification==='unique')lines.push('Unique solution: '+vars+' = '+vector(checked.particular!))
  else if(checked.classification==='inconsistent')lines.push('No solution (inconsistent).')
  else {
    lines.push('Infinitely many solutions (underdetermined).',vars+' = '+vector(checked.particular!)+checked.basis.map((v,i)=>' + t'+(i+1)+' '+vector(v)).join(''), 'All t parameters are arbitrary real numbers.')
  }
  if(includeSteps){
    lines.push('Checked reduced row-echelon form [A|b]:',...checked.rref.map(row=>'['+row.slice(0,-1).join(', ')+' | '+row.at(-1)+']'))
    lines.push('Independent exact rank and invertible row-transform checks agree.')
    if(checked.classification==='inconsistent'){
      const w=checked.contradiction!;lines.push('Contradiction witness w = '+vector(w),'w^T A = 0; w^T b = '+stringify(dot(w.map(v=>q(v,true)),b))+' (nonzero).')
    }else if(checked.classification==='unique')lines.push('Exact substitution agrees with the independent determinant solution.')
    else lines.push('Particular substitution, homogeneous basis substitution and independent basis rank agree.')
  }
  return lines
}
