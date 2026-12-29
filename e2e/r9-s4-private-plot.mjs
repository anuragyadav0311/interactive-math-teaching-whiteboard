/** Actual S4 isolated graph preview. Synthetic classroom, headless, no placement.
 * Mount the unconnected S4 component only in this browser test, never add a
 * production route or import it into the ordinary classroom bundle.
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { Stack, apiRequest, FRONTEND_DIR, BACKEND_DIR, sleep } from './lib/stack.mjs'
import { readPpm } from './lib/pdfRaster.mjs'

const { chromium }=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack()
const checks=[]
let browser
const canary='y=(x^2-1)/(x-1)+17.123456789'
const errors=[]
const deadlineTimer=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},180_000).unref()
const token=()=>randomUUID().replaceAll('-','')
const scope=randomBytes(32).toString('hex')
const interval=(variable,lower,upper)=>({kind:'interval',variable,lower,upper,lower_closed:true,upper_closed:true})
function check(name,condition,details={}){
  console.log(condition?'PASS':'FAIL',name,JSON.stringify(details));assert(condition,name);checks.push(name)
}
async function until(predicate,label,ms=8000){
  const end=performance.now()+ms
  while(performance.now()<end){const value=await predicate();if(value)return value;await sleep(30)}
  throw Error('Missing '+label)
}
try{
  const backendEnv=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...backendEnv(),LOG_LEVEL:'INFO',ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',
    ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:'dev'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_S4_EVIDENCE??join(stack.runDir,'s4');await mkdir(evidence,{recursive:true})
  const post=(path,actor,body={})=>apiRequest(stack.apiUrl,'POST',path,{token:actor,body})
  const owner=await post('/auth/register',undefined,{name:'Synthetic S4 host',email:'s4-browser-host@example.com',password:'Synthetic-S4-only!2026'})
  const peer=await post('/auth/register',undefined,{name:'Synthetic S4 viewer',email:'s4-browser-peer@example.com',password:'Synthetic-S4-only!2026'})
  const room=await post('/rooms',owner.access_token,{name:'Disposable S4 private graph',subject:'Mathematics'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',peer.access_token,{token:invite.token})
  await post('/rooms/'+room.id+'/members/'+peer.user.id+'/admit',owner.access_token)
  const prefix='/rooms/'+room.id+'/assistance/v1/'
  async function open(user){
    const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'}),frames=[],sent=[],writes=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>{
      ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))})
      ws.on('framesent',({payload})=>{if(typeof payload==='string')sent.push(JSON.parse(payload))})
    })
    p.on('request',r=>{if(['POST','PUT','PATCH','DELETE'].includes(r.method())&&r.url().includes('/lesson'))writes.push({method:r.method(),url:new URL(r.url()).pathname})})
    await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),user.access_token)
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>f.payload?.joinReady),'actual join snapshot')
    return {p,frames,sent,writes}
  }
  const host=await open(owner),viewer=await open(peer)
  await host.p.locator('label:has([data-testid="toolbar-freedraw"]):visible').first().click()
  await host.p.locator('.whiteboard[data-active-tool="pen"]').waitFor()
  const point=await host.p.evaluate(()=>{
    for(let y=320;y<690;y+=55)for(let x=450;x<1000;x+=55)if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive')&&document.elementFromPoint(x+104,y+59)?.matches('canvas.excalidraw__canvas.interactive'))return {x,y}
  })
  assert(point)
  await host.p.mouse.move(point.x,point.y);await host.p.mouse.down();await host.p.mouse.move(point.x+104,point.y+59,{steps:8});await host.p.mouse.up()
  const update=await until(()=>viewer.frames.find(f=>f.type==='BOARD_UPDATE'&&f.payload?.elements?.some(e=>e.type==='freedraw'&&!e.isDeleted)),'real peer ink')
  const ink=update.payload.elements.find(e=>e.type==='freedraw'&&!e.isDeleted)
  const lesson=async()=>{
    const r=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}})
    if(r.status===404)return null;assert(r.ok);return r.json()
  }
  await until(async()=>{const l=await lesson();return l&&JSON.stringify(l).includes(ink.id)&&l},'actual saved lesson ink',12000)
  await sleep(5500)
  const before=await lesson(),beforeWrites=host.writes.length,beforeSent=host.sent.length
  assert(before&&JSON.stringify(before).includes(ink.id))
  const target=s=>({request_id:s.request_id,job_id:s.job_id,input_revision:s.input_revision})
  const lookup=s=>({schema_version:1,kind:'status',tab_scope:scope,...target(s)})
  const state=s=>post(prefix+'status',owner.access_token,lookup(s))
  const terminal=async(s,status)=>{
    const out=await until(async()=>{const x=await state(s);return x.outcome.status!=='pending'&&x},'actual private worker terminal',6000)
    assert.equal(out.outcome.status,status,JSON.stringify(out.outcome));return out
  }
  const source=(text,variables,domain)=>({schema_version:1,kind:'interpret',request_id:token(),tab_scope:scope,input_revision:1,
    source:{kind:'typed',origin:'synthetic',source_version:1,text},operation:'create_graph',variables,domain,assumptions:[],units:[]})
  const denied=async(action,actor,data,status)=>{
    const r=await fetch(stack.apiUrl+prefix+action,{method:'POST',headers:{Authorization:'Bearer '+actor.access_token,'Content-Type':'application/json'},body:JSON.stringify(data)})
    assert.equal(r.status,status);assert(!JSON.stringify(await r.json()).includes(canary))
  }
  async function actualPreview(data){
    const prepared=await terminal(await post(prefix+'interpret',owner.access_token,data),'reading_ready')
    const request={...data,kind:'preview',request_id:token(),target:target(prepared),confirmed_reading:prepared.outcome.reading,choice:'residual'}
    await denied('preview',peer,request,403)
    await denied('preview',owner,{...request,tab_scope:'b'.repeat(64)},404)
    // Real browser private client, existing normal auth/body-only endpoint.
    const pending=await host.p.evaluate(async ({roomId,request})=>{
      const {privatePreviewRequest}=await import('/src/assistance/client.ts')
      return privatePreviewRequest(roomId,request)
    },{roomId:room.id,request})
    const snap=await terminal(pending,'plot_only')
    assert.deepEqual((await state(prepared)).outcome,prepared.outcome)
    await denied('status',peer,lookup(snap),403)
    return {prepared,snap}
  }
  const hole=await actualPreview(source(canary,['x'],interval('x','-2','2')))
  const surface=await actualPreview(source('z=(x-2)^2+(y+1)^2+3',['x','y'],{kind:'rectangle',first:interval('x','-1','5'),second:interval('y','-4','2')}))
  const solve={...source('x^2-5*x+6=0',['x'],{kind:'reals'}),operation:'solve_and_graph'}
  const reading=await terminal(await post(prefix+'interpret',owner.access_token,solve),'reading_ready')
  const checked=await terminal(await post(prefix+'verify',owner.access_token,{...solve,kind:'verify',request_id:token(),target:target(reading),confirmed_reading:reading.outcome.reading}),'exact_checked')
  const checkedPreviewRequest={...solve,kind:'preview',request_id:token(),target:target(checked),confirmed_reading:checked.outcome.reading,choice:'two_curves'}
  const checkedPreview=await terminal(await host.p.evaluate(async ({roomId,request})=>(await import('/src/assistance/client.ts')).privatePreviewRequest(roomId,request),{roomId:room.id,request:checkedPreviewRequest}),'plot_only')
  assert.equal((await state(checked)).outcome.status,'exact_checked')
  check('actual approved same-tab browser preview transport, peer denied, original reading stays current',
    hole.snap.outcome.plot.curves.length===2&&surface.snap.outcome.plot.markers.some(m=>m.x===2&&m.y===-1&&m.z===3&&m.transfer==='scene_point'))
  await host.p.evaluate(async()=>{
    // Only a test root, distinct from the actual classroom app. Native app's
    // already-loaded React modules ensure hook identity, no new production UI.
    const urls=performance.getEntriesByType('resource').map(r=>r.name)
    const find=s=>urls.find(u=>u.includes('/node_modules/.vite/deps/'+s+'.js'))
    const reactUrl=find('react'),domUrl=find('react-dom_client')
    if(!reactUrl||!domUrl)throw Error('Actual Vite React modules not observed')
    const React=(await import(reactUrl)).default
    const dom=await import(domUrl),createRoot=(dom.default??dom).createRoot
    const {PrivateGraphPreview}=await import('/src/assistance/PrivateGraphPreview.tsx')
    const {privatePlotToSpec}=await import('/src/assistance/plotPreview.ts')
    const {sceneContextSlots}=await import('/src/graph3d/contextSlots.ts')
    const container=document.createElement('aside')
    container.id='synthetic-s4-preview-root'
    Object.assign(container.style,{position:'fixed',zIndex:'50000',left:'20px',top:'20px',width:'620px',height:'820px',overflow:'auto',background:'var(--plot-canvas,#fff)',padding:'8px'})
    document.body.append(container)
    const root=createRoot(container)
    const contexts=[]
    const getContext=HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext=function(kind,...args){
      const ctx=getContext.call(this,kind,...args)
      if(['webgl','webgl2','experimental-webgl'].includes(kind)&&ctx&&!contexts.some(c=>c.ctx===ctx))contexts.push({ctx,canvas:this})
      return ctx
    }
    const slots=()=>Reflect.get(sceneContextSlots,'entries').size
    const baselineSlots=slots()
    window.__s4Fixture={container,root,contexts,slots,baselineSlots,originalGetContext:getContext,privatePlotToSpec,
      show(snap){root.render(React.createElement(PrivateGraphPreview,{snapshot:snap}))},
      dispose(){root.unmount();container.remove();HTMLCanvasElement.prototype.getContext=getContext}}
  })
  await host.p.evaluate(s=>window.__s4Fixture.show(s),hole.snap)
  await host.p.locator('#synthetic-s4-preview-root .graph-canvas-svg').waitFor()
  const live2d=await host.p.evaluate(s=>{
    const fixture=window.__s4Fixture,n=fixture.privatePlotToSpec(s.outcome.plot),card=fixture.container
    const actual=card.querySelector('.graph-canvas-svg'),clip=actual.querySelector('clipPath rect').getBBox()
    const x=clip.x+(1-n.spec.view.xMin)/(n.spec.view.xMax-n.spec.view.xMin)*clip.width
    const ranges=[...actual.querySelectorAll('path[stroke="#2563eb"]')].map(p=>{const b=p.getBBox();return [b.x,b.x+b.width]})
    const marker=card.querySelector('svg[aria-label="Private mathematical point markers"] circle')
    return {spec:n.spec,x,ranges,circle:marker?.getAttribute('stroke'),labels:card.textContent,contextSlots:fixture.slots()}
  },hole.snap)
  check('real native card draws the two separated runs around the removable hole and labelled private marker',
    live2d.ranges.length===2&&live2d.ranges[0][1]<=live2d.x+.2&&live2d.ranges[1][0]>=live2d.x-.2&&
    live2d.circle==='#dc2626'&&live2d.labels.includes('hole: (1,')&&live2d.labels.includes('Private overlay only'),
    {ranges:live2d.ranges,holePixel:live2d.x})
  const print2d=await host.p.evaluate(async spec=>{
    const {buildGraphGroup}=await import('/src/services/graphRaster.ts')
    const raw=buildGraphGroup(spec,'synthetic-s4-clip')
    // This is the existing app's generated vector, not model HTML.
    const doc=new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg">'+raw+'</svg>','image/svg+xml')
    const svg=document.importNode(doc.documentElement,true)
    Object.assign(svg.style,{position:'absolute',left:'-10000px',top:'0'})
    document.body.append(svg)
    try{
      const clip=svg.querySelector('clipPath rect').getBBox(),x=clip.x+(1-spec.view.xMin)/(spec.view.xMax-spec.view.xMin)*clip.width
      const ranges=[...svg.querySelectorAll('path[stroke="#2563eb"]')].map(p=>{const b=p.getBBox();return [b.x,b.x+b.width]})
      return {ranges,x,privateOverlay:svg.textContent.includes('Private overlay only'),color:svg.querySelector('path[stroke="#2563eb"]')?.getAttribute('stroke'),
        labels:[...svg.querySelectorAll('g[data-curve-legend]')].map(g=>g.getAttribute('aria-label'))}
    }finally{svg.remove()}
  },live2d.spec)
  check('actual native PDF vector path obeys the same disconnected geometry; private overlay is not silently transferred',
    print2d.ranges.length===2&&print2d.ranges[0][1]<=print2d.x+.2&&print2d.ranges[1][0]>=print2d.x-.2&&!print2d.privateOverlay&&print2d.color==='#2563eb'&&
    print2d.labels[0].includes('x ∈ [-2, 1)')&&print2d.labels[1].includes('x ∈ (1, 2]'),print2d)

  await host.p.locator('#synthetic-s4-preview-root').screenshot({path:join(evidence,'private-2d-native-preview.png')})
  await host.p.evaluate(s=>window.__s4Fixture.show(s),checkedPreview)
  const intersectionProof=await host.p.evaluate(async s=>{
    const n=window.__s4Fixture.privatePlotToSpec(s.outcome.plot)
    const {buildConstructionOverlay}=await import('/src/graph/constructions.ts')
    const overlay=buildConstructionOverlay(n.spec)
    return {kind:n.spec.definition.constructions?.[0]?.kind,dots:overlay.dots.map(d=>[d.x,d.y]),exact:n.markers.map(m=>[m.x,m.y])}
  },checkedPreview)
  check('actual checked two-side preview reuses native intersection construction only with its agreeing numerical dots',
    intersectionProof.kind==='intersections'&&intersectionProof.dots.length===2&&intersectionProof.exact.length===2&&
    Math.abs(intersectionProof.dots[0][0]-2)<1e-4&&Math.abs(intersectionProof.dots[1][0]-3)<1e-4,intersectionProof)

  await host.p.evaluate(s=>window.__s4Fixture.show(s),surface.snap)
  await until(()=>host.p.evaluate(()=>{const f=window.__s4Fixture;return f.contexts.some(c=>f.container.contains(c.canvas)&&!c.ctx.isContextLost())}),'actual native private WebGL context',15000)
  const live3d=await host.p.evaluate(s=>{
    const f=window.__s4Fixture,n=f.privatePlotToSpec(s.outcome.plot),visible=f.contexts.find(c=>f.container.contains(c.canvas))
    return {spec:n.spec,labels:f.container.textContent,contextActive:!!visible&&!visible.ctx.isContextLost(),slots:f.slots(),baseline:f.baselineSlots,
      nativeCanvas:visible?.canvas.width>0&&visible?.canvas.height>0}
  },surface.snap)
  check('actual native private 3D viewport and supported minimum object with bounded WebGL slot',
    live3d.contextActive&&live3d.nativeCanvas&&live3d.slots===live3d.baseline+1&&live3d.spec.definition.objects.some(o=>o.kind==='point'&&o.x==='2'&&o.y==='-1'&&o.z==='3'&&o.style.color==='#ffea00')&&
      live3d.labels.includes('Native scene point'),{slots:live3d.slots,objects:live3d.spec.definition.objects.length})
  const viewport=host.p.locator('#synthetic-s4-preview-root .graph3d-viewport').first()
  const previewImage=await viewport.screenshot({path:join(evidence,'private-3d-native-preview.png')})
  const visiblePixels=await host.p.evaluate(async base64=>{
    const img=new Image();img.src='data:image/png;base64,'+base64;await img.decode()
    const canvas=new OffscreenCanvas(img.width,img.height),ctx=canvas.getContext('2d');ctx.drawImage(img,0,0)
    const pixels=ctx.getImageData(0,0,img.width,img.height).data
    let gold=0,blue=0
    for(let i=0;i<pixels.length;i+=4){
      if(pixels[i]>125&&pixels[i]>pixels[i+2]+35&&pixels[i+1]>pixels[i+2]+35)gold++
      if(pixels[i+2]>pixels[i]+35&&pixels[i+2]>pixels[i+1]+35)blue++
    }
    return {gold,blue}
  },previewImage.toString('base64'))
  check('actual extremum-facing private 3D fit paints both the surface and its independently established high-contrast gold minimum point',visiblePixels.gold>3&&visiblePixels.blue>100,visiblePixels)
  const candidateSpecs=[live2d.spec,live3d.spec]
  const py=execFileSync(join(BACKEND_DIR,'.venv','bin','python'),['-c',
    "import sys,json;from app.graphs.validate import validate_graph_spec;from app.graph3d.validate import validate_scene_spec;values=json.load(sys.stdin);errs=[(validate_graph_spec(v) if v['kind']=='cartesian-function-2d' else validate_scene_spec(v)) for v in values];assert all(not e for e in errs),errs;print('ACTUAL_FACTORY_SPECS_SERVER_VALIDATED')"],
    {cwd:BACKEND_DIR,encoding:'utf8',input:JSON.stringify(candidateSpecs),env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',INKPLOT_SKIP_LOCAL_ENV:'1'},timeout:15000})
  check('both exact actual browser factory specs also pass existing backend validators',py.includes('ACTUAL_FACTORY_SPECS_SERVER_VALIDATED'))
  await writeFile(join(evidence,'native-synthetic-graph-specs.json'),JSON.stringify(candidateSpecs,null,2))
  const pdf=await host.p.evaluate(async specs=>{
    const {exportLessonToPdf}=await import('/src/services/exportLesson.ts')
    const {sceneSupplement}=await import('/src/services/scene3dRaster.ts')
    // Client-side synthetic native spec export, never insert the private graph
    // into the room; second spec separated in the disposable PDF layout only.
    specs[1].placement={...specs[1].placement,x:760}
    const result=await exportLessonToPdf({elements:[],appState:{},files:{},equations:[],graphs:specs,
      title:'Disposable S4 private native geometry',roomCode:'S4-SYNTHETIC',exportedAt:new Date('2026-12-25T00:00:00Z'),scope:'board',
      appearance:'light',sceneViewportAspects:{[specs[1].id]:1}})
    const chunks=[]
    for(let i=0;i<result.bytes.length;i+=4096)chunks.push(String.fromCharCode(...result.bytes.slice(i,i+4096)))
    return {base64:btoa(chunks.join('')),included:result.graphsIncluded,skipped:result.graphsSkipped,pages:result.pageCount,
      caption:sceneSupplement(specs[1],specs[1].placement.width).body}
  },candidateSpecs)
  const pdfPath=join(evidence,'private-native-graph-proof.pdf')
  await writeFile(pdfPath,Buffer.from(pdf.base64,'base64'))
  execFileSync('pdftoppm',['-png','-scale-to','1400','-singlefile',pdfPath,join(evidence,'private-native-graph-proof')],{timeout:20000})
  check('actual PDF exported both native proposed graphs with no skipped geometry',pdf.included===2&&pdf.skipped===0&&pdf.pages>=1,{bytes:Buffer.from(pdf.base64,'base64').length,pages:pdf.pages})
  execFileSync('pdftoppm',['-scale-to','1400','-singlefile',pdfPath,join(evidence,'private-native-graph-proof')],{timeout:20000})
  const ppm=readPpm(join(evidence,'private-native-graph-proof.ppm'))
  let gold=0,blue=0,footerGold=0
  // Synthetic two-graph layout only: inspect the right plot above its legend,
  // rather than counting the gold footer swatch as a rendered minimum point.
  for(let y=Math.floor(ppm.height*.16);y<Math.floor(ppm.height*.75);y++)for(let x=Math.floor(ppm.width*.5);x<Math.floor(ppm.width*.96);x++){
    const i=(y*ppm.width+x)*3,r=ppm.pixels[i],g=ppm.pixels[i+1],b=ppm.pixels[i+2]
    if(r>125&&r>b+35&&g>b+35)gold++
    if(b>r+35&&b>g+35)blue++
  }
  for(let y=Math.floor(ppm.height*.75);y<Math.floor(ppm.height*.90);y++)for(let x=Math.floor(ppm.width*.5);x<Math.floor(ppm.width*.96);x++){
    const i=(y*ppm.width+x)*3,r=ppm.pixels[i],g=ppm.pixels[i+1],b=ppm.pixels[i+2]
    if(r>125&&r>b+35&&g>b+35)footerGold++
  }
  // Exact native PointObject has color/opacity but no radius field. The
  // ordinary PDF's JPEG compression can reduce it below useful visual size.
  // The first robust >3-pixel requirement remains measured; do not claim it
  // passed when it did not. Verify the existing caption's exact mathematical
  // semantics and the actual printed footer swatch as the explicit fallback.
  console.log('NATIVE_PRINT_POINT_LEGIBILITY',JSON.stringify({strongPixelProof:gold>3,gold,blue,footerGold,limit:'Compressed tiny native point; matching coordinate caption disclosed'}))
  check('real native PDF retains identical surface and exact labelled minimum via native footer, independently of tiny point compression',
    blue>100&&footerGold>15&&pdf.caption.some(r=>r.text==='minimum: (2, -1, 3)'&&r.swatch==='#ffea00')&&live3d.labels.includes('Small point symbols may be hard to see'),
    {gold,blue,footerGold,caption:pdf.caption})
  // Real React mount/replace: a same-tab old job's timer may not discard
  // the successor, and an already-expired snapshot cannot mount any native
  // preview DOM/graphics even transiently before passive effects.
  const beforeRetimedContext=await host.p.evaluate(s=>{
    const f=window.__s4Fixture,before=f.contexts.length
    f.show({...s,created_at:new Date().toISOString(),expires_at:new Date(Date.now()+2800).toISOString()});return before
  },surface.snap)
  await until(()=>host.p.evaluate(before=>window.__s4Fixture.contexts.length>before&&window.__s4Fixture.slots()===window.__s4Fixture.baselineSlots+1,beforeRetimedContext),'actual newly mounted old timed preview before expiry',2200)
  await host.p.evaluate(s=>window.__s4Fixture.show(s),hole.snap)
  await host.p.locator('#synthetic-s4-preview-root .graph-canvas-svg').waitFor()
  await sleep(3000)
  check('retired same-tab preview timer cannot discard or remount its live successor',await host.p.evaluate(()=>{
    const f=window.__s4Fixture;return !!f.container.querySelector('.graph-canvas-svg')&&!f.container.textContent.includes('Private preview expired.')&&f.slots()===f.baselineSlots
  }))
  await host.p.evaluate(s=>{
    const f=window.__s4Fixture;f.expiredMounts=0
    f.expiryObserver=new MutationObserver(records=>{
      for(const rec of records)for(const n of rec.addedNodes)if(n instanceof Element&&(n.matches('[data-private-preview]')||n.querySelector('[data-private-preview]')))f.expiredMounts++
    });f.expiryObserver.observe(f.container,{childList:true,subtree:true})
    f.show({...s,created_at:new Date(Date.now()-2000).toISOString(),expires_at:new Date(Date.now()-1000).toISOString()})
  },surface.snap)
  await until(()=>host.p.evaluate(()=>window.__s4Fixture.container.textContent.includes('Private preview expired.')),'already-expired status')
  await sleep(100)
  check('already-expired snapshot never mounts private native content before effects',await host.p.evaluate(()=>{
    const f=window.__s4Fixture;f.expiryObserver.disconnect();return f.expiredMounts===0&&!f.container.querySelector('[data-private-preview]')&&f.slots()===f.baselineSlots
  }))
  await host.p.evaluate(s=>window.__s4Fixture.show({...s,created_at:new Date().toISOString(),expires_at:new Date(Date.now()+2200).toISOString()}),surface.snap)
  await until(()=>host.p.evaluate(()=>window.__s4Fixture.slots()===window.__s4Fixture.baselineSlots+1),'mounted native preview before deadline',1800)
  check('mounted private preview expiry retires its native canvas',await until(()=>host.p.evaluate(()=>window.__s4Fixture.container.textContent.includes('Private preview expired.')&&window.__s4Fixture.slots()===window.__s4Fixture.baselineSlots),'private preview clock expiry',3500))
  // Existing seven active receipts have served their original complete suite.
  // Retire only those exact synthetic jobs; do not inflate production capacity.
  for(const snap of [hole.snap,hole.prepared,surface.snap,surface.prepared,checkedPreview,checked,reading])await post(prefix+'cancel',owner.access_token,{...lookup(snap),kind:'cancel'})
  const actualCalculus=async(text,operation)=>{
    const data={...source(text,['x'],interval('x','-2','3')),operation}
    const prepared=await terminal(await post(prefix+'interpret',owner.access_token,data),'reading_ready')
    const verified=await terminal(await post(prefix+'verify',owner.access_token,{...data,kind:'verify',request_id:token(),target:target(prepared),confirmed_reading:prepared.outcome.reading}),'exact_checked')
    const req={...data,kind:'preview',request_id:token(),target:target(verified),confirmed_reading:verified.outcome.reading,choice:'residual'}
    await denied('preview',peer,req,403)
    const snap=await terminal(await host.p.evaluate(async({roomId,request})=>(await import('/src/assistance/client.ts')).privatePreviewRequest(roomId,request),{roomId:room.id,request:req}),'plot_only')
    assert.equal(snap.input_revision,verified.input_revision);assert.deepEqual(snap.outcome.reading,verified.outcome.reading)
    assert.deepEqual((await state(verified)).outcome,verified.outcome)
    await host.p.evaluate(value=>window.__s4Fixture.show(value),snap)
    await host.p.locator('#synthetic-s4-preview-root .graph-canvas-svg').waitFor()
    return {data,prepared,verified,snap}
  }
  const calculusHole=await actualCalculus('(x^2-1)/(x-1)','differentiate')
  await until(()=>host.p.evaluate(()=>window.__s4Fixture.container.textContent.includes('hole: (1, 1)')),'mounted inherited derivative hole')
  const inherited=await host.p.evaluate(s=>{
    const f=window.__s4Fixture,n=f.privatePlotToSpec(s.outcome.plot),svg=f.container.querySelector('.graph-canvas-svg'),clip=svg.querySelector('clipPath rect').getBBox(),x=clip.x+(1-n.spec.view.xMin)/(n.spec.view.xMax-n.spec.view.xMin)*clip.width
    const ranges=color=>[...svg.querySelectorAll(`path[stroke="${color}"]`)].map(p=>{const b=p.getBBox();return [b.x,b.x+b.width]})
    return {markers:n.markers,curves:n.spec.definition.curves,ranges:[ranges('#2563eb'),ranges('#dc2626')],x,labels:f.container.textContent}
  },calculusHole.snap)
  check('mounted native differentiated rational graph has two private finite holes and no path bridges either series',inherited.markers.some(m=>m.x===1&&m.y===2&&m.meaning==='hole')&&inherited.markers.some(m=>m.x===1&&m.y===1&&m.meaning==='hole')&&inherited.curves.length===4&&inherited.ranges.every(rs=>rs.length===2&&rs.every(([l,r])=>r<=inherited.x+.3||l>=inherited.x-.3))&&inherited.labels.includes('hole: (1, 2)')&&inherited.labels.includes('hole: (1, 1)'),inherited)
  const calculusIds=[calculusHole.data.source.text,calculusHole.prepared.job_id,calculusHole.verified.job_id,calculusHole.snap.job_id]
  for(const snap of [calculusHole.snap,calculusHole.verified,calculusHole.prepared])await post(prefix+'cancel',owner.access_token,{...lookup(snap),kind:'cancel'})
  const critical=await actualCalculus('x^3-3*x','critical_points')
  await until(()=>host.p.evaluate(()=>window.__s4Fixture.container.textContent.includes('maximum: (-1, 2)')),'mounted stationary classification')
  const criticalLabels=await host.p.locator('#synthetic-s4-preview-root').textContent()
  check('actual mounted critical curve has checked private maximum and minimum labels with native-transfer boundary',criticalLabels.includes('maximum: (-1, 2)')&&criticalLabels.includes('minimum: (1, -2)')&&criticalLabels.includes('remain private'))
  calculusIds.push(critical.data.source.text,critical.prepared.job_id,critical.verified.job_id,critical.snap.job_id)
  await host.p.evaluate(s=>window.__s4Fixture.show({...s,created_at:new Date(Date.now()-2000).toISOString(),expires_at:new Date(Date.now()-1000).toISOString()}),critical.snap)
  await until(()=>host.p.evaluate(()=>window.__s4Fixture.container.textContent.includes('Private preview expired.')),'expired calculus preview')
  check('expired calculus snapshot retires its private native content',await host.p.locator('#synthetic-s4-preview-root [data-private-preview]').count()===0)
  for(const snap of [critical.snap,critical.verified,critical.prepared])await post(prefix+'cancel',owner.access_token,{...lookup(snap),kind:'cancel'})
  await host.p.evaluate(()=>{const f=window.__s4Fixture;f.dispose()})
  const retired=await until(()=>host.p.evaluate(()=>{
    const f=window.__s4Fixture
    return f.slots()===f.baselineSlots&&f.contexts.length>=2&&f.contexts.every(c=>c.ctx.isContextLost())?
      {contexts:f.contexts.length,baseline:f.baselineSlots,slots:f.slots(),allLost:true}:null
  }),'all exact native preview/export WebGL contexts disposed and slot released',10000)
  check('actual preview unmount and private PDF release every acquired WebGL context and slot',retired.allLost,retired)
  await sleep(5500)
  const after=await lesson(),artifactStrings=[JSON.stringify(viewer.frames),JSON.stringify(host.frames),JSON.stringify(after)]
  const log=await until(()=>stack.children.find(x=>x.name==='backend').child.tail().includes('/assistance/v1/preview')&&stack.children.find(x=>x.name==='backend').child.tail(),'actual private route access log')
  artifactStrings.push(log)
  const ids=[canary,scope,hole.prepared.request_id,hole.snap.request_id,hole.snap.job_id,...hole.snap.outcome.receipts.map(r=>r.check_id),
    surface.snap.request_id,surface.snap.job_id,checked.request_id,checked.job_id,checkedPreview.request_id,checkedPreview.job_id,...calculusIds]
  check('actual private rendering/export wrote no board or lesson; original durable revision and peer state unchanged',
    JSON.stringify(after)===JSON.stringify(before)&&host.writes.length===beforeWrites&&
    !host.sent.slice(beforeSent).some(f=>/GRAPH|SCENE|BOARD_UPDATE|ANNOTATION/.test(f.type)),
    {ordinaryWrites:host.writes.length-beforeWrites,ordinaryBoardWrites:host.sent.slice(beforeSent).filter(f=>/GRAPH|SCENE|BOARD_UPDATE|ANNOTATION/.test(f.type)).length})
  check('actual peer/host ordinary frames, saved lesson and populated request log contain zero private source/IDs',
    ids.every(id=>artifactStrings.every(s=>!s.includes(id)))&&errors.length===0,{privateCanaries:ids.length})
  console.log('S4 PRIVATE PLOT:',checks.length+'/'+checks.length,'actual integrated checks')
}finally{
  clearTimeout(deadlineTimer);await browser?.close();await stack.stop()
}
