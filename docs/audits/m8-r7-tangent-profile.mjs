import {performance} from 'node:perf_hooks'
import assert from 'node:assert/strict'
import {createCurve,createGraphSpec,validateGraphSpec} from '../../frontend/src/graph/spec.ts'
import {createConstruction,buildConstructionOverlay} from '../../frontend/src/graph/constructions.ts'
import {tangentPlane} from '../../frontend/src/graph3d/calculus3d.ts'
import {EvaluationBudget} from '../../frontend/src/graph3d/evaluate.ts'
for(const [kind,e] of [['tangent','0.00001*abs(x)'],['derivative','sin(100*x+1)'],['derivative','abs(x)']]){
 const s=createGraphSpec({curves:[createCurve(0,e)]})
 s.definition.constructions=Array.from({length:12},(_,i)=>({...createConstruction(kind,s),id:'con_prof_'+i,...(kind==='tangent'?{at:0}:{})}))
 assert.deepEqual(validateGraphSpec(s),[]);const ms=[]
 for(let i=0;i<6;i++){const t=performance.now(),o=buildConstructionOverlay(s);assert.equal(o.readouts.length,12);ms.push(performance.now()-t)}
 const v=ms.slice(1).sort((a,b)=>a-b);console.log(JSON.stringify({kind,expr:e,count:12,coldMs:+ms[0].toFixed(2),warmMedianMs:+v[2].toFixed(2),warmWorstMs:+v.at(-1).toFixed(2)}))
}
for(const [label,f] of [['translated cusp',(x,y)=>10+.1*Math.abs(.6*x+.8*y)],['oscillatory',(x,y)=>10000+Math.sin(4000*Math.PI*x)],['translated paraboloid',(x,y)=>1000+x*x+y*y]]){
 const b=new EvaluationBudget(),t=performance.now(),r=tangentPlane(f,0,0,b)
 console.log(JSON.stringify({field:label,status:r.status,fx:Number.isFinite(r.fx)?r.fx:null,fy:Number.isFinite(r.fy)?r.fy:null,calls:b.used,ms:+(performance.now()-t).toFixed(3)}))
}