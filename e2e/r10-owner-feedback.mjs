// Actual synthetic owner/guest M8 native-feedback regression (headless chrome).
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),results=[],errors=[]
let browser
const until=async(f,ms=2500)=>{const end=Date.now()+ms;while(Date.now()<end){if(await f())return true;await sleep(30)}return false}
const check=(name,ok,detail='')=>{results.push(!!ok);console.log(ok?'PASS':'FAIL',name,detail)}
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const evidence=process.env.INKPLOT_R10_EVIDENCE
async function capture(p,name){if(evidence){await mkdir(evidence,{recursive:true});await p.screenshot({path:join(evidence,name+'.png')})}}
const stopper=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},180000).unref()
try{
 await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
 const reg=(name,email)=>post('/auth/register',undefined,{name,email,password:'Synthetic-native-feedback-only!2026'})
 const owner=await reg('Physical fixture host','m8r10host@example.com'),guest=await reg('Physical fixture guest','m8r10guest@example.com')
 const room=await post('/rooms',owner.access_token,{name:'Synthetic M8 follow-up',subject:'Math'})
 const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
 await post('/rooms/join',guest.access_token,{token:invite.token})
 await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
 async function open(who){
  const p=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'no-preference'}),frames=[]
  p.setDefaultTimeout(9000);p.on('pageerror',e=>errors.push(e.message))
  p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
  await p.addInitScript(token=>{localStorage.setItem('math-classroom-auth-token-v1',token);localStorage.setItem('math-classroom-theme-v1','dark')},who.access_token)
  await p.goto(stack.webUrl+'/classroom/'+room.room_code)
  assert(await until(()=>frames.some(f=>f.payload?.joinReady),8000))
  return {p,frames}
 }
 const h=await open(owner),g=await open(guest)
 async function theme(p){
  if(await p.locator('html').getAttribute('data-theme')==='dark')return
  const menu=p.locator('.classroom-header-menu > summary')
  if(!await p.locator('.classroom-header-menu[open]').count())await menu.click()
  await button(p,'Switch to dark theme').click()
  await p.locator('html[data-theme="dark"]').waitFor()
  if(await p.locator('.classroom-header-menu[open]').count())await menu.click()
 }
 await theme(h.p);await theme(g.p)
 const banner=g.p.locator('.board-readonly-banner')
 await banner.waitFor();await capture(g.p,'view-only-'+(process.env.INKPLOT_R10_BASELINE?'before':'after'))
 const canvas=g.p.locator('.whiteboard .excalidraw__canvas.interactive')
 const before=await canvas.boundingBox()
 const noticeExpiry=Date.now()+12500
 async function graph(type){
  await button(h.p,'Add graph').click()
  await h.p.locator('.add-graph-option').filter({hasText:type}).click()
  const dlg=h.p.locator('dialog.graph-editor-dialog[open]')
  if(type==='3D scene')await dlg.locator('.editor-choice').filter({hasText:'Surface'}).first().click()
  await button(dlg,'Add to board').click()
 }
 await graph('2D graph')
 const hostCard=h.p.locator('.graph-card:not([data-graph3d-card])').first(),guestCard=g.p.locator('.graph-card:not([data-graph3d-card])').first()
 await guestCard.waitFor()
 await button(hostCard,'Expand the 2D graph to fill the screen').click()
 const lifted=h.p.getByRole('dialog',{name:'Expanded graph',exact:true}),guestLift=g.p.getByRole('dialog',{name:'Expanded graph',exact:true})
 await lifted.waitFor()
 check('teacher expanded graph opens the following guest graph',await until(()=>guestLift.count()))
 await guestLift.getByRole('button',{name:'Following class · Explore privately',exact:true}).click()
 check('guest can close teacher expansion and Explore privately',await until(async()=>await guestLift.count()===0))
 check('guest private Explore leaves teacher expanded',await lifted.count()===1)
 await guestCard.getByRole('button',{name:'Private view · Follow class',exact:true}).click()
 check('return to Follow class reopens canonical teacher expansion',await until(()=>guestLift.count()))
 await button(lifted,'Pen').click()
 const style=await button(lifted,'Pen').evaluate(n=>({bg:getComputedStyle(n).backgroundColor,fg:getComputedStyle(n).color}))
 function luma(text){const v=text.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return .2126*v[0]+.7152*v[1]+.0722*v[2]}
 const ratio=(Math.max(luma(style.bg),luma(style.fg))+.05)/(Math.min(luma(style.bg),luma(style.fg))+.05)
 check('dark expanded selected Pen contrast ≥4.5',ratio>=4.5,JSON.stringify({style,ratio}))
 await capture(h.p,'expanded-host-'+(process.env.INKPLOT_R10_BASELINE?'before':'after'));await capture(g.p,'expanded-guest-'+(process.env.INKPLOT_R10_BASELINE?'before':'after'))
 const box=await lifted.locator('.graph-canvas-svg').boundingBox()
 assert(box)
 const incoming=g.frames.length
 await h.p.mouse.move(box.x+box.width*.33,box.y+box.height*.48)
 await h.p.mouse.down()
 await h.p.mouse.move(box.x+box.width*.65,box.y+box.height*.66,{steps:8})
 check('guest sees in-progress graph mark while pointer still held',await until(()=>g.frames.slice(incoming).some(f=>f.type==='GRAPH_ANNOTATION_PREVIEW'&&f.payload?.preview),1200))
 check('guest sees named graph-relative cursor during expanded movement',await until(()=>g.frames.slice(incoming).some(f=>f.type==='CURSOR_UPDATE'&&f.payload?.graphId),1200))
 check('guest actually renders held mark',await until(()=>guestLift.locator('[data-graph-preview]').count(),1200))
 check('guest actually renders named lifted cursor',await until(()=>g.p.locator('.graph-remote-cursor').filter({hasText:'Physical fixture host'}).count(),1200))
 await h.p.mouse.up()
 check('released mark becomes exactly one durable mark',await until(()=>g.frames.slice(incoming).filter(f=>f.type==='GRAPH_ANNOTATION_ADDED').length===1))
 check('held preview clears on final commit',await until(async()=>await guestLift.locator('[data-graph-preview]').count()===0))
 await button(lifted,'Highlighter').click()
 const highlightStart=g.frames.length
 await h.p.mouse.move(box.x+box.width*.29,box.y+box.height*.53)
 await h.p.mouse.down()
 await h.p.mouse.move(box.x+box.width*.61,box.y+box.height*.64,{steps:9})
 check('held highlighter is visible before release via ephemeral preview',await until(()=>g.frames.slice(highlightStart).some(f=>f.type==='GRAPH_ANNOTATION_PREVIEW'&&f.payload?.preview?.kind==='highlight'),1200))
 await h.p.mouse.up()
 check('highlighter remains on its ephemeral final channel',await until(()=>g.frames.slice(highlightStart).some(f=>(f.type==='HIGHLIGHT_UPDATE'||f.type==='HIGHLIGHT_STROKE_ADD'))))
 check('highlighter creates no durable annotation',!g.frames.slice(highlightStart).some(f=>f.type==='GRAPH_ANNOTATION_ADDED'))
 check('highlighter final painted by original peer renderer',await until(()=>guestLift.locator('[data-peer-highlight]').count()))

 await button(lifted,'Close the expanded expanded graph').click().catch(async()=>{await h.p.keyboard.press('Escape')})
 await until(async()=>await lifted.count()===0)
 check('teacher closes follower expanded graph',await until(async()=>await guestLift.count()===0))
 const gbox=await guestCard.locator('.graph-canvas-svg').boundingBox()
 assert(gbox)
 await g.p.mouse.move(gbox.x+gbox.width*.4,gbox.y+gbox.height*.5)
 check('default participant cursor is visible to host',await until(()=>h.p.locator('.remote-cursor').filter({hasText:'Physical fixture guest'}).count()))
 await button(h.p,'Classroom options').click()
 await button(h.p,'Hide participant cursors').click()
 check('hide participant cursors removes existing guest marker',await until(async()=>await h.p.locator('.remote-cursor').filter({hasText:'Physical fixture guest'}).count()===0))
 const guestFrameStart=h.frames.length
 await g.p.mouse.move(gbox.x+gbox.width*.6,gbox.y+gbox.height*.65,{steps:4})
 await sleep(300)
 check('hidden participant pointer produces no host cursor frame',!h.frames.slice(guestFrameStart).some(f=>f.type==='CURSOR_UPDATE'&&f.payload?.userName==='Physical fixture guest'))
 const hbox=await hostCard.locator('.graph-canvas-svg').boundingBox()
 assert(hbox)
 await h.p.mouse.move(hbox.x+hbox.width*.45,hbox.y+hbox.height*.55)
 check('teacher cursor remains visible while participant cursors hidden',await until(()=>g.p.locator('.remote-cursor').filter({hasText:'Physical fixture host'}).count()))
 await button(h.p,'Show participant cursors').click()
 await g.p.mouse.move(gbox.x+gbox.width*.5,gbox.y+gbox.height*.44,{steps:4})
 check('show restores participant cursor without reconnect',await until(()=>h.p.locator('.remote-cursor').filter({hasText:'Physical fixture guest'}).count()))
 await button(h.p,'Classroom options').click()
 await h.p.keyboard.press('v')
 await graph('3D scene')
 const scene=h.p.locator('[data-graph3d-card]').first(),other=g.p.locator('[data-graph3d-card]').first(),view=scene.locator('.graph3d-viewport')
 await view.waitFor();await other.waitFor()
 await view.locator('canvas').waitFor();await until(()=>scene.locator('[data-graph3d-status="ready"]').count())
 await h.p.keyboard.press('v')
 await h.p.mouse.move(5,5)
 await sleep(500)
 const vp=await view.boundingBox();assert(vp);console.log('3D viewport',vp,await view.getAttribute('data-graph3d-status'))
 let found
 for(const u of [.48,.55,.42,.62,.36,.7,.3]){for(const v of [.52,.56,.46,.64,.38]){let x=vp.x+vp.width*u,y=vp.y+vp.height*v;await h.p.mouse.move(x,y);if(await until(()=>scene.locator('.graph3d-readout.is-hover').count(),300)){found={x,y};break}}if(found)break}
 assert(found,'real 3D visual hit')
 await h.p.mouse.click(found.x,found.y)
 await h.p.mouse.move(8,8)
 check('teacher clicked 3D point remains visible to follower after mouse leaves',await until(()=>other.locator('[data-class-inspection="scene"][data-pinned="true"]').count(),1300))
 // Record actual camera frames during the teacher preset change.
 const sample=page=>page.evaluate(async()=>{const node=document.querySelector('[data-graph3d-card] .graph3d-canvas'),out=[];let started=performance.now();return new Promise(resolve=>{function tick(){out.push(node?.getAttribute('data-camera-pose'));if(performance.now()-started<750)requestAnimationFrame(tick);else resolve(out)}requestAnimationFrame(tick)})})
 const cameraStart=g.frames.length
 const peerSample=sample(g.p),hostSample=sample(h.p)
 await sleep(35)
 await button(scene,'Top view').click()
 const [frames,peerFrames]=await Promise.all([hostSample,peerSample])
 check('teacher preset uses >2 distinct actual camera frames',new Set(frames.filter(Boolean)).size>2,JSON.stringify({frames:frames.length,unique:new Set(frames.filter(Boolean)).size}))
 check('peer animates bounded canonical camera preview',new Set(peerFrames.filter(Boolean)).size>2,JSON.stringify({frames:peerFrames.length,unique:new Set(peerFrames.filter(Boolean)).size}))
 const pose=async card=>card.locator('.graph3d-canvas').getAttribute('data-camera-pose')
 check('settled teacher and peer render exact same pose',await until(async()=>await pose(scene)===await pose(other),1800))
 const cameraMessages=g.frames.slice(cameraStart).filter(f=>f.type==='GRAPH_CAMERA_CHANGED')
 check('one preset results in at most three bounded wire frames',cameraMessages.length>=1&&cameraMessages.length<=3,JSON.stringify({cameraMessages:cameraMessages.length}))

 await capture(h.p,'3d-point-'+(process.env.INKPLOT_R10_BASELINE?'before':'after'));await capture(g.p,'3d-peer-'+(process.env.INKPLOT_R10_BASELINE?'before':'after'))
 await sleep(Math.max(0,noticeExpiry-Date.now()))
 check('readonly notice expires in 12 seconds',await until(async()=>await banner.count()===0,1500))
 const after=await canvas.boundingBox()
 check('notice does not resize or shift canvas',!!before&&!!after&&Math.abs(before.y-after.y)<1&&Math.abs(before.height-after.height)<1,JSON.stringify({before,after}))
 await g.p.setViewportSize({width:760,height:860})
 await g.p.reload()
 await banner.waitFor()
 if(await g.p.locator('html').getAttribute('data-theme')!=='light'){
  const menu=g.p.locator('.classroom-header-menu > summary')
  if(!await g.p.locator('.classroom-header-menu[open]').count())await menu.click()
  await button(g.p,'Switch to light theme').click()
  await g.p.locator('html[data-theme="light"]').waitFor()
  if(await g.p.locator('.classroom-header-menu[open]').count())await menu.click()
 }
 await sleep(350) // permit the actual view transition to settle before sampling
 const lightState=await g.p.evaluate(()=>({theme:document.documentElement.dataset.theme,
  canvas:getComputedStyle(document.querySelector('.whiteboard')).backgroundColor}))
 check('compact rejoin is genuinely painted in light theme',lightState.theme==='light'&&luma(lightState.canvas)>.75,JSON.stringify(lightState))
 const compactBefore=await canvas.boundingBox()
 await capture(g.p,'view-only-light-compact')
 await sleep(12500)
 check('compact light rejoin notice expires',await until(async()=>await banner.count()===0,1000))
 const compactAfter=await canvas.boundingBox()
 check('compact light canvas geometry unchanged',!!compactBefore&&!!compactAfter&&Math.abs(compactBefore.y-compactAfter.y)<1&&Math.abs(compactBefore.height-compactAfter.height)<1,JSON.stringify({compactBefore,compactAfter}))
 check('no browser errors',errors.length===0,JSON.stringify(errors))
 console.log('R10 early browser probes',results.filter(Boolean).length+'/'+results.length)
 if(!process.env.INKPLOT_R10_BASELINE)assert(results.every(Boolean))
}finally{clearTimeout(stopper);await browser?.close();await stack.stop()}
