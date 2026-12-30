/** S9 actual isolated browser: no private image upload, real normal approved
 * room image and native ink selection, explicit crop/destination/manual
 * review, source retirement, private same-tab and existing checker. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {deflateSync} from 'node:zlib'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
import {readPpm} from './lib/pdfRaster.mjs'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const engine=process.env.INKPLOT_S9_ENGINE??'chromium',mode=process.env.INKPLOT_S9_FRONTEND??'dev',on=process.env.INKPLOT_S9_DISABLED!=='1',onlyLifecycle=process.env.INKPLOT_S9_LIFECYCLE_ONLY==='1'
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser
const deadline=setTimeout(async()=>{console.error('S9 visual watchdog');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},300000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label,ms=15000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true}),panel=p=>p.getByRole('dialog',{name:'Private math assistance'}),edit=p=>p.getByRole('region',{name:'Private visual source editor'})
const privateMeta='S9_PRIVATE_METADATA_SENTINEL_493837',privateFormula='x^2-5*x+6=0'
const colors=[[247,21,112],[22,184,220],[35,198,24],[240,175,8]]
const selectedInk=[185,23,22],underInk=[27,95,190],otherInk=[21,140,48]
function chunk(tag,data){let crc=0xffffffff;const body=Buffer.concat([Buffer.from(tag),data]);for(const byte of body){crc^=byte;for(let bit=0;bit<8;bit++)crc=crc&1?(crc>>>1)^0xedb88320:crc>>>1}const n=Buffer.alloc(4),sum=Buffer.alloc(4);n.writeUInt32BE(data.length);sum.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([n,body,sum])}
const w=160,h=100,raw=Buffer.alloc(h*(1+4*w)),header=Buffer.alloc(13)
header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6
for(let y=0;y<h;y++)for(let x=0;x<w;x++)raw.set([...colors[(y>=h/2?2:0)+(x>=w/2?1:0)],255],y*(1+4*w)+1+4*x)
const formatFixtures=JSON.parse(await readFile(new URL('../backend/tests/fixtures/assistance_s9_rasters.json',import.meta.url),'utf8')).fixtures
const referenceCorpus=JSON.parse(await readFile(new URL('../backend/tests/fixtures/assistance_s9_visual_corpus.json',import.meta.url),'utf8')).cases
const sig=Buffer.from([137,80,78,71,13,10,26,10]),png=Buffer.concat([sig,chunk('IHDR',header),chunk('tEXt',Buffer.from('Comment\0'+privateMeta)),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
const distinctive=[254,0,254],uniqueRaw=Buffer.alloc(h*(1+4*w))
for(let y=0;y<h;y++)for(let x=0;x<w;x++)uniqueRaw.set([...distinctive,255],y*(1+4*w)+1+4*x)
const uniquePng=Buffer.concat([sig,chunk('IHDR',header),chunk('tEXt',Buffer.from('Comment\0'+privateMeta)),chunk('IDAT',deflateSync(uniqueRaw)),chunk('IEND',Buffer.alloc(0))])
const wrapPng=(idat,hdr=header)=>Buffer.concat([sig,chunk('IHDR',hdr),chunk('IDAT',idat),chunk('IEND',Buffer.alloc(0))])
const malformed=wrapPng(Buffer.from([1,2,3,4])),goodDeflate=deflateSync(raw)
const badAdler=Buffer.from(goodDeflate);badAdler[badAdler.length-1]^=1
const badFilter=Buffer.from(raw);badFilter[(1+4*w)*37]=5
const interlacedHeader=Buffer.from(header);interlacedHeader[12]=1
const adamRows=[]
for(const [x,y,dx,dy] of [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]){
  for(let py=y;py<h;py+=dy){
    const row=[0]
    for(let px=x;px<w;px+=dx)row.push(...colors[(py>=h/2?2:0)+(px>=w/2?1:0)],255)
    if(row.length>1)adamRows.push(Buffer.from(row))
  }
}
const interlacedPng=wrapPng(deflateSync(Buffer.concat(adamRows)),interlacedHeader)
const animation=Buffer.concat([sig,chunk('IHDR',header),chunk('acTL',Buffer.from([0,0,0,2,0,0,0,0])),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
const tooLarge=Buffer.from(header);tooLarge.writeUInt32BE(4096);tooLarge.writeUInt32BE(4096,4)
const oversized=Buffer.concat([sig,chunk('IHDR',tooLarge),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
const base={angle:0,backgroundColor:'transparent',fillStyle:'solid',strokeStyle:'solid',roughness:0,opacity:100,groupIds:[],frameId:null,roundness:null,seed:81,version:1,versionNonce:2,isDeleted:false,boundElements:null,updated:1700000000000,link:null,locked:false}
const pen=(id,x,y,color,index)=>({...base,id,x,y,width:160,height:30,strokeColor:color,index,strokeWidth:12,type:'freedraw',points:[[0,0],[25,10],[50,20],[80,30],[120,25],[160,20]],pressures:[],simulatePressure:true,lastCommittedPoint:null})
const image={...base,id:'s9-approved-image',type:'image',fileId:'s9-existing-file',x:800,y:160,width:120,height:150,strokeColor:'#000000',strokeWidth:1,index:'a0',status:'saved',scale:[1,1],crop:{x:0,y:0,width:80,height:100,naturalWidth:160,naturalHeight:100}}
const rectangle={...base,id:'s9-underlying-shape',type:'rectangle',x:500,y:250,width:70,height:220,strokeColor:'#1b5fbe',backgroundColor:'#1b5fbe',strokeWidth:1,index:'a1'}
const ink=pen('s9-selected-ink',450,350,'#b91716','a2'),nearby=pen('s9-unselected-ink',450,445,'#158c30','a3')
const previewPixels=async(p,targets=colors)=>p.locator('canvas[data-private-crop-canvas]').evaluate((canvas,targets)=>{
  const ctx=canvas.getContext('2d'),a=ctx.getImageData(0,0,canvas.width,canvas.height).data,counts=targets.map(()=>0)
  for(let i=0;i<a.length;i+=4)for(let j=0;j<targets.length;j++)if(a[i+3]===255&&targets[j].every((v,k)=>Math.abs(a[i+k]-v)<=4))counts[j]++
  const pixel=(x,y)=>Array.from(ctx.getImageData(Math.floor(x*canvas.width),Math.floor(y*canvas.height),1,1).data)
  return {width:canvas.width,height:canvas.height,counts,left:pixel(.25,.5),right:pixel(.75,.5)}
},targets)
const quadrantPixels=async(p)=>p.locator('canvas[data-private-crop-canvas]').evaluate(c=>{
  const ctx=c.getContext('2d'),points=[[.25,.25],[.75,.25],[.25,.75],[.75,.75]]
  return {width:c.width,height:c.height,pixels:points.map(([x,y])=>Array.from(ctx.getImageData(Math.floor(x*c.width),Math.floor(y*c.height),1,1).data).slice(0,3))}
})
const discoverPixel=async(p,target)=>p.evaluate(target=>{
  for(const canvas of document.querySelectorAll('canvas.excalidraw__canvas')){
    let d;try{d=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data}catch{continue}
    const r=canvas.getBoundingClientRect()
    for(let y=20;y<canvas.height-20;y+=2)for(let x=20;x<canvas.width-20;x+=2){const i=4*(y*canvas.width+x)
      if(d[i+3]>200&&target.every((v,k)=>Math.abs(d[i+k]-v)<5)){
        const ux=r.left+x*r.width/canvas.width,uy=r.top+y*r.height/canvas.height
        if(document.elementFromPoint(ux,uy)?.matches('canvas.excalidraw__canvas.interactive'))return{x:ux,y:uy}
      }}
  }return null
},target)
const imageCenter=async p=>p.evaluate(targets=>{
  for(const canvas of document.querySelectorAll('canvas.excalidraw__canvas')){
    let d;try{d=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data}catch{continue}
    let left=Infinity,top=Infinity,right=-1,bottom=-1
    for(let y=0;y<canvas.height;y+=2)for(let x=0;x<canvas.width;x+=2){const i=4*(y*canvas.width+x)
      if(d[i+3]>200&&targets.some(c=>c.every((v,k)=>Math.abs(d[i+k]-v)<5))){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)}}
    if(right>left&&bottom>top){const r=canvas.getBoundingClientRect(),x=r.left+(left+right)/2*r.width/canvas.width,y=r.top+(top+bottom)/2*r.height/canvas.height
      if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive'))return {x,y}
    }
  }return null
},[colors[0],colors[2]])
const inkBounds=async(p,target)=>p.evaluate(target=>{
  for(const canvas of document.querySelectorAll('canvas.excalidraw__canvas')){
    let d;try{d=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data}catch{continue}
    let left=Infinity,top=Infinity,right=-1,bottom=-1
    for(let y=0;y<canvas.height;y+=2)for(let x=0;x<canvas.width;x+=2){const i=4*(y*canvas.width+x);if(d[i+3]>200&&target.every((v,k)=>Math.abs(d[i+k]-v)<5)){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)}}
    if(right>=0){
      const rect=canvas.getBoundingClientRect(),x=rect.left+left*rect.width/canvas.width-12,y=rect.top+top*rect.height/canvas.height-12,
        endX=rect.left+right*rect.width/canvas.width+12,endY=rect.top+bottom*rect.height/canvas.height+12
      if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive'))return {x,y,endX,endY}
    }
  }return null
},target)
const clearNativeSelection=async(p)=>{
  await p.mouse.click(950,740) // real blank canvas, not a programmatic state write
  await until(async()=>await p.locator('.selected-shape-actions:visible').count()===0,'ordinary native selection cleared')
}
const selectInk=async(p,knownBounds,expectedIds=[ink.id])=>{
  await clearNativeSelection(p)
  const r=knownBounds??await until(()=>inkBounds(p,selectedInk),'actual visible selected stroke rectangle')
  await p.locator('label:has([data-testid="toolbar-selection"]):visible').first().click()
  await p.mouse.move(r.x,r.y);await p.mouse.down()
  // Excalidraw processes native drag updates per paint. A synthetic burst of
  // ten events in <10ms can leave only the FIRST 20×9 step rendered in WebKit
  // (proved in ordinary flags-off browser); model a real enclosing gesture.
  for(let j=1;j<=10;j++){
    await p.mouse.move(r.x+(r.endX-r.x)*j/10,r.y+(r.endY-r.y)*j/10)
    await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)))
  }
  await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  await p.mouse.up()
  await until(async()=>await p.locator('.selected-shape-actions:visible').count()>0,'actual ordinary native selected properties')
  if(mode==='dev'){
    const selected=await p.evaluate(()=>{const api=window.__s9FixtureAPI,state=api.getAppState();return {ids:state.selectedElementIds,selected:api.getSceneElementsIncludingDeleted().filter(e=>state.selectedElementIds[e.id])}})
    console.log('INK_SELECTION actual selected rows',JSON.stringify(selected));assert.deepEqual(Object.keys(selected.ids).filter(k=>selected.ids[k]).sort(),[...expectedIds].sort())
  }
  return r
}

try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),LOG_LEVEL:'INFO',ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:on?'1':'0',ASSISTANCE_INK:on?'1':'0',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:mode})
  browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_S9_EVIDENCE??join(stack.runDir,'s9');await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticVisual42!'})
  const owner=await user('S9 Synthetic owner','s9owner@example.com'),guest=await user('S9 Synthetic guest','s9guest@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable S9 visual room',subject:'Mathematics'})
  const inv=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:inv.token});await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+guest.user.id+'/permissions',{token:owner.access_token,body:{can_write:true,can_highlight:true}})
  const lessonPath='/rooms/'+room.id+'/lesson'
  // Seed only ordinary approved synthetic assets through the existing API.
  const ordinaryPng=Buffer.concat([sig,chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
  await post(lessonPath+'/files',owner.access_token,{file_id:image.fileId,data_url:'data:image/png;base64,'+ordinaryPng.toString('base64')})
  await apiRequest(stack.apiUrl,'PUT',lessonPath,{token:owner.access_token,body:{schema_version:3,base_revision:0,elements:[image,rectangle,ink,nearby],equations:[],graphs:[],graph_annotations:[]}})
  const context=()=>browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true})
  const open=async(ctx,actor)=>{
    const p=await ctx.newPage(),frames=[],sent=[],requests=[]
    p.setDefaultTimeout(18000);p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>{ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)});ws.on('framesent',({payload})=>{if(typeof payload==='string')sent.push(payload)})})
    p.on('request',r=>requests.push({url:new URL(r.url()).pathname,method:r.method(),body:r.postData()}))
    await p.addInitScript(t=>{localStorage.setItem('math-classroom-auth-token-v1',t);localStorage.setItem('math-classroom-theme-v1','light')},actor.access_token)
    if(mode==='dev'){
      await p.addInitScript(()=>{window.__s9Observe=(cb,api)=>{window.__s9FixtureAPI=api;cb?.(api)}})
      await p.route('**/src/components/Whiteboard/ExcalidrawWrapper.tsx*',async route=>{
        const response=await route.fetch(),body=await response.text(),marker=/excalidrawAPI:\s*onExcalidrawAPI\b/g
        assert.equal([...body.matchAll(marker)].length,1)
        await route.fulfill({response,body:body.replace(marker,'excalidrawAPI: (api) => window.__s9Observe(onExcalidrawAPI, api)')})
      })
    }

    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'actual owner/guest join')
    await p.locator('canvas.excalidraw__canvas.interactive').waitFor()
    return {p,ctx,frames,sent,requests}
  }
  const host=await open(await context(),owner),peer=await open(await context(),guest),second=await open(await context(),owner),p=host.p
  await btn(p,'AI tools').waitFor();await btn(second.p,'AI tools').waitFor()
  const switchTheme=async(theme)=>{
    if(await p.locator('html').getAttribute('data-theme')===theme)return
    const menu=p.locator('.classroom-header-menu > summary');await menu.click();await btn(p,'Switch to '+theme+' theme').click();await p.locator('html[data-theme="'+theme+'"]').waitFor()
    if(await p.locator('.classroom-header-menu[open]').count())await menu.click()
  }
  check('one host Math assist; no admitted writer probe or action',await btn(p,'AI tools').count()===1&&await btn(peer.p,'AI tools').count()===0&&peer.requests.every(r=>!r.url.includes('/assistance/v1/')))
  await btn(p,'AI tools').click();await panel(p).waitFor()
  const settleResponsive=async(active)=>{
      let previous='',repeats=0
      return until(async()=>{
        const toggle=btn(p,'AI tools'),shown=await panel(p).isVisible(),action=shown&&await btn(panel(p),'Use a private local image').isVisible(),crop=shown&&await p.locator('[data-private-crop-canvas]').isVisible()
        const state=shown&&active&&crop?'retained_crop':shown&&action?'ready_workspace':!shown&&await toggle.isVisible()&&await toggle.getAttribute('aria-pressed')==='false'?'retired_workspace':''
        if(state&&state===previous)repeats++;else {previous=state;repeats=1}
        return state&&repeats>=3?state:false
      },'stable responsive transition',15000).catch(async err=>{
        await p.screenshot({path:join(evidence,'open-resize-diagnostic-red.png')})
        console.log('RESIZE_STATE',await panel(p).allTextContents(),await btn(p,'AI tools').count(),await p.evaluate(()=>({width:innerWidth,visibility:document.visibilityState})))
        throw err
      })
    }
  if(!on){check('image and ink flags off hide all visual and handwriting source entry points; ordinary workspace remains',await btn(panel(p),'Use a private local image').count()===0&&await btn(panel(p),'Read handwriting').count()===0&&await btn(panel(p),'Read handwriting photo').count()===0&&await btn(panel(p),'Typeset copy').count()===0&&await panel(p).getByLabel('Private formula').count()===1)}
  else if(process.env.INKPLOT_S9_RESIZE_DIAGNOSTIC==='1'){
    await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'})
    await p.setViewportSize({width:390,height:844});await btn(p,'AI tools').waitFor({state:'visible'});await btn(p,'AI tools').click();await panel(p).waitFor()
    const load=async()=>{await btn(panel(p),'Use a private local image').click();await edit(p).getByLabel('Choose private image').setInputFiles({buffer:png,mimeType:'image/png',name:'synthetic.png'});await p.locator('[data-private-crop-canvas]').waitFor()}
    await load();await btn(edit(p),'Discard private image and return').click();await edit(p).waitFor({state:'detached'})
    await p.setViewportSize({width:768,height:900})
    const fromPhone=await settleResponsive(false)
    console.log('OPEN_RESIZE_FROM_PHONE',fromPhone)
    if(fromPhone==='retired_workspace'){await btn(p,'AI tools').click();await panel(p).waitFor()}
    check('open workspace normal 390→768 transition eventually exposes local action or safely retires to opener',await btn(panel(p),'Use a private local image').isVisible(),{fromPhone})
    await load();await p.evaluate(()=>{window.__s9ResizeCrop=document.querySelector('[data-private-crop-canvas]')})
    await p.setViewportSize({width:390,height:844})
    const fromTablet=await settleResponsive(true)
    const buffer=await p.evaluate(()=>{const c=window.__s9ResizeCrop;return {connected:c.isConnected,width:c.width,height:c.height}})
    console.log('OPEN_RESIZE_FROM_TABLET_ACTIVE',fromTablet,JSON.stringify(buffer))
    if(fromTablet==='retained_crop')check('active crop survives normal responsive transition with exact pixel dimensions',buffer.connected&&buffer.width===w&&buffer.height===h)
    else {
      check('responsive workspace remount safely retires active crop pixels',!buffer.connected&&buffer.width===0&&buffer.height===0,{fromTablet,buffer})
      if(fromTablet==='retired_workspace'){await btn(p,'AI tools').click();await panel(p).waitFor()}
      check('actual opener permits fresh visual source after responsive retirement',await btn(panel(p),'Use a private local image').isVisible())
    }
    await p.screenshot({path:join(evidence,'open-resize-final.png')})
  }
  else if(process.env.INKPLOT_S9_INK_DIAGNOSTIC==='1'){
    await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'})
    await p.bringToFront()
    await selectInk(p)
    await btn(p,'AI tools').click();await panel(p).waitFor()
    console.log('INK_DIAGNOSTIC private panel',await panel(p).textContent())
    await btn(panel(p),'Review selected ink').click();await btn(edit(p),'Load selected source').click();await p.locator('canvas[data-private-crop-canvas]').waitFor()
    const raster=await previewPixels(p,[selectedInk,underInk,otherInk,...colors])
    check('real isolated selected ink diagnostic',raster.counts[0]>100&&raster.counts.slice(1).every(x=>x===0),raster)
  }
  else{
    const lesson=()=>apiRequest(stack.apiUrl,'GET',lessonPath,{token:owner.access_token})
    const before=await lesson(),normalMark=host.requests.length,peerMark=peer.frames.length,secondMark=second.frames.length
    const local=async()=>{await btn(panel(p),'Use a private local image').click();await edit(p).waitFor()}
    const choose=async(buffer,mimeType='image/png',name='s9.png')=>edit(p).getByLabel('Choose private image').setInputFiles({name,mimeType,buffer})
    const awaitCanvas=()=>p.locator('canvas[data-private-crop-canvas]').waitFor()
    const discard=async()=>{await btn(edit(p),'Discard private image and return').click();await edit(p).waitFor({state:'detached'})}
    if(!onlyLifecycle){
    await local()
    const invalids=[
      ['APNG control',animation,'image/png'],['actual two-frame APNG',Buffer.from(formatFixtures.animatedPNG.bytes,'base64'),'image/png'],
      ['actual two-frame WebP',Buffer.from(formatFixtures.animatedWebP.bytes,'base64'),'image/webp'],
      ['oversized decoded header',oversized,'image/png'],['malformed compressed pixels',malformed,'image/png'],
      ['wrong PNG Adler with valid container CRC',wrapPng(badAdler),'image/png'],
      ['truncated PNG zlib stream',wrapPng(goodDeflate.subarray(0,-2)),'image/png'],
      ['trailing PNG zlib bytes',wrapPng(Buffer.concat([goodDeflate,Buffer.from([1,2])])),'image/png'],
      ['concatenated PNG zlib streams',wrapPng(Buffer.concat([goodDeflate,goodDeflate])),'image/png'],
      ['short expanded PNG scanlines',wrapPng(deflateSync(raw.subarray(0,-1))),'image/png'],
      ['excess expanded PNG scanlines',wrapPng(deflateSync(Buffer.concat([raw,Buffer.from([0])]))),'image/png'],
      ['invalid PNG scanline filter',wrapPng(deflateSync(badFilter)),'image/png'],
      ['PNG expanded output beyond declared geometry',wrapPng(deflateSync(Buffer.alloc(1024*1024))),'image/png'],
      ['MIME mismatch',png,'image/jpeg'],['above private 5MiB',Buffer.alloc(5*1024*1024+1),'image/png']
    ]
    for(const [label,buffer,mime] of invalids){
      await choose(buffer,mime);await edit(p).getByRole('alert').waitFor();await until(()=>edit(p).getByLabel('Choose private image').isEnabled(),'bad source released')
      check(label+' rejected before preview, with safe retry',await p.locator('canvas[data-private-crop-canvas]').count()===0)
    }
    for(const [key,order,tolerance] of [['normalizedJPEGOrientation6',[2,0,3,1],12],['normalizedWebPOrientation8',[1,3,0,2],1]]){
      const fixture=formatFixtures[key]
      await choose(Buffer.from(fixture.bytes,'base64'),fixture.mime,key);await awaitCanvas()
      const actual=await quadrantPixels(p)
      check('actual '+key+' normalized exactly once',actual.width===h&&actual.height===w&&actual.pixels.every((c,i)=>c.every((v,j)=>Math.abs(v-colors[order[i]][j])<=tolerance)),actual)
      await discard();await local()
    }
    await choose(interlacedPng);await awaitCanvas()
    const adam=await previewPixels(p)
    check('valid Adam7 PNG decodes all independent original color swatches',adam.width===w&&adam.height===h&&adam.counts.every(x=>x===w*h/4),adam)
    await discard();await btn(panel(p),'Read handwriting photo').click();await edit(p).waitFor()
    await choose(png);await awaitCanvas()
    check('handwriting photo starts a private original crop with no specialist configuration or vector transfer',await edit(p).getByText(/Specialist handwriting recognition is not connected/).count()===1&&await edit(p).getByLabel('Selected handwriting scope').count()===0&&host.requests.slice(normalMark).every(r=>!r.url.endsWith('/hosted_visual')&&!r.url.endsWith('/handwriting_strokes')))
    const full=await previewPixels(p)
    check('valid private PNG actually decodes four original color swatches without ordinary transfer',full.width===w&&full.height===h&&full.counts.every(x=>x===w*h/4),full)
    await edit(p).getByLabel('Crop width percent').fill('50')
    await btn(edit(p),'Rotate 90°').click()
    const rotated=await previewPixels(p)
    check('crop then rotation matches independent pixel geometry',rotated.width===h&&rotated.height===w/2&&rotated.left.slice(0,3).every((v,i)=>v===colors[2][i])&&rotated.right.slice(0,3).every((v,i)=>v===colors[0][i]),rotated)
    await edit(p).getByLabel('Redaction left percent').fill('50')
    await edit(p).getByLabel('Redaction top percent').fill('0')
    await edit(p).getByLabel('Redaction width percent').fill('50')
    await edit(p).getByLabel('Redaction height percent').fill('100')
    await btn(edit(p),'Add opaque redaction').click()
    const redacted=await previewPixels(p,[...colors,[0,0,0]])
    check('opaque redaction composited into actual crop pixels; excluded source never appears',redacted.counts[0]===0&&redacted.counts[1]===0&&redacted.counts[3]===0&&redacted.counts[2]===4000&&redacted.counts[4]===4000,redacted)
    check('explicit destination consent required; no checker request before crop/review',await btn(edit(p),'Confirm crop and review reading').isDisabled()&&host.requests.slice(normalMark).every(r=>!r.url.includes('/assistance/v1/interpret')))
    await edit(p).getByRole('checkbox',{name:/Keep this crop/}).check();await btn(edit(p),'Confirm crop and review reading').click()
    await edit(p).getByLabel('Editable visual reading').waitFor()
    for(const unsafe of ['pix','pi2','x^2^3','2 1/3','sqrt(4)2','x_1y']){
      await edit(p).getByLabel('Editable visual reading').fill(unsafe)
      assert(await edit(p).getByRole('checkbox',{name:/compared the crop/}).isDisabled(),unsafe+' cannot be confirmed as a visual formula')
      assert(await btn(edit(p),'Use reviewed formula').isDisabled())
    }
    check('actual manual visual editor requires explicit correction of ambiguous joins and repeated scripts',true)
    await edit(p).getByLabel('Editable visual reading').fill(privateFormula)
    check('private original crop and typeset draft visible, manual confirmation required',await btn(edit(p),'Use reviewed formula').isDisabled()&&await edit(p).locator('.katex').count()>0&&(await previewPixels(p,[...colors,[0,0,0]])).counts[4]===4000)
    const layout=await edit(p).evaluate(el=>{
      const a=el.querySelector('.assist-visual-preview').getBoundingClientRect(),b=el.querySelector('.assist-visual-typeset').getBoundingClientRect()
      return {cropX:a.x,cropRight:a.right,cropY:a.y,typesetX:b.x,typesetY:b.y,overflow:el.scrollWidth>el.clientWidth+1}
    })
    check('actual desktop crop and typeset draft placed beside each other without overflow',layout.typesetX>=layout.cropRight&&Math.abs(layout.cropY-layout.typesetY)<3&&!layout.overflow,layout)
    await edit(p).scrollIntoViewIfNeeded();await p.locator('.workspace-inspector:has(.assist-workspace)').screenshot({path:join(evidence,'visual-review-1440-light.png')})
    await btn(second.p,'AI tools').click();await panel(second.p).waitFor()
    check('real second same-account tab and admitted writer cannot see private crop or transcription',await panel(second.p).getByLabel('Private formula').inputValue()===''&&await peer.p.locator('[data-private-crop-canvas]').count()===0&&await second.p.locator('[data-private-crop-canvas]').count()===0)
    await btn(second.p,'AI tools').click()
    await p.evaluate(()=>{window.__s9RetainedCrop=document.querySelector('[data-private-crop-canvas]')})
    await edit(p).getByRole('checkbox',{name:/compared the crop/}).check();await btn(edit(p),'Use reviewed formula').click();await edit(p).waitFor({state:'detached'})
    check('image immediately released; only exact copied formula remains',await p.locator('[data-private-crop-canvas]').count()===0&&await panel(p).getByLabel('Private formula').inputValue()===privateFormula&&await p.evaluate(()=>{const c=window.__s9RetainedCrop;delete window.__s9RetainedCrop;return c&&!c.isConnected&&c.width===0&&c.height===0}))
    await panel(p).getByLabel('Operation',{exact:true}).selectOption('solve_and_graph');await panel(p).getByLabel('Real domain').selectOption('reals')
    await btn(panel(p),'Review interpretation').click();await panel(p).getByRole('region',{name:'Proposed interpretation'}).waitFor()
    check('S2 requires separate confirmed interpretation before S3/S4',await panel(p).getByRole('region',{name:'Final answer'}).count()===0)
    await btn(panel(p),'Solve & graph').click();await panel(p).getByRole('region',{name:'Final answer'}).waitFor();await panel(p).locator('[data-private-preview]').waitFor()
    check('actual manual visual reading reaches existing isolated checked algebra and native private plot',await panel(p).locator('.assist-final').textContent()==='2, 3'&&await peer.p.locator('article[data-graph-view]').count()===0)
    await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'})
    await p.bringToFront()
    const imagePoint=await until(()=>discoverPixel(p,colors[0]),'real approved image visible swatch')
    await p.locator('label:has([data-testid="toolbar-selection"]):visible').first().click();await p.mouse.click(imagePoint.x,imagePoint.y)
    await btn(p,'AI tools').click();await panel(p).waitFor()
    await btn(panel(p),'Review selected image').click();await edit(p).waitFor()
    await btn(edit(p),'Load selected source').click();await awaitCanvas()
    const board=await previewPixels(p)
    check('selected approved room image actual source crop excludes hidden right side before manual crop',board.width===80&&board.height===100&&board.counts[0]===4000&&board.counts[2]===4000&&board.counts[1]===0&&board.counts[3]===0,board)
    const acquired=host.requests.filter(r=>r.url.endsWith('/assistance/v1/image_source'))
    check('only exact live object/file reference submitted; no source URL or crop bytes',acquired.length===1&&JSON.parse(acquired[0].body).object_id===image.id&&JSON.parse(acquired[0].body).file_id===image.fileId&&!acquired[0].body.includes('data:image'))
    await discard();await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'})
    await clearNativeSelection(p)
    const noSelectionRequestCount=host.requests.filter(r=>r.url.endsWith('/assistance/v1/image_source')).length
    await btn(p,'AI tools').click();await panel(p).waitFor()
    check('genuinely unselected source has no ink/image action, no crop or binary read',await btn(panel(p),'Review selected ink').count()===0&&await btn(panel(p),'Review selected image').count()===0&&await p.locator('[data-private-crop-canvas]').count()===0&&host.requests.filter(r=>r.url.endsWith('/assistance/v1/image_source')).length===noSelectionRequestCount)
    await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'})
    const observedInkBounds=await selectInk(p)
    await btn(p,'AI tools').click();await panel(p).waitFor()
    await btn(panel(p),'Read handwriting').click();await btn(edit(p),'Load selected source').click();await awaitCanvas()
    check('selected handwriting scope is exact complete native pen only, not shape or nearby stroke, no vector sent',/1 complete selected stroke · 6 points/.test(await edit(p).getByLabel('Selected handwriting scope').textContent())&&host.requests.slice(normalMark).every(r=>!r.url.endsWith('/handwriting_strokes')&&!r.url.endsWith('/hosted_visual')))
    const raster=await previewPixels(p,[selectedInk,underInk,otherInk,...colors])
    check('real selected native ink raster contains ONLY selected pen, no underlying shape/other stroke/image',raster.counts[0]>100&&raster.counts.slice(1).every(x=>x===0),raster)
    await discard();await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'})
    // Same selected pen in the dark native or fallback color renderer. Expected
    // pixels are independent swatches of the known native dark filter.
    await switchTheme('dark')
    const darkColors=await p.evaluate(targets=>{
      const c=document.createElement('canvas');c.width=targets.length+1;c.height=1;const ctx=c.getContext('2d')
      ctx.filter='invert(93%) hue-rotate(180deg)';ctx.fillStyle='#1e1e1e';ctx.fillRect(0,0,1,1)
      targets.forEach((v,i)=>{ctx.fillStyle='rgb('+v.join(',')+')';ctx.fillRect(i+1,0,1,1)})
      const d=ctx.getImageData(0,0,c.width,1).data
      const native=[d[0],d[1],d[2]].every(v=>Math.abs(v-211)<=2)
      if(native)return targets.map((_,i)=>Array.from(d.slice(4*(i+1),4*(i+1)+3)))
      return targets.map(color=>{const [r,g,b]=color.map(v=>237.15-.86*v);return[-.574*r+1.43*g+.144*b,.426*r+.43*g+.144*b,.426*r+1.43*g-.856*b].map(x=>Math.min(255,Math.max(0,Math.round(x))))})
    },[selectedInk,underInk,otherInk,...colors])
    await selectInk(p,observedInkBounds)
    await btn(p,'AI tools').click();await panel(p).waitFor()
    await btn(panel(p),'Review selected ink').click();await btn(edit(p),'Load selected source').click();await awaitCanvas()
    const darkRaster=await previewPixels(p,darkColors)
    check('dark selected ordinary pen raster honors source ink transform and excludes all other objects',darkRaster.counts[0]>100&&darkRaster.counts.slice(1).every(x=>x===0),darkRaster)
    await edit(p).scrollIntoViewIfNeeded();await p.locator('.workspace-inspector:has(.assist-workspace)').screenshot({path:join(evidence,'visual-ink-1440-dark.png')})
    await discard();await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'});await switchTheme('light')
    // Actual same-layer selection of two native ordinary pen strokes. The
    // tall underlying rectangle crosses both but is not enclosed or copied.
    await clearNativeSelection(p)
    const greenBounds=await until(()=>inkBounds(p,otherInk),'actual second pen rectangle')
    const bothBounds={x:Math.min(observedInkBounds.x,greenBounds.x),y:Math.min(observedInkBounds.y,greenBounds.y),endX:Math.max(observedInkBounds.endX,greenBounds.endX),endY:Math.max(observedInkBounds.endY,greenBounds.endY)}
    await selectInk(p,bothBounds,[ink.id,nearby.id])
    await btn(p,'AI tools').click();await panel(p).waitFor()
    await btn(panel(p),'Review selected ink').click();await btn(edit(p),'Load selected source').click();await awaitCanvas()
    const bothRaster=await previewPixels(p,[selectedInk,otherInk,underInk,...colors])
    check('real two-pen native selection copies both selected strokes and excludes underlying rectangle/image',bothRaster.counts[0]>100&&bothRaster.counts[1]>100&&bothRaster.counts.slice(2).every(x=>x===0),bothRaster)
    await discard();await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'})
    // A distinctive local-only image cannot appear in the ordinary PDF.
    await btn(p,'AI tools').click();await panel(p).waitFor();await local();await choose(uniquePng);await awaitCanvas()
    assert((await previewPixels(p,[distinctive])).counts[0]===w*h)
    await discard();await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'});await p.mouse.click(950,740)
    await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click()
    const exportDialog=p.getByRole('dialog',{name:'Export board'}),download=p.waitForEvent('download')
    await exportDialog.getByRole('button',{name:/Export PDF/}).click()
    const file=await download,path=join(evidence,'ordinary-board-after-private.pdf');await file.saveAs(path)
    const pdfText=execFileSync('pdftotext',[path,'-'],{encoding:'utf8',timeout:15000});assert(pdfText.includes('Disposable S9 visual room'))
    const stem=join(evidence,'ordinary-board-raster');execFileSync('pdftoppm',['-f','1','-l','1','-singlefile','-scale-to','1100',path,stem],{timeout:20000})
    const ppm=readPpm(stem+'.ppm');let privatePixels=0
    for(let i=0;i<ppm.pixels.length;i+=3){const [r,g,b]=ppm.pixels.subarray(i,i+3);if(r>232&&b>232&&g<25)privatePixels++}
    check('real ordinary exported PDF contains no private distinctive image pixels, metadata or formula',privatePixels===0&&!pdfText.includes(privateFormula)&&!pdfText.includes(privateMeta),{privatePixels})
    await p.keyboard.press('Escape');await exportDialog.waitFor({state:'hidden'})
    // Direct product module validation only from the disposable dev origin;
    // no fixture adapter/module is available in the production bundle.
    if(mode==='dev'){
      const encoded=await p.evaluate(async data=>{
        const {decodePrivateRaster,encodePrivateCrop,releaseCanvas,requireVisibleCropDimensions}=await import('/src/assistance/privateRaster.ts')
        const c=await decodePrivateRaster(new Blob([new Uint8Array(data)],{type:'image/png'}),new AbortController().signal)
        requireVisibleCropDimensions(c,{width:160,height:100});let mismatchRejected=false;try{requireVisibleCropDimensions(c,{width:320,height:100})}catch{mismatchRejected=true}
        const out=await encodePrivateCrop(c,new AbortController().signal),b=new Uint8Array(await out.arrayBuffer())
        const chunks=[];let i=8;while(i+12<=b.length){const n=new DataView(b.buffer).getUint32(i);chunks.push(String.fromCharCode(...b.subarray(i+4,i+8)));i+=12+n}
        releaseCanvas(c);return{chunks,metadata:new TextDecoder().decode(b).includes('S9_PRIVATE_METADATA_SENTINEL_493837'),size:out.size,mismatchRejected}
      },Array.from(png))
      check('actual normalized re-encoded PNG includes pixel-critical chunks only; source metadata stripped',!encoded.metadata&&encoded.mismatchRejected&&encoded.chunks.every(x=>['IHDR','IDAT','IEND','PLTE','tRNS'].includes(x)),encoded)
    }
    const after=await lesson(),normal=host.requests.slice(normalMark).filter(r=>!r.url.includes('/assistance/v1/'))
    check('private image/ink and reading never stage new attachment or modify ordinary board/lesson',JSON.stringify(after.elements)===JSON.stringify(before.elements)&&JSON.stringify(after.equations)===JSON.stringify(before.equations)&&JSON.stringify(after.graphs)===JSON.stringify(before.graphs)&&normal.every(r=>r.method!=='POST'||!r.url.endsWith('/lesson/files')))
    const log=stack.children.findLast(e=>e.name==='backend').child.tail(),privateIds=host.requests.filter(r=>r.url.includes('/assistance/v1/')&&r.method==='POST').flatMap(r=>{const b=JSON.parse(r.body);return[b.tab_scope,b.request_id]}).filter(Boolean)
    const escaped=JSON.stringify([normal,host.sent,peer.frames.slice(peerMark),second.frames.slice(secondMark),after,await p.evaluate(()=>({local:{...localStorage},session:{...sessionStorage}}))])
    check('no private media metadata/formula/scope in ordinary WS, saved state, local/session storage or request audit log',[privateMeta,privateFormula,...privateIds].every(s=>!escaped.includes(s)&&!log.includes(s))&&log.includes('/assistance/v1/image_source'))
    }else {await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'})}
    // A late approved image read must not re-open after a remote ordinary
    // source change. Hold HTTP response, then move the source from other tab.
    await p.bringToFront();await p.mouse.click(950,740) // dismiss ordinary drawing properties covering stored image
    const heldPoint=await until(()=>imageCenter(p),'approved image center for held read').catch(async error=>{
      await p.screenshot({path:join(evidence,'held-image-diagnostic.png')})
      console.log('HELD_SOURCE_DIAGNOSTIC',await p.evaluate(()=>({visibility:document.visibilityState,theme:document.documentElement.dataset.theme,canvases:[...document.querySelectorAll('canvas.excalidraw__canvas')].map(c=>({width:c.width,height:c.height,rect:c.getBoundingClientRect().toJSON()})),state:window.__s9FixtureAPI?.getAppState().selectedElementIds})))
      throw error
    })
    await p.locator('label:has([data-testid="toolbar-selection"]):visible').first().click()
    await p.mouse.click(heldPoint.x,heldPoint.y);await btn(p,'AI tools').click();await panel(p).waitFor()
    await btn(panel(p),'Review selected image').click()
    let resumeRead,readStarted
    const waiting=new Promise(r=>resumeRead=r),observed=new Promise(r=>readStarted=r)
    await p.route('**/assistance/v1/image_source',async route=>{const response=await route.fetch();assert(response.ok());readStarted();await waiting;await route.fulfill({response}).catch(()=>{})},{times:1})
    await btn(edit(p),'Load selected source').click();await observed
    await second.p.bringToFront();await second.p.mouse.click(950,740)
    const movePoint=await until(()=>imageCenter(second.p),'other owner visible room image center')
    const moveStart=host.frames.length
    await second.p.locator('label:has([data-testid="toolbar-selection"]):visible').first().click()
    await second.p.mouse.click(movePoint.x,movePoint.y)
    if(mode==='dev')assert.deepEqual(await second.p.evaluate(()=>{const api=window.__s9FixtureAPI;return Object.entries(api.getAppState().selectedElementIds).filter(([,v])=>v).map(([k])=>k)}),[image.id])
    await second.p.mouse.move(movePoint.x,movePoint.y);await second.p.mouse.down();await second.p.mouse.move(movePoint.x+45,movePoint.y+28,{steps:10});await second.p.mouse.up()
    await until(()=>host.frames.slice(moveStart).map(JSON.parse).some(f=>f.type==='BOARD_UPDATE'&&f.payload?.elements?.some(e=>e.id===image.id&&e.version>image.version)),'actual remote image move')
    await panel(p).getByText('Source changed',{exact:true}).waitFor();resumeRead();await sleep(150)
    check('actual remote source modification cancels held image response and retires preview',await p.locator('[data-private-crop-canvas]').count()===0&&await edit(p).count()===0)
    await btn(panel(p),'Start with typed input').click()
    await local();await choose(png);await awaitCanvas()
    await p.reload();await btn(p,'AI tools').waitFor();await p.keyboard.press('Escape')
    await btn(p,'AI tools').click();await panel(p).waitFor()
    check('actual reconnect/reload has no previous crop or transcription',await p.locator('[data-private-crop-canvas]').count()===0&&await panel(p).getByLabel('Private formula').inputValue()==='')
    await local();await choose(png);await awaitCanvas()
    await p.evaluate(()=>{window.__s9ExpiryCrop=document.querySelector('[data-private-crop-canvas]');window.__s9OriginalNow=Date.now;Date.now=()=>window.__s9OriginalNow()+6*60_000;window.dispatchEvent(new Event('focus'))})
    await edit(p).getByText(/Private crop expired/).waitFor()
    check('actual wall-clock expiry on refocus removes all retained crop pixels and unconfirmed reading',await p.locator('[data-private-crop-canvas]').count()===0&&await p.evaluate(()=>{Date.now=window.__s9OriginalNow;delete window.__s9OriginalNow;const c=window.__s9ExpiryCrop;delete window.__s9ExpiryCrop;return c&&!c.isConnected&&c.width===0&&c.height===0}))
    await discard()
    // Start at the real phone toolbar. Keep the workspace open across the
    // phone→tablet transition, then resize back with an actual active crop.
    // Responsive portal remount must either retain exact pixels or retire
    // them and expose a usable opener; never sample a transient panel count.
    await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'})
    const checkFit=async(width)=>{
      const fit=await edit(p).evaluate(el=>{const r=el.getBoundingClientRect();return{width:innerWidth,left:r.left,right:r.right,content:el.scrollWidth,client:el.clientWidth}})
      check('private image editor fits '+width+'px viewport',fit.width===width&&fit.left>=-1&&fit.right<=width+1&&fit.content<=fit.client+1,fit)
      await p.locator('.workspace-inspector:has(.assist-workspace)').screenshot({path:join(evidence,'visual-crop-'+width+'-light.png')})
    }
    await p.setViewportSize({width:390,height:844})
    await btn(p,'AI tools').waitFor({state:'visible'});await btn(p,'AI tools').click();await panel(p).waitFor()
    await local();await choose(png);await awaitCanvas();await checkFit(390);await discard()
    await p.setViewportSize({width:768,height:900})
    const fromPhone=await settleResponsive(false)
    if(fromPhone==='retired_workspace'){await btn(p,'AI tools').click();await panel(p).waitFor()}
    check('open workspace normal 390→768 transition eventually exposes local action or safely retires to opener',await btn(panel(p),'Use a private local image').isVisible(),{fromPhone})
    await local();await choose(png);await awaitCanvas();await checkFit(768)
    await p.evaluate(()=>{window.__s9ResizeCrop=document.querySelector('[data-private-crop-canvas]')})
    await p.setViewportSize({width:390,height:844})
    const fromTablet=await settleResponsive(true)
    const buffer=await p.evaluate(()=>{const c=window.__s9ResizeCrop;delete window.__s9ResizeCrop;return {connected:c.isConnected,width:c.width,height:c.height}})
    if(fromTablet==='retained_crop'){
      check('active crop survives normal responsive transition with exact pixel dimensions',buffer.connected&&buffer.width===w&&buffer.height===h,buffer)
      await checkFit(390);await discard()
    }else{
      check('responsive workspace remount safely retires active crop pixels',!buffer.connected&&buffer.width===0&&buffer.height===0,{fromTablet,buffer})
      if(fromTablet==='retired_workspace'){await btn(p,'AI tools').click();await panel(p).waitFor()}
      check('actual opener permits fresh visual source after responsive retirement',await btn(panel(p),'Use a private local image').isVisible())
    }
    await p.screenshot({path:join(evidence,'open-resize-final.png')})
    await btn(p,'AI tools').click();await panel(p).waitFor({state:'hidden'})
    await p.setViewportSize({width:1440,height:960});await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    await btn(p,'AI tools').waitFor({state:'visible'});await btn(p,'AI tools').click();await panel(p).waitFor()
    await local();await choose(png);await awaitCanvas();await p.evaluate(()=>{window.__s9ClearCrop=document.querySelector('[data-private-crop-canvas]')})
    await btn(second.p,'Board menu').click();await second.p.getByText('Clear board…',{exact:true}).click()
    const clear=second.p.getByRole('dialog',{name:'Clear the board?'})
    await clear.getByRole('checkbox',{name:/I understand/}).check();await btn(clear,'Clear board').click()
    await panel(p).waitFor({state:'hidden'})
    check('actual remote Clear retires private pixels and workspace',await p.locator('[data-private-crop-canvas]').count()===0&&await p.evaluate(()=>{const c=window.__s9ClearCrop;delete window.__s9ClearCrop;return c&&!c.isConnected&&c.width===0&&c.height===0}))
    await btn(p,'AI tools').waitFor();await btn(p,'AI tools').click();await panel(p).waitFor()
    await local();await choose(png);await awaitCanvas();await p.evaluate(()=>{window.__s9EndCrop=document.querySelector('[data-private-crop-canvas]')})
    if(!await btn(second.p,'End session').isVisible())await second.p.getByRole('button',{name:/^People \(/}).click()
    await btn(second.p,'End session').click();const end=second.p.getByRole('dialog',{name:'End this session?'})
    await btn(end,'End Session').click();await panel(p).waitFor({state:'hidden'})
    check('actual remote End retires private pixels, no reopening',await p.locator('[data-private-crop-canvas]').count()===0&&await p.evaluate(()=>{const c=window.__s9EndCrop;delete window.__s9EndCrop;return c&&!c.isConnected&&c.width===0&&c.height===0}))
    if(mode==='dev'&&!onlyLifecycle&&process.env.INKPLOT_S9_SKIP_CORPUS!=='1'){
      const fixture=await (await context()).newPage();fixture.on('pageerror',e=>errors.push(e.message))
      await fixture.goto(stack.webUrl+'/');await fixture.waitForFunction(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('/node_modules/.vite/deps/react-dom_client.js')))
      const corpus=await fixture.evaluate(async rows=>{
        const {decodePrivateRaster,encodePrivateCrop,releaseCanvas}=await import('/src/assistance/privateRaster.ts')
        const {decodeVisualReading}=await import('/src/assistance/visualReading.ts')
        const digest=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('')
        const outputs=[],packets=new Map()
        for(const row of rows){
          const c=document.createElement('canvas');c.width=660;c.height=190;const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height)
          ctx.fillStyle=row.style==='low-contrast'?'#b5b5b5':'#202020';ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=3;ctx.font='36px serif'
          if(row.style==='skew'){ctx.translate(35,85);ctx.rotate(.09);ctx.fillText(row.visible_text,0,0)}
          else if(row.style==='fraction'){ctx.fillText('x−1',35,45);ctx.fillRect(25,58,105,3);ctx.fillText('2',68,105);ctx.fillText('= 3',145,75)}
          else if(row.style==='handwritten'){ctx.font='italic 45px cursive';ctx.save();ctx.translate(36,98);ctx.rotate(-.04);ctx.fillText('x',0,0);ctx.font='italic 25px cursive';ctx.fillText('2',28,-25);ctx.font='italic 45px cursive';ctx.fillText('= 16',50,0);ctx.restore()}
          else if(row.style==='diagram'){ctx.beginPath();ctx.moveTo(25,155);ctx.lineTo(180,30);ctx.lineTo(300,155);ctx.closePath();ctx.stroke();ctx.fillText('x',80,75);ctx.fillText('3',220,85)}
          else if(row.style==='multiline'||row.style==='crossed-out'){row.visible_text.split('\n').forEach((line,i)=>{ctx.font=row.style==='multiline'&&line.length>25?'25px serif':'36px serif';ctx.fillText(line,33,59+i*68)});if(row.style==='crossed-out'){ctx.beginPath();ctx.moveTo(26,44);ctx.lineTo(145,60);ctx.stroke()}}
          else {if(row.visible_text.length>28)ctx.font='30px serif';ctx.fillText(row.visible_text,33,100)}
          const blob=await new Promise(res=>c.toBlob(res,'image/png')),signal=new AbortController().signal
          const normal=await decodePrivateRaster(blob,signal);const prepared=await encodePrivateCrop(normal,signal);releaseCanvas(c);releaseCanvas(normal)
          const sha=await digest(prepared);if(packets.has(sha))throw Error('Duplicate frozen crop')
          packets.set(sha,decodeVisualReading(row.proposal))
          const raw=new Uint8Array(await prepared.arrayBuffer());let binary='';for(const n of raw)binary+=String.fromCharCode(n)
          outputs.push({id:row.id,sha256:sha,size:prepared.size,png:btoa(binary)})
        }
        // Test-only known-crop lookup, never recognition, never shipped. A
        // different or unknown digest cannot receive a scripted proposal.
        const adapter=async(blob)=>packets.get(await digest(blob))??null
        if(await adapter(new Blob(['unseen synthetic bytes'])))throw Error('Fixture adapter accepted unknown crop')
        const urls=performance.getEntriesByType('resource').map(r=>r.name),reactUrl=urls.find(u=>u.includes('/node_modules/.vite/deps/react.js')),domUrl=urls.find(u=>u.includes('/node_modules/.vite/deps/react-dom_client.js'))
        if(!reactUrl||!domUrl)throw Error('Actual React resources not observed')
        const React=(await import(reactUrl)).default,dom=await import(domUrl),{VisualReadingReview}=await import('/src/assistance/VisualReadingReview.tsx')
        await import('/src/assistance/workspace.css')
        const host=document.createElement('aside');host.id='synthetic-s9-reading';Object.assign(host.style,{position:'fixed',inset:'10px auto auto 10px',width:'420px',maxHeight:'90vh',overflow:'auto',zIndex:'10000',background:'white',color:'black',padding:'12px'});host.className='assist-workspace';document.body.append(host)
        const root=(dom.default??dom).createRoot(host)
        window.__s9Review={accepted:null,mount:async output=>{
          const bytes=Uint8Array.from(atob(output.png),c=>c.charCodeAt(0)),proposal=await adapter(new Blob([bytes],{type:'image/png'}))
          if(!proposal)throw Error('No scripted fixture proposal')
          window.__s9Review.accepted=null;root.render(React.createElement(VisualReadingReview,{key:output.id,proposal,onAccept:text=>{window.__s9Review.accepted=text}}));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
        },dispose:()=>{root.unmount();host.remove()}}
        return outputs
      },referenceCorpus)
      assert.equal(corpus.length,referenceCorpus.length)
      const manifest=[],fixtureBox=fixture.locator('#synthetic-s9-reading')
      await mkdir(join(evidence,'held-out-crops'),{recursive:true})
      const fixturePosts=[];fixture.on('request',r=>{if(r.method()==='POST')fixturePosts.push(new URL(r.url()).pathname)})
      for(const output of corpus){
        const row=referenceCorpus.find(v=>v.id===output.id);assert(row)
        await writeFile(join(evidence,'held-out-crops',output.id+'.png'),Buffer.from(output.png,'base64'))
        await fixture.evaluate(output=>window.__s9Review.mount(output),output)
        await fixtureBox.getByLabel('Editable visual reading').waitFor()
        const before=performance.now()
        if(row.expected_notation===null){
          assert(await btn(fixtureBox,'Use reviewed formula').isDisabled());assert.equal(await fixtureBox.getByLabel('Editable visual reading').inputValue(),'')
          assert((await fixtureBox.textContent()).includes('Select one problem'))
          manifest.push({id:output.id,sha256:output.sha256,size:output.size,disposition:'clarification_required',scriptedTeacherReviewMs:Math.round(performance.now()-before)})
        }else{
          assert(await btn(fixtureBox,'Use reviewed formula').isDisabled())
          if(row.proposal.uncertain.length){
            assert(await fixtureBox.getByLabel('Uncertain notation').count()===1);await btn(fixtureBox,'Resolve symbols manually').click()
            const marked=fixtureBox.getByLabel('Original proposal with uncertain ranges')
            assert.equal(await marked.textContent(),row.proposal.notation)
            assert.deepEqual(await marked.locator('mark').allTextContents(),row.proposal.uncertain.map(u=>Array.from(row.proposal.notation).slice(u.start,u.end).join('')))
            assert(await fixtureBox.getByRole('checkbox',{name:/compared the crop/}).isDisabled(), 'mere manual resolve click must not approve unchanged uncertainty')
            if(row.expected_notation===row.proposal.notation){for(const [i,u] of row.proposal.uncertain.entries())await fixtureBox.getByLabel('Resolve symbol '+(i+1)).selectOption(Array.from(row.proposal.notation).slice(u.start,u.end).join(''))}
            else await fixtureBox.getByLabel('Editable visual reading').fill(row.expected_notation)
          }else await fixtureBox.getByLabel('Editable visual reading').fill(row.expected_notation)
          assert(await btn(fixtureBox,'Use reviewed formula').isDisabled())
          await fixtureBox.getByRole('checkbox',{name:/compared the crop/}).check();await btn(fixtureBox,'Use reviewed formula').click()
          assert.equal(await fixture.evaluate(()=>window.__s9Review.accepted),row.expected_notation)
          manifest.push({id:output.id,sha256:output.sha256,size:output.size,disposition:'explicit_fixture_correction',scriptedTeacherReviewMs:Math.round(performance.now()-before)})
        }
      }
      const samples=manifest.filter(v=>v.disposition==='explicit_fixture_correction').map(v=>v.scriptedTeacherReviewMs).sort((a,b)=>a-b)
      const metric={purpose:'Offline synthetic fixture adapter only. No OCR or model. Timing is scripted browser correction, not human teacher latency.',cases:manifest,scriptedTimingMs:{p50:samples[Math.ceil(samples.length*.5)-1],p95:samples[Math.ceil(samples.length*.95)-1]},realOCR:'owner-deferred',realTeacherCorrectionTime:'owner-deferred',privateRequests:fixturePosts}
      await writeFile(join(evidence,'held-out-fixture-review.json'),JSON.stringify(metric,null,2)+'\n')
      check('18 real rendered synthetic held-out crops, 12 explicit reviewed corrections and 6 clarification-only cases; no fixture inference/API/check transport',manifest.length===18&&samples.length===12&&manifest.filter(v=>v.disposition==='clarification_required').length===6&&fixturePosts.length===0,metric.scriptedTimingMs)
      await fixture.evaluate(()=>{window.__s9Review.dispose();delete window.__s9Review});await fixture.close()
    }


  }
  check('no browser runtime exceptions',errors.length===0,{errors})
  await writeFile(join(evidence,'result.json'),JSON.stringify({checks,errors,engine,mode,onlyLifecycle},null,2)+'\n');console.log('S9 visual sources '+checks.length+'/'+checks.length)
}finally{clearTimeout(deadline);await browser?.close();await stack.stop()}
