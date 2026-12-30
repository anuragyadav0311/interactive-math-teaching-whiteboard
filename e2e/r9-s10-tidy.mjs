/** S10 actual browser, ordinary native history and peer-safe authoring. Synthetic isolated stack only. */
import assert from 'node:assert/strict'
import {isDeepStrictEqual} from 'node:util'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const engine=process.env.INKPLOT_S10_ENGINE??'chromium',mode=process.env.INKPLOT_S10_FRONTEND??'dev',on=process.env.INKPLOT_S10_DISABLED!=='1',layoutOnly=process.env.INKPLOT_S10_LAYOUT_ONLY==='1'
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser
const deadline=setTimeout(async()=>{console.error('S10 watchdog');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},300000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label,ms=15000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true}),panel=p=>p.getByRole('dialog',{name:'Private math assistance'}),edit=p=>p.getByRole('region',{name:'Private visual source editor'}),smooth=p=>p.getByRole('region',{name:'Smooth strokes preview'}),copy=p=>p.getByRole('region',{name:'Convert reviewed ink to editable text'})
const selectedInk=[185,23,22],otherInk=[21,140,48]
const base={angle:0,backgroundColor:'transparent',fillStyle:'solid',strokeStyle:'solid',roughness:0,opacity:100,groupIds:[],frameId:null,roundness:null,seed:123,version:1,versionNonce:19,isDeleted:false,boundElements:null,updated:1700000000000,link:null,locked:false}
const points=[[0,0],[10,10],[20,9],[30,11],[40,9],[50,11],[60,8],[70,10],[80,0]]
const expected=structuredClone(points);expected[2]=[5081/256,2436/256];expected[4]=[40,2483/256]
const pen=(id,x,y,color,index)=>({...base,id,x,y,width:80,height:11,strokeColor:color,index,strokeWidth:4,type:'freedraw',points:structuredClone(points),pressures:[],simulatePressure:true,lastCommittedPoint:null,customData:{boardGraphPlacements:[]}})
const ink=pen('s10-selected-pen',440,350,'#b91716','a0'),nearby=pen('s10-other-pen',440,445,'#158c30','a1'),dot={...pen('s10-fine-dot',600,370,'#b91716','a2'),width:2,height:1,points:[[0,0],[1,1],[2,0]],strokeColor:'#372ccc'},rectangle={...base,id:'s10-peer-rectangle',type:'rectangle',x:730,y:500,width:55,height:40,strokeColor:'#1b5fbe',strokeWidth:2,index:'a3'}
const samePoints=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const groupColor=[131,83,214],groupId='s10-source-group'
const grouped=[{...pen('s10-group-a',440,330,'#8353d6','a0'),angle:.42,groupIds:[groupId],pressures:[.4,.4,.95,.4,.4,.4,.4,.4,.4],simulatePressure:false},
  {...pen('s10-group-b',550,365,'#8353d6','a1'),groupIds:[groupId]},
  {...pen('s10-group-dot',650,385,'#8353d6','a2'),groupIds:[groupId],width:2,height:1,points:[[0,0],[1,1],[2,0]]}]
const protectedPen={...pen('s10-locked',800,420,'#1b5fbe','a3'),locked:true}

const inkBounds=async(p,target,side='all')=>p.evaluate(({target,side})=>{
  for(const canvas of document.querySelectorAll('canvas.excalidraw__canvas')){
    let d;try{d=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data}catch{continue}
    let left=Infinity,top=Infinity,right=-1,bottom=-1;const hits=[],columns=new Set()
    for(let y=0;y<canvas.height;y+=2)for(let x=0;x<canvas.width;x+=2){const i=4*(y*canvas.width+x);if(d[i+3]>200&&target.every((v,k)=>Math.abs(d[i+k]-v)<5)){hits.push([x,y]);columns.add(x)}}
    const ordered=[...columns].sort((a,b)=>a-b);let split=Infinity,largest=12
    for(let i=1;i<ordered.length;i++)if(ordered[i]-ordered[i-1]>largest){largest=ordered[i]-ordered[i-1];split=(ordered[i]+ordered[i-1])/2}
    for(const [x,y] of hits){if(side==='left'&&x>split||side==='right'&&x<split)continue;left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y)}
    if(right>=0){
      const rect=canvas.getBoundingClientRect(),x=rect.left+left*rect.width/canvas.width-12,y=rect.top+top*rect.height/canvas.height-12,
        endX=rect.left+right*rect.width/canvas.width+12,endY=rect.top+bottom*rect.height/canvas.height+12
      if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive'))return {x,y,endX,endY}
    }
  }return null
},{target,side})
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
    const selected=await p.evaluate(()=>{const api=window.__s10FixtureAPI,state=api.getAppState();return {ids:state.selectedElementIds,selected:api.getSceneElementsIncludingDeleted().filter(e=>state.selectedElementIds[e.id])}})
    console.log('INK_SELECTION actual selected rows',JSON.stringify(selected));assert.deepEqual(Object.keys(selected.ids).filter(k=>selected.ids[k]).sort(),[...expectedIds].sort())
  }
  return r
}

try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),LOG_LEVEL:'INFO',ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:on?'1':'0',ASSISTANCE_INK:on?'1':'0',ASSISTANCE_TIDY:on?'1':'0',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:mode})
  browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_S10_EVIDENCE??join(stack.runDir,'s10');await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticVisual42!'})
  const owner=await user('S10 Synthetic owner','s10owner@example.com'),guest=await user('S10 Synthetic guest','s10guest@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable S10 ink room',subject:'Mathematics'})
  const inv=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:inv.token});await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+guest.user.id+'/permissions',{token:owner.access_token,body:{can_write:true,can_highlight:true}})
  const lessonPath='/rooms/'+room.id+'/lesson'
  await apiRequest(stack.apiUrl,'PUT',lessonPath,{token:owner.access_token,body:{schema_version:3,base_revision:0,elements:layoutOnly?[...grouped,protectedPen]:[ink,nearby,dot,rectangle],equations:[],graphs:[],graph_annotations:[]}})
  const context=()=>browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true})
  const open=async(ctx,actor)=>{
    const p=await ctx.newPage(),frames=[],sent=[],requests=[],responses=[]
    p.setDefaultTimeout(18000);p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>{ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)});ws.on('framesent',({payload})=>{if(typeof payload==='string')sent.push(payload)})})
    p.on('request',r=>requests.push({url:new URL(r.url()).pathname,method:r.method(),body:r.postData()}))
    p.on('response',r=>{if(r.url().includes('/assistance/v1/ink_tidy')&&r.request().method()==='POST')void r.json().then(result=>responses.push(result)).catch(()=>{})})
    await p.addInitScript(t=>{localStorage.setItem('math-classroom-auth-token-v1',t);localStorage.setItem('math-classroom-theme-v1','light')},actor.access_token)
    if(mode==='dev'){
      await p.addInitScript(()=>{window.__s10Observe=(cb,api)=>{window.__s10FixtureAPI=api;cb?.(api)}})
      await p.route('**/src/components/Whiteboard/ExcalidrawWrapper.tsx*',async route=>{
        const response=await route.fetch(),body=await response.text(),marker=/excalidrawAPI:\s*onExcalidrawAPI\b/g
        assert.equal([...body.matchAll(marker)].length,1)
        await route.fulfill({response,body:body.replace(marker,'excalidrawAPI: (api) => window.__s10Observe(onExcalidrawAPI, api)')})
      })
    }

    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'actual owner/guest join')
    await p.locator('canvas.excalidraw__canvas.interactive').waitFor()
    return {p,ctx,frames,sent,requests,responses}
  }
  const host=await open(await context(),owner),peer=await open(await context(),guest),second=await open(await context(),owner),p=host.p
  await btn(p,'AI tools').waitFor();await btn(second.p,'AI tools').waitFor()

  const lessons=()=>apiRequest(stack.apiUrl,'GET',lessonPath,{token:owner.access_token})
  const latest=actor=>actor.frames.map(JSON.parse).findLast(f=>Array.isArray(f.payload?.elements))?.payload.elements
  const row=(actor,id)=>latest(actor)?.find(e=>e.id===id&&!e.isDeleted)
  const waitRow=(actor,id,test,label)=>until(()=>{const e=row(actor,id);return e&&test(e)&&e},label,12000)
  const posts=()=>host.requests.filter(r=>r.method==='POST'&&r.url.includes('/assistance/v1/ink_tidy')).map(r=>JSON.parse(r.body))
  const selectionState=async()=>mode==='dev'?JSON.stringify(await p.evaluate(()=>window.__s10FixtureAPI.getAppState().selectedElementIds)):String(await p.locator('.selected-shape-actions:visible').count())
  const nativeHistory=async(action,label,match)=>{
    for(let i=0;i<5;i++){
      const before=await selectionState(),start=peer.frames.length,beforeBoard=JSON.stringify(latest(peer)),sentStart=host.sent.length
      const localBefore=mode==='dev'?await p.evaluate(()=>JSON.stringify(window.__s10FixtureAPI.getSceneElementsIncludingDeleted())):null
      await p.getByTestId('button-'+action).click()
      const effect=await until(async()=>{
        const frames=peer.frames.slice(start).map(JSON.parse).filter(f=>f.type==='BOARD_UPDATE')
        if(frames.length)return {kind:'mutation',frame:frames[0]}
        const state=await selectionState()
        if(state!==before){
          if(mode==='dev'&&await p.evaluate(()=>JSON.stringify(window.__s10FixtureAPI.getSceneElementsIncludingDeleted()))!==localBefore)return false
          if(mode!=='dev'&&host.sent.slice(sentStart).map(JSON.parse).some(f=>f.type==='BOARD_UPDATE'))return false
          return {kind:'selection',before,after:state}
        }
        return false
      },label+' actual native history effect',8000)
      if(effect.kind==='mutation'){
        if(!match(effect.frame.payload.elements)){console.log('NATIVE_HISTORY_GEOMETRY_RED',label,JSON.stringify({frame:effect.frame,previous:JSON.parse(beforeBoard)}));assert.fail(label+' exact native authoritative geometry')}
        assert(match(effect.frame.payload.elements),label+' exact native authoritative geometry')
        return effect.frame
      }
      // A documented ordinary selection-only increment is not geometry undo.
      // Only continue after actual selection change, entirely unchanged public
      // board and no ordinary mutation from this tab. No unobserved retry.
      assert(i<4,label+' too many selection-only history increments')
      assert.equal(JSON.stringify(latest(peer)),beforeBoard)
      assert(!host.sent.slice(sentStart).map(JSON.parse).some(f=>f.type==='BOARD_UPDATE'))
      console.log('NATIVE_SELECTION_ONLY',label,JSON.stringify(effect))
    }
    throw Error(label+' did not produce accepted geometry')
  }

  const close=async()=>{if(await panel(p).isVisible()){await btn(p,'Close inspector').click();await panel(p).waitFor({state:'hidden'})}}
  const selectOriginal=async(actor,target=selectedInk,id=ink.id,side='all')=>{
    await actor.p.bringToFront();return selectInk(actor.p,await until(()=>inkBounds(actor.p,target,side),'actual source pixels'),[id])
  }
  const openSmooth=async(side='all')=>{await selectOriginal(host,selectedInk,ink.id,side);await btn(p,'AI tools').click();await panel(p).waitFor();await btn(panel(p),'Smooth strokes').click();await smooth(p).waitFor();await smooth(p).getByLabel('Smoothing strength').fill('100');await until(()=>btn(smooth(p),'Preview smoothed copy position').isEnabled(),'exact native proposal ready')}
  const prepareCopy=async()=>{const seen=new Set(host.responses.filter(r=>r.kind==='smooth_preview').map(r=>r.request_id));await btn(smooth(p),'Preview smoothed copy position').click();await smooth(p).getByText('Exact public smoothed copy',{exact:true}).waitFor();return until(()=>host.responses.findLast(r=>r.kind==='smooth_preview'&&!seen.has(r.request_id)),'exact private copy manifest')}
  if(layoutOnly){
    await selectInk(p,await until(()=>inkBounds(p,groupColor),'actual selected group pixels'),grouped.map(e=>e.id));await btn(p,'AI tools').click();await panel(p).waitFor();await btn(panel(p),'Smooth strokes').click();await smooth(p).waitFor();await smooth(p).getByLabel('Smoothing strength').fill('100')
    await until(()=>btn(smooth(p),'Preview smoothed copy position').isEnabled(),'whole selected native group preview')
    const dimension=async()=>smooth(p).evaluate(el=>({w:el.clientWidth,scroll:el.scrollWidth,canvas:[...el.querySelectorAll('canvas')].map(c=>({width:c.width,height:c.height,pixel:[...c.getContext('2d').getImageData(0,0,1,1).data]})),width:innerWidth}))
    const baseline=await dimension();await smooth(p).getByLabel('Ink preview zoom').selectOption('50');await until(()=>btn(smooth(p),'Preview smoothed copy position').isEnabled(),'50% ready');const small=await dimension();await smooth(p).getByLabel('Ink preview zoom').selectOption('200');await until(()=>btn(smooth(p),'Preview smoothed copy position').isEnabled(),'200% ready');const large=await dimension()
    check('real grouped rotated/stylus/fine native preview at 50/100/200 retains bounded canvas and view',small.canvas[0].width<baseline.canvas[0].width&&large.canvas[0].width>baseline.canvas[0].width&&large.canvas.every(c=>c.width<=1200&&c.height<=1200)&&large.scroll<=large.w+2,{small:small.canvas[0],baseline:baseline.canvas[0],large:large.canvas[0]})
    await smooth(p).screenshot({path:join(evidence,'group-light.png')})
    const review=await prepareCopy();const ids=review.copies.map(e=>e.id)
    assert(ids.length===grouped.length);await btn(smooth(p),'Add smoothed copy').click();await until(()=>ids.every(id=>row(peer,id)),'atomic entire native copied group')
    const originals=grouped.map(g=>row(peer,g.id)),copies=ids.map(id=>row(peer,id)),bySource=Object.fromEntries(review.copies.map((d,i)=>[d.source_id,copies[i]]))
    check('actual group copy preserves all original strokes, exact group-relative placement, pressure and rotation, remapped native group id',originals.every((r,i)=>r.version===grouped[i].version&&samePoints(r.points,grouped[i].points)&&isDeepStrictEqual(r.groupIds,grouped[i].groupIds))&&copies.length===3&&copies.every(c=>c.groupIds.length===1&&c.groupIds[0]!==groupId&&c.groupIds[0]===copies[0].groupIds[0])&&grouped.every(g=>{const c=bySource[g.id];return c.angle===g.angle&&samePoints(c.pressures,g.pressures)&&c.simulatePressure===g.simulatePressure&&c.x===g.x+review.translation[0]&&c.y===g.y+review.translation[1]&&c.width===g.width&&c.height===g.height})&&samePoints(bySource['s10-group-dot'].points,grouped[2].points)&&!samePoints(bySource['s10-group-b'].points,grouped[1].points))
    await close();await nativeHistory('undo','undo whole native smoothed group',elements=>ids.every(id=>elements.some(e=>e.id===id&&e.isDeleted))&&grouped.every(g=>elements.some(e=>e.id===g.id&&!e.isDeleted&&samePoints(e.points,g.points)&&e.version===g.version)))
    await nativeHistory('redo','redo whole native smoothed group',elements=>ids.every(id=>elements.some(e=>e.id===id&&!e.isDeleted))&&grouped.every(g=>elements.some(e=>e.id===g.id&&!e.isDeleted&&samePoints(e.points,g.points)&&e.version===g.version)))
    check('whole native copy group one ordinary undo/redo; original grouped ink unmodified',true)
    // The selected real group remains selected after the native undo/redo.
    if(mode==='dev')assert(grouped.every(g=>row(host,g.id)))
    await btn(p,'AI tools').click();await panel(p).waitFor()
    if(!await btn(panel(p),'Smooth strokes').isVisible()){
      await close();await selectInk(p,await until(()=>inkBounds(p,groupColor,'left'),'left original group pixels'),grouped.map(e=>e.id));await btn(p,'AI tools').click();await panel(p).waitFor()
    }
    await btn(panel(p),'Smooth strokes').click();await smooth(p).waitFor();await smooth(p).getByLabel('Smoothing strength').fill('100')
    // Native dark mode switched via existing classroom menu. The workspace
    // may safely retire if responsive provider remounts; do not force state.
    const menu=p.locator('.classroom-header-menu > summary');await menu.click();await btn(p,'Switch to dark theme').click();await p.locator('html[data-theme="dark"]').waitFor();if(await p.locator('.classroom-header-menu[open]').count())await menu.click()
    if(!await smooth(p).isVisible()){
      if(!await panel(p).isVisible()){await btn(p,'AI tools').click();await panel(p).waitFor()}
      await btn(panel(p),'Smooth strokes').click();await smooth(p).waitFor();await smooth(p).getByLabel('Smoothing strength').fill('100')
    }
    await until(()=>btn(smooth(p),'Preview smoothed copy position').isEnabled(),'actual dark native group preview')
    const dark=await dimension();check('actual native dark preview background and readable content',dark.canvas.every(c=>c.pixel[0]===18&&c.pixel[1]===18&&c.pixel[2]===18&&c.pixel[3]===255),dark.canvas)
    await smooth(p).screenshot({path:join(evidence,'group-dark.png')})
    const oldCanvases=await smooth(p).locator('canvas').count();assert.equal(oldCanvases,2)
    await p.evaluate(()=>{window.__s10OldCanvases=[...document.querySelectorAll('[data-tidy-original],[data-tidy-preview]')]})
    await p.setViewportSize({width:390,height:844})
    // Observe stable responsive portal ownership, not a transient retained
    // desktop element immediately before the mobile React subtree mounts.
    let previous='',repeats=0
    const lifecycle=await until(async()=>{
      const toggle=btn(p,'AI tools'),shown=await panel(p).isVisible(),active=shown&&await smooth(p).isVisible(),action=shown&&await btn(panel(p),'Smooth strokes').isVisible()
      const state=active?'retained':action?'ready':!shown&&await toggle.isVisible()&&await toggle.getAttribute('aria-pressed')==='false'?'retired':''
      if(state&&state===previous)repeats++;else{previous=state;repeats=1}
      return state&&repeats>=3?state:false
    },'stable actual mobile workspace transition').catch(async e=>{console.log('MOBILE_TRANSITION_RED',await panel(p).allTextContents(),await p.evaluate(()=>({width:innerWidth,selected:window.__s10FixtureAPI?.getAppState().selectedElementIds})));await p.screenshot({path:join(evidence,'mobile-transition-red.png')});throw e})
    const buffers=await p.evaluate(()=>window.__s10OldCanvases.map(c=>({connected:c.isConnected,width:c.width,height:c.height})))
    if(lifecycle!=='retained'){
      assert(buffers.every(c=>!c.connected&&c.width===0&&c.height===0),'old unmounted native private bitmap released')
      if(!await panel(p).isVisible()){await btn(p,'AI tools').click();await panel(p).waitFor()}
      await btn(panel(p),'Smooth strokes').click();await smooth(p).waitFor();await smooth(p).getByLabel('Smoothing strength').fill('100')
    }
    console.log('MOBILE_LIFECYCLE',lifecycle,JSON.stringify(buffers))
    await until(()=>btn(smooth(p),'Preview smoothed copy position').isEnabled(),'actual mobile preview ready');await smooth(p).getByLabel('Ink preview zoom').selectOption('200');await until(()=>btn(smooth(p),'Preview smoothed copy position').isEnabled(),'mobile 200% native proposal')
    const phone=await dimension();check('390px actual grouped dark comparison fits panel; large preview scrolls internally',phone.width===390&&phone.w<=390&&phone.scroll<=phone.w+2&&phone.canvas.every(c=>c.width<=1200),phone)
    await p.screenshot({path:join(evidence,'group-dark-phone.png')});await btn(smooth(p),'Cancel smoothing').click()
    check('group dark/mobile private cancellation preserves both native source and copy',grouped.every(g=>samePoints(row(peer,g.id).points,g.points))&&ids.every(id=>row(peer,id)))
  }else{
  await selectOriginal(host);await btn(p,'AI tools').click();await panel(p).waitFor()
  if(!on){check('default off hides both S10 actions in a genuine selected ordinary pen',await btn(panel(p),'Smooth strokes').count()===0&&await btn(panel(p),'Typeset copy').count()===0)}
  else{
    check('three distinct explicit host ink commands; admitted writer gets none',await btn(panel(p),'Smooth strokes').count()===1&&await btn(panel(p),'Read handwriting').count()===1&&await btn(panel(p),'Typeset copy').count()===1&&await btn(peer.p,'AI tools').count()===0)
    const smoothingMark=btn(panel(p),'Smooth strokes').locator('svg')
    check('smoothing action has the chosen decorative 16px insight-nib outline',await smoothingMark.count()===1&&await smoothingMark.getAttribute('aria-hidden')==='true'&&await smoothingMark.getAttribute('width')==='16'&&await smoothingMark.getAttribute('stroke-width')==='1.75'&&(await smoothingMark.locator('path').first().getAttribute('d'))?.startsWith('M3.5 20.4 6 11.6'))
    const before=await lessons(),peerBefore=JSON.stringify(latest(peer))
    await btn(panel(p),'Smooth strokes').click();await smooth(p).waitFor();await smooth(p).getByLabel('Smoothing strength').fill('100');await smooth(p).getByLabel('Ink preview zoom').selectOption('200')
    await until(()=>btn(smooth(p),'Preview smoothed copy position').isEnabled(),'2× exact original/proposal native pixels')
    const pixels=await smooth(p).evaluate(el=>{const a=el.querySelector('[data-tidy-original]'),b=el.querySelector('[data-tidy-preview]');return {width:a.width,height:a.height,otherWidth:b.width,otherHeight:b.height,different:a.toDataURL()!==b.toDataURL(),colors:new Set(a.getContext('2d').getImageData(0,0,a.width,a.height).data).size}})
    check('actual zoomed native comparison renders differing proposals and retains source',pixels.different&&pixels.width>180&&pixels.colors>4&&JSON.stringify(latest(peer))===peerBefore&&JSON.stringify((await lessons()).elements)===JSON.stringify(before.elements),pixels)
    await smooth(p).screenshot({path:join(evidence,'comparison-200-light.png')});await btn(smooth(p),'Cancel smoothing').click();await smooth(p).waitFor({state:'hidden'})
    check('cancel is private, no request or ordinary mutation',posts().length===0&&JSON.stringify(latest(peer))===peerBefore)
    await close();await openSmooth();const staged=await prepareCopy()
    check('server exact copy preview alone does not change board/peer/source',staged.copies.length===1&&staged.copies[0].id!==ink.id&&JSON.stringify(latest(peer))===peerBefore&&await btn(smooth(p),'Add smoothed copy').isEnabled())
    await btn(smooth(p),'Discard copy position').click();await smooth(p).getByText('Exact public smoothed copy',{exact:true}).waitFor({state:'detached'})
    check('discard exact copy position writes nothing',JSON.stringify(latest(peer))===peerBefore)
    const review=await prepareCopy();assert.notEqual(review.copies[0].id,staged.copies[0].id)
    const mark=peer.frames.length,id=review.copies[0].id
    await btn(smooth(p),'Add smoothed copy').click()
    const added=await waitRow(peer,id,e=>samePoints(e.points,expected),'exact separate smoothed native peer copy')
    await waitRow(host,id,e=>samePoints(e.points,expected),'exact separate smoothed native host copy')
    check('server-approved new ID, exact point geometry, translated position, original unchanged',added.version===1&&added.x===review.copies[0].x&&added.y===review.copies[0].y&&added.x>ink.x+ink.width&&added.width===ink.width&&added.height===ink.height&&samePoints(row(peer,ink.id).points,points)&&row(peer,ink.id).version===ink.version&&samePoints(row(peer,dot.id).points,dot.points)&&row(peer,nearby.id).version===nearby.version)
    check('only exact typed private review and explicit ticket confirmation, no in-place request',posts().some(r=>r.kind==='smooth_preview'&&r.confirmed===true&&r.sources.length===1&&r.sources[0].object_id===ink.id)&&posts().filter(r=>r.kind==='smooth_copy_apply').length===1&&posts().every(r=>r.kind!=='smooth_apply'&&!('raw_points' in r)))
    const privateTokens=posts().flatMap(r=>[r.tab_scope,r.proposal_digest,r.ticket_id,r.public_digest,...(r.sources??[]).map(s=>s.source_digest)]).filter(Boolean)
    check('private derivation/source identity does not leak in ordinary peer wire/second tab',privateTokens.every(t=>!JSON.stringify([...peer.frames.slice(mark),...second.frames]).includes(t)))
    await close();await p.bringToFront();await nativeHistory('undo','undo new native ink copy',elements=>elements.some(e=>e.id===id&&e.isDeleted)&&elements.some(e=>e.id===ink.id&&samePoints(e.points,points)&&e.version===1))
    await nativeHistory('redo','redo new native ink copy',elements=>elements.some(e=>e.id===id&&!e.isDeleted&&samePoints(e.points,expected))&&elements.some(e=>e.id===ink.id&&samePoints(e.points,points)&&e.version===1))
    check('ordinary Undo/Redo only creates/deletes new ink ID and does not change original or fine marks',samePoints(row(peer,ink.id).points,points)&&samePoints(row(peer,dot.id).points,dot.points))
    await openSmooth('left');const staleReview=await prepareCopy();const sourceBeforeMove=row(peer,ink.id),count=posts().filter(r=>r.kind==='smooth_copy_apply').length
    await selectOriginal(peer,selectedInk,ink.id,'left');await peer.p.keyboard.press('ArrowRight');const moved=await waitRow(host,ink.id,e=>e.version>sourceBeforeMove.version&&e.x!==ink.x,'actual admitted writer source move')
    await p.bringToFront();await until(async()=>!await smooth(p).isVisible()||!await btn(smooth(p),'Add smoothed copy').isEnabled(),'source-dependent copy retires after actual collaborator move')
    check('source revision change invalidates copy ticket and no stale confirmation',posts().filter(r=>r.kind==='smooth_copy_apply').length===count&&!row(peer,staleReview.copies[0].id)&&moved.x!==ink.x&&samePoints(moved.points,points))
    await close();await p.bringToFront();await nativeHistory('undo','undo after writer move',elements=>elements.some(e=>e.id===id&&e.isDeleted)&&elements.some(e=>e.id===ink.id&&samePoints(e.points,moved.points)&&e.x===moved.x&&e.version===moved.version))
    await nativeHistory('redo','redo after writer move',elements=>elements.some(e=>e.id===id&&!e.isDeleted)&&elements.some(e=>e.id===ink.id&&samePoints(e.points,moved.points)&&e.x===moved.x&&e.version===moved.version))
    check('copy Undo/Redo preserve later writer movement exactly',row(peer,ink.id).x===moved.x&&row(peer,ink.id).version===moved.version)
    if(mode==='dev'){
      // Reproduce the exact previously red native corner resize on the original
      // while a separate smoothed copy already exists. No geometry interception.
      await selectOriginal(peer,selectedInk,ink.id,'left')
      const position=await peer.p.evaluate(id=>{const api=window.__s10FixtureAPI,s=api.getAppState(),e=api.getSceneElementsIncludingDeleted().find(e=>e.id===id);return {x:(e.x+e.width+s.scrollX)*s.zoom.value+s.offsetLeft+4,y:(e.y+e.height+s.scrollY)*s.zoom.value+s.offsetTop+4}},ink.id)
      await peer.p.mouse.move(position.x,position.y);await peer.p.evaluate(()=>new Promise(r=>requestAnimationFrame(r)));assert(/resize/.test(await peer.p.locator('canvas.excalidraw__canvas.interactive').evaluate(c=>c.style.cursor)),'actual native SE handle')
      await peer.p.mouse.down();for(let i=1;i<=10;i++){await peer.p.mouse.move(position.x+i*6,position.y+i*3);await peer.p.evaluate(()=>new Promise(r=>requestAnimationFrame(r)))}await peer.p.mouse.up()
      // Drag events can each emit a native edit; never confuse an intermediate
      // accepted version with the final mouse-up revision. Wait for the actual
      // local native source and both authoritative peer views to agree.
      await peer.p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      const resized=await until(async()=>{
        const native=await peer.p.evaluate(id=>window.__s10FixtureAPI.getSceneElementsIncludingDeleted().find(e=>e.id===id),ink.id),h=row(host,ink.id),g=row(peer,ink.id)
        if(native.version>moved.version&&native.width>moved.width&&!samePoints(native.points,moved.points)&&h&&g&&isDeepStrictEqual(h,g)&&h.version===native.version&&h.versionNonce===native.versionNonce&&samePoints(h.points,native.points)&&h.width===native.width&&h.height===native.height)return h
        return false
      },'actual final writer mouse-up source revision acknowledged by both peers')
      console.log('S10_FINAL_RESIZE_BEFORE_HISTORY',JSON.stringify(resized));await p.bringToFront()
      await nativeHistory('undo','undo copy after same-field peer resize',elements=>elements.some(e=>e.id===id&&e.isDeleted)&&elements.some(e=>e.id===ink.id&&isDeepStrictEqual(e,resized)))
      await nativeHistory('redo','redo copy after same-field peer resize',elements=>elements.some(e=>e.id===id&&!e.isDeleted&&samePoints(e.points,expected))&&elements.some(e=>e.id===ink.id&&isDeepStrictEqual(e,resized)))
      check('real peer resize previously overwritten by in-place Undo now remains byte-exact; only distinct native copy changes',isDeepStrictEqual(row(peer,ink.id),resized),{width:resized.width,height:resized.height,version:resized.version})
    }
    const originalNow=row(peer,ink.id)
    // Use a different original to ensure manual S9 review does not include smoothed-copy material.
    await selectOriginal(host,otherInk,nearby.id);await btn(p,'AI tools').click();await panel(p).waitFor();await btn(panel(p),'Read handwriting').click();await edit(p).waitFor()
    await btn(edit(p),'Load selected source').click();await p.locator('[data-private-crop-canvas]').waitFor();check('Read handwriting starts exact selected complete stroke review; no vector or specialist transfer',await edit(p).getByLabel('Selected handwriting scope').count()===1&&await edit(p).getByText(/No pressure, timestamps or vector data sent/).count()===1&&await edit(p).getByText(/Specialist handwriting recognition is not connected/).count()===1);await edit(p).getByRole('checkbox',{name:/Keep this crop/}).check();await btn(edit(p),'Confirm crop and review reading').click()
    const reading='x^2-5*x+6=0';await edit(p).getByLabel('Editable visual reading').fill(reading);await edit(p).getByRole('checkbox',{name:/compared the crop/}).check();await btn(edit(p),'Use reviewed formula').click();await edit(p).waitFor({state:'detached'});check('reviewed handwriting stays private editable copy before a separate delayed Typeset copy action',await panel(p).getByLabel('Private formula').inputValue()===reading&&latest(peer).every(e=>e.type!=='text'));await btn(panel(p),'Typeset copy').click();await copy(p).waitFor()
    await btn(copy(p),'Preview editable text position').click();await copy(p).getByText('Exact public copy',{exact:true}).waitFor()
    check('confirmed manual S9 reading, exact copy preview, original ink still present, no replace or write',await copy(p).getByText(reading,{exact:true}).count()>=1&&await btn(copy(p),'Replace').count()===0&&latest(peer).every(e=>e.type!=='text'))
    await btn(copy(p),'Add editable text copy').click();const text=await until(()=>latest(peer)?.find(e=>e.type==='text'&&!e.isDeleted&&e.text===reading),'actual ordinary editable text copy')
    check('copy is native editable text beside source, no deletion/geometry change',text.x>=nearby.x+nearby.width&&samePoints(row(peer,nearby.id).points,points)&&JSON.stringify(row(peer,ink.id))===JSON.stringify(originalNow))
    await close();await p.bringToFront();await nativeHistory('undo','undo native text copy',elements=>elements.some(e=>e.id===text.id&&e.isDeleted)&&elements.some(e=>e.id===nearby.id&&samePoints(e.points,points)))
    check('text Undo preserves original ink',samePoints(row(peer,nearby.id).points,points))
    await nativeHistory('redo','redo native text copy',elements=>elements.some(e=>e.id===text.id&&!e.isDeleted&&e.text===reading))
    await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click();const dlg=p.getByRole('dialog',{name:'Export board'}),dl=p.waitForEvent('download');await dlg.getByRole('button',{name:/Export PDF/}).click();const pdf=join(evidence,'tidied-ordinary-board.pdf');await (await dl).saveAs(pdf);await p.keyboard.press('Escape')
    const info=execFileSync('pdfinfo',[pdf],{encoding:'utf8',timeout:15000})
    check('genuine ordinary exported board PDF after native accepted copies',/Pages:\s+\d+/.test(info))
    await p.reload();await btn(p,'AI tools').waitFor();await waitRow(host,ink.id,e=>JSON.stringify(e)===JSON.stringify(originalNow),'reconnected exact original');await waitRow(host,text.id,e=>e.text===reading,'reconnected native text copy');await waitRow(host,id,e=>samePoints(e.points,expected),'reconnected native smooth copy')
    check('reconnect preserves original and both ordinary copies, no stale private dialog',await panel(p).count()===0)
    if(mode==='dev'&&process.env.INKPLOT_P03_EXACT_LIFECYCLE==='1'){
      await selectOriginal(host,otherInk,nearby.id);await btn(p,'AI tools').click();await panel(p).waitFor();await btn(panel(p),'Read handwriting').click()
      await btn(edit(p),'Load selected source').click();await p.locator('[data-private-crop-canvas]').waitFor()
      await edit(p).getByRole('checkbox',{name:/Keep this crop/}).check();await btn(edit(p),'Confirm crop and review reading').click();await edit(p).getByLabel('Editable visual reading').fill('x+2=5');await edit(p).getByRole('checkbox',{name:/compared the crop/}).check()
      const stamp=await p.evaluate(ident=>{
        const api=window.__s10FixtureAPI,rows=api.getSceneElementsIncludingDeleted(),old=rows.find(e=>e.id===ident)
        window.__p03OldRows=structuredClone(rows);window.__p03Crop=document.querySelector('[data-private-crop-canvas]')
        // Deliberately exercise a synthetic same-stamp native scene update,
        // not a collaborator operation or spoofed recognition result.
        const changed={...old,angle:old.angle+.125,points:old.points.map((v,i)=>i===1?[v[0]+.25,v[1]]:v)}
        api.updateScene({elements:rows.map(e=>e.id===ident?changed:e),captureUpdate:'NEVER'})
        const current=api.getSceneElementsIncludingDeleted().find(e=>e.id===ident)
        return {same:current.id===old.id&&current.version===old.version&&current.versionNonce===old.versionNonce,geometry:current.angle!==old.angle&&current.points[1][0]!==old.points[1][0]}
      },nearby.id)
      assert(stamp.same&&stamp.geometry,'actual same-stamp geometry fixture observed')
      await until(async()=>await edit(p).getByLabel('Editable visual reading').count()===0,'same-stamp source review retired')
      check('same-ID same-stamp changed native geometry retires approved crop and releases actual pixels',await p.evaluate(()=>{const c=window.__p03Crop;return c&&!c.isConnected&&c.width===0&&c.height===0}))
      await p.evaluate(()=>{const api=window.__s10FixtureAPI;api.updateScene({elements:window.__p03OldRows,captureUpdate:'NEVER'});delete window.__p03OldRows;delete window.__p03Crop})
      check('restoring previous geometry cannot resurrect the consumed private reading',await edit(p).getByLabel('Editable visual reading').count()===0&&await p.locator('[data-private-crop-canvas]').count()===0)
    }
  }
  }
  await writeFile(join(evidence,'result.json'),JSON.stringify({checks,errors,engine,mode},null,2)+'\n');console.log('S10 tidy '+checks.length+'/'+checks.length)
}finally{clearTimeout(deadline);await browser?.close();await stack.stop()}
