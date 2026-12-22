/** Synthetic populated-board marginal cost in Chromium, using actual application modules. */
import { Stack } from './lib/stack.mjs'
import { PageSession } from './lib/cdp.mjs'
const stack=new Stack()
try{
  await stack.start()
  await stack.launchBrowser()
  const page=await PageSession.create(stack.browser)
  await page.navigate(stack.webUrl)
  const stats=await page.evaluate(`(${profile.toString()})()`,{timeoutMs:120000})
  console.log(JSON.stringify(stats,null,2))
  await page.close()
}finally{await stack.stop()}
async function profile() {
  const { WhiteboardSyncController, sceneFingerprint, sceneContentHash } = await import('/src/components/Whiteboard/whiteboardSync.ts')
  const { createLessonIdentity } = await import('/src/store/lessonIdentity.ts')
  const { createGraphSpec, createCurve } = await import('/src/graph/spec.ts')
  const { sampleGraph } = await import('/src/graph/sampler.ts')
  const { createDefaultScene3D } = await import('/src/graph3d/spec.ts')
  const { buildScene } = await import('/src/graph3d/buildScene.ts')
  const assertEquals = (a,b) => { if (a!==b) throw Error('Expected matching fingerprints') }
const scene=Array.from({length:2400},(_,i)=>({
  id:'fixture-'+i,type:i%4===0?'freedraw':'rectangle',version:1,versionNonce:i,updated:1,
  x:i%80*34,y:Math.floor(i/80)*37,width:32,height:22,angle:0,strokeColor:'#312e81',
  points:i%4===0?Array.from({length:150},(_,j)=>[j*.2,Math.cos(j/17)*11]):undefined,
}))
const callbacks=new WhiteboardSyncController()
// The controller accepts arrays cloned away from the vendor. The public
// readout caches only that immutable authoritative baseline.
callbacks.forceApply({ updateScene() {}, getSceneElementsIncludingDeleted() { return scene }, getAppState() { return {} } },scene,1)
const fingerprint=sceneFingerprint(scene)
assertEquals(callbacks.getAcceptedFingerprint(),fingerprint)
const rounds=100
function stat(fn,n=rounds){
  const result=[]
  for(let i=0;i<n;i++){const t=performance.now();fn();result.push(performance.now()-t)}
  const sorted=result.toSorted((a,b)=>a-b)
  return {total:+result.reduce((a,b)=>a+b,0).toFixed(2),p50:+sorted[Math.floor(n/2)].toFixed(3),p95:+sorted[Math.floor(n*.95)].toFixed(3)}
}
const acceptedBefore=stat(()=>assertEquals(sceneFingerprint(callbacks.getAcceptedElements()),fingerprint))
const acceptedAfter=stat(()=>assertEquals(callbacks.getAcceptedFingerprint(),fingerprint))
const liveScan=stat(()=>assertEquals(sceneFingerprint(scene),fingerprint))
const curves=createGraphSpec({curves:['x^2','sin(x)','cos(x)','x/2','sqrt(abs(x))','sin(8*x)'].map((s,i)=>createCurve(i,s))})
const sampling=stat(()=>sampleGraph(curves,900),25)
const spatial=createDefaultScene3D()
const lessonIdentity=createLessonIdentity()
const board={elements:scene,equations:[],graphs:[curves,spatial],graphAnnotations:[]}
const start=performance.now();const baseline=lessonIdentity(board)
const coldFullLessonMs=+(performance.now()-start).toFixed(2)
const previousNativeOnly=stat(()=>sceneContentHash(scene))
const unchangedCompleteLesson=stat(()=>assertEquals(lessonIdentity(board),baseline))
let v=1
const changedCompleteLesson=stat(()=>{
  const edited=[...scene];edited[1]={...scene[1],x:++v,version:v}
  if(lessonIdentity({...board,elements:edited})===baseline) throw Error('Missed a native edit')
},25)
const geometry=stat(()=>buildScene(spatial.definition),25)
const strokes=Array.from({length:20},(_,i)=>({id:'fixt-'+i,strokes:Array.from({length:200},(_,j)=>({id:'s'+j,graphId:j%3===0?'graph':undefined}))}))
const partition=()=>strokes.map(l=>l.strokes.filter(s=>!s.graphId))
const overlayBefore=stat(partition,250)
const projected=partition();const overlayUnchanged=stat(()=>projected,250)
return {coldFullLessonMs,previousNativeOnly,unchangedCompleteLesson,changedCompleteLesson,elements:scene.length,longStrokes:600,pointsPerStroke:150,rounds,acceptedBefore,acceptedAfter,liveScan,sampling,geometry,stableHighlightLayers:20,totalHighlights:4000,overlayBefore,overlayUnchanged}
}
