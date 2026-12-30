/** P06 regression for two simultaneous ordinary image imports from independent
 * authenticated teacher tabs. Uses only in-browser synthetic color swatches. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
import {createRoom,start,eventOf,until,syntheticIdDigest} from './board-delivery.mjs'
const stack=new Stack(),{chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
let browser
const out=process.env.INKPLOT_P06_EVIDENCE
assert.ok(out)
const check=(label,ok,details={})=>{console.log(ok?'PASS':'FAIL',label,JSON.stringify(details));assert.ok(ok,label)}
const colors=[[245,35,35],[25,165,245]],active=elements=>(elements??[]).filter(e=>e.type==='image'&&!e.isDeleted)
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true})
const immutableImageSet=elements=>active(elements).map(e=>[e.id,e.fileId,e.x,e.y,e.width,e.height]).sort((a,b)=>a[0].localeCompare(b[0]))
const sha=b=>createHash('sha256').update(b).digest('hex')
const results={}
const deadline=setTimeout(async()=>{await browser?.close();await stack.stop();process.exit(1)},180000).unref()
try{
 await mkdir(out,{recursive:true});await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-crash-reporter','--disable-breakpad']})
 const reg=name=>apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'P06 dual '+name,email:'p06-dual-'+name+'@example.com',password:'P06-Synthetic-Dual!42'}})
 const [owner,viewer]=await Promise.all([reg('teacher'),reg('viewer')]),room=await createRoom(stack,owner,viewer,'P06 dual synthetic images')
 const uploads=[],errors=[]
 async function actor(account){
  const c=await browser.newContext({viewport:{width:1440,height:960},acceptDownloads:true,reducedMotion:'reduce',colorScheme:'light'}),p=await c.newPage(),received=[],sent=[],localUploads=[];let joined=false
  p.on('pageerror',e=>errors.push(e.message));p.on('websocket',ws=>{ws.on('framereceived',({payload})=>{const m=eventOf(payload);if(m?.payload?.joinReady)joined=true;if(['BOARD_UPDATE','BOARD_SNAPSHOT'].includes(m?.type))received.push(m.payload.elements)});ws.on('framesent',({payload})=>{const m=eventOf(payload);if(m?.type==='BOARD_UPDATE')sent.push(m.payload.elements)})})
  p.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/lesson/files')){const b=JSON.parse(r.postData()),data=Buffer.from(b.data_url.split(',')[1],'base64');const row={id:b.file_id,bytes:data.length,sha:sha(data)};uploads.push(row);localUploads.push(row)}})
  await p.addInitScript(()=>localStorage.setItem('math-classroom-theme','light'))
  await start(p,stack,room,account);await until(()=>joined,'actual own matching join-ready')
  return{c,p,received,sent,localUploads}
 }
 const [a,b,peer]=await Promise.all([actor(owner),actor(owner),actor(viewer)])
 async function dispatch(w,kind,x,y,color){
  await w.p.mouse.click(x,y)
  await w.p.evaluate(async({kind,x,y,color})=>{
   const target=document.elementFromPoint(x,y);if(!target?.matches('canvas.excalidraw__canvas.interactive'))throw Error('Synthetic paste/drop must hit real native canvas')
   const c=document.createElement('canvas');c.width=180;c.height=120;const ctx=c.getContext('2d');ctx.fillStyle='rgb('+color.join(',')+')';ctx.fillRect(0,0,c.width,c.height)
   const mime=kind==='paste'?'image/jpeg':'image/png',blob=await new Promise(r=>c.toBlob(r,mime,.98)),dt=new DataTransfer();dt.items.add(new File([blob],kind==='paste'?'p06.jpg':'p06.png',{type:mime}))
   if(kind==='paste')target.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))
   else target.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,clientX:x,clientY:y,bubbles:true,cancelable:true}))
  },{kind,x,y,color})
 }
 // Keep the exact first asynchronous JPEG file read in flight while the
 // other same-account tab imports the real PNG through its ordinary drop.
 await a.p.evaluate(()=>{
  const read=File.prototype.arrayBuffer
  File.prototype.arrayBuffer=function(){
   if(this.name!=='p06.jpg'||window.__p06ReadHeld)return read.call(this)
   window.__p06ReadHeld=true
   return new Promise((resolve,reject)=>{window.__p06ReleaseRead=()=>{File.prototype.arrayBuffer=read;return read.call(this).then(bytes=>{window.__p06ReadReleased=true;resolve(bytes)},reject)}})
  }
 })
 const started=performance.now();await Promise.all([dispatch(a,'paste',530,350,colors[0]),dispatch(b,'drop',1000,590,colors[1])])
 results.concurrentDispatchMs=performance.now()-started
 await until(()=>a.p.evaluate(()=>!!window.__p06ReadHeld),'real pending JPEG read overlaps PNG drop',8000)
 await until(()=>b.localUploads.length===1&&peer.received.some(items=>active(items).some(e=>e.fileId===b.localUploads[0].id)),'actual PNG reaches peer before original JPEG read completes',12000)
 check('actual overlap: PNG authority while JPEG initialization still pending, no unready native image broadcast',a.localUploads.length===0&&await a.p.evaluate(()=>!window.__p06ReadReleased)&&a.sent.every(items=>active(items).every(e=>typeof e.fileId==='string'&&e.width>0&&e.height>0)))
 await a.p.evaluate(()=>window.__p06ReleaseRead())
 const both=await until(()=>peer.received.findLast(items=>active(items).length===2&&active(items).every(e=>typeof e.fileId==='string'&&e.width>0&&e.height>0)),'both concurrent real native images at independent viewer',18000)
 check('actual same-account simultaneous JPEG paste and PNG drop produce two unique ordinary peer files',new Set(active(both).map(e=>e.fileId)).size===2&&a.sent.concat(b.sent).every(items=>active(items).every(e=>typeof e.fileId==='string'&&e.width>0&&e.height>0)),{ids:active(both).map(e=>syntheticIdDigest(e.id))})
 await until(()=>uploads.length===2,'both exact actual native binary uploads')
 check('two JPEG/PNG uploads are independent and deduplicated',new Set(uploads.map(r=>r.id)).size===2&&new Set(uploads.map(r=>r.sha)).size===2)
 for(const r of uploads){
  const response=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson/files/'+r.id,{headers:{Authorization:'Bearer '+owner.access_token}})
  const bytes=Buffer.from(await response.arrayBuffer());check('actual stored binary equals exact ordinary uploaded hash',response.ok&&bytes.length===r.bytes&&sha(bytes)===r.sha,{bytes:r.bytes,sha:r.sha})
 }
 const pixelCheck=page=>page.evaluate(colors=>{
  const result=[0,0];for(const c of document.querySelectorAll('canvas.excalidraw__canvas')){let d;try{d=c.getContext('2d').getImageData(0,0,c.width,c.height).data}catch{continue}
   for(let i=0;i<d.length;i+=4)for(let j=0;j<2;j++)if(d[i+3]>220&&colors[j].every((v,k)=>Math.abs(v-d[i+k])<18))result[j]++}
  return result
 },colors)
 for(const w of [a,b,peer]){const painted=await until(async()=>{const counts=await pixelCheck(w.p);return counts.every(n=>n>500)&&counts},'both distinct source swatches painted',15000);check('actual independent editor/viewer renders both concurrent colors',painted.every(n=>n>500),painted)}
 assert.equal(a.localUploads.length,1);assert.equal(b.localUploads.length,1)
 const own=active(both).find(el=>el.fileId===a.localUploads[0].id);assert.ok(own)
 const foreign=active(both).find(e=>e.id!==own.id);assert.ok(foreign)
 // Native history may include a preceding selection-only step. Require an
 // actual mutation, never treat selection changes as successful history.
 for(let i=0;i<4;i++){
  const n=peer.received.length;await a.p.getByTestId('button-undo').click();await sleep(200)
  if(peer.received.slice(n).some(items=>items.some(e=>e.id===own.id&&e.isDeleted)))break
 }
 await until(()=>peer.received.some(items=>items.some(e=>e.id===own.id&&e.isDeleted)&&items.some(e=>e.id===foreign.id&&!e.isDeleted)),'native undo removes just originating image, peer retains concurrent import',12000)
 check('native undo does not erase the other tab image',true)
 const redoOffset=peer.received.length
 for(let i=0;i<4;i++){
  const n=peer.received.length;await a.p.getByTestId('button-redo').click();await sleep(200)
  if(peer.received.slice(n).some(items=>JSON.stringify(immutableImageSet(items))===JSON.stringify(immutableImageSet(both))))break
 }
 const redone=await until(()=>peer.received.slice(redoOffset).findLast(items=>JSON.stringify(immutableImageSet(items))===JSON.stringify(immutableImageSet(both))),'redo restores both exact image geometries and file IDs',12000)
 check('native redo restores exact image references',JSON.stringify(immutableImageSet(redone))===JSON.stringify(immutableImageSet(both)))
 const lesson=await until(async()=>{
  if(await btn(a.p,'Save now').isVisible())await btn(a.p,'Save now').click()
  try{const data=await apiRequest(stack.apiUrl,'GET','/rooms/'+room.id+'/lesson',{token:owner.access_token});return JSON.stringify(immutableImageSet(data.elements))===JSON.stringify(immutableImageSet(both))?data:null}catch{return null}
 },'durable lesson contains both exact image references',18000)
 results.durableRevision=lesson.revision
 const cold=await actor(viewer)
 check('cold independent viewer paints both actual stored files',(await until(async()=>{const counts=await pixelCheck(cold.p);return counts.every(n=>n>500)&&counts},'cold paint both'))?.every(n=>n>500))
 await cold.c.close()
 for(const theme of ['light','dark']){
  if(await a.p.locator('html').getAttribute('data-theme')!==theme){const menu=a.p.locator('.classroom-header-menu > summary');await menu.click();await btn(a.p,'Switch to '+theme+' theme').click();await a.p.locator('html[data-theme="'+theme+'"]').waitFor();if(await a.p.locator('.classroom-header-menu[open]').count())await menu.click()}
  await btn(a.p,'Board menu').click();await a.p.getByText('Export board…',{exact:true}).click()
  const dialog=a.p.getByRole('dialog',{name:'Export board'}),done=a.p.waitForEvent('download',{timeout:30000});await dialog.getByRole('button',{name:/Export PDF/}).click()
  const pdf=join(out,'p06-dual-'+theme+'.pdf');await(await done).saveAs(pdf);await a.p.keyboard.press('Escape')
  assert.match(execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8'}),/InkPlot.*P06 dual synthetic images/)
  const stem=join(out,'p06-dual-'+theme);execFileSync('pdftoppm',['-png','-scale-to','1200','-singlefile',pdf,stem],{timeout:15000})
  const encoded=(await readFile(stem+'.png')).toString('base64')
  const px=await a.p.evaluate(async({encoded,colors})=>{const im=new Image();im.src='data:image/png;base64,'+encoded;await im.decode();const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const x=c.getContext('2d');x.drawImage(im,0,0);const d=x.getImageData(0,0,c.width,c.height).data,counts=[0,0];for(let i=0;i<d.length;i+=4)for(let j=0;j<2;j++)if(colors[j].every((v,k)=>Math.abs(v-d[i+k])<18))counts[j]++;return counts},{encoded,colors})
  check('actual '+theme+' PDF raster preserves both ordinary synthetic image colors',px.every(n=>n>200),px)
 }
 assert.deepEqual(errors,[])
 results.status='PASS';console.log('P06_DUAL_IMAGE_PASS',JSON.stringify(results))
}catch(e){results.status='FAIL';results.error=e.message;process.exitCode=1;console.log('P06_DUAL_IMAGE_FAIL',JSON.stringify(results))}
finally{clearTimeout(deadline);await browser?.close();await stack.stop();await writeFile(join(out,'result.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'})}
