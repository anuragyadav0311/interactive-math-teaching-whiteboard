/** S4 private native editable proposal conversion. Not imported by the
 * classroom, shared graph store or autosave. The server already validated
 * the definition with its ordinary validator. Build with the same existing
 * client factories, then revalidate independently before rendering/export.
 */
import type { Plot2D, Plot3D, PreviewMarker } from './contracts.ts'
import { createCurve, createGraphSpec, validateGraphSpec, toWireSpec } from '../graph/spec.ts'
import { createDefaultScene3D, validateScene, normalizeSceneTitle, type Scene3DSpec, type SceneObject } from '../graph3d/spec.ts'
import { fitToRange } from '../graph3d/camera.ts'
import { parseExpression, evaluateIn } from '../graph/expr.ts'
import { createConstruction, buildConstructionOverlay } from '../graph/constructions.ts'
import type { GraphSpec } from '../types/graph.ts'

type PlotProposal=Plot2D|Plot3D

export type NativePrivatePreview =
  | {kind:'2d';spec:GraphSpec;markers:PreviewMarker[];summary:string;notice:string;needsConfirmation:boolean}
  | {kind:'3d';spec:Scene3DSpec;markers:PreviewMarker[];summary:string;notice:string;needsConfirmation:boolean}

const fail=():never=>{throw new Error('Private graph proposal is not renderable.')}
const close=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=Math.max(1e-9,1e-9*Math.abs(a),1e-9*Math.abs(b))
const clone=<T>(value:T):T=>JSON.parse(JSON.stringify(value)) as T
function details(p:PlotProposal) {
  if(p.view_x==null||p.view_y==null||p.markers==null||p.points==null||p.summary==null||
     p.transfer_notice==null||p.confirmation_required==null) return fail()
  return {vx:clone(p.view_x),vy:clone(p.view_y),markers:clone(p.markers),points:clone(p.points),
    summary:p.summary,notice:p.transfer_notice,needsConfirmation:p.confirmation_required}
}
function planar(p:Plot2D):NativePrivatePreview {
  const d=details(p)
  if(!p.curves?.length||p.curves.length>6||p.expressions.length>2)return fail()
  const variable=p.orientation==='y=f(x)'?'x':'y'
  const curves=p.curves.map(c=>{
    if(c.series>=p.expressions.length||c.expression!==p.expressions[c.series]||
       c.restriction.min<p.domain.min||c.restriction.max>p.domain.max)return fail()
    return createCurve(c.series,c.expression,{label:c.label,independentVariable:variable,restriction:clone(c.restriction)})
  })
  // The plot scale comes from the verified fit, not a model-authored SVG.
  const spec=toWireSpec(createGraphSpec({curves,domain:clone(p.domain),view:{
    xMin:d.vx.min,xMax:d.vx.max,yMin:d.vy.min,yMax:d.vy.max,lockAspect:false,rangeMode:'fixed',
  }}))
  if(validateGraphSpec(spec).length)return fail()
  const other=variable==='x'?'y':'x'
  const native=spec.definition.curves.map((c,i)=>({series:p.curves![i].series,restriction:p.curves![i].restriction,ast:parseExpression(c.expression,[],{variables:[variable],authoring:true}).ast}))
  if(native.some(c=>!d.points.some(pt=>pt.series===c.series&&pt[variable]>c.restriction.min&&pt[variable]<c.restriction.max)))return fail()
  const available=(u:number,series?:number)=>native.filter(c=>(series==null||series===c.series)&&u>=c.restriction.min&&u<=c.restriction.max)
  const inside=(pt:{x:number;y:number})=>pt.x>=d.vx.min&&pt.x<=d.vx.max&&pt.y>=d.vy.min&&pt.y<=d.vy.max
  for(const sample of d.points){
    if(sample.z!=null||sample.series>=p.expressions.length||!inside(sample))return fail()
    const curves=available(sample[variable],sample.series)
    if(!curves.length||curves.some(c=>!close(evaluateIn(c.ast,{[variable]:sample[variable]}),sample[other])))return fail()
  }
  for(const m of d.markers){
    if(m.z!=null||m.transfer!=='private'||!inside(m)||m[variable]<p.domain.min||m[variable]>p.domain.max)return fail()
    const curves=available(m[variable])
    if(m.meaning==='hole'){
      if(new Set(curves.map(c=>c.series)).size===p.expressions.length)return fail()
      continue
    }
    const matches=new Set(curves.filter(c=>close(evaluateIn(c.ast,{[variable]:m[variable]}),m[other])).map(c=>c.series))
    if(m.meaning==='root'&&m[other]!==0)return fail()
    if(m.meaning==='intersection'?!(matches.has(0)&&matches.has(1)):!matches.size)return fail()
  }
  let notice=d.notice
  if(p.intersection_search){
    const native=createConstruction('intersections',spec)
    if(native?.kind!=='intersections')return fail()
    native.from=p.intersection_search.min;native.to=p.intersection_search.max
    const trial={...spec,definition:{...spec.definition,constructions:[native]}}
    if(validateGraphSpec(trial).length)return fail()
    const actual=buildConstructionOverlay(trial),expected=d.markers.filter(m=>m.meaning==='intersection')
    // Ordinary numerical dots are not the exact S3 evidence. Persist only a
    // construction whose independently sampled geometry agrees with the
    // complete checked set; otherwise keep the exact private overlay alone.
    const xs=d.vx.max-d.vx.min,ys=d.vy.max-d.vy.min
    const near=(x:number,y:number,m:PreviewMarker)=>Math.abs(x-m.x)<=Math.max(1e-6,xs*1e-5)&&Math.abs(y-m.y)<=Math.max(1e-6,ys*1e-5)
    const exactCoincident=d.summary.startsWith('Coincident')
    const nativeCoincident=actual.readouts.some(r=>r.result?.status==='Coincident curves')
    if(actual.dots.length===expected.length&&expected.every(m=>actual.dots.filter(q=>near(q.x,q.y,m)).length===1)&&
       exactCoincident===nativeCoincident){
      spec.definition.constructions=[native]
    }else notice='Native curves transfer later; exact labelled points remain private. Ordinary intersection construction did not agree.'
  }
  return {kind:'2d',spec,markers:d.markers,summary:d.summary,notice,needsConfirmation:d.needsConfirmation}
}
function spatial(p:Plot3D):NativePrivatePreview {
  const d=details(p)
  if(!p.view_z)return fail()
  const spec=createDefaultScene3D()
  const first=spec.definition.objects[0]
  if(first.kind!=='surface')return fail()
  const points:SceneObject[]=d.markers.flatMap((m,index)=>{
    if(m.z==null)return fail()
    if(m.transfer==='private')return []
    if(!['minimum','maximum'].includes(m.meaning))return fail()
    return [{id:'obj_point_'+(index+1),kind:'point',label:m.label,x:String(m.x),y:String(m.y),z:String(m.z),
      visible:true,style:{color:'#ffea00',opacity:1,wireframe:false}}]
  })
  if(points.length>3)return fail()
  const range={x:d.vx,y:d.vy,z:clone(p.view_z)}
  // Approach an independently established minimum from below or maximum
  // from above. The exact point is visible without moving it off the surface.
  const horizontal=Math.max(range.x.max-range.x.min,range.y.max-range.y.min)
  const elevation=(d.markers.some(m=>m.meaning==='minimum'&&m.transfer==='scene_point')?-1:1)*Math.atan(Math.max(.65,(range.z.max-range.z.min)/horizontal))
  const lateral=Math.cos(elevation)/Math.SQRT2
  // At the real bounded preview size, the ordinary native point symbol
  // attenuates with perspective distance. A slightly wider validated lens,
  // independently re-fitted to the entire checked box, keeps the extremum
  // visible without changing its exact position, shape, or native renderer.
  const base={...spec.definition.camera,...(points.length?{fov:65}:{}),position:[lateral,-lateral,Math.sin(elevation)] as [number,number,number]}
  const title=normalizeSceneTitle('z = '+p.expression.trim().replace(/\s+/g,' '))
  spec.title=title.valid&&title.title?title.title:'3D height function'
  spec.definition={...spec.definition,range,rangeMode:'fixed',objects:[
    {...first,resolution:65,expression:p.expression,domain:{x:clone(p.x_domain),y:clone(p.y_domain)},
      style:{...first.style,opacity:1,wireframe:false}},...points],
    camera:fitToRange(range,base,1),constructions:[]}
  if(validateScene(spec).length)return fail()
  const ast=parseExpression(spec.definition.objects[0].kind==='surface'?spec.definition.objects[0].expression:p.expression,[],{variables:['x','y'],authoring:true}).ast
  for(const sample of [...d.points,...d.markers]){
    if(sample.z==null||'series' in sample&&sample.series!==0||sample.x<p.x_domain.min||sample.x>p.x_domain.max||
       sample.y<p.y_domain.min||sample.y>p.y_domain.max||sample.x<range.x.min||sample.x>range.x.max||sample.y<range.y.min||sample.y>range.y.max||sample.z<range.z.min||sample.z>range.z.max||
       !close(evaluateIn(ast,{x:sample.x,y:sample.y}),sample.z))return fail()
  }
  return {kind:'3d',spec:clone(spec),markers:d.markers,summary:d.summary,notice:d.notice,needsConfirmation:d.needsConfirmation}
}

/** New app-owned UUIDs, placement, palette and camera; no checked-source
 * identifiers or private markers copied to native durable schema fields.
 */
export function privatePlotToSpec(plot:PlotProposal):NativePrivatePreview {
  return plot.kind==='2d'?planar(plot):spatial(plot)
}
