import { useLayoutEffect, useRef, useState } from 'react'
import type { GraphView } from '../types/graph.ts'
import type { SceneCamera } from '../graph3d/spec.ts'
import { cameraFromSpherical,cameraSpherical } from '../graph3d/camera.ts'
import { cameraGeometryIssue } from '../graph3d/cameraGeometry.ts'

export const PRESENTATION_BLEND_MS = 145
const FRAME_MS = 32
const lerp = (a:number,b:number,t:number) => a + (b-a)*t
export const motionAllowed = () => typeof window !== 'undefined' &&
  typeof window.requestAnimationFrame === 'function' &&
  !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export function blendView(a: GraphView, b: GraphView, t: number): GraphView {
  return {...b, xMin:lerp(a.xMin,b.xMin,t),xMax:lerp(a.xMax,b.xMax,t),
    yMin:lerp(a.yMin,b.yMin,t), yMax:lerp(a.yMax,b.yMax,t)}
}
export function blendCamera(a:SceneCamera,b:SceneCamera,t:number):SceneCamera {
  if (a.projection !== b.projection) return b
  const direction=(c:SceneCamera)=>c.position.map((x,i)=>x-c.target[i])
  const dot=(a:readonly number[],b:readonly number[])=>a.reduce((sum,x,i)=>sum+x*b[i],0)/(Math.hypot(...a)*Math.hypot(...b))
  if(dot(a.up,b.up)<.3)return b
  const vector = (x:SceneCamera['position'],y:SceneCamera['position']):SceneCamera['position'] =>
    [lerp(x[0],y[0],t),lerp(x[1],y[1],t),lerp(x[2],y[2],t)]
  if(t<=0)return a
  if(t>=1)return b
  const target=vector(a.target,b.target),up=vector(a.up,b.up)
  if(dot(direction(a),direction(b))<-.7){
    const from=cameraSpherical(a),to=cameraSpherical(b)
    const azimuth=from.azimuth+Math.atan2(Math.sin(to.azimuth-from.azimuth),Math.cos(to.azimuth-from.azimuth))*t
    const pose=cameraFromSpherical(target,lerp(from.radius,to.radius,t),azimuth,lerp(from.polar,to.polar,t),
      {...b,up,fov:lerp(a.fov,b.fov,t)})
    return cameraGeometryIssue(pose.position,pose.target,pose.up)?b:pose
  }
  const position=vector(a.position,b.position)
  // Do not pass through singular camera geometry when the host jumps between
  // opposed presets. A discontinuity is safer than inventing an orbit path.
  if (cameraGeometryIssue(position,target,up)) return b
  return {...b,position,target,up,fov:lerp(a.fov,b.fov,t)}
}

/** Smooth only transient remote samples, never local input, stored values or
 * authoritative final poses. A missing packet finishes at the latest sample;
 * there is no extrapolation, network work, or timer beyond this one transition. */
export function usePresentedValue<T>(target:T, preview:boolean, blend:(a:T,b:T,t:number)=>T, follower:boolean):T {
  const value=useRef(target)
  const [painted,setPainted]=useState(target)
  const allowed=preview&&follower&&motionAllowed()
  const wasFollowing=useRef(follower)
  useLayoutEffect(()=>{
    const entered=follower&&!wasFollowing.current
    wasFollowing.current=follower
    if(!allowed||entered){
      value.current=target
      // Only a follower seeds its next transient animation from this exact
      // authoritative resting pose. Local input already renders target directly.
      if(follower)setPainted(target)
      return
    }
    const from=value.current
    if (from===target) return
    const start=performance.now()
    let frame=0,last=-Infinity
    const tick=(now:number)=>{
      const t=motionAllowed()?Math.min(1,(now-start)/PRESENTATION_BLEND_MS):1
      if(now-last>=FRAME_MS||t===1){
        const next=t===1?target:blend(from,target,t)
        value.current=next;setPainted(next);last=now
      }
      if(t<1)frame=requestAnimationFrame(tick)
    }
    frame=requestAnimationFrame(tick)
    return()=>cancelAnimationFrame(frame)
  },[target,allowed,blend,follower])
  return allowed?painted:target
}
