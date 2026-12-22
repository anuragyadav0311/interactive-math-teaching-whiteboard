import { describe, expect, it } from 'vitest'
import { createGraphSpec, createCurve, validateGraphSpec } from '../graph/spec.ts'
import { createConstruction } from '../graph/constructions.ts'
import { createDefaultScene3D } from '../graph3d/spec.ts'
import type { GraphSpec, AnyGraphAnnotation } from '../types/graph.ts'
import { graphSignature } from './graphs.ts'
import { sameGraphContent } from './graphHistory.ts'
import { annotationSignature } from '../graph/annotations.ts'
import { createLessonIdentity } from './lessonIdentity.ts'
import { sceneSignature } from './lessonPersistence.ts'

function fixture() {
 const g = createGraphSpec({curves:[createCurve(0,'1'),createCurve(1,'2')],parameters:[{name:'a',min:0,max:4,step:1,value:2}]})
 g.definition.curves[0].restriction={min:-2,max:2}
 g.definition.constructions=[createConstruction('integral',g),createConstruction('tangent',g)]
 return g
}
const edits: [string,(g:GraphSpec)=>void][]=[
 ['label',g=>{g.definition.curves[0].label='teacher'}],
 ['restriction lower',g=>{g.definition.curves[0].restriction!.min=-4}],
 ['restriction upper',g=>{g.definition.curves[0].restriction!.max=4}],
 ['restriction removal',g=>{delete g.definition.curves[0].restriction}],
 ['width',g=>{g.definition.curves[0].style.width=4}],
 ['orientation',g=>{g.definition.curves[0].independentVariable='y'}],
 ['range mode',g=>{g.view.rangeMode='fixed'}],['legend',g=>{g.view.showLegend=!g.view.showLegend}],
 ['axis labels',g=>{g.view.showAxisLabels=!g.view.showAxisLabels}], ['aspect',g=>{g.view.lockAspect=!g.view.lockAspect}],
 ['slider min',g=>{g.definition.parameters[0].min=-1}],['slider max',g=>{g.definition.parameters[0].max=5}],
 ['slider step',g=>{g.definition.parameters[0].step=0.5}],['y range',g=>{g.definition.yRange={min:-3,max:3}}],
 ['z-order',g=>{g.placement.zIndex=4}],['construction color',g=>{g.definition.constructions![0].color='#558899'}],
 ['construction visibility',g=>{g.definition.constructions![0].visible=false}],['construction order',g=>{g.definition.constructions!.reverse()}],
 ['curve order',g=>{g.definition.curves.reverse()}],
]
describe('persisted editable projection',()=>{
 it.each(edits)('detects a single valid %s edit',(label,edit)=>{
  const a=fixture(), b=structuredClone(a); edit(b)
  expect(validateGraphSpec(a)).toEqual([]); expect(validateGraphSpec(b),label).toEqual([])
  expect(graphSignature([a])).not.toEqual(graphSignature([b])); expect(sameGraphContent(a,b)).toBe(false)
 })
 it('ignores key insertion order and server acknowledgements without ignoring list ordering',()=>{
  const a=fixture(), b=structuredClone(a); b.definition=Object.fromEntries(Object.entries(b.definition).reverse()) as unknown as GraphSpec['definition']
  b.meta={revision:92,createdAt:'2026-12-22',createdBy:'server'}; expect(graphSignature([a])).toBe(graphSignature([b]));expect(sameGraphContent(a,b)).toBe(true)
 })
 it('keeps unrecognized payloads, 3D geometry and the final deletion visible',()=>{
  const a={id:'future',schemaVersion:7,kind:'future',extra:{curve:[1,2]}};
  const b={...a,extra:{curve:[2,1]}}; expect(graphSignature([a])).not.toBe(graphSignature([b]));expect(sameGraphContent(a,b)).toBe(false)
  expect(graphSignature([{...a,meta:{revision:1}}])).not.toBe(graphSignature([{...a,meta:{revision:2}}]))
  const c=createDefaultScene3D(), d=structuredClone(c);d.definition.axes.grid=!c.definition.axes.grid
  expect(graphSignature([c])).not.toBe(graphSignature([d])); expect(graphSignature([b])).not.toBe(graphSignature([]))
 })
 it('detects interior annotation edits even at the same revision and ignores server-only receipt metadata',()=>{
  const a:AnyGraphAnnotation={id:'mark',graphId:'g',kind:'pen',schemaVersion:2,coordinateSpace:'graph-data',revision:2,createdAt:'2026-01-01',authorId:'u',authorName:'User',color:'#123456',width:2,points:[[0,0],[1,2],[2,2]]}
  const b=structuredClone(a); b.points[1]=[5,2];expect(annotationSignature([a])).not.toBe(annotationSignature([b]))
  expect(annotationSignature([a])).toBe(annotationSignature([{...a,revision:3,createdAt:'later'}]))
  expect(sceneSignature(3,[],[fixture()],[a])).not.toBe(sceneSignature(4,[],[],[b]))
 })
})


describe('live scene identity and pointer fast path',()=>{
 it('detects same-length text, interior native points, reordering, simultaneous layers and last deletion',()=>{
  const identity=createLessonIdentity()
  const element={id:'s',type:'freedraw',version:1,versionNonce:2,points:[[0,0],[1,1],[2,2]],text:'xx'}
  const other={...element,id:'t'};const eq={id:'e',type:'equation' as const,latex:'a',x:1,y:2,scale:1,rotation:0}
  const base={elements:[element,other],equations:[eq],graphs:[fixture()],graphAnnotations:[]}
  const before=identity(base), shuffled=identity({...base,elements:[other,element]});expect(shuffled).not.toBe(before)
  element.version++;element.points[1]=[3,4];expect(identity(base)).not.toBe(before)
  const native=identity(base);element.versionNonce++;element.text='xy';expect(identity(base)).not.toBe(native)
  const changed=identity({...base,equations:[{...eq,latex:'z'}],graphs:[]});expect(changed).not.toBe(identity(base))
  expect(identity({elements:[],equations:[],graphs:[],graphAnnotations:[]})).not.toBe(changed)
 })
 it('does not reserialize native points or a shared spec on pointer-only notifications; personal previews stay out',()=>{
  const identity=createLessonIdentity();let reads=0
  const el={id:'s',type:'freedraw',version:1,versionNonce:1,get points(){reads++;return [[0,0],[1,2]]}}
  const fixtureScene={elements:[el],equations:[],graphs:[createDefaultScene3D()],graphAnnotations:[],personalCamera:{zoom:1},sliderPreview:2,pointer:[1,2]}
  const a=identity(fixtureScene), n=reads
  for(let i=0;i<100;i++){fixtureScene.personalCamera.zoom++;fixtureScene.sliderPreview++;fixtureScene.pointer[0]++;expect(identity(fixtureScene)).toBe(a)}
  expect(n).toBeGreaterThan(0);expect(reads).toBe(n)
 })
})
