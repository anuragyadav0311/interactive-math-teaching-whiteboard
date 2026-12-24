import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,readFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {deflateSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const engine=process.env.R11_ENGINE||'chromium'
const stack=new Stack()
const check=(label,ok,details={})=>{console.log(ok?'PASS':'FAIL',label,JSON.stringify(details));assert(ok,label)}
const until=async(f,ms=5000)=>{const end=Date.now()+ms;do{try{const v=await f();if(v)return v}catch{}await sleep(40)}while(Date.now()<end);return false}
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true})
let browser
function chunk(type,data){let crc=0xffffffff;const body=Buffer.concat([Buffer.from(type),data]);for(const byte of body){crc^=byte;for(let bit=0;bit<8;bit++)crc=crc&1?(crc>>>1)^0xedb88320:crc>>>1}const l=Buffer.alloc(4),sum=Buffer.alloc(4);l.writeUInt32BE(data.length);sum.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([l,body,sum])}
const width=200,height=125,raw=Buffer.alloc(height*(width*4+1))
for(let y=0;y<height;y++)for(let x=0;x<width;x++){
 const i=y*(width*4+1)+1+x*4;raw.set(x<100?[245,0,245,255]:[0,245,245,255],i)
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
 await stack.start({frontendMode:process.env.INKPLOT_R11_FRONTEND_MODE||'fastapi'})
 const folder=process.env.INKPLOT_R11_EVIDENCE??join(stack.runDir,'r11');await mkdir(folder,{recursive:true})
 browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true,args:['--disable-breakpad','--disable-crash-reporter']})
 const request=(method,url,token,body)=>apiRequest(stack.apiUrl,method,url,{token,body})
 const reg=(name,email)=>request('POST','/auth/register',undefined,{name,email,password:'R11-only-synthetic!42'})
 const owner=await reg('Fixture R11 Host','r11-host@example.com'),guest=await reg('Fixture R11 Guest','r11-guest@example.com'),observer=await reg('Fixture R11 Observer','r11-observer@example.com')
 const room=await request('POST','/rooms',owner.access_token,{name:'R11 Synthetic Classroom',subject:'Mathematics'})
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
 const h=await page(owner),g=await page(guest)
 const banner=g.p.locator('.board-readonly-banner')
 await banner.waitFor()
 for(const theme of ['light','dark']){
  await g.p.setViewportSize({width:1440,height:960})
  if(await g.p.locator('html').getAttribute('data-theme')!==theme){
   const menu=g.p.locator('.classroom-header-menu > summary');await menu.click();await btn(g.p,'Switch to '+theme+' theme').click();await g.p.locator('html[data-theme="'+theme+'"]').waitFor();if(await g.p.locator('.classroom-header-menu[open]').count())await menu.click()
  }
 for(const [w,hh] of [[1440,960],[760,860],[390,844],[320,740]]){
  await g.p.setViewportSize({width:w,height:hh});await sleep(180)
  const info=await g.p.evaluate(()=>{
   const notice=document.querySelector('.board-readonly-banner'),r=notice?.getBoundingClientRect();if(!r)return null
   const intersect=n=>{const a=n.getBoundingClientRect();return Math.max(0,Math.min(r.right,a.right)-Math.max(r.left,a.left))*Math.max(0,Math.min(r.bottom,a.bottom)-Math.max(r.top,a.top))}
   return {inViewport:r.left>=0&&r.right<=innerWidth,overlap:[...document.querySelectorAll('.math-toolbar button, .viewer-mobile-tools, .workspace-board-menu button')].filter(x=>intersect(x)>0).map(x=>({label:x.getAttribute('aria-label')||x.textContent,area:intersect(x)})),dismiss:!!notice.querySelector('button')}
  })
  check('non-obstructing '+theme+' permission notice '+w,info?.inViewport&&info.dismiss&&!info.overlap.length,info)
  await g.p.screenshot({path:join(folder,engine+'-notice-'+theme+'-'+w+'.png')})
 }}
 await g.p.setViewportSize({width:1440,height:960})
 const canvas=g.p.locator('.excalidraw__canvas.interactive')
 // Viewport resize itself changes board geometry. Wait for the actual desktop
 // canvas to settle before measuring the independent dismissal action.
 await g.p.waitForFunction(()=>document.querySelector('.excalidraw__canvas.interactive')?.getBoundingClientRect().width===1440)
 await g.p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 const beforeDismiss=await canvas.boundingBox();await btn(g.p,'Dismiss permission notice').click()
 await banner.waitFor({state:'detached'});const afterDismiss=await canvas.boundingBox(),badge=await g.p.locator('.access-badge').textContent()
 check('dismiss leaves board coordinates and permanent badge intact',JSON.stringify(afterDismiss)===JSON.stringify(beforeDismiss)&&badge==='View only',{beforeDismiss,afterDismiss,badge})
 for(const [w,hh] of [[1440,960],[760,860],[390,844],[320,740]]){
  await h.p.setViewportSize({width:w,height:hh});const toggle=btn(h.p,'Hide participant cursors');check('teacher toggle visible and within header at '+w,await toggle.isVisible()&&await toggle.evaluate(el=>{const r=el.getBoundingClientRect(),parent=el.closest('header').getBoundingClientRect();return r.left>=parent.left&&r.right<=parent.right&&r.width>=24}))
 }
 await h.p.setViewportSize({width:1440,height:960})
 check('student has no teacher toggle',!await btn(g.p,'Hide participant cursors').count())
 // Deliberately delay the real first storage request until both recipients
 // already have placeholder geometry. Simulate one transient interruption,
 // then let the application's own bounded retry reach actual server storage.
 let releaseUpload,firstUpload=false,secondUpload=false,postCount=0,expectedUpload=null
 const hold=new Promise(r=>releaseUpload=r)
 await h.p.route('**/lesson/files',async route=>{
  if(route.request().method()!=='POST'){await route.continue();return}
  postCount++
  const upload=route.request().postDataJSON(),bytes=Buffer.from(upload.data_url.split(',')[1],'base64')
  const identity={id:upload.file_id,sha:createHash('sha256').update(bytes).digest('hex'),length:bytes.length}
  if(expectedUpload===null)expectedUpload=identity;else assert.deepEqual(identity,expectedUpload)
  if(postCount===1){firstUpload=true;await hold;await route.fulfill({status:503,contentType:'application/json',body:'{"detail":"Synthetic interrupted transfer"}'});return}
  secondUpload=true;await route.continue()
 })
 const image=h.p.locator('.excalidraw label:has(input[data-testid="toolbar-image"])')
 const chooser=h.p.waitForEvent('filechooser',{timeout:12000});await image.first().click();const cf=await chooser
 await cf.setFiles({name:'inkplot-synthetic-r11.png',mimeType:'image/png',buffer:file})
 const rect=await h.p.locator('.excalidraw__canvas.interactive').boundingBox();await sleep(250)
 await h.p.mouse.move(rect.x+rect.width*.46,rect.y+rect.height*.46);await h.p.mouse.down();await h.p.mouse.move(rect.x+rect.width*.63,rect.y+rect.height*.60,{steps:8});await h.p.mouse.up()
 const painted=async p=>{const px=await pixels(p);return px.magenta>100&&px.cyan>100&&px}
 check('host native picker paints actual fixture',await until(()=>painted(h.p),9000))
 check('guest has actual nonzero placeholder and GET404 before upload',await until(()=>firstUpload&&g.http.some(x=>x.method==='GET'&&x.status===404)&&g.incoming.some(f=>imgElements(f.payload?.elements).some(x=>x.width>0&&x.height>0)),8000))
 const h2=await page(owner,h.context)
 check('same-account tab also has missing binary while original upload held',await until(()=>h2.http.some(x=>x.method==='GET'&&x.status===404),8000))
 check('before upload guests and second tab are actual placeholders',!(await painted(g.p))&&!(await painted(h2.p)))
 await g.p.screenshot({path:join(folder,engine+'-actual-placeholder.png')})
 releaseUpload()
 check('bounded transient retry reaches committed real upload without a new drawing edit',await until(()=>secondUpload&&h.http.some(x=>x.method==='POST'&&x.status===201),8000),{postCount,http:h.http})
 for(const receiver of [g,h2]){
  const becameVisible=await until(()=>painted(receiver.p),3000)
  const visibility=await receiver.p.evaluate(()=>document.visibilityState)
  if(!becameVisible){await receiver.p.screenshot({path:join(folder,engine+'-pre-focus-'+(receiver===g?'guest':'host-tab')+'.png')});await receiver.p.bringToFront()}
  const readyPaint=becameVisible||await until(()=>painted(receiver.p),6500)
  const details={pixels:await pixels(receiver.p),visibility,afterFocus:await receiver.p.evaluate(()=>document.visibilityState),http:receiver.http,
   ready:receiver.incoming.filter(f=>f.type==='LESSON_FILE_READY'),recentImageUpdates:receiver.incoming.filter(f=>imgElements(f.payload?.elements).length).slice(-4).map(f=>({type:f.type,images:imgElements(f.payload?.elements)})),errors:receiver.errors}
  if(!readyPaint)await receiver.p.screenshot({path:join(folder,engine+'-failed-'+(receiver===g?'guest':'host-tab')+'.png')})
  check('same placed image paints without reload after actual commit',readyPaint,details)
  check('readiness event is id-only',receiver.incoming.some(f=>f.type==='LESSON_FILE_READY'&&f.senderId==='server'&&Object.keys(f.payload).join()==='fileId'))
 }
 check('upload deduplicated and bounded',postCount<=3,{postCount})
 const storedResponse=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson/files/'+expectedUpload.id,{headers:{Authorization:'Bearer '+owner.access_token}})
 const storedBytes=Buffer.from(await storedResponse.arrayBuffer())
 check('actual server binary matches the immutable native upload byte for byte',storedResponse.status===200&&storedBytes.length===expectedUpload.length&&createHash('sha256').update(storedBytes).digest('hex')===expectedUpload.sha,{bytes:storedBytes.length,sha:expectedUpload.sha})
 // Real rendered dark-mode colors were independently verified before changing
 // the theme. A light toggle in the same mounted guest verifies the original
 // exact source swatches remain, without reloading or altering board data.
 const lightMenu=g.p.locator('.classroom-header-menu > summary');await lightMenu.click();await btn(g.p,'Switch to light theme').click();await g.p.locator('html[data-theme="light"]').waitFor();if(await g.p.locator('.classroom-header-menu[open]').count())await lightMenu.click()
 check('same mounted guest shows both exact original swatches in Light',await until(async()=>{const p=await pixels(g.p);return p.originalCounts.every(n=>n>100)},5000),await pixels(g.p))
 await g.p.screenshot({path:join(folder,engine+'-actual-imported-guest.png')});await h2.p.screenshot({path:join(folder,engine+'-actual-imported-host-tab.png')})
 await h2.p.close()
 // Durable save, owner archive, and real reload are independent from the live
 // readiness fix. The actual PDF must include both image colors.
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
  const pdf=join(folder,engine+'-'+theme+'-archived-image.pdf');await (await done).saveAs(pdf);await h.p.keyboard.press('Escape')
  assert.match(execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8'}),/InkPlot.*R11 Synthetic Classroom/)
  const stem=join(folder,engine+'-'+theme+'-archived-image');execFileSync('pdftoppm',['-png','-scale-to','1200','-singlefile',pdf,stem],{timeout:20000})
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
 // Third admitted reader proves room-wide rather than teacher-only hiding.
 const o=await page(observer)
 if(!await btn(h.p,'Actions for Fixture R11 Guest').isVisible())await h.p.getByRole('button',{name:/People \(/}).click()
 await btn(h.p,'Actions for Fixture R11 Guest').click();await h.p.getByRole('button',{name:/Laser & highlighting/}).click();await g.p.getByText('Can highlight',{exact:true}).first().waitFor()
 if(await btn(h.p,'Actions for Fixture R11 Guest').isVisible())await h.p.getByRole('button',{name:/People \(/}).click()
 // Meaningful permission transition re-shows, then dismisses once after 12s.
 await banner.waitFor();const noticeStart=Date.now()
 await g.p.evaluate(()=>{const get=()=>{const r=document.querySelector('.excalidraw__canvas.interactive')?.getBoundingClientRect();return r?{x:r.x,y:r.y,width:r.width,height:r.height}:null};const start=performance.now();let prior=get();window.__r11NoticeResult=null;
  const frame=()=>{if(document.querySelector('.board-readonly-banner')){prior=get();requestAnimationFrame(frame);return}const after=get();window.__r11NoticeResult={elapsed:performance.now()-start,before:prior,after}};requestAnimationFrame(frame)})
 const box=await canvas.boundingBox()
 const cursorFrames=(receiver,who)=>receiver.incoming.filter(f=>f.type==='CURSOR_UPDATE'&&f.payload?.userId===who.user.id)
 const moves=async(actor,rect,coords)=>{for(const [x,y] of coords){await actor.p.mouse.move(rect.x+rect.width*x,rect.y+rect.height*y);await sleep(110)}}
 const assertMove=async(tool)=>{
  if(tool)await btn(g.p,tool).click()
  await sleep(160);const n=cursorFrames(h,guest).length
  await moves(g,box,[[.66,.73],[.75,.77],[.82,.71]])
  const observed=cursorFrames(h,guest).slice(n)
  check('actual student named cursor moves distinctly using '+(tool??'Navigate'),observed.length>=2&&Math.max(...observed.map(e=>e.payload.x))-Math.min(...observed.map(e=>e.payload.x))>30,observed.map(e=>({x:e.payload.x,y:e.payload.y})))
 }
 await assertMove();await assertMove('Highlighter')
 const from=[.26,.75],to=[.40,.77]
 await moves(g,box,[from]);await g.p.mouse.down();await moves(g,box,[[.29,.755],[.33,.76],[.37,.765],to]);await g.p.mouse.up()
 check('guest highlighter authoritative final appears on host',await until(()=>h.p.locator('[data-highlight-stroke-id]').count()))
 await assertMove('Eraser');const eraserStart=cursorFrames(h,guest).length
 await moves(g,box,[from]);await g.p.mouse.down();await moves(g,box,[[.29,.755],[.33,.76],[.37,.765],to])
 check('held eraser creates actual bounded peer trail in both clients',await until(async()=>await h.p.locator('[data-remote-eraser]').count()&&await o.p.locator('[data-remote-eraser]').count()))
 check('eraser feedback samples use same existing cursor pacing',cursorFrames(h,guest).slice(eraserStart).filter(f=>f.payload.erasing===true).length>=2)
 await g.p.mouse.up();check('eraser release clears trail and final highlighter removal applies',await until(async()=>!await h.p.locator('[data-remote-eraser]').count()&&!await h.p.locator('[data-highlight-stroke-id]').count()))
 check('other student sees participant pointer before toggle',await o.p.locator('.remote-cursor-name').filter({hasText:'Fixture R11 Guest'}).count()>=1)
 const obox=await o.p.locator('.excalidraw__canvas.interactive').boundingBox();await moves(o,obox,[[.64,.81],[.72,.75]])
 check('second student pointer visible with default class setting',await until(async()=>await h.p.locator('.remote-cursor-name').filter({hasText:'Fixture R11 Observer'}).count()&&await g.p.locator('.remote-cursor-name').filter({hasText:'Fixture R11 Observer'}).count()))
 await btn(h.p,'Hide participant cursors').click();check('hide state removes every participant pointer in host and other student',await until(async()=>!await h.p.locator('.remote-cursor-name').filter({hasText:/Fixture R11 Guest|Fixture R11 Observer/}).count()&&!await o.p.locator('.remote-cursor-name').filter({hasText:'Fixture R11 Guest'}).count()&&!await g.p.locator('.remote-cursor-name').filter({hasText:'Fixture R11 Observer'}).count()))
 const hiddenCount=cursorFrames(h,guest).length;await moves(g,box,[[.79,.81],[.83,.74]])
 check('hidden participant produces no peer cursor event',cursorFrames(h,guest).length===hiddenCount)
 await btn(g.p,'Highlighter').click();await moves(g,box,[[.29,.82]]);await g.p.mouse.down();await moves(g,box,[[.33,.82],[.37,.82],[.41,.82]]);await g.p.mouse.up()
 check('hiding participant cursors does not hide permitted highlighter content',await until(()=>h.p.locator('[data-highlight-stroke-id]').count())&&cursorFrames(h,guest).length===hiddenCount)
 await btn(g.p,'Eraser').click();await moves(g,box,[[.29,.82]]);await g.p.mouse.down();await moves(g,box,[[.33,.82],[.37,.82],[.41,.82]]);await g.p.mouse.up()
 check('hidden cursor does not prevent authoritative eraser effect',await until(async()=>!await h.p.locator('[data-highlight-stroke-id]').count())&&!await h.p.locator('[data-remote-eraser]').count())
 const hostBox=await h.p.locator('.excalidraw__canvas.interactive').boundingBox();await moves(h,hostBox,[[.60,.71],[.75,.69]])
 check('host remains visible to both students while participants hidden',await until(async()=>await g.p.locator('.remote-cursor-name').filter({hasText:'Fixture R11 Host'}).count()&&await o.p.locator('.remote-cursor-name').filter({hasText:'Fixture R11 Host'}).count()))
 await o.p.reload();await o.p.locator('.excalidraw__canvas.interactive').waitFor();const reconnectCount=cursorFrames(o,guest).length
 await moves(g,box,[[.66,.79],[.81,.76]])
 check('fresh join remains hidden without a settings mutation',cursorFrames(o,guest).length===reconnectCount)
 await btn(h.p,'Show participant cursors').click();await moves(g,box,[[.64,.77],[.79,.74]])
 check('show restores cursor to both peers without reconnect',await until(async()=>await h.p.locator('.remote-cursor-name').filter({hasText:'Fixture R11 Guest'}).count()&&await o.p.locator('.remote-cursor-name').filter({hasText:'Fixture R11 Guest'}).count()))
 const remaining=Math.max(0,noticeStart+13000-Date.now());await sleep(remaining)
 const noticeResult=await g.p.evaluate(()=>window.__r11NoticeResult),noticeVisible=await banner.count(),accessBadge=await g.p.locator('.access-badge').textContent()
 check('permission notice auto dismisses in 10–15s without a geometry jump',noticeResult&&noticeResult.elapsed>=10000&&noticeResult.elapsed<=15000&&!noticeVisible&&JSON.stringify(noticeResult.before)===JSON.stringify(noticeResult.after)&&accessBadge==='Can highlight',{noticeResult,noticeVisible,accessBadge})
 // Revocation while a live trail is in progress must clear it and reject
 // subsequent eraser styling while ordinary cursor sharing remains available.
 if(await btn(g.p,'Eraser').getAttribute('aria-pressed')!=='true')await btn(g.p,'Eraser').click()
 await g.p.evaluate(()=>{window.__r11BlankEvents=[];for(const type of ['pointerdown','pointermove','pointerup'])document.addEventListener(type,event=>{if(window.__r11BlankEvents.length<25)window.__r11BlankEvents.push({type:event.type,buttons:event.buttons,target:event.target?.tagName,cls:String(event.target?.getAttribute?.('class')??'')})},{capture:true})})
 const blankStart=cursorFrames(h,guest).length
 await moves(g,box,[[.40,.70]]);await g.p.mouse.down();await moves(g,box,[[.43,.71],[.46,.72],[.50,.73],[.54,.74]])
 const trail=await until(()=>h.p.locator('[data-remote-eraser]').count(),1000)
 const tool=await g.p.locator('.whiteboard').getAttribute('data-active-tool'),blankEvents=await g.p.evaluate(()=>window.__r11BlankEvents)
 check('held blank-area eraser trail observed before revoke',trail,{tool,blankEvents,received:cursorFrames(h,guest).slice(blankStart).map(f=>f.payload)})
 const permissionPath='/rooms/'+room.id+'/members/'+guest.user.id+'/permissions'
 await request('PATCH',permissionPath,owner.access_token,{can_highlight:false,can_write:false})
 check('permission revoke clears actual transient peer trail',await until(async()=>!await h.p.locator('[data-remote-eraser]').count()))
 await g.p.mouse.up();await g.p.getByText('View only',{exact:true}).first().waitFor()
 const afterRevoke=cursorFrames(h,guest).length;await moves(g,box,[[.50,.80],[.63,.75]])
 check('revoked viewer can move plain cursor but not eraser signal',cursorFrames(h,guest).slice(afterRevoke).length>=1&&!cursorFrames(h,guest).slice(afterRevoke).some(f=>f.payload.erasing===true))
 // Grant full board writing (separately from highlight permission). Native
 // pen and native eraser must use the exact same cursor channel and retain
 // their normal authoritative board update path.
 await request('PATCH',permissionPath,owner.access_token,{can_write:true,can_highlight:true})
 await g.p.getByText('Can edit',{exact:true}).first().waitFor()
 const writerPen=g.p.locator('.excalidraw label:has(input[data-testid="toolbar-freedraw"])');await writerPen.waitFor();await writerPen.click();await g.p.waitForFunction(()=>document.querySelector('.whiteboard')?.getAttribute('data-active-tool')==='pen');const writerBox=await canvas.boundingBox()
 const writerStart=cursorFrames(h,guest).length,drawStart=h.incoming.length
 await moves(g,writerBox,[[.12,.84]]);await g.p.mouse.down();await moves(g,writerBox,[[.15,.85],[.18,.86],[.22,.87],[.26,.88]]);await g.p.mouse.up()
 check('native writer pen moves peer cursor and delivers actual freedraw',await until(()=>cursorFrames(h,guest).slice(writerStart).length>=2&&h.incoming.slice(drawStart).some(f=>f.type==='BOARD_UPDATE'&&f.payload?.elements?.some(e=>e.type==='freedraw'&&!e.isDeleted))))
 const newStroke=h.incoming.slice(drawStart).flatMap(f=>f.payload?.elements??[]).find(e=>e.type==='freedraw'&&!e.isDeleted).id
 const nativeEraser=g.p.locator('.excalidraw label:has(input[data-testid="toolbar-eraser"])');await nativeEraser.click();await g.p.waitForFunction(()=>document.querySelector('.whiteboard')?.getAttribute('data-active-tool')==='eraser')
 await moves(g,writerBox,[[.12,.84]]);await g.p.mouse.down();await moves(g,writerBox,[[.15,.85],[.18,.86],[.22,.87],[.26,.88]])
 check('native writer held eraser paints real transient peer trail',await until(()=>h.p.locator('[data-remote-eraser]').count()))
 await g.p.mouse.up();check('native eraser releases trail and retains authoritative deletion',await until(async()=>!await h.p.locator('[data-remote-eraser]').count()&&h.incoming.some(f=>f.type==='BOARD_UPDATE'&&f.payload?.elements?.some(e=>e.id===newStroke&&e.isDeleted))))
 for(const actor of [h,g,h2,o])assert.deepEqual(actor.errors,[])
 console.log('R11 native image upload/retry/reload/archive/export, tool presence and room-wide cursor visibility verified',engine)
}finally{clearTimeout(deadline);await browser?.close();await stack.stop()}
