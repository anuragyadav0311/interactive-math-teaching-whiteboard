import { describe,expect,it } from 'vitest'
import fixtures from '../../../backend/tests/fixtures/assistance-s4-plot-fixtures.json' with { type: 'json' }
import { decodeAssistanceResponse } from './contracts.ts'
import { privatePlotToSpec } from './plotPreview.ts'
import { sampleGraph } from '../graph/sampler.ts'
import { buildScene } from '../graph3d/buildScene.ts'
import { validateGraphSpec } from '../graph/spec.ts'
import { validateScene } from '../graph3d/spec.ts'
import {buildConstructionOverlay} from '../graph/constructions.ts'

function plan(name:string){
  const snap=decodeAssistanceResponse(fixtures.valid.find(c=>c.name===name)?.value)
  if(snap.outcome.status!=='plot_only')throw Error('Missing synthetic private plot')
  return snap.outcome.plot
}
describe('S4 actual native factory and strict private plot shape',()=>{
  for(const {name,value} of fixtures.valid)it('valid '+name,()=>{
    const snap=decodeAssistanceResponse(value)
    expect(snap.outcome.status).toBe('plot_only')
    if(snap.outcome.status!=='plot_only')throw Error()
    const native=privatePlotToSpec(snap.outcome.plot)
    expect(native.kind==='2d'?validateGraphSpec(native.spec):validateScene(native.spec)).toEqual([])
    expect(native.spec.meta).toBeUndefined()
    expect(JSON.stringify(native.spec)).not.toContain('synthetic_s4_req')
    expect(JSON.stringify(native.spec)).not.toContain('private overlay')
  })
  for(const {name,value} of fixtures.invalid)it('rejects '+name,()=>expect(()=>decodeAssistanceResponse(value)).toThrow())
  it('keeps actual ordinary sample runs disconnected at the exact removed point',()=>{
    const native=privatePlotToSpec(plan('hole'))
    if(native.kind!=='2d')throw Error()
    const result=sampleGraph(native.spec,480,320)
    expect(result.sampleCount).toBeLessThanOrEqual(8000)
    expect(native.spec.definition.curves[0].style.color).toBe(native.spec.definition.curves[1].style.color)
    expect(result.curves).toHaveLength(2)
    const runs=result.curves.map(c=>c.runs.flatMap(r=>r.points))
    expect(runs[0].length).toBeGreaterThan(2);expect(runs[1].length).toBeGreaterThan(2)
    expect(Math.max(...runs[0].map(p=>p.x))).toBeLessThan(1)
    expect(Math.min(...runs[1].map(p=>p.x))).toBeGreaterThan(1)
    expect(native.markers.some(m=>m.meaning==='hole'&&m.x===1&&m.y===2&&m.transfer==='private')).toBe(true)
    expect(JSON.stringify(native.spec)).not.toContain('"hole"')
    expect(native.spec.definition.curves.map(c=>c.label)).toEqual(['f(x) · x ∈ [-2, 1)','f(x) · x ∈ (1, 2]'])
  })
  it('transposes correctly in the ordinary renderer, not just the private label',()=>{
    const native=privatePlotToSpec(plan('transpose'))
    if(native.kind!=='2d')throw Error()
    expect(native.spec.definition.curves[0].independentVariable).toBe('y')
    const pts=sampleGraph(native.spec,480,320).curves[0].runs.flatMap(r=>r.points)
    expect(pts.length).toBeGreaterThan(20)
    expect(pts.every(p=>Math.abs(p.x-p.y*p.y)<1e-7)).toBe(true)
    expect(Math.min(...pts.map(p=>p.y))).toBeLessThan(-2)
    expect(Math.max(...pts.map(p=>p.y))).toBeGreaterThan(2)
  })
  it('both original sides and exact solution markers map to one native coordinate frame',()=>{
    const native=privatePlotToSpec(plan('two_sides'))
    if(native.kind!=='2d')throw Error()
    expect(native.spec.definition.curves.map(c=>c.expression)).toEqual(['x^2-5*x+6','0'])
    expect(native.markers.filter(m=>m.meaning==='intersection').map(m=>[m.x,m.y])).toEqual([[2,0],[3,0]])
    expect(native.spec.definition.curves[0].style.color).not.toBe(native.spec.definition.curves[1].style.color)
    expect(native.needsConfirmation).toBe(true)
    expect(native.spec.definition.constructions?.[0]?.kind).toBe('intersections')
    const dots=buildConstructionOverlay(native.spec).dots
    expect(dots).toHaveLength(2)
    expect(dots[0].x).toBeCloseTo(2,4);expect(dots[1].x).toBeCloseTo(3,4)
  })
  it('3D native surface and actual supported point stay inside the ordinary geometry budget',()=>{
    const native=privatePlotToSpec(plan('surface'))
    if(native.kind!=='3d')throw Error()
    const built=buildScene(native.spec.definition)
    expect(built.stats.errors).toEqual([])
    expect(built.heightAt(native.spec.definition.objects[0].id,2,-1)).toBeCloseTo(3,10)
    const point=native.spec.definition.objects.find(o=>o.kind==='point')
    expect(point).toMatchObject({x:'2',y:'-1',z:'3'})
    expect(native.spec.definition.objects.length).toBe(2)
  })
  it('wider private extremum lens keeps every checked range corner inside the native bounded viewport',()=>{
    const native=privatePlotToSpec(plan('surface'))
    if(native.kind!=='3d')throw Error()
    const {camera,range}=native.spec.definition
    expect(camera.fov).toBe(65)
    const unit=(v:number[])=>v.map(x=>x/Math.hypot(...v))
    const cross=(a:number[],b:number[])=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
    const back=unit(camera.position.map((v,i)=>v-camera.target[i]))
    const right=unit(cross(back.map(v=>-v),camera.up)),up=unit(cross(back,right))
    const dot=(a:number[],b:number[])=>a.reduce((acc,x,i)=>acc+x*b[i],0)
    const distance=Math.hypot(...camera.position.map((v,i)=>v-camera.target[i]))
    for(const aspect of [1,520/360,264/198])for(const x of [range.x.min,range.x.max])for(const y of [range.y.min,range.y.max])for(const z of [range.z.min,range.z.max]){
      const offset=[x,y,z].map((v,i)=>v-camera.target[i]),depth=distance-dot(offset,back)
      const half=depth*Math.tan(camera.fov*Math.PI/360)
      expect(depth).toBeGreaterThan(0)
      expect(Math.abs(dot(offset,right))/(half*aspect)).toBeLessThan(.94)
      expect(Math.abs(dot(offset,up))/half).toBeLessThan(.94)
    }
    expect(native.spec.definition.objects.find(o=>o.kind==='point')).toMatchObject({x:'2',y:'-1',z:'3'})
  })
  it('refuses mathematically mismatched spot values even when wire structure is valid',()=>{
    const p=structuredClone(plan('hole'))
    p.points![0].y+=.25
    expect(()=>privatePlotToSpec(p)).toThrow('not renderable')
  })
})
