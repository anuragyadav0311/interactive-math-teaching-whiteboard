/** S4 isolated native preview component, intentionally not mounted on the
 * ordinary website yet. S6 will own the explicit teacher workspace/placement.
 * There are no board, persistence, WebSocket, image or provider dependencies.
 */
import { lazy, Suspense, useMemo, useEffect, useState } from 'react'
import { GraphCanvas } from '../components/Graph/GraphCanvas.tsx'
import type { DraftSnapshot } from './contracts.ts'
import { decodeAssistanceResponse } from './contracts.ts'
import { privatePlotToSpec } from './plotPreview.ts'
import { sceneCaptionLines } from '../services/scene3dRaster.ts'

const SceneCanvas=lazy(async()=>({default:(await import('../components/Graph3D/Graph3DCanvas.tsx')).Graph3DCanvas}))
const noop=()=>{}

export function PrivateGraphPreview({snapshot}:{snapshot:DraftSnapshot}) {
  const parsed=useMemo(()=>decodeAssistanceResponse(snapshot),[snapshot])
  // A different job/expiry has its own lifecycle; a retired preview's timer
  // cannot mutate or remount its replacement. Terminal outcome changes of
  // the same job keep their current deadline.
  return <TimedPrivateGraphPreview key={parsed.job_id+':'+parsed.expires_at} parsed={parsed}/>
}

function TimedPrivateGraphPreview({parsed}:{parsed:DraftSnapshot}) {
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
  if(parsed.outcome.status==='no_suitable_graph')return <p role="status">No suitable graph. Your earlier checked answer is unchanged.</p>
  if(!result)return <p role="status">No private native graph preview is available.</p>
  return <section aria-label="Private graph preview" data-private-preview={result.kind}>
    <header><strong>Private graph preview</strong><p>{result.summary}</p></header>
    {result.needsConfirmation&&<p role="status">Proposed finite viewing bounds only. Confirm them before any future placement; the original domain is unchanged.</p>}
    {result.kind==='2d'?<GraphCanvas spec={result.spec} width={480} height={320} interactive={false} inspectable={true} boardZoom={1}
      overlay={({width,height})=><svg width={width} height={height} role="img" aria-label="Private mathematical point markers" style={{overflow:'hidden',pointerEvents:'none'}}>
        {result.markers.map((m,index)=>{
          const v=result.spec.view
          const x=(m.x-v.xMin)/(v.xMax-v.xMin)*width
          const y=(v.yMax-m.y)/(v.yMax-v.yMin)*height
          return <g key={index}><circle cx={x} cy={y} r={4.5} fill={m.meaning==='hole'?'var(--plot-surface, #fff)':'#dc2626'} stroke="#dc2626" strokeWidth={1.5}/><title>{m.label}: ({m.x}, {m.y})</title></g>
        })}
      </svg>}/>:<Suspense fallback={<p role="status">Loading native 3D graph…</p>}>
      <div style={{width:520,height:360}}><SceneCanvas definition={result.spec.definition} camera={result.spec.definition.camera}
        allowAutoFit={false} canNavigate={false} onCameraChange={noop} onPick={noop}/></div>
      {result.markers.some(m=>m.transfer==='scene_point')&&<p>Native scene points retain their listed coordinates. Small point symbols may be hard to see in a compressed PDF; use the matching printed coordinate caption.</p>}
      <ul aria-label="Native 3D definitions">{sceneCaptionLines(result.spec).map((line,index)=><li key={index}>{line}</li>)}</ul>
    </Suspense>}
    {result.kind==='2d'&&<ul aria-label="Native equations">{result.spec.definition.curves.map(c=><li key={c.id}>{c.label}: {c.expression}</li>)}</ul>}
    {parsed.outcome.status==='plot_only'&&parsed.outcome.plot.exclusions.length>0&&<ul aria-label="Excluded inputs">{parsed.outcome.plot.exclusions.map((e,index)=><li key={index}>{e}</li>)}</ul>}
    {result.markers.length>0&&<ul aria-label="Mathematical markers">{result.markers.map((m,index)=><li key={index}>{m.label}: ({m.x}, {m.y}{m.z==null?'':', '+m.z}) · {m.transfer==='private'?'Private overlay only':'Native scene point'}</li>)}</ul>}
    <p>{result.notice}</p>
  </section>
}
