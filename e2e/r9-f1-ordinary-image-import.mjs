import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,readFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {deflateSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const engine=process.env.F1_ENGINE||'chromium'
const stack=new Stack()
const check=(label,ok,details={})=>{console.log(ok?'PASS':'FAIL',label,JSON.stringify(details));assert(ok,label)}
const until=async(f,ms=5000)=>{const end=Date.now()+ms;do{try{const v=await f();if(v)return v}catch{}await sleep(40)}while(Date.now()<end);return false}
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true})
let browser
function chunk(type,data){let crc=0xffffffff;const body=Buffer.concat([Buffer.from(type),data]);for(const byte of body){crc^=byte;for(let bit=0;bit<8;bit++)crc=crc&1?(crc>>>1)^0xedb88320:crc>>>1}const l=Buffer.alloc(4),sum=Buffer.alloc(4);l.writeUInt32BE(data.length);sum.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([l,body,sum])}
const rejectedMode=process.env.INKPLOT_F1_IMPORT||'picker-click'
const large=rejectedMode==='picker-oversize'
const width=large?1000:448,height=large?1000:402,raw=Buffer.alloc(height*(width*4+1))
let seed=0x12345678
function randomByte(){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed&255}
for(let y=0;y<height;y++)for(let x=0;x<width;x++){
 const i=y*(width*4+1)+1+x*4;raw.set(large?[randomByte(),randomByte(),randomByte(),255]:x<224?[245,0,245,255]:[0,245,245,255],i)
}
const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=6
const file=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
async function pixels(p){return p.evaluate(()=>{
 const originals=[[245,0,245],[0,245,245]],dark=document.documentElement.dataset.theme==='dark'
 // The pinned Excalidraw renderer resets dark image colors with this native
 // Canvas filter (WebKit may not implement it). Paint independent swatches
 // using that exact filter, not loose thresholds that could match a placeholder.
 const sample=document.createElement('canvas');sample.width=2;sample.height=1;const ref=sample.getContext('2d')
 if(dark)ref.filter='invert(100%) hue-rotate(180deg) saturate(1.25)'
 originals.forEach((v,i)=>{ref.fillStyle='rgb('+v.join(',')+')';ref.fillRect(i,0,1,1)})
 const measured=ref.getImageData(0,0,2,1).data
 const expected=[Array.from(measured.slice(0,3)),Array.from(measured.slice(4,7))]
 const counts=[0,0],originalCounts=[0,0]
 const match=(d,i,c)=>d[i+3]>220&&Math.abs(d[i]-c[0])<=4&&Math.abs(d[i+1]-c[1])<=4&&Math.abs(d[i+2]-c[2])<=4
 for(const c of document.querySelectorAll('canvas.excalidraw__canvas')){
  try{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data
   for(let i=0;i<d.length;i+=4)for(let j=0;j<2;j++){
    if(match(d,i,expected[j]))counts[j]++
    if(match(d,i,originals[j]))originalCounts[j]++
   }
  }catch{}
 }return {magenta:counts[0],cyan:counts[1],originalCounts,expected,dark}
})}
const imgElements=x=>x?.filter(e=>e.type==='image'&&!e.isDeleted).map(({id,fileId,status,x,y,width,height})=>({id,fileId,status,x,y,width,height}))??[]
const deadline=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},4*60_000).unref()
try {
 await stack.start({frontendMode:process.env.INKPLOT_F1_FRONTEND_MODE||'fastapi'})
 const folder=process.env.INKPLOT_F1_EVIDENCE??join(stack.runDir,'f1');await mkdir(folder,{recursive:true})
 browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--disable-breakpad','--disable-crash-reporter']})
 const request=(method,url,token,body)=>apiRequest(stack.apiUrl,method,url,{token,body})
 const reg=(name,email)=>request('POST','/auth/register',undefined,{name,email,password:'F1-only-synthetic!42'})
 const owner=await reg('Fixture F1 Host','f1-host@example.com'),guest=await reg('Fixture F1 Guest','f1-guest@example.com'),observer=await reg('Fixture F1 Observer','f1-observer@example.com')
 const room=await request('POST','/rooms',owner.access_token,{name:'F1 Synthetic Classroom',subject:'Mathematics'})
 const invite=await request('POST','/rooms/'+room.id+'/invitations',owner.access_token,{})
 for(const actor of [guest,observer]){
  await request('POST','/rooms/join',actor.access_token,{token:invite.token})
  await request('POST','/rooms/'+room.id+'/members/'+actor.user.id+'/admit',owner.access_token,{})
 }
 async function page(actor,context){
  context??=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true})
  const p=await context.newPage();p.setDefaultTimeout(10000)
  const incoming=[],outgoing=[],http=[],errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('websocket',ws=>{for(const [t,a] of [['framereceived',incoming],['framesent',outgoing]])ws.on(t,({payload})=>{if(typeof payload==='string'){try{a.push(JSON.parse(payload))}catch{}}})})
  p.on('response',r=>{const path=new URL(r.url()).pathname;if(path.includes('/lesson/files'))http.push({method:r.request().method(),path:path.split('/lesson/files')[1]||'collection',status:r.status()})})
  await p.addInitScript(({token,fallback})=>{localStorage.setItem('math-classroom-auth-token-v1',token);localStorage.setItem('math-classroom-theme-v1','light');
    // Native Chromium's OS picker is inaccessible in headless mode. The same
    // vendor image insertion button uses its documented HTML input fallback;
    // WebKit exercises the real filechooser without this capability present.
    if(fallback){delete window.showOpenFilePicker;delete Object.getPrototypeOf(window).showOpenFilePicker}}, {token:actor.access_token,fallback:engine==='chromium'})
  await p.goto(stack.webUrl+'/classroom/'+room.room_code)
  check('authenticated fixture join ready',await until(()=>incoming.some(f=>f.payload?.joinReady),10000))
  await p.locator('canvas.excalidraw__canvas').first().waitFor()
  return {p,context,incoming,outgoing,http,errors}
 }

 const mode=process.env.INKPLOT_F1_IMPORT||'picker-click'
 const revoked=mode==='clipboard-jpeg-revoked',concurrent=mode==='clipboard-jpeg-concurrent'
 const permissionPath='/rooms/'+room.id+'/members/'+guest.user.id+'/permissions'
 if(revoked)await request('PATCH',permissionPath,owner.access_token,{can_write:true})
 const h=await page(owner),g=await page(guest)
 const writer=revoked?g:h
 const editTab=concurrent?await page(owner,h.context):null
 if(revoked||concurrent){
  // Hold only the ordinary file's real asynchronous read, not its bytes,
  // board event or server. Prove remote authority changes while initializing.
  await writer.p.evaluate(()=>{
   const read=File.prototype.arrayBuffer
   File.prototype.arrayBuffer=function(){
    if(this.name!=='f1.jpg'||window.__f1ActualReadHeld)return read.call(this)
    window.__f1ActualReadHeld=true
    return new Promise((resolve,reject)=>{window.__f1ReleaseActualRead=()=>{File.prototype.arrayBuffer=read;return read.call(this).then(bytes=>{window.__f1ActualReadReleased=true;resolve(bytes)},reject)}})
   }
  })
 }
 const uploads=[]
 writer.p.on('request',r=>{
  if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/lesson/files')){
   const upload=r.postDataJSON(),bytes=Buffer.from(upload.data_url.split(',')[1],'base64')
   uploads.push({id:upload.file_id,sha:createHash('sha256').update(bytes).digest('hex'),length:bytes.length})
  }
 })
 const rect=await writer.p.locator('.excalidraw__canvas.interactive').boundingBox()
 const x=rect.x+rect.width*.46,y=rect.y+rect.height*.46
 if(mode.startsWith('picker-')){
  const image=h.p.locator('.excalidraw label:has(input[data-testid="toolbar-image"])')
  const chooser=h.p.waitForEvent('filechooser',{timeout:12000});await image.first().click();const cf=await chooser
  const svg=mode==='picker-svg'
  const bytes=svg?Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="448" height="402"><rect width="224" height="402" fill="#f500f5"/><rect x="224" width="224" height="402" fill="#00f5f5"/></svg>'):file
  await cf.setFiles({name:svg?'inkplot-synthetic-f1.svg':'inkplot-synthetic-f1.png',mimeType:svg?'image/svg+xml':'image/png',buffer:bytes})
  await sleep(250);await h.p.mouse.move(x,y);await h.p.mouse.click(x,y)
 }else if(mode.startsWith('clipboard-jpeg')||mode==='drop-png'){
  // Dispatch the real browser File/DataTransfer event into the board; no OS
  // clipboard reads/writes or private image. JPEG is encoded by the browser.
  await writer.p.locator('.excalidraw__canvas.interactive').click({position:{x:rect.width*.46,y:rect.height*.46}})
  await writer.p.evaluate(async ({encoded,mode,x,y})=>{
   const mime=mode.startsWith('clipboard-jpeg')?'image/jpeg':'image/png'
   const png=new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],{type:'image/png'})
   let bytes=png
   if(mime==='image/jpeg'){
    const im=new Image();im.src=URL.createObjectURL(png);await im.decode()
    const c=document.createElement('canvas');c.width=im.width;c.height=im.height;c.getContext('2d').drawImage(im,0,0)
    URL.revokeObjectURL(im.src);bytes=await new Promise(r=>c.toBlob(r,mime,0.98))
   }
   const dt=new DataTransfer();dt.items.add(new File([bytes],mode.startsWith('clipboard-jpeg')?'f1.jpg':'f1.png',{type:mime}))
   const target=document.elementFromPoint(x,y)
   if(mode.startsWith('clipboard-jpeg'))target.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))
   else target.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,clientX:x,clientY:y,bubbles:true,cancelable:true}))
  },{encoded:file.toString('base64'),mode,x,y})
 }else throw Error('Unexpected fixture mode')

 if(revoked||concurrent){
  check('actual native asynchronous file read is held',await until(()=>writer.p.evaluate(()=>!!window.__f1ActualReadHeld),8000))
  await sleep(400)
  check('uninitialized image never crossed the socket during held async import',writer.outgoing.every(f=>!imgElements(f.payload?.elements).length)&&uploads.length===0)
  if(concurrent){
   await editTab.p.bringToFront()
   await editTab.p.locator('label:has([data-testid="toolbar-rectangle"]):visible').first().click()
   const point=await editTab.p.evaluate(()=>{for(let y=600;y<820;y+=43)for(let x=950;x<1250;x+=51)if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive')&&document.elementFromPoint(x+40,y+35)?.matches('canvas.excalidraw__canvas.interactive'))return{x,y};return null});assert(point)
   await editTab.p.mouse.move(point.x,point.y);await editTab.p.mouse.down();await editTab.p.mouse.move(point.x+40,point.y+35,{steps:5});await editTab.p.mouse.up()
   const otherEdit=await until(()=>h.incoming.some(f=>f.type==='BOARD_UPDATE'&&f.payload?.elements?.some(e=>e.type==='rectangle'&&!e.isDeleted&&e.width>0)),10000)
   check('actual concurrent same-account rectangle reaches importing editor during held read',otherEdit,{point,other:editTab.outgoing.filter(f=>f.type==='BOARD_UPDATE').map(f=>f.payload?.elements?.map(e=>({id:e.id,type:e.type,width:e.width}))),received:h.incoming.filter(f=>f.type==='BOARD_UPDATE').map(f=>f.payload?.elements?.map(e=>({id:e.id,type:e.type,width:e.width})))})
  }else{
   await request('PATCH',permissionPath,owner.access_token,{can_write:false})
   check('actual writer permission revoked before file completion',await until(async()=>await g.p.locator('.access-badge').textContent()==='View only',8000))
  }
  await writer.p.evaluate(()=>window.__f1ReleaseActualRead())
  check('exact held native file read resolved and original method restored',await writer.p.evaluate(()=>window.__f1ActualReadReleased===true))

 }
 const painted=async p=>{const px=await pixels(p);return px.magenta>100&&px.cyan>100&&px}
 const diagnostics=async receiver=>({pixels:await pixels(receiver.p),http:receiver.http,
  inbound:receiver.incoming.filter(f=>imgElements(f.payload?.elements).length).slice(-4).map(f=>({type:f.type,images:imgElements(f.payload?.elements)})),
  outbound:receiver.outgoing.filter(f=>imgElements(f.payload?.elements).length).slice(-4).map(f=>({type:f.type,images:imgElements(f.payload?.elements)})),errors:receiver.errors})
 if(revoked){
  await sleep(3000)
  check('revoked writer late native read causes no upload, board geometry, or host image',uploads.length===0&&g.outgoing.every(f=>!imgElements(f.payload?.elements).length)&&h.incoming.every(f=>!imgElements(f.payload?.elements).length)&&!(await painted(h.p)),{writer:await diagnostics(g),host:await diagnostics(h)})
 }else if(mode==='picker-svg'||mode==='picker-oversize'){
  const posted=await until(()=>h.http.some(x=>x.method==='POST'),11000)
  await sleep(500)
  const notice=await h.p.locator('[role=dialog],.Modal,.ErrorDialog,.board-notices').allTextContents()
  const realGeometry=g.incoming.flatMap(f=>imgElements(f.payload?.elements)).filter(e=>e.width>0&&e.height>0)
  const details={sourceBytes:file.length,posted,uploads,host:await diagnostics(h),peer:await diagnostics(g),realGeometry,notice}
  console.log('F1_REJECTED_INPUT_OBSERVATION',JSON.stringify(details))
  await h.p.screenshot({path:join(folder,engine+'-'+mode+'-host.png')})
  await g.p.screenshot({path:join(folder,engine+'-'+mode+'-guest.png')})
  check('unsupported/oversized image rejected before peer geometry with an actionable reason',!posted&&!realGeometry.length&&notice.some(t=>/PNG|JPEG|2 MiB|2 MB|2MB/i.test(t)),details)
  if(mode==='picker-oversize'){
   const warning=h.p.getByText(/This image was not shared or saved/)
   check('unresolved invalid local image retains explicit persistent warning and incomplete save status',await warning.isVisible()&&await h.p.getByText('Save incomplete — images pending',{exact:true}).isVisible())
   await btn(h.p,'Leave').click()
   const leave=h.p.getByRole('dialog',{name:'Leave with unsaved changes?'})
   await leave.getByRole('alert').waitFor()
   await leave.getByRole('button',{name:'Retry save and leave'}).click()
   check('explicit save-and-leave refuses to claim unshared image saved',await leave.getByRole('alert').getByText(/An image is still local only. Wait for it to load/).isVisible())
   await leave.getByRole('button',{name:'Stay on board'}).click()
   await leave.waitFor({state:'hidden'})
   const canvasBox=await h.p.locator('.excalidraw__canvas.interactive').boundingBox()
   await h.p.mouse.click(canvasBox.x+canvasBox.width*.46,canvasBox.y+canvasBox.height*.46)
   await h.p.keyboard.press('Delete')
   check('removing unshared image retires only its warning and leaves no orphan wire geometry',await until(async()=>!(await warning.isVisible()),5000)&&h.outgoing.every(f=>!imgElements(f.payload?.elements).length))
  }
 }else{
 const local=await until(()=>painted(h.p),12000)
 await h.p.screenshot({path:join(folder,engine+'-'+mode+'-host.png')})
 check('host paints real image after '+mode,local,await diagnostics(h))
 check('no local uninitialized image ever became an ordinary wire element',h.outgoing.every(f=>imgElements(f.payload?.elements).every(e=>typeof e.fileId==='string'&&e.fileId.length>0&&e.width>0&&e.height>0)))
 const peer=await until(()=>painted(g.p),12000)
 await g.p.screenshot({path:join(folder,engine+'-'+mode+'-guest.png')})
 check('peer paints the same actual image without reload',peer,await diagnostics(g))
 check('ordinary upload reaches actual HTTP201 and is deduplicated',uploads.length===1&&h.http.some(x=>x.method==='POST'&&x.status===201),{uploads,http:h.http})
 const expectedUpload=uploads[0]
 const storedResponse=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson/files/'+expectedUpload.id,{headers:{Authorization:'Bearer '+owner.access_token}})
 const storedBytes=Buffer.from(await storedResponse.arrayBuffer())
 check('actual server binary matches native uploaded digest',storedResponse.status===200&&storedBytes.length===expectedUpload.length&&createHash('sha256').update(storedBytes).digest('hex')===expectedUpload.sha,{sha:expectedUpload.sha,bytes:storedBytes.length})
 await editTab?.p.close()
 const h2=await page(owner,h.context)
 check('same-account independent editor tab paints stored image',await until(()=>painted(h2.p),12000),await diagnostics(h2))
 await h2.p.close()
 // No fixture injection of file bytes or native scene; exercise real durable save,
 // archive, cold reload, and real export after the actual ordinary import.
 const lessonPath='/rooms/'+room.id+'/lesson'
 check('actual lesson manifest contains imported bytes reference',await until(async()=>{
  if(await btn(h.p,'Save now').isVisible())await btn(h.p,'Save now').click()
  const lesson=await request('GET',lessonPath,owner.access_token);return lesson.elements?.some(e=>e.type==='image'&&!e.isDeleted&&e.fileId)
 },15000))
 const archived=await request('POST',lessonPath+'/archive',owner.access_token,{archived:true});check('lesson archived without losing image',archived.archived===true)
 await h.p.reload();check('archived lesson real reload paints both colors',await until(()=>painted(h.p),15000))
 await g.p.reload();check('admitted guest reload paints both colors',await until(()=>painted(g.p),15000))
 for(const theme of ['light','dark']){
  if(await h.p.locator('html').getAttribute('data-theme')!==theme){const menu=h.p.locator('.classroom-header-menu > summary');await menu.click();await btn(h.p,'Switch to '+theme+' theme').click();await h.p.locator('html[data-theme="'+theme+'"]').waitFor();if(await h.p.locator('.classroom-header-menu[open]').count())await menu.click()}
  await btn(h.p,'Board menu').click();await h.p.getByText('Export board…',{exact:true}).click()
  const dlg=h.p.getByRole('dialog',{name:'Export board'}),done=h.p.waitForEvent('download',{timeout:45000});await dlg.getByRole('button',{name:/Export PDF/}).click()
  const pdf=join(folder,engine+'-'+mode+'-'+theme+'-archived-image.pdf');await (await done).saveAs(pdf);await h.p.keyboard.press('Escape')
  assert.match(execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8'}),/InkPlot.*F1 Synthetic Classroom/)
  const stem=join(folder,engine+'-'+mode+'-'+theme+'-archived-image');execFileSync('pdftoppm',['-png','-scale-to','1200','-singlefile',pdf,stem],{timeout:20000})
  const raster=await readFile(stem+'.png')
  const exportPixels=await h.p.evaluate(async ({encoded,dark})=>{
   // PDF export deliberately leaves raster image colors unmodified in both
   // themes (vendor export resets its live-view image filter; the WebKit
   // native-ink fallback likewise never recolors image bytes).
   const expected=[[245,0,245],[0,245,245]]
   const img=new Image();img.src='data:image/png;base64,'+encoded;await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);const d=ctx.getImageData(0,0,c.width,c.height).data;const counts=[0,0];for(let i=0;i<d.length;i+=4)for(let j=0;j<2;j++)if(Math.abs(d[i]-expected[j][0])<=18&&Math.abs(d[i+1]-expected[j][1])<=18&&Math.abs(d[i+2]-expected[j][2])<=18)counts[j]++
   const background=Array.from(d.slice(0,3));return {magenta:counts[0],cyan:counts[1],expected,background,themeCorrect:background.every(v=>dark?v<45:v>235)}
  },{encoded:raster.toString('base64'),dark:theme==='dark'})
  check('actual '+theme+' archived PDF raster contains both fixture swatches under exactly the theme policy',exportPixels.magenta>200&&exportPixels.cyan>200&&exportPixels.themeCorrect,exportPixels)
 }

 }
 console.log('F1_ORDINARY_IMAGE_IMPORT_COMPLETE',JSON.stringify({engine,mode,uploads}))
}finally{
 clearTimeout(deadline)
 await browser?.close()
 await stack.stop()
}
