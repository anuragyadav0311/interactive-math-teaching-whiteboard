import {describe,it,expect} from 'vitest'
import {emptyScene,planLessonRecovery,type RecoveryEvidence} from './lessonRecoveryPlan.ts'
import {createLessonIdentity} from './lessonIdentity.ts'
import {createGraphSpec} from '../graph/spec.ts'
import type {LessonScene} from './useLessonSync.ts'
const proof=():RecoveryEvidence=>({epoch:'process',observedRevision:3,lastClearRevision:null,revisions:{elements:0,equations:0,graphs:0,graphAnnotations:0},deleted:{equations:[],graphs:[],graphAnnotations:[]}})
const eq=(s:string)=>({id:'e',type:'equation' as const,latex:s,x:0,y:0,scale:1,rotation:0})
const graph=createGraphSpec(),newGraph=structuredClone(graph);newGraph.definition.curves[0].label='B'
const mark={id:'m',kind:'pen' as const,schemaVersion:2 as const,coordinateSpace:'graph-data' as const,graphId:graph.id,revision:1,authorId:'a',authorName:'teacher',createdAt:'2026-01-01',width:2,color:'#123456',points:[[0,1],[1,2]] as [number,number][]}
const stored={elements:[],equations:[eq('A')],graphs:[graph],graphAnnotations:[mark]}
const plan=(live:LessonScene,s:LessonScene|null,p=proof(),rev=3)=>{const sig=createLessonIdentity();return planLessonRecovery(live,s,rev,p,(a,b)=>sig(a)===sig(b))}
describe('whole-board recovery plans from one captured epoch',()=>{
 it('keeps independent newer live equations, graphs and marks; repairs separate virgin layers coherently',()=>{
  for(const key of ['equations','graphs','graphAnnotations'] as const){
   const p=proof();p.revisions[key]=2;if(key==='graphAnnotations')p.revisions.graphs=1
   const live={...emptyScene(),...(key==='graphAnnotations'?{graphs:[graph]}:{}),[key]:key==='graphs'?[newGraph]:key==='equations'?[eq('B')]:[{...mark,color:'#112233'}]}
   const out=plan(live,stored,p);expect(out.conflict).toBe(false);expect(out.scene[key]).toEqual(live[key])
  }
  const p=proof();p.revisions.elements=5;const live={...emptyScene(),elements:[{id:'live'}]}
  const out=plan(live,stored,p);expect(out.scene).toEqual({...stored,elements:live.elements});expect(out.restore).toEqual(['equations','graphs','graphAnnotations'])
 })
 it('honours cleared, deleted and same-epoch empty layers without reviving orphan marks',()=>{
  const p=proof();p.lastClearRevision=2;expect(plan(emptyScene(),stored,p).scene).toEqual(emptyScene())
  const d=proof();d.revisions.graphs=2;d.deleted.graphs=[graph.id]
  expect(plan(emptyScene(),stored,d).scene.graphs).toEqual([]);expect(plan(emptyScene(),stored,d).scene.graphAnnotations).toEqual([])
  const z=proof();z.revisions.equations=2;expect(plan(emptyScene(),stored,z).scene.equations).toEqual([])
 })
 it('recovers all layers after a fresh process; respects no lesson and revision zero',()=>{
  expect(plan(emptyScene(),stored).scene).toEqual(stored)
  for(const value of [null,emptyScene()])expect(plan(stored,value,proof(),0).scene).toEqual(stored)
 })
 it('does not order contradictory nonempty copies by presence or adopt a newer REST revision behind a pending snapshot',()=>{
  const live={...emptyScene(),equations:[eq('B')]};expect(plan(live,stored).conflict).toBe(true)
  expect(plan(emptyScene(),stored,proof(),4).conflict).toBe(true)
  const conflict=proof();conflict.revisions.equations=3;conflict.uncertainLayers=['equations'];expect(plan(live,stored,conflict).conflict).toBe(true)
 })
})

it('does not let a transport receipt change ordered equation data; an unproven empty is never a fresh room', () => {
 const sig=createLessonIdentity(),a=eq('A'),b={...a,acknowledged:true,duplicate:false,operationId:'private-protocol-id'}
 expect(sig({...emptyScene(),equations:[a]})).toBe(sig({...emptyScene(),equations:[b]}))
 const withFuture={...b,unit:'meters'}
 expect(sig({...emptyScene(),equations:[a]})).not.toBe(sig({...emptyScene(),equations:[withFuture]}))
 expect(planLessonRecovery(emptyScene(),stored,3,undefined,(a,b)=>sig(a)===sig(b)).conflict).toBe(true)
})
