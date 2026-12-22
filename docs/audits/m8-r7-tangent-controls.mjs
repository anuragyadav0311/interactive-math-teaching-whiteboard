import assert from 'node:assert/strict'
import test from 'node:test'
import {makeFunction, derivativeAt, derivativeFunction} from '../../frontend/src/graph/calculus.ts'
import {createCurve,createGraphSpec,validateGraphSpec} from '../../frontend/src/graph/spec.ts'
import {buildConstructionOverlay,createConstruction} from '../../frontend/src/graph/constructions.ts'
import {tangentPlane} from '../../frontend/src/graph3d/calculus3d.ts'
import {MAX_TANGENT_SAMPLES} from '../../frontend/src/graph/directionalSlope.ts'
import {EvaluationBudget} from '../../frontend/src/graph3d/evaluate.ts'
import {createDefaultScene3D,validateScene} from '../../frontend/src/graph3d/spec.ts'
import {buildScene} from '../../frontend/src/graph3d/buildScene.ts'
const F=(e,t='x',r=null)=>{const z=makeFunction(e,{},r,t);assert.equal(z.error,null);return z.fn}
const close=(v,r,tol=1e-7)=>assert.ok(Number.isFinite(v)&&Math.abs(v-r)<=tol,`${v} differs from ${r} by more than ${tol}`)
const plane=(fn,x=0,y=0,b=new EvaluationBudget())=>tangentPlane(fn,x,y,b)
for(const t of ['x','y']){
 test(t+': scaled smooth controls and conditioned symbolic tangent',()=>{
  for(const [e,slope,point] of [[t+'^2',0,0],['100*'+t+'^2',0,0],['1000*'+t+'^2',0,0],[`sin(100*${t}+1)`,100*Math.cos(1),0],[`10+100*(${t}-0.37)^2`,0,.37],[`10000000*${t}^2`,4e7,2]]){
   const r=derivativeAt(F(e,t),point);assert.equal(r.status,'exact',e+': '+r.note);close(r.slope,slope)
  }
 })
 test(t+': symbolic and numerical derivative respect holes, corners and endpoints',()=>{
  for(const e of [`abs(${t})`,`0.00001*abs(${t})`,`sqrt(${t}^2)`,`10+0.00001*abs(${t})`,`abs(23*${t})`,`sqrt(${t})`,`1/${t}`,`floor(${t})`]){
   const fn=F(e,t),r=derivativeAt(fn,0);assert.equal(r.slope,null,e+': '+JSON.stringify(r));assert.ok(!Number.isFinite(derivativeFunction(fn).value(0)),e+' derivative curve should have a gap')
  }
  const d=F(`ln(${t})`,t);for(const x of [-1,0])assert.ok(!Number.isFinite(derivativeFunction(d).value(x)));close(derivativeFunction(d).value(2),.5)
  const restricted=F(t+'^2',t,{min:0,max:1});assert.equal(derivativeAt(restricted,0).slope,null);assert.ok(!Number.isFinite(derivativeFunction(restricted).value(1)));close(derivativeAt(restricted,.5).slope,1)
 })
 test(t+': validated tangent overlay retains only the correct marker/line/readout',()=>{
  for(const [e,ok] of [[`100*${t}^2`,true],[`0.00001*abs(${t})`,false],[`1/${t}`,false]]){
   const spec=createGraphSpec({curves:[createCurve(0,e,{independentVariable:t})]});spec.definition.constructions=[{...createConstruction('tangent',spec),at:0}]
   assert.deepEqual(validateGraphSpec(spec),[]);const o=buildConstructionOverlay(spec),r=o.readouts[0]
   assert.equal(o.segments.length,ok?1:0);assert.equal(o.dots.length,e.startsWith('1/')?0:1)
   assert.equal(r.tone==='ok',ok);if(ok){assert.equal(r.result.values[0].value,'0');assert.match(r.text,t==='x'?/dy\/dx/:/dx\/dy/)}else assert.ok(!r.result?.values?.length)
  }
 })
}
test('3D: vertical translation, small scaling and rotation cannot hide cusps',()=>{
 for(const a of [1,.1,1e-5,80])for(const z of [0,10,1000]){
  for(const f of [(x,y)=>z+a*Math.abs(x),(x,y)=>z+a*Math.abs(.6*x+.8*y),(x,y)=>z+a*Math.sqrt(x*x+y*y)]){
    const p=plane(f);assert.notEqual(p.status,'ok',JSON.stringify({a,z,p}))
  }
 }
})
test('3D: smooth translated, non-axis and high-frequency planes resolve',()=>{
 for(const [f,x,y,dx,dy] of [[(x,y)=>1000+x*x+y*y,0,0,0,0],[(x,y)=>1e4+(x-.1)**2+3*(y+.2)**2,.5,.3,.8,3],[(x,y)=>1e4+2*x-3*y,1000,-600,2,-3],[(x,y)=>10000+Math.sin(4000*Math.PI*x),0,0,4000*Math.PI,0]]){
   const b=new EvaluationBudget();const r=plane(f,x,y,b);assert.equal(r.status,'ok',JSON.stringify(r));close(r.fx,dx,1e-6*Math.max(1,Math.abs(dx)));close(r.fy,dy,1e-6*Math.max(1,Math.abs(dy)));assert.ok(b.used<=MAX_TANGENT_SAMPLES)
 }
})
test('3D: missing domain, exhaustion and representational uncertainty never become a plane',()=>{
 assert.notEqual(plane((x,y)=>Math.sqrt(x)+y).status,'ok');assert.equal(plane(()=>NaN).status,'undefined')
 let calls=0;const budget=new EvaluationBudget(5),r=plane((x,y)=>{calls++;return x+y},0,0,budget)
 assert.equal(r.status,'unresolved');assert.ok(calls<=5);assert.ok(budget.used<=5)
 assert.notEqual(plane((x,y)=>1e25+Math.abs(x)).status,'ok','too little representable detail')
})
test('3D: real validated geometry replaces finite plane with no stale mesh/marker',()=>{
 const spec=createDefaultScene3D(),source=spec.definition.objects[0];source.resolution=12
 spec.definition.constructions=[{id:'con_probe',kind:'tangent-plane',surfaceId:source.id,at:{x:0,y:0},visible:true}]
 const run=(expr)=>{source.expression=expr;assert.deepEqual(validateScene(spec),[]);return buildScene(spec.definition)}
 for(const [e,ok] of [['1000+x^2+y^2',true],['10+abs(x)',false],['10000+sin(4000*pi*x)',true],['abs(0.6*x+0.8*y)',false]]){
   const b=run(e),r=b.constructionReadouts[0],ids=b.scene.objects.map(o=>o.id)
   assert.equal(r.tone==='ok',ok,e+': '+r.text);assert.equal(ids.includes('con:con_probe:plane'),ok);assert.equal(ids.includes('con:con_probe:point'),ok)
   if(ok)assert.ok(r.result?.values?.length);else assert.ok(!r.result?.values?.length)
 }
 source.domain={x:{min:0,max:2},y:{min:-1,max:1}};const edge=run('x+y');assert.notEqual(edge.constructionReadouts[0].tone,'ok');assert.ok(!edge.scene.objects.some(o=>o.id==='con:con_probe:plane'))
})

test('locally constant branches stay flat only with evidence; steep smooth trends cannot hide a genuine small corner',()=>{
 close(derivativeAt(F('floor(x)'),.25).slope,0)
 assert.equal(derivativeAt(F('1000000*x+0.00001*abs(x)'),0).slope,null)
 for(const e of ['asin(x)','sqrt(1-x)'])assert.equal(derivativeAt(F(e),1).slope,null)
 const s=createDefaultScene3D(),o=s.definition.objects[0];o.resolution=8
 s.definition.constructions=[{id:'con_probe',kind:'tangent-plane',surfaceId:o.id,visible:true,at:{x:.25,y:.25}}]
 for(const e of ['7','floor(x)+ceil(y)']){o.expression=e;const b=buildScene(s.definition);assert.equal(b.constructionReadouts[0].tone,'ok');assert.ok(b.scene.objects.some(o=>o.id==='con:con_probe:plane'))}
 o.expression='1000000*1000000*x';const b=buildScene(s.definition);assert.ok(!b.scene.objects.some(o=>o.id==='con:con_probe:plane'));assert.notEqual(b.constructionReadouts[0].tone,'ok')
})

test('shared derivative samples remain independent across curves, parameter edits and tool visibility',()=>{
 const s=createGraphSpec({curves:[createCurve(0,'a*x^2'),createCurve(1,'x')],parameters:[{name:'a',value:1,min:0,max:3,step:.25}]})
 const d=(id,curveId)=>({...createConstruction('derivative',s),id,curveId})
 s.definition.constructions=[d('con_first',s.definition.curves[0].id),d('con_second',s.definition.curves[0].id),d('con_other',s.definition.curves[1].id)]
 assert.deepEqual(validateGraphSpec(s),[]);const before=buildConstructionOverlay(s)
 const pts=(o,id)=>o.polygons.find(p=>p.id.startsWith(id+'-curve')).points
 assert.deepEqual(pts(before,'con_first'),pts(before,'con_second'));assert.notDeepEqual(pts(before,'con_first'),pts(before,'con_other'))
 s.definition.parameters[0].value=2;s.definition.constructions[0].visible=false;const after=buildConstructionOverlay(s)
 assert.ok(!after.polygons.some(p=>p.id.startsWith('con_first-curve')));assert.notDeepEqual(pts(before,'con_second'),pts(after,'con_second'))
})

test('two tangent captions on a single pixel remain legible without moving the common touch point',async()=>{
 const {sampleGraph}=await import('../../frontend/src/graph/sampler.ts'), {buildScene:scene2}=await import('../../frontend/src/graph/scene.ts')
 const s=createGraphSpec({curves:[createCurve(0,'0.00001*abs(x)'),createCurve(1,'1000*x^2')]})
 s.definition.constructions=s.definition.curves.map((c,i)=>({...createConstruction('tangent',s),curveId:c.id,id:'con_'+i,at:0}))
 const a=scene2(s,sampleGraph(s,550),{width:550,height:350})
 assert.equal(a.dots.length,2);assert.equal(a.dots[0].cx,a.dots[1].cx);assert.equal(a.dots[0].cy,a.dots[1].cy)
 assert.equal(a.labels.length,2);assert.ok(Math.abs(a.labels[0].y-a.labels[1].y)>=12,'overprinted captions')
 assert.ok(a.labels.every(l=>l.y>=a.plot.y+l.size&&l.y<=a.plot.y+a.plot.height))
})
