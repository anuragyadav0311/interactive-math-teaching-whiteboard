import assert from 'node:assert/strict'
import test from 'node:test'
import {makeFunction,integrate,areaBetween,intersections,mixedIntersections,formatNumber,CALCULUS_LIMITS,riemannSum} from '../../frontend/src/graph/calculus.ts'
import {createGraphSpec,createCurve,validateGraphSpec} from '../../frontend/src/graph/spec.ts'
import {createConstruction,buildConstructionOverlay} from '../../frontend/src/graph/constructions.ts'
const F=(e,axis='x',restriction=null)=>{const r=makeFunction(e,{},restriction,axis);assert.equal(r.error,null);return r.fn}
const near=(n,ref,tol=1e-8)=>assert.ok(Number.isFinite(n)&&Math.abs(n-ref)<=tol,`${n} not within ${tol} of ${ref}`)
const within=r=>assert.ok(r.evaluations<=CALCULUS_LIMITS.evaluationBudget,`over budget: ${r.evaluations}`)
function verify(r,truth,ordinary=true) {within(r);if(!ordinary&&r.status==='unresolved'){assert.equal(r.signed,null);return};assert.equal(r.status,'ordinary');near(r.signed,truth)}
function overlay(kind,expr,second,axis,a,b) {
  const curves=[createCurve(0,expr,{independentVariable:axis})]
  if(second!==null)curves.push(createCurve(1,second,{independentVariable:axis}))
  const spec=createGraphSpec({curves})
  spec.definition.constructions=[{...createConstruction(kind,spec),from:a,to:b}]
  assert.deepEqual(validateGraphSpec(spec),[])
  return buildConstructionOverlay(spec)
}
for(const axis of ['x','y']){
 for(const k of [4,48])test(`${axis}: sin²(${k}πt) signed, geometric, between and overlays`,()=>{
   const e=`sin(${k}*pi*${axis})^2`,f=F(e,axis),zero=F('0',axis)
   const r=integrate(f,0,1), area=areaBetween(f,zero,0,1)
   for(const s of [r,area])verify(s,.5)
   if(r.status==='ordinary')near(r.geometric,.5)
   if(area.status==='ordinary')near(area.area,.5)
   for(const kind of ['integral','area-between']){
     const o=overlay(kind,e,kind==='integral'?null:'0',axis,0,1),read=o.readouts[0]
     if(read.tone==='ok'){assert.match(read.text,/≈ 0\.5(?:\D|$)/);assert.ok(o.polygons.length)}
     else{assert.ok(k===48);assert.equal(o.polygons.length,0);assert.equal(read.result.values.length,0)}
   }
 })
 test(`${axis}: shifted/noninteger harmonic, endpoint and tiny finite controls`,()=>{
   for(const [e,ans] of [[`1+cos(8*pi*${axis})`,1],[`cos(3.2*${axis}+0.37)`,(Math.sin(3.57)-Math.sin(.37))/3.2],[`sqrt(${axis})`,2/3],[`${axis}^2`,1/3]])verify(integrate(F(e,axis),0,1),ans)
   const tiny=integrate(F('0.0000000001',axis),0,1);near(tiny.signed,1e-10,1e-23);assert.notEqual(formatNumber(tiny.signed),'0')
   const o=overlay('integral','0.0000000001',null,axis,0,1);assert.match(o.readouts[0].text,/e-10/);assert.equal(formatNumber(-0),'0')
   verify(integrate(F(axis,axis),1,0),-.5);const s=integrate(F(axis,axis),-1,1);near(s.signed,0);near(s.geometric,1)
 })
 test(`${axis}: hidden peak and unsupported domains display no false number`,()=>{
   const e=`exp(-((${axis}-0.37129)/0.0004)^2)`.replace('-((','-1*((')
   const r=integrate(F(e,axis),0,1);verify(r,Math.sqrt(Math.PI)*.0004,false)
   for(const e of [`1/(${axis}-0.37129)`,`sqrt(${axis}-0.33)`,`floor(${axis}+0.37)`]){
     const r=integrate(F(e,axis),0,1);within(r)
     if(e.startsWith('floor')&&r.status==='ordinary'){near(r.signed,.37);continue}
     assert.notEqual(r.status,'ordinary');assert.equal(r.signed,null)
     const o=overlay('integral',e,null,axis,0,1);assert.equal(o.polygons.length,0);assert.deepEqual(o.readouts[0].result.values,[])
   }
   assert.equal(integrate(F(axis,axis,{min:0,max:0.4}),0,1).status,'undefined')
   const mid=riemannSum(F(`${axis}^2`,axis),0,1,2,'midpoint');assert.equal(mid.sum,.3125);near(mid.integral,1/3)
 })
 test(`${axis}: credible roots, restrictions, scale, no residual-only dots`,()=>{
   const x=axis,zero=F('0',axis)
   const both=(e,s)=>intersections(F(e,axis),F(s,axis),-1,1)
   for(const [e,s] of [[x,`${x}+0.00000001`],[`${x}^2+0.00000001`,'0'],[`1/(${x}-0.13)`,'0']])assert.deepEqual(both(e,s).points,[])
   for(const k of ['1','0.0000000001','10000000000']) {
     const r=both(`${k}*(${x}^2-0.00000000000016)`,'0');within(r);assert.equal(r.points.length,2);near(r.points[0].x,-4e-7,1e-10);near(r.points[1].x,4e-7,1e-10)
     const c=both(`${k}*(${x}-0.12345)^2`,'0');assert.equal(c.points.length,1);near(c.points[0].x,.12345,1e-8)
   }
   assert.deepEqual(both(`${x}^2-1`,'0').points.map(v=>v.x),[-1,1])
   const r=intersections(F(x,axis,{min:-1,max:.6}),F(x,axis,{min:-.4,max:1}),-1,1);assert.deepEqual(r.points,[]);assert.deepEqual(r.overlap,{min:-.4,max:.6})
   const o=overlay('intersections',x,x,axis,-1,1);assert.equal(o.dots.length,0);assert.match(o.readouts[0].text,/coincid|overlap/i)
   const p=mixedIntersections(F(x,axis),F(axis+'+0.00000001',axis),-1,1);assert.deepEqual(p.points,[])
   assert.equal(both(x,'0').completeness,'unproven')
 })
}
test('seeded analytic controls: shifted harmonics, affine crossings and narrow near misses',()=>{
 let state=0x41593836;const u=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/2**32)
 for(let i=0;i<30;i++){const w=1+u()*19, p=u()*3,c=u()*1.6-.8,k=.00001+u()*1000
   verify(integrate(F(`cos(${w}*x+${p})`),0,1),(Math.sin(w+p)-Math.sin(p))/w)
   const r=intersections(F(`${k}*(x-(${c}))`),F('0'),-1,1);assert.equal(r.points.length,1);near(r.points[0].x,c,1e-9)
   assert.equal(intersections(F(`${k}*((x-(${c}))^2+0.00000001)`),F('0'),-1,1).points.length,0)
 }
})
test('close-root uncertainty, signed/absolute, mixed restrictions and hard cap controls',()=>{
 for(const sign of [-1,1]){
   for(const k of [1e-8,1e8]){
     const r=intersections(F(`${sign*k}*((x-0.12345)^2-0.00000000000016)`),F('0'),-1,1)
     assert.equal(r.points.length,2);near(r.points[0].x,.12345-4e-7,1e-10);near(r.points[1].x,.12345+4e-7,1e-10)
   }
 }
 const a=integrate(F('sin(4*pi*x)'),0,1);within(a);near(a.signed,0);near(a.geometric,2/Math.PI);assert.equal(a.cancelled,true)
 const b=areaBetween(F('x'),F('0'),1,-1);near(b.signed,0);near(b.area,1)
 const hi=areaBetween(F('sin(9999*pi*x)^2'),F('0'),0,1);assert.equal(hi.status,'unresolved');assert.equal(hi.area,null);within(hi)
 const o=overlay('area-between','sin(9999*pi*x)^2','0','x',0,1);assert.equal(o.polygons.length,0);assert.deepEqual(o.readouts[0].result.values,[])
 assert.equal(areaBetween(F('x','x',{min:-1,max:-.5}),F('0','x',{min:.5,max:1}),-1,1).status,'undefined')
 const mx=mixedIntersections(F('x^2'),F('y','y',{min:.5,max:1.5}),-2,2);assert.equal(mx.points.length,1);near(mx.points[0].x,1)
 assert.deepEqual(mixedIntersections(F('x'),F('y','y'),-1,1).overlap,{min:-1,max:1})
 assert.deepEqual(mixedIntersections(F('x','x',{min:-1,max:0}),F('y','y',{min:0,max:1}),-1,1).points,[{x:0,y:0}])
 const hole=intersections(F('1/x'),F('1/x'),-1,1);assert.ok(hole.unresolved&&!hole.overlap);assert.deepEqual(hole.points,[])
 const boundary=intersections(F('x','x',{min:-1,max:0}),F('x^2','x',{min:0,max:1}),-1,1);assert.deepEqual(boundary.points,[{x:0,y:0}])
 assert.equal(areaBetween(F('x'),F('x'),NaN,1).status,'undefined')
 const unequalBindings=areaBetween(makeFunction('a*x',{a:2}).fn,makeFunction('a*x',{a:1}).fn,0,1);near(unequalBindings.area,.5)
 assert.equal(formatNumber(-1e-10),'-1.000000e-10')
})
