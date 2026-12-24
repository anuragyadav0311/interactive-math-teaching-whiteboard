// Product acceptance: real input/overlays and ordinary host/participant sockets.
import { TOOL_HELPERS } from './lib/pageHelpers.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { eulerEquation, equationGreen, readPpm } from './lib/pdfRaster.mjs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),errors=[],checks=[]
let browser,room
const until=async(test,ms=4000)=>{const end=Date.now()+ms;do{if(await test())return true;await sleep(40)}while(Date.now()<end);return false}
const check=(label,result,detail='')=>{checks.push(!!result);console.log((result?'PASS ':'FAIL ')+label,detail)}
const btn=(scope,name)=>scope.getByRole('button',{name,exact:true})
async function open(user) {
 const p=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:process.env.R8_REDUCED_MOTION??'reduce'}),frames=[]
 p.setDefaultTimeout(9000);p.on('pageerror',e=>errors.push(e.message));p.on('websocket',s=>s.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
 await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),user.access_token)
 await p.goto(stack.webUrl+'/classroom/'+room.room_code);assert.ok(await until(()=>frames.some(f=>f.payload?.joinReady),8000))
 return {p,frames}
}
async function graph(tab,type) {
 await btn(tab.p,'Add graph').click()
 await tab.p.locator('.add-graph-option').filter({hasText:type}).click()
 const dlg=tab.p.locator('dialog.graph-editor-dialog[open]')
 if(type==='3D scene')await dlg.locator('.editor-choice').filter({hasText:'Surface'}).first().click()
 await btn(dlg,'Add to board').click()
}
async function hoverPlot(host,peer,selector) {
 const a=host.p.locator(selector).first(),b=peer.p.locator(selector).first()
 await a.waitFor();await b.waitFor()
 const pa=await a.boundingBox(),pb=await b.boundingBox();assert.ok(pa&&pb)
 const offset=host.frames.length
 const points=[[.33,.51],[.61,.67]],results=[]
 for(const [u,v] of points){
  await host.p.mouse.move(pa.x+pa.width*u,pa.y+pa.height*v)
  const ok=await until(async()=>{
   const mark=peer.p.locator('.remote-cursor').filter({hasText:'Teaching host'})
   const box=await mark.boundingBox({timeout:200}).catch(()=>null)
   return box&&Math.abs(box.x-(pb.x+pb.width*u))<6&&Math.abs(box.y-(pb.y+pb.height*v))<6
  },1300)
  results.push(ok)
 }
 check('named peer cursor follows two plot coordinates without drawing: '+selector,results.every(Boolean),JSON.stringify(results))
 return offset
}
try {
 await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
 const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'Disposable-InkPlot-Only!2026'})
 const h=await user('Teaching host','teachinghost@example.com'),v=await user('Teaching viewer','teachingviewer@example.com')
 room=await post('/rooms',h.access_token,{name:'Disposable teaching views',subject:'Geometry'})
 const invite=await post('/rooms/'+room.id+'/invitations',h.access_token)
 await post('/rooms/join',v.access_token,{token:invite.token})
 await post('/rooms/'+room.id+'/members/'+v.user.id+'/admit',h.access_token)
 const getRoom=()=>apiRequest(stack.apiUrl,'GET','/rooms/'+room.id,{token:v.access_token})
 const mem=(await getRoom()).members.find(m=>m.user_id===v.user.id)
 check('new participant is read-only without implicit pointer/highlight grant',mem.can_view&&!mem.can_write&&!mem.can_highlight,JSON.stringify([mem.can_write,mem.can_highlight]))
 const host=await open(h),viewer=await open(v),vp=viewer.p
 if(process.env.R8_OBJECTS_ONLY==='1'){
  const hostp=host.p,eq=hostp.locator('.equation-card').first(),peq=vp.locator('.equation-card').first()
  await btn(hostp,'Insert equation').click();const dlg=hostp.locator('dialog.equation-editor-dialog[open]')
  await dlg.locator('#equation-raw-latex').fill(eulerEquation);await btn(dlg,'Add to Board').click();await peq.waitFor()
  const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<2
  const before=await eq.boundingBox(),pBefore=await peq.boundingBox()
  const gripBefore=await eq.locator('.equation-drag-handle').boundingBox()
  await btn(eq,'Increase equation size').click()
  const gripAfter=await eq.locator('.equation-drag-handle').boundingBox()
  check('equation size changes math, but controls remain compact screen-size targets',Math.abs(gripBefore.width-gripAfter.width)<1&&gripAfter.width>=30&&gripAfter.width<=78&&gripAfter.height>=28&&gripAfter.height<=42)
  await btn(eq,'Decrease equation size').click()
  await until(async()=>near((await peq.boundingBox()).width,before.width))

  check('equation has identical content geometry for both role-specific toolbars',near(before.width,pBefore.width)&&near(before.height,pBefore.height),[before,pBefore])
  const dragHeld=async(card,other,handle,dx,dy,label)=>{
    const a=await card.boundingBox(),o=await other.boundingBox(),hit=await card.locator(handle).boundingBox()
    const x=hit.x+hit.width/2,y=hit.y+hit.height/2
    await hostp.mouse.move(x,y);await hostp.mouse.down();await hostp.mouse.move(x+dx,y+dy,{steps:8})
    const here=await card.boundingBox()
    check(label+' host moved before release',near(here.x-a.x,dx)&&near(here.y-a.y,dy),[here.x-a.x,here.y-a.y])
    check(label+' remote object placement while pointer held',await until(async()=>{const b=await other.boundingBox();return near(b.x-o.x,dx)&&near(b.y-o.y,dy)},1000))
    check(label+' named remote cursor follows captured pointer',await until(async()=>{const b=await vp.locator('.remote-cursor').filter({hasText:'Teaching host'}).boundingBox({timeout:100}).catch(()=>null);return b&&Math.abs(b.x-(x+dx+o.x-a.x))<5&&Math.abs(b.y-(y+dy+o.y-a.y))<5},800))
    await hostp.mouse.up()
    check(label+' final position committed',await until(async()=>{const b=await other.boundingBox();return near(b.x-o.x,dx)&&near(b.y-o.y,dy)}))
  }
  await dragHeld(eq,peq,'.equation-drag-handle',90,30,'Equation')
  await graph(host,'2D graph'); const g=hostp.locator('.graph-card').first(),pg=vp.locator('.graph-card').first();await pg.waitFor()
  await dragHeld(g,pg,'.graph-drag-handle',110,35,'2D graph')
  const scene=await g.boundingBox(), formula=await eq.boundingBox()
  await dragHeld(g,pg,'.graph-drag-handle',Math.round(formula.x+formula.width/2-scene.x-scene.width/2),Math.round(formula.y+formula.height/2-scene.y-scene.height/2),'Overlap graph')
  const folder=process.env.R8_PDF_EVIDENCE || join(stack.runDir,'pdf-rehearsal');await mkdir(folder,{recursive:true})
  const paint=async (p,t)=>{
   if(await p.locator('html').getAttribute('data-theme')===t)return
   const menu=p.locator('.classroom-header-menu > summary')
   if(!await p.locator('.classroom-header-menu[open]').count())await menu.click()
   await btn(p,'Switch to '+t+' theme').click()
   await p.locator('html[data-theme="'+t+'"]').waitFor()
   if(await p.locator('.classroom-header-menu[open]').count())await menu.click()
  }
  const covers=async(p)=>p.evaluate(()=>{
   const g=document.querySelector('.graph-card').getBoundingClientRect(),e=document.querySelector('.equation-card').getBoundingClientRect()
   const c=document.querySelector('.graph-canvas-svg'), color=c.querySelector('rect[fill]').getAttribute('fill')
   return g.x<e.x&&g.y<e.y&&g.right>e.right&&g.bottom>e.bottom&&
    Number(getComputedStyle(document.querySelector('.graph-board-layer')).zIndex)>Number(getComputedStyle(document.querySelector('.equation-board-layer')).zIndex)&&!!color
  })
  const exported=async(label,white)=>{
   await btn(hostp,'Board menu').click();await hostp.getByText('Export board…',{exact:true}).click()
   const d=hostp.getByRole('dialog',{name:'Export board'});if(white)await d.getByRole('checkbox',{name:/Print on white/}).check()
   const done=hostp.waitForEvent('download');await d.getByRole('button',{name:/Export PDF/}).click()
   const file=await done,prefix=join(folder,label);await file.saveAs(prefix+'.pdf')
   await hostp.keyboard.press('Escape')
   execFileSync('pdftoppm',['-scale-to','900','-singlefile',prefix+'.pdf',prefix],{timeout:15000})
   const {pixels}=readPpm(prefix+'.ppm');let green=0,dark=0
   for(let i=0;i<pixels.length;i+=3){const [r,g,b]=pixels.subarray(i,i+3);if(equationGreen(r,g,b))green++;if(Math.max(r,g,b)<85)dark++}
   return {green,dark:dark/(pixels.length/3)}
  }
  for(const t of ['dark','light']){
   await paint(hostp,t);await paint(vp,t)
   check(t+' actual graph covers the same equation geometry on both boards',await covers(hostp)&&await covers(vp))
   const m=await exported('covered-'+t,false)
   check(t+' rendered PDF covers the formula and matches board paper',m.green<5&&(t==='dark'?m.dark>.82:m.dark<.2),m)
  }
  const originalWidth=(await vp.locator('.graph-card').first().boundingBox()).width
  await vp.locator('.zoom-out-button').first().evaluate(n=>n.closest('button').click())
  check('overlap remains identical when viewer zoom differs from the owner',await until(async()=>
   Math.abs((await vp.locator('.graph-card').first().boundingBox()).width-originalWidth)>5&&await covers(vp)&&await covers(hostp)))
  await vp.locator('.zoom-in-button').first().evaluate(n=>n.closest('button').click())
  check('viewer restores original board zoom',await until(async()=>Math.abs((await vp.locator('.graph-card').first().boundingBox()).width-originalWidth)<2))
  await paint(hostp,'dark')
  const white=await exported('print-on-white',true)
  check('explicit white print remains light on a dark board',white.dark<.2&&white.green<5,white)
  await dragHeld(g,pg,'.graph-drag-handle',355,110,'Reveal equation')
  const visible=await exported('uncovered-dark',false)
  check('exposing same actual formula restores its green math pixels in PDF',visible.green>15&&visible.dark>.70,visible)
  // Place the next interaction outside the browser's private inspector dock.
  const grant=(body)=>apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+v.user.id+'/permissions',{token:h.access_token,body})
  const roleToolbar=vp.locator('[data-toolbar=math]:visible')
  await grant({can_write:false,can_highlight:true});await roleToolbar.getByRole('button',{name:'Highlighter',exact:true}).waitFor()
  check('an explicit highlight-only grant does not enable graph editing',await pg.locator('.graph-drag-handle').isDisabled())
  await grant({can_write:true,can_highlight:false})
  assert.ok(await until(async()=>await pg.locator('.graph-drag-handle').isEnabled()))
  check('a write-only grant does not add highlight or laser',await roleToolbar.getByRole('button',{name:'Highlighter',exact:true}).count()===0 && await roleToolbar.getByRole('button',{name:'Laser pointer',exact:true}).count()===0)
  const canonical=await g.boundingBox()
  const heldByWriter=async()=>{
    const input=pg.locator('.graph-drag-handle')
    await input.scrollIntoViewIfNeeded()
    // Use an actually exposed point on the handle, not a coordinate behind a
    // locally opened inspector. The role's sidebar is deliberately private.
    const hit=await input.evaluate(el=>{const b=el.getBoundingClientRect();for(const f of [.5,.8,.2,.95,.05]){
      const x=b.x+b.width*f,y=b.y+b.height/2;if(el.contains(document.elementFromPoint(x,y)))return {x,y}
    }return null})
    assert.ok(hit,'an actual writer graph handle point is reachable: '+JSON.stringify(await input.evaluate(el=>{
      const r=el.getBoundingClientRect();const n=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
      return {x:r.x,y:r.y,w:r.width,h:r.height,blocker:n?.outerHTML.slice(0,120),dialog:document.querySelector('dialog[open] h1,dialog[open] h2')?.textContent}
    })))
    const old=await pg.boundingBox(),offset=host.frames.length
    await vp.mouse.move(hit.x,hit.y);await vp.mouse.down();await vp.mouse.move(hit.x+62,hit.y+46,{steps:5})
    const ok=await until(async()=>near((await g.boundingBox()).x,canonical.x+62))
    assert.ok(ok, JSON.stringify({old,peer:await pg.boundingBox(),host:await g.boundingBox(),canonical,
      frames:host.frames.slice(offset).filter(f=>f.type.startsWith('GRAPH_')).map(f=>[f.type,f.payload.box,f.payload.baseRevision])}))
  }
  const reset=()=>until(async()=>{const a=await g.boundingBox();return near(a.x,canonical.x)&&near(a.y,canonical.y)})
  const hStart=host.frames.length
  await heldByWriter();await vp.keyboard.press('Escape');await vp.mouse.up()
  const escaped=await reset()
  check('Escape from granted writer restores original graph on owner',escaped,
    escaped?'':{baseline:canonical,after:await g.boundingBox(),frames:host.frames.slice(hStart).filter(f=>f.type.startsWith('GRAPH_')).map(f=>[f.type,f.payload.box??f.payload.graph?.placement??null])})
  assert.ok(escaped,'a canceled drag must not continue into the revoke case')
  await heldByWriter();await grant({can_write:false,can_highlight:false})
  check('revoking live write removes peer preview before pointer release',await reset())
  await vp.mouse.up()
  check('revoked release cannot commit the abandoned drag',await reset()&&await pg.locator('.graph-drag-handle').isDisabled())
  await graph(host,'3D scene')
  const scene3=hostp.locator('[data-graph3d-card]').first(),peer3=vp.locator('[data-graph3d-card]').first()
  await peer3.waitFor()
  await dragHeld(scene3,peer3,'.graph-drag-handle',-60,45,'3D graph')
  assert.ok(checks.every(Boolean),'one or more held drag/geometry assertions failed')
 }else {
 const toolbar=vp.locator('[data-toolbar=math]:visible')
 const controls=await toolbar.getByRole('button').evaluateAll(els=>els.map(e=>e.getAttribute('aria-label')))
 check('one navigation tool; no ungranted pen/laser/highlighter/eraser',controls.filter(x=>['Select','Hand','Navigate'].includes(x)).length===1&&!controls.includes('Laser pointer')&&!controls.includes('Highlighter')&&!controls.includes('Eraser'),JSON.stringify(controls))
 await graph(host,'2D graph')
 await hoverPlot(host,viewer,'.graph-canvas-svg')
 const two=host.p.locator('[data-graph-view]').first(),peer2=vp.locator('[data-graph-view]').first()
 const curvePoint=await two.locator('.graph-canvas-svg').evaluate(svg=>{
  for(const path of svg.querySelectorAll('g[clip-path] path[fill="none"]')){
    const length=path.getTotalLength()
    for(const t of [.48,.35,.62,.25,.75]){
      const local=path.getPointAtLength(length*t),pt=local.matrixTransform(path.getScreenCTM())
      if(document.elementFromPoint(pt.x,pt.y)?.closest('.graph-canvas')) return {x:pt.x,y:pt.y}
    }
  }return null
 })
 assert.ok(curvePoint)
 await host.p.mouse.move(curvePoint.x,curvePoint.y)
 check('host actual 2D curve hit shows distinct world-coordinate marker on following peer',await until(async()=>await two.locator('.graph-probe.is-muted').count()&&await peer2.locator('[data-class-inspection="curve"]').count()))
 await host.p.mouse.move(8,8)
 check('leaving a curve clears its peer marker promptly',await until(async()=>!(await peer2.locator('[data-class-inspection]').count()),1000))
 const prev=await peer2.getAttribute('data-graph-view')
 await btn(two,'Zoom in').click()
 check('2D teacher zoom changes both real plots automatically', await until(async()=>{
  const view=await two.getAttribute('data-graph-view'); return view!==prev&&view===await peer2.getAttribute('data-graph-view')
 }))
 check('following participant cannot Fit or zoom accidentally',await btn(peer2,'Fit graph to its curves').isDisabled()&&await btn(peer2,'Zoom out').isDisabled())
 await btn(peer2,'Following class · Explore privately').click()
 await btn(peer2,'Fit graph to its curves').click()
 await btn(peer2,'Zoom out').click()
 const private2=await peer2.getAttribute('data-graph-view')
 await btn(two,'Zoom in').click()
 const teacher2=await two.getAttribute('data-graph-view')
 await until(()=>viewer.frames.some(f=>f.type==='GRAPH_VIEW_CHANGED'&&f.payload.view.xMin===Number(teacher2.split(',')[0])))
 check('2D private exploration persists across host activity', await peer2.getAttribute('data-graph-view')===private2)
 await btn(peer2,'Private view · Follow class').click()
 check('Follow class restores exact 2D bounds',await until(async()=>await peer2.getAttribute('data-graph-view')===await two.getAttribute('data-graph-view')))
 await graph(host,'3D scene')
 const card=host.p.locator('[data-graph3d-card]').first(),other=vp.locator('[data-graph3d-card]').first()
 await hoverPlot(host,viewer,'.graph3d-viewport')
 const vpBox=await card.locator('.graph3d-viewport').boundingBox()
 assert.ok(vpBox)
 let surfaceHit=false
 for(const u of [.48,.55,.42,.62]){
   for(const v of [.52,.56,.46]){
     await host.p.mouse.move(vpBox.x+vpBox.width*u,vpBox.y+vpBox.height*v)
     if(await until(async()=>await card.locator('.graph3d-readout.is-hover').count(),300)){surfaceHit=true;break}
   }
   if(surfaceHit)break
 }
 check('actual 3D host surface hover shares mathematical point on follower',surfaceHit&&await until(async()=>await other.locator('[data-class-inspection="scene"]').count()))
 await host.p.mouse.move(8,8)
 check('leaving a 3D point clears its peer marker',await until(async()=>!(await other.locator('[data-class-inspection]').count()),1000))
 await btn(card,'Top view').click()
 assert.ok(await until(async()=>await card.getAttribute('data-graph3d-view')==='top'))
 check('host Top preset reaches peer without Share',await until(async()=>await other.getAttribute('data-graph3d-view')==='top'),await other.getAttribute('data-graph3d-view'))
 const layer=card.locator('.scene-annotation-layer'),peerLayer=other.locator('.scene-annotation-layer')
 const frame=async l=>(await l.getAttribute('data-camera-frame'))?.split(',').slice(0,-1).join(',')
 const matchFrame=()=>until(async()=>!!await frame(layer)&&await frame(layer)===await frame(peerLayer))
 assert.ok(await matchFrame())
 const base=await frame(layer), b=await layer.boundingBox()
 const gesture=async(shift=false)=>{if(shift)await host.p.keyboard.down('Shift'); await host.p.mouse.move(b.x+b.width*.48,b.y+b.height*.54);await host.p.mouse.down();await host.p.mouse.move(b.x+b.width*.64,b.y+b.height*.62,{steps:18});await host.p.mouse.up();if(shift)await host.p.keyboard.up('Shift')}
 const start=Date.now(), incoming=viewer.frames.length
 await gesture()
 check('arbitrary teacher orbit changes and matches actual rendered peer basis', await matchFrame()&&await frame(layer)!==base)
 const orbit=await frame(layer);await gesture(true)
 check('teacher shift-drag pan reaches same peer camera',await matchFrame()&&await frame(layer)!==orbit)
 const pan=await frame(layer);await host.p.mouse.move(b.x+b.width*.55,b.y+b.height*.53);await host.p.mouse.wheel(0,-120)
 check('teacher wheel zoom reaches the peer',await until(async()=>await frame(layer)!==pan)&&await matchFrame())
 const received=viewer.frames.slice(incoming).filter(f=>f.type==='GRAPH_CAMERA_CHANGED')
 check('teaching traffic is bounded across native pointer samples',received.length<=Math.ceil((Date.now()-start)/180)+3,received.length)
 const tool=async(name)=>{await host.p.evaluate(TOOL_HELPERS);assert.ok(await host.p.evaluate(n=>window.__clickTool(n),name))}
 await tool('Arrow')
 const startX=b.x+b.width*.48,startY=b.y+b.height*.52,endX=b.x+b.width*.62,endY=b.y+b.height*.64
 await host.p.mouse.move(startX,startY);await host.p.mouse.down();await host.p.mouse.move(endX,endY,{steps:6});await host.p.mouse.up()
 const arrow='[data-scene-annotation][data-kind="arrow"][data-coordinate-space="scene-screen"]'
 await card.locator(arrow).first().waitFor()
 const id=await card.locator(arrow).first().getAttribute('data-scene-annotation'),peerArrow=other.locator('[data-scene-annotation="'+id+'"]')
 await peerArrow.waitFor()
 const endpoints=async scope=>scope.locator('path').first().evaluate(path=>{const point=path.getPointAtLength(path.getTotalLength()), v=path.ownerSVGElement.viewBox.baseVal;return [(point.x-v.width/2)/v.height,point.y/v.height]})
 const [x1,y1]=await endpoints(card.locator(arrow).first()),[x2,y2]=await endpoints(peerArrow)
 check('identical arrow endpoint in camera plane on both actual graphs',Math.abs(x1-x2)<.01&&Math.abs(y1-y2)<.01,[x1,y1,x2,y2])
 check('following participant cannot reset or change 3D camera accidentally',await btn(other,'Reset the 3D camera').isDisabled()&&await btn(other,'Front view').isDisabled())
 await btn(other,'Following class · Explore privately').click()
 await btn(other,'Front view').click()
 check('different private camera hides view-fixed arrow without deleting it',await until(async()=>await other.getAttribute('data-graph3d-view')==='front'&&await peerArrow.count()===0)&&await card.locator(arrow).count()>0)
 await btn(card,'Side view').click()
 await until(()=>viewer.frames.some(f=>f.type==='GRAPH_CAMERA_CHANGED'&&f.payload.revision!==undefined))
 check('private camera is not overwritten on teacher navigation',await other.getAttribute('data-graph3d-view')==='front')
 await btn(other,'Private view · Follow class').click()
 check('rejoining class restores arrow and teacher camera',await matchFrame()&&await until(()=>peerArrow.count()))
 await vp.locator('.zoom-out-button').first().evaluate(n=>n.closest('button').click())
 const differed=await until(async()=>{const a=await layer.boundingBox(),b=await peerLayer.boundingBox();return a&&b&&Math.abs(a.width-b.width)>10})
 check('two browsers have different board zoom levels',differed)
 await hoverPlot(host,viewer,'.graph3d-viewport')
 const sceneId=await card.getAttribute('data-graph3d-card')
 const saved=()=>apiRequest(stack.apiUrl,'GET','/rooms/'+room.id+'/lesson',{token:h.access_token}).catch(()=>null)
 const save=host.p.locator('.lesson-save-now:not(:disabled)')
 if(await save.count())await save.first().click()
 const durable=await until(async()=>{const lesson=await saved();return lesson?.graphs?.find(g=>g.id===sceneId)?.presentationCamera&&lesson.graph_annotations?.some(m=>m.id===id)},18000)
 check('the host lesson actually stores both pose and arrow',durable)
 const reopened=await open(v), reopenedCard=reopened.p.locator('[data-graph3d-card="'+sceneId+'"]')
 check('reopened participant gets the settled class camera and saved annotation',await until(async()=>await reopenedCard.getAttribute('data-graph3d-view')==='side'&&await reopenedCard.locator('[data-scene-annotation="'+id+'"]').count()))
 await reopened.p.close()
 check('no page exceptions',errors.length===0,JSON.stringify(errors))
 assert.ok(checks.every(Boolean),'one or more teaching contracts failed')
 }
}finally{await browser?.close();await stack.stop()}
