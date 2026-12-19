/** Isolated, real WebGL lifecycle/retained-texture and process ownership probes. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Stack, FRONTEND_DIR } from './lib/stack.mjs'
const { chromium }=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack()
let browser
try {
  await stack.start()
  browser=await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader','--use-angle=swiftshader'] })
  const page=await browser.newPage({ viewport:{width:1440,height:900} })
  await page.goto(stack.webUrl)
  const metrics=await page.evaluate(async ()=>{
    const { ThreeSceneRenderer, SCENE_LABEL_CACHE_CAP }=await import('/src/graph3d/threeScene.ts')
    const { DEFAULT_SCENE_AXES, DEFAULT_SCENE_CAMERA }=await import('/src/graph3d/spec.ts')
    const { buildScene }=await import('/src/graph3d/buildScene.ts')
    const host=document.createElement('section')
    document.body.replaceChildren(host)
    const nodes=[]
    let maxLabels=0, maxContexts=0, restore='unavailable', framesAfterRecovery=0
    const before=performance.memory?.usedJSHeapSize || null
    const frameTimes=[]
    const start=performance.now()
    const make=(width=240,height=160)=>{
      const canvas=document.createElement('canvas')
      host.append(canvas)
      const renderer=new ThreeSceneRenderer(canvas)
      renderer.resize(width,height,1)
      nodes.push({canvas,renderer})
      maxContexts=Math.max(maxContexts,nodes.length)
      return {canvas,renderer}
    }
    const del=(slot)=>{
      slot.renderer.dispose()
      slot.canvas.remove()
      nodes.splice(nodes.indexOf(slot),1)
    }
    const range={x:{min:-2,max:2},y:{min:-2,max:2},z:{min:-1,max:8}}
    const domain={x:range.x,y:range.y}
    const objects=Array.from({length:3},(_,i)=>({kind:'surface',id:'s'+i,expression:'sin(x)+cos(y)+'+i,domain,resolution:28,style:{color:['#9922ab','#248811','#1122cc'][i],opacity:.7,wireframe:false},visible:true}))
    const definition={parameters:[],camera:DEFAULT_SCENE_CAMERA,range,rangeMode:'fixed',objects,axes:DEFAULT_SCENE_AXES}
    const renderScene=buildScene(definition).scene
    for(let i=0;i<6;i++){const slot=make();slot.renderer.setScene(renderScene);slot.renderer.renderNow()}
    const [first]=nodes
    for(let i=0;i<96;i++){
      const x=i*1.234567
      first.renderer.setScene({range:{x:{min:x,max:x+3.1},y:{min:x*2,max:x*2+3.2},z:range.z},axes:DEFAULT_SCENE_AXES,objects:[]})
      maxLabels=Math.max(maxLabels,Number(first.canvas.dataset.graph3dLabels))
      if(i%8===0) {
        const t=performance.now()
        first.renderer.renderNow()
        frameTimes.push(performance.now()-t)
        await new Promise(requestAnimationFrame)
      }
    }
    first.renderer.setScene(renderScene)
    const gl=first.canvas.getContext('webgl2')
    const loss=gl?.getExtension('WEBGL_lose_context')
    if(loss){
      const lost=new Promise(resolve=>first.canvas.addEventListener('webglcontextlost',resolve,{once:true}))
      loss.loseContext()
      await lost
      const restored=new Promise(resolve=>first.canvas.addEventListener('webglcontextrestored',resolve,{once:true}))
      await new Promise(resolve=>setTimeout(resolve,250))
      loss.restoreContext()
      const ok=await Promise.race([restored.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),4000))])
      restore=ok?'restored':'timed-out'
      const frame=Number(first.canvas.dataset.graph3dFrames)
      if(ok){first.renderer.renderNow();framesAfterRecovery=Number(first.canvas.dataset.graph3dFrames)-frame}
    }
    const capture=first.renderer.capture(2)
    const captureBytes=capture.dataUrl.length
    for(const slot of [...nodes])del(slot)
    for(let i=0;i<12;i++){const slot=make();slot.renderer.setScene(renderScene);slot.renderer.renderNow();del(slot)}
    return { durationMs:Math.round(performance.now()-start),maxLabels,cap:SCENE_LABEL_CACHE_CAP,maxContexts,endCanvases:host.querySelectorAll('canvas').length,
      retainedJsBefore:before,retainedJsAfter:performance.memory?.usedJSHeapSize||null,restore,framesAfterRecovery,captureBytes,
      frameP50Ms:frameTimes.toSorted((a,b)=>a-b)[6],frameMaxMs:Math.max(...frameTimes)}
  })
  assert.equal(metrics.maxContexts,6)
  assert.ok(metrics.maxLabels>0 && metrics.maxLabels<=metrics.cap,JSON.stringify(metrics))
  assert.equal(metrics.endCanvases,0)
  assert.ok(metrics.captureBytes>1000)
  if(metrics.restore!=='unavailable'){assert.equal(metrics.restore,'restored');assert.ok(metrics.framesAfterRecovery>=1)}
  console.log('PASS resource stress',JSON.stringify(metrics))
} finally {
  await browser?.close()
  await stack.stop()
}
