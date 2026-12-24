import { describe, expect, it } from 'vitest'
import { createDefaultScene3D } from '../graph3d/spec.ts'
import { namedView } from '../graph3d/camera.ts'
import { createGraphSpec,createCurve } from '../graph/spec.ts'
import { canRetractSameRevisionGraphPreview, retractSameRevisionScenePreview, type PresentedSceneCamera } from './teachingViews.ts'

describe('settled 3D presentation retraction',()=>{
  const scene=createDefaultScene3D()
  const top=namedView('top',scene.definition.camera),side=namedView('side',top)
  const canonical={...scene,presentationCamera:top,presentationRevision:4}
  const previous:PresentedSceneCamera={camera:side,nonce:11,preview:true,presentationBase:4}
  it('retracts the actual same-revision preview to the exact stored camera once',()=>{
    const result=retractSameRevisionScenePreview(canonical,previous,{...top},4)!
    expect(result).toEqual({camera:top,nonce:12,preview:false})
    expect(retractSameRevisionScenePreview(canonical,result,top,4)).toBe(result)
    expect(canonical.presentationRevision).toBe(4)
  })
  it('retracts an exact legacy saved camera with no explicit presentation revision only at base zero',()=>{
    const legacy={...canonical,presentationRevision:undefined}
    expect(retractSameRevisionScenePreview(legacy,{...previous,presentationBase:0},top,0))
      .toEqual({camera:top,nonce:12,preview:false})
    expect(retractSameRevisionScenePreview(legacy,previous,top,0)).toBe(previous)
  })
  it('rejects older, newer-base and unknown previews, conflicting canonical values and duplicate receipts',()=>{
    for(const [prior,pose,rev] of [
      [previous,top,3], [previous,top,5], [previous,side,4],
      [{...previous,presentationBase:3},top,4], [{...previous,presentationBase:5},top,4],
      [{...previous,presentationBase:undefined},top,4], [{...previous,preview:false},top,4],
    ] as const) expect(retractSameRevisionScenePreview(canonical,prior,pose,rev)).toBe(prior)
    expect(retractSameRevisionScenePreview({...canonical,presentationCamera:undefined},previous,top,4)).toBe(previous)
    expect(retractSameRevisionScenePreview(canonical,undefined,top,4)).toBeUndefined()
  })
})

describe('settled 2D teaching window retraction',()=>{
  const graph=createGraphSpec({curves:[createCurve(0,'x^2-3')]})
  const saved={...graph,presentationView:graph.view,presentationRevision:7}
  it('accepts only the exact saved view for its matching active preview base',()=>{
    expect(canRetractSameRevisionGraphPreview(saved,7,{...graph.view},7)).toBe(true)
    expect(canRetractSameRevisionGraphPreview({...saved,presentationRevision:undefined},0,graph.view,0)).toBe(true)
    for(const base of [undefined,6,8])expect(canRetractSameRevisionGraphPreview(saved,base,graph.view,7)).toBe(false)
    for(const rev of [6,8])expect(canRetractSameRevisionGraphPreview(saved,7,graph.view,rev)).toBe(false)
    expect(canRetractSameRevisionGraphPreview(saved,7,{...graph.view,xMin:graph.view.xMin+1},7)).toBe(false)
    expect(canRetractSameRevisionGraphPreview({...saved,presentationView:undefined},7,graph.view,7)).toBe(false)
  })
})
