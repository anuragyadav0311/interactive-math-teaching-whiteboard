/** S4 isolated native preview component, intentionally not mounted on the
 * ordinary website yet. S6 will own the explicit teacher workspace/placement.
 * There are no board, persistence, WebSocket, image or provider dependencies.
 */
import { lazy, Suspense, useMemo, useEffect, useState, useRef } from 'react'
import { GraphCanvas } from '../components/Graph/GraphCanvas.tsx'
import type { DraftSnapshot } from './contracts.ts'
import { decodeAssistanceResponse } from './contracts.ts'
import { privatePlotToSpec,type NativePrivatePreview } from './plotPreview.ts'
import { sceneCaptionLines } from '../services/scene3dRaster.ts'

const SceneCanvas=lazy(async()=>({default:(await import('../components/Graph3D/Graph3DCanvas.tsx')).Graph3DCanvas}))
const noop=()=>{}

export function PrivateGraphPreview({snapshot,navigate=false,onRevealNativeScene}:{snapshot:DraftSnapshot;navigate?:boolean;onRevealNativeScene?:(target:HTMLElement)=>void}) {
  const parsed=useMemo(()=>decodeAssistanceResponse(snapshot),[snapshot])
  // A different job/expiry has its own lifecycle; a retired preview's timer
  // cannot mutate or remount its replacement. Terminal outcome changes of
  // the same job keep their current deadline.
  return <TimedPrivateGraphPreview key={parsed.job_id+':'+parsed.expires_at} parsed={parsed} navigate={navigate} onRevealNativeScene={onRevealNativeScene}/>
}

function TimedPrivateGraphPreview({parsed,navigate,onRevealNativeScene}:{parsed:DraftSnapshot;navigate:boolean;onRevealNativeScene?:(target:HTMLElement)=>void}) {
  const expiry=Date.parse(parsed.expires_at)
  const [expired,setExpired]=useState(()=>Date.now()>=expiry)
  useEffect(()=>{
    if(expired)return
    const check=()=>{if(Date.now()>=expiry)setExpired(true)}
    const timer=setTimeout(()=>setExpired(true),Math.max(0,expiry-Date.now()))
    // Recheck on a resumed tab/device. Never extend the original deadline
    // through background suspension or a backwards wall-clock change.
    document.addEventListener('visibilitychange',check)
    window.addEventListener('focus',check)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',check);window.removeEventListener('focus',check)}
  },[expiry,expired])
  const result=useMemo(()=>{
    if(!expired&&parsed.outcome.status==='plot_only'){
      try{return privatePlotToSpec(parsed.outcome.plot)}catch{return null}
    }
    return null
  },[parsed,expired])
  if(expired)return <p role="status">Private preview expired.</p>
  if(parsed.outcome.status==='no_suitable_graph')return <p role="status">{parsed.outcome.reason==='precision_loss'?(parsed.outcome.reading.operation==='create_graph'?'The graph loses precision. No graph was shared.':'The graph loses precision. You can still share the checked answer.'):'No suitable graph. Your earlier checked answer is unchanged.'}</p>
  if(!result)return <p role="status">No private native graph preview is available.</p>
  return <section aria-label="Private graph preview" data-private-preview={result.kind}>
    <header>{navigate?<span className="assist-badge" data-status="plot_only">Validated graph proposal</span>:null}<strong>Private graph preview</strong><p>{result.summary}</p></header>
    {result.needsConfirmation&&<p role="status">Proposed finite viewing bounds only. Confirm them before any future placement; the original domain is unchanged.</p>}
    {navigate?<NavigableNativePreview result={result} onRevealNativeScene={onRevealNativeScene}/>:result.kind==='2d'?<GraphCanvas spec={result.spec} width={480} height={320} interactive={false} inspectable={true} boardZoom={1}
      overlay={({width,height})=><svg width={width} height={height} role="img" aria-label="Private mathematical point markers" style={{overflow:'hidden',pointerEvents:'none'}}>
        {result.markers.map((m,index)=>{
          const v=result.spec.view
          const x=(m.x-v.xMin)/(v.xMax-v.xMin)*width
          const y=(v.yMax-m.y)/(v.yMax-v.yMin)*height
          return <g key={index}><circle cx={x} cy={y} r={4.5} fill={m.meaning==='hole'?'var(--plot-surface, #fff)':'#dc2626'} stroke="#dc2626" strokeWidth={1.5}/><title>{m.label}: ({m.x}, {m.y})</title></g>
        })}
      </svg>}/>:<Suspense fallback={<p role="status">Loading native 3D graph…</p>}>
      <div className="graph3d-body" style={{width:520,height:360}}><SceneCanvas definition={result.spec.definition} camera={result.spec.definition.camera}
        allowAutoFit={false} canNavigate={false} onCameraChange={noop} onPick={noop}/></div>
      {result.markers.some(m=>m.transfer==='scene_point')&&<p>Native scene points retain their listed coordinates. Small point symbols may be hard to see in a compressed PDF; use the matching printed coordinate caption.</p>}
      <ul aria-label="Native 3D definitions">{sceneCaptionLines(result.spec).map((line,index)=><li key={index}>{line}</li>)}</ul>
    </Suspense>}
    {navigate&&result.kind==='3d'?<>
      {result.markers.some(m=>m.transfer==='scene_point')&&<p>Native scene points retain their listed coordinates. Small point symbols may be hard to see in a compressed PDF; use the matching printed coordinate caption.</p>}
      <ul aria-label="Native 3D definitions">{sceneCaptionLines(result.spec).map((line,index)=><li key={index}>{line}</li>)}</ul>
    </>:null}
    {result.kind==='2d'&&<ul aria-label="Native equations">{result.spec.definition.curves.map(c=><li key={c.id}>{c.label}: {c.expression}</li>)}</ul>}
    {parsed.outcome.status==='plot_only'&&parsed.outcome.plot.exclusions.length>0&&<ul aria-label="Excluded inputs">{parsed.outcome.plot.exclusions.map((e,index)=><li key={index}>{e}</li>)}</ul>}
    {result.markers.length>0&&<ul aria-label="Mathematical markers">{result.markers.map((m,index)=><li key={index}>{m.label}: ({m.x}, {m.y}{m.z==null?'':', '+m.z}) · {m.transfer==='private'?'Private overlay only':'Native scene point'}</li>)}</ul>}
    <p>{parsed.outcome.status==='plot_only'&&['differentiate','critical_points'].includes(parsed.outcome.reading.operation)?'Graph-only sharing preserves the native curves and their domain restrictions. Exact labelled holes and stationary marks remain private; review the checked answer separately to share their classifications.':result.notice}</p>
  </section>
}

/** Local view-only navigation. Neither native canvas receives board hooks,
 * class inspection, persistence or collaboration callbacks. */
function NavigableNativePreview({result,onRevealNativeScene}:{result:NativePrivatePreview;onRevealNativeScene?:(target:HTMLElement)=>void}){
  const host=useRef<HTMLDivElement>(null)
  const [width,setWidth]=useState(240)
  useEffect(()=>{
    const node=host.current
    if(!node)return
    const measure=()=>setWidth(Math.max(100,Math.min(480,Math.floor(node.clientWidth))))
    const observer=new ResizeObserver(measure);observer.observe(node);measure()
    return ()=>observer.disconnect()
  },[])
  const [reset,setReset]=useState(0)
  const height=Math.max(176,Math.min(320,Math.round(width*.75)))
  return <div className="assist-native-preview" ref={host}>
    <p>Explore privately. Pan or zoom without changing the classroom.</p>
    <button type="button" className="workspace-inspector-action" onClick={()=>setReset(x=>x+1)}>Reset preview view</button>
    {result.kind==='2d'?<PrivatePlanarCanvas key={reset} result={result} width={width} height={height}/>:<Suspense fallback={<p role="status">Loading native 3D graph…</p>}><PrivateSceneCanvas key={reset} result={result} width={width} height={height} onRevealNativeScene={onRevealNativeScene}/></Suspense>}
  </div>
}
function PrivatePlanarCanvas({result,width,height}:{result:Extract<NativePrivatePreview,{kind:'2d'}>;width:number;height:number}){
  const [view,setView]=useState({...result.spec.view,rangeMode:'explore' as const} as typeof result.spec.view)
  const spec=useMemo(()=>({...result.spec,view}),[result.spec,view])
  return <GraphCanvas spec={spec} width={width} height={height} interactive inspectable boardZoom={1} onViewPreview={setView}
    overlay={({width:w,height:h})=><svg width={w} height={h} role="img" aria-label="Private mathematical point markers" style={{overflow:'hidden',pointerEvents:'none'}}>
      {result.markers.map((marker,i)=><g key={i}><circle cx={(marker.x-view.xMin)/(view.xMax-view.xMin)*w} cy={(view.yMax-marker.y)/(view.yMax-view.yMin)*h}
        r={4.5} fill={marker.meaning==='hole'?'var(--plot-surface, #fff)':'#dc2626'} stroke="#dc2626" strokeWidth={1.5}/><title>{marker.label}: ({marker.x}, {marker.y})</title></g>)}
    </svg>}/>
}
function PrivateSceneCanvas({result,width,height,onRevealNativeScene}:{result:Extract<NativePrivatePreview,{kind:'3d'}>;width:number;height:number;onRevealNativeScene?:(target:HTMLElement)=>void}){
  const [camera,setCamera]=useState(result.spec.definition.camera)
  const body=useRef<HTMLDivElement>(null),initialReveal=useRef(onRevealNativeScene)
  // Runs only when the actual lazy native body has committed, not on resize,
  // ordinary selection/layout or camera changes. The workspace's ticket is
  // consumed at most once even on StrictMode/reset remounts.
  useEffect(()=>{const frame=requestAnimationFrame(()=>{if(body.current)initialReveal.current?.(body.current)});return()=>cancelAnimationFrame(frame)},[])
  return <div ref={body} tabIndex={-1} role="group" aria-label="Private 3D preview" className="graph3d-body" style={{width,height}}><SceneCanvas definition={result.spec.definition} camera={camera} allowAutoFit={false} canNavigate onCameraChange={setCamera} onPick={noop}/></div>
}
