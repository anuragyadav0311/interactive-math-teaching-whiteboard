import { describe, expect, it } from 'vitest'
import { createCurve, createGraphSpec, validateGraphSpec } from '../graph/spec.ts'
import { createConstruction } from '../graph/constructions.ts'
import type { GraphSpec, IntegralConstruction } from '../types/graph.ts'
import { changedGraphFields, decideStaleWrite, rebaseOnto, outstandingIntent } from './graphMerge.ts'

const clone = (g:GraphSpec) => structuredClone(g)
function pair() {
  const base=createGraphSpec({curves:[createCurve(0,'x'),createCurve(1,'x^2')]})
  const integral=(s:string):IntegralConstruction=>({...createConstruction('integral',base),id:s,kind:'integral',curveId:base.definition.curves[0].id,from:0,to:2,visible:true,showValue:true})
  const one=integral('con_one'),two=integral('con_two')
  base.definition.constructions=[one,two]
  const remote=clone(base);remote.placement.x+=100
  return {base,remote,one,two,integral}
}
describe('a construction is an edit, never a reason to adopt the peer move alone',()=>{
 for(const change of ['add','remove','bounds','color','visibility','order','curve','yRange'] as const){
  it('merges '+change+' with a concurrent peer move',()=>{
   const {base,remote,integral}=pair(),mine=clone(base)
   const arr=mine.definition.constructions as IntegralConstruction[]
   if(change==='add')arr.push(integral('con_three'))
   if(change==='remove')arr.splice(0,1)
   if(change==='bounds')arr[0].to=3
   if(change==='color')arr[0].color='#223344'
   if(change==='visibility')arr[0].visible=false
   if(change==='order')arr.reverse()
   if(change==='curve')mine.definition.curves[0].label='curve A'
   if(change==='yRange')mine.definition.yRange={min:-2,max:9}
   expect(validateGraphSpec(mine)).toEqual([]);expect(validateGraphSpec(remote)).toEqual([])
   const decision=decideStaleWrite({base,mine,theirs:remote})
   expect(decision.action).toBe('rebase')
   const result=rebaseOnto(remote,mine,changedGraphFields(base,mine))
   expect(result.placement).toEqual(remote.placement);expect(result.definition).toEqual(mine.definition)
  })
 }
 it('retains two independent construction edits by stable ID, not by list offset',()=>{
  const {base}=pair(),mine=clone(base),theirs=clone(base)
  mine.definition.constructions![0].color='#446688';theirs.definition.constructions![1].visible=false
  const d=decideStaleWrite({base,mine,theirs})
  expect(d.action).toBe('rebase')
  if(d.action==='rebase'){
   expect(d.merged.definition.constructions![0].color).toBe('#446688')
   expect(d.merged.definition.constructions![1].visible).toBe(false)
  }
 })
 it('retains distinct parameter edits and distinct curves; overlaps on the same construction require a choice',()=>{
  const {base}=pair()
  base.definition.parameters=[{name:'a',value:1},{name:'b',value:2}]
  const mine=clone(base),theirs=clone(base)
  mine.definition.parameters[0].value=3;theirs.definition.parameters[1].value=4
  mine.definition.curves[0].label='mine';theirs.definition.curves[1].label='theirs'
  const d=decideStaleWrite({base,mine,theirs})
  expect(d.action).toBe('rebase');if(d.action==='rebase'){
   expect(d.merged.definition.parameters.map(p=>p.value)).toEqual([3,4])
   expect(d.merged.definition.curves.map(c=>c.label)).toEqual(['mine','theirs'])
  }
  mine.definition.constructions![0].visible=false;theirs.definition.constructions![0].color='#332211'
  expect(decideStaleWrite({base,mine,theirs}).action).toBe('conflict')
 })
 it('explicitly conflicts if combining valid writes would remove the curve a new construction needs',()=>{
  const {base,integral}=pair()
  base.definition.constructions=[]
  const mine=clone(base),theirs=clone(base)
  mine.definition.constructions=[integral('con_three')]
  theirs.definition.curves=theirs.definition.curves.slice(1)
  expect(validateGraphSpec(mine)).toEqual([]);expect(validateGraphSpec(theirs)).toEqual([])
  expect(decideStaleWrite({base,mine,theirs}).action).toBe('conflict')
 })
})
describe('constraints survive combining valid edits',()=>{
 it('refuses independently valid additions whose union exceeds the construction budget',()=>{
  const {base,integral}=pair()
  base.definition.constructions=Array.from({length:11},(_,i)=>integral('con_base'+i))
  const mine=clone(base),theirs=clone(base)
  mine.definition.constructions!.push(integral('con_mine'));theirs.definition.constructions!.push(integral('con_other'))
  expect(validateGraphSpec(mine)).toEqual([]);expect(validateGraphSpec(theirs)).toEqual([])
  expect(decideStaleWrite({base,mine,theirs}).action).toBe('conflict')
 })
 it('does not combine transposed and ordinary curves for area; mixed intersections remain valid',()=>{
  const {base}=pair();base.definition.constructions=[]
  const mine=clone(base),theirs=clone(base)
  const [a,b]=base.definition.curves.map(c=>c.id)
  theirs.definition.curves[1].independentVariable='y';theirs.definition.curves[1].expression='y^2'
  mine.definition.constructions=[{id:'con_area',kind:'area-between',curveId:a,compareCurveId:b,from:-1,to:1,showValue:true,visible:true}]
  expect(decideStaleWrite({base,mine,theirs}).action).toBe('conflict')
  mine.definition.constructions[0]={id:'con_cross',kind:'intersections',curveId:a,compareCurveId:b,from:-1,to:1,visible:true}
  expect(decideStaleWrite({base,mine,theirs}).action).toBe('rebase')
 })
 it('only replays an explicit conflict choice on actually edited IDs; other rows, bounds and placement retain remote values',()=>{
   const {base}=pair(),mine=clone(base),theirs=clone(base)
   mine.definition.constructions![0].color='#012345';theirs.definition.constructions![0].color='#987654'
   theirs.definition.constructions![1].visible=false;theirs.definition.yRange={min:-4,max:6};theirs.placement.zIndex=10
   expect(decideStaleWrite({base,mine,theirs}).action).toBe('conflict')
   const d=decideStaleWrite({base,mine,theirs},true)
   expect(d.action).toBe('rebase');if(d.action==='rebase'){
     expect(d.merged.definition.constructions![0].color).toBe('#012345')
     expect(d.merged.definition.constructions![1].visible).toBe(false)
     expect(d.merged.definition.yRange).toEqual(theirs.definition.yRange);expect(d.merged.placement.zIndex).toBe(10)
   }
 })
 it('refuses incompatible reorder cycles; merges independent inserts deterministically',()=>{
   const {base,integral}=pair();base.definition.constructions!.push(integral('con_three'))
   const mine=clone(base),theirs=clone(base)
   const [a,b,c]=base.definition.constructions!
   mine.definition.constructions=[b,a,c];theirs.definition.constructions=[a,c,b]
   expect(decideStaleWrite({base,mine,theirs}).action).toBe('conflict')
   mine.definition.constructions=[a,integral('con_b'),b,c];theirs.definition.constructions=[a,integral('con_a'),b,c]
   const d=decideStaleWrite({base,mine,theirs}),reverse=decideStaleWrite({base,mine:theirs,theirs:mine})
   expect(d.action).toBe('rebase');expect(reverse.action).toBe('rebase')
   if(d.action==='rebase'&&reverse.action==='rebase'){
     expect(d.merged.definition.constructions!.map(x=>x.id)).toEqual([a.id,'con_a','con_b',b.id,c.id])
     expect(reverse.merged.definition.constructions).toEqual(d.merged.definition.constructions)
   }
 })
 it('keeps missing, mismatched and future graph identities out of replay, even with an explicit choice',()=>{
   const {base,remote}=pair();for(const theirs of [null,{...base,id:'grf_different'},{...base,schemaVersion:2} as unknown as GraphSpec]){
    expect(decideStaleWrite({base,mine:remote,theirs},true).action).toBe('conflict')
   }
 })
 it('refuses invalid integral bounds/domain/layout, slider metadata, and curve references after union',()=>{
  const {base,remote}=pair()
  for(const f of [(g:GraphSpec)=>{(g.definition.constructions![0] as IntegralConstruction).to=Infinity},
   (g:GraphSpec)=>{g.definition.yRange={min:5,max:1}},(g:GraphSpec)=>{g.placement.zIndex=12345},
   (g:GraphSpec)=>{g.definition.parameters=[{name:'a',value:2,step:-1}]}
  ]){const mine=clone(base);f(mine);expect(decideStaleWrite({base,mine,theirs:remote}).action).toBe('conflict')}
  base.definition.parameters=[{name:'a',value:1}];const mine=clone(base),theirs=clone(base)
  mine.definition.curves[0].expression='a*x';theirs.definition.parameters=[]
  expect(decideStaleWrite({base,mine,theirs}).action).toBe('conflict')
 })
})

it('judges an own previous accepted write using only the subsequent gesture base',()=>{
 const {base,integral}=pair(),mine=clone(base)
 mine.definition.constructions!.push(integral('con_first'))
 const queued=clone(mine);queued.definition.curves[1].label='second'
 const write={base,mine,queued:{base:mine,mine:queued,label:'second edit'}}
 const theirs={...mine,meta:{createdBy:'host',createdAt:'now',revision:4}}
 const next=outstandingIntent(write,theirs)
 expect(next.base).toBe(mine)
 const d=decideStaleWrite({base:next.base,mine:next.mine,theirs})
 expect(d.action).toBe('rebase')
 if(d.action==='rebase'){expect(d.fields).toEqual(['curves']);expect(d.merged.meta?.revision).toBe(4)}
 const moved=clone(base);moved.placement.x+=32
 const independent=outstandingIntent(write,moved)
 expect(independent.base).toBe(base)
 const r=decideStaleWrite({base:independent.base,mine:independent.mine,theirs:moved})
 expect(r.action).toBe('rebase');if(r.action==='rebase'){
  expect(r.merged.definition.constructions).toEqual(queued.definition.constructions)
  expect(r.merged.placement).toEqual(moved.placement)
 }
})
