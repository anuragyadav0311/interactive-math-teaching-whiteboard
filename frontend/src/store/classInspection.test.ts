import { afterEach, expect, test, vi } from 'vitest'
import { InspectionPublisher, type ClassInspection } from './classInspection.ts'
import { blendCamera, blendView } from './presentationMotion.ts'
import { DEFAULT_CAMERA } from '../graph3d/camera.ts'
import { DEFAULT_VIEW } from '../graph/spec.ts'
import { cameraGeometryIssue } from '../graph3d/cameraGeometry.ts'
afterEach(()=>vi.useRealTimers())
const sample={graphId:'graph',revision:1,point:{kind:'curve' as const,objectId:'c',x:1,y:2}}
test('inspection is bounded, publishes latest point, clears promptly and never sends after disconnect',()=>{
  vi.useFakeTimers()
  const publisher=new InspectionPublisher(),send=vi.fn((_value:ClassInspection)=>true)
  publisher.offer(sample,send)
  for(let x=2;x<40;x++)publisher.offer({...sample,point:{...sample.point,x}},send)
  expect(send).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(160)
  expect(send.mock.lastCall?.[0].point?.x).toBe(39)
  vi.advanceTimersByTime(850)
  expect(send).toHaveBeenCalledTimes(3)
  publisher.offer({...sample,point:null},send)
  expect(send.mock.lastCall?.[0].point).toBeNull()
  vi.advanceTimersByTime(3000)
  expect(send).toHaveBeenCalledTimes(4)
  publisher.offer(sample,send)
  publisher.clear(false)
  vi.advanceTimersByTime(3000)
  expect(send).toHaveBeenCalledTimes(5)
})
test('camera/view blend moves only between authorized geometry, never singular',()=>{
 const a=DEFAULT_VIEW,b={...a,xMin:a.xMin+3,xMax:a.xMax+3}
 expect(blendView(a,b,.5).xMin).toBe((a.xMin+b.xMin)/2)
 const c=DEFAULT_CAMERA,d={...c,position:[-c.position[0],-c.position[1],-c.position[2]] as typeof c.position}
 const mid=blendCamera(c,d,.5)
 expect(cameraGeometryIssue(mid.position,mid.target,mid.up)).toBeFalsy()
 expect(blendCamera(c,{...c,projection:'orthographic'},.5).projection).toBe('orthographic')
})

test('pinned teacher inspection survives incidental hover and clears explicitly',()=>{
 vi.useFakeTimers()
 const sent:ClassInspection[]=[]
 const pub=new InspectionPublisher()
 const send=(value:ClassInspection)=>{sent.push(value);return true}
 pub.offer({...sample,pinned:true},send)
 pub.offer({...sample,point:null},send)
 pub.offer({...sample,point:{...sample.point,x:9}},send)
 vi.advanceTimersByTime(850)
 expect(sent).toHaveLength(2)
 expect(sent.every(value=>value.pinned&&value.point?.x===sample.point.x)).toBe(true)
 pub.offer({...sample,point:null,pinned:true},send)
 expect(sent.at(-1)?.point).toBeNull()
 vi.advanceTimersByTime(2500)
 expect(sent).toHaveLength(3)
})
