import {performance} from 'node:perf_hooks'
import {sampleGraph} from '../../frontend/src/graph/sampler.ts'
import {buildScene} from '../../frontend/src/graph/scene.ts'
import {createCurve,createGraphSpec,validateGraphSpec} from '../../frontend/src/graph/spec.ts'
import {buildConstructionOverlay,createConstruction} from '../../frontend/src/graph/constructions.ts'
import {areaBetween,integrate,makeFunction,CALCULUS_LIMITS} from '../../frontend/src/graph/calculus.ts'
import assert from 'node:assert/strict'
const cases=[['single ordinary','sin(4*pi*x)^2',1],['single high-frequency','sin(9999*pi*x)^2',1],['max 12 high-frequency','sin(9999*pi*x)^2',12],['max 12 mixed queries','sin(48*pi*x)^2',12]]
for(const [name,expr,count] of cases){
 const s=createGraphSpec({curves:[createCurve(0,expr),createCurve(1,'0')]})
 s.definition.constructions=Array.from({length:count},(_,i)=>({...createConstruction(i%2?'area-between':'integral',s),id:'con_bench_'+i,from:0,to:1-i*.001}))
 assert.deepEqual(validateGraphSpec(s),[]);const times=[]
 for(let i=0;i<7;i++){const t=performance.now();const o=buildConstructionOverlay(s);assert.equal(o.readouts.length,count);times.push(performance.now()-t)}
 const f=makeFunction(expr).fn,z=makeFunction('0').fn
 const total=s.definition.constructions.reduce((v,c)=>v+(c.kind==='area-between'?areaBetween(f,z,c.from,c.to):integrate(f,c.from,c.to)).evaluations,0)
 assert.ok(total<=count*CALCULUS_LIMITS.evaluationBudget)
 const values=times.slice(1).sort((a,b)=>a-b);console.log(JSON.stringify({case:name,constructionCount:count,coldMs:+times[0].toFixed(2),warmMedianMs:+((values[2]+values[3])/2).toFixed(2),warmWorstMs:+values.at(-1).toFixed(2),numericalWork:total,cap:count*CALCULUS_LIMITS.evaluationBudget}))
}

// An unmounted overlay benchmark excludes curve sampling and scene geometry.
// Exercise those as well on a populated 540 × 350 card with changed view bounds.
for(const [label,expr] of [['resolved','sin(48*pi*x)^2'],['refused','sin(9999*pi*x)^2']]){
 const spec=createGraphSpec({curves:[createCurve(0,expr),createCurve(1,'0')]})
 spec.definition.constructions=Array.from({length:12},(_,i)=>({...createConstruction(i%2?'area-between':'integral',spec),id:'con_scene_'+i,from:0,to:1-i*.001}))
 const times=[];let finalRegions=0,finalReadouts=0
 for(let i=0;i<7;i++){
  spec.view={...spec.view,xMin:-.1+i*.001,xMax:1.1+i*.001,yMin:-.1,yMax:1.1}
  assert.deepEqual(validateGraphSpec(spec),[])
  const t=performance.now(), sampled=sampleGraph(spec,540,350), overlay=buildConstructionOverlay(spec)
  const scene=buildScene(spec,sampled,{width:540,height:350},undefined,overlay)
  times.push(performance.now()-t);finalRegions=scene.regions.length;finalReadouts=overlay.readouts.length
 }
 assert.equal(finalReadouts,12)
 const v=times.slice(1).sort((a,b)=>a-b)
 console.log(JSON.stringify({case:'full sampling + overlays + scene: 12 '+label,coldMs:+times[0].toFixed(2),warmMedianMs:+((v[2]+v[3])/2).toFixed(2),warmWorstMs:+v.at(-1).toFixed(2),finalRegions,finalReadouts}))
}
