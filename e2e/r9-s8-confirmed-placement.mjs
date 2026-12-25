/** S8 actual headless teacher/peer/second tab, separate explicitly confirmed ordinary placements.
 * Disposable stack only; no provider, real classroom, or external network. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const engine=process.env.INKPLOT_S8_ENGINE??'chromium',enabled=process.env.INKPLOT_S8_DISABLED!=='1'
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser
const deadline=setTimeout(async()=>{console.error('S8 fixture deadline');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},240000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label,ms=15000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true}), panel=p=>p.getByRole('dialog',{name:'Private math assistance'}), rev=p=>p.getByRole('status',{name:'Recheck outcome'}).first()
const original='x^2-5*x+6=0'
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),LOG_LEVEL:'INFO',ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:enabled?'1':'0',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:process.env.INKPLOT_S8_FRONTEND??'dev'})
  browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_S8_EVIDENCE??join(stack.runDir,'s8');await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'Passw0rd!23'})
  const owner=await user('Synthetic S8 host','s8host@example.com'),guest=await user('Synthetic S8 writer','s8writer@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable S8 math classroom',subject:'Mathematics'})
  const inv=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:inv.token})
  await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+guest.user.id+'/permissions',{token:owner.access_token,body:{can_write:true,can_highlight:true}})
  const hc=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true}),gc=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'})
  const open=async(context,actor)=>{
    const p=await context.newPage(),frames=[],requests=[],responses=[],pending=[]
    p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>{ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)});ws.on('framesent',({payload})=>{if(typeof payload==='string')frames.push(payload)})})
    p.on('request',r=>requests.push({url:new URL(r.url()).pathname,method:r.method(),body:r.postData()}))
    p.on('response',r=>{if(r.url().includes('/assistance/v1/')&&r.request().method()==='POST'){const work=r.json().then(b=>responses.push(b)).catch(()=>{});pending.push(work)}})
    await p.addInitScript(({token})=>{localStorage.setItem('math-classroom-auth-token-v1',token);if(!localStorage.getItem('math-classroom-theme'))localStorage.setItem('math-classroom-theme','dark')},{token:actor.access_token})
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'actual joined classroom')
    return {p,frames,requests,responses,pending}
  }
  const host=await open(hc,owner),peer=await open(gc,guest),second=await open(hc,owner),p=host.p
  await btn(p,'Math assist').waitFor();await btn(second.p,'Math assist').waitFor()
  check('one authorized host action; admitted writer has no private action or probe',await btn(p,'Math assist').count()===1&&await btn(peer.p,'Math assist').count()===0&&peer.requests.every(r=>!r.url.includes('/assistance/v1/')))

  const card=p=>p.locator('article[data-graph-view]')
  const eq=p=>p.locator('.equation-card')
  const lesson=async()=>{const r=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}});return r.status===404?null:r.json()}
  const drawPeer=async()=>{
    const mark=host.frames.length
    await peer.p.locator('label:has([data-testid="toolbar-rectangle"]):visible').first().click()
    const point=await peer.p.evaluate(()=>{for(let y=270;y<780;y+=43)for(let x=80;x<1160;x+=51)if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive')&&document.elementFromPoint(x+40,y+35)?.matches('canvas.excalidraw__canvas.interactive'))return{x,y};return null})
    assert(point,'actual unobstructed admitted writer drawing area')
    await peer.p.mouse.move(point.x,point.y);await peer.p.mouse.down();await peer.p.mouse.move(point.x+40,point.y+35,{steps:8});await peer.p.mouse.up()
    const frame=await until(()=>host.frames.slice(mark).map(JSON.parse).find(f=>f.type==='BOARD_UPDATE'&&f.payload.elements?.some(e=>e.type==='rectangle'&&!e.isDeleted)),'actual writer ordinary shape')
    const ids=frame.payload.changedIds??[]
    const rectangle=frame.payload.elements.find(e=>e.type==='rectangle'&&!e.isDeleted&&ids.includes(e.id))??frame.payload.elements.findLast(e=>e.type==='rectangle'&&!e.isDeleted)
    await peer.p.locator('label:has([data-testid="toolbar-selection"]):visible').first().click()
    return rectangle
  }
  const entered=async(formula=original,operation='solve_and_graph')=>{
    await btn(p,'Math assist').click();const priv=panel(p);await priv.waitFor()
    if(await btn(priv,'Use typed input instead').count())await btn(priv,'Use typed input instead').click()
    await priv.getByLabel('Private formula').fill(formula)
    await priv.getByLabel('Operation',{exact:true}).selectOption(operation)
    await priv.getByLabel('Real domain').selectOption('reals')
    await btn(priv,'Review interpretation').click();await priv.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    await btn(priv,operation==='solve_and_graph'?'Solve & graph':'Solve').click()
    await priv.getByRole('region',{name:'Final answer'}).waitFor()
    if(operation==='solve_and_graph')await priv.locator('[data-private-preview]').waitFor()
    return priv
  }
  const priv=await entered()
  const share=priv.getByRole('region',{name:'Share checked content'})
  if(!enabled){check('default-off placement hides actions; prior exact workspace remains',await share.count()===0&&await priv.locator('.assist-final').textContent()==='2, 3')}
  else{
    await share.waitFor()
    const base=await lesson()
    const privateDownload=p.waitForEvent('download');await btn(share,'Save private worksheet PDF').click()
    const privateFile=await privateDownload,privatePath=join(evidence,'s8-explicit-private-worksheet.pdf');await privateFile.saveAs(privatePath)
    execFileSync('pdfinfo',[privatePath],{timeout:15000})
    check('explicit private worksheet PDF created locally without adding any ordinary object',await card(peer.p).count()===0&&await eq(peer.p).count()===0&&JSON.stringify(await lesson())===JSON.stringify(base))
    check('only host sees share actions; steps default to none; no private objects in peer or second tab',await btn(share,'Add graph').isEnabled()&&await btn(share,'Add answer').isEnabled()&&await btn(share,'Add selected steps').isDisabled()&&await card(peer.p).count()===0&&await eq(second.p).count()===0)
    const graphStart=peer.frames.length
    await btn(share,'Add graph').click();const publicBox=share.getByRole('region',{name:'Exact public preview'});await publicBox.waitFor().catch(async e=>{console.error('Public preview state:',await share.textContent());throw e})
    const graphReview=await until(()=>host.responses.findLast(r=>r.projection==='graph'&&r.items),'exact server preview')
    const g=JSON.parse(graphReview.items[0].payload)
    check('graph-only preview is ordinary curve without private marker/construction or answer equation',g.definition.curves.length>0&&!g.definition.constructions?.length&&await publicBox.locator('svg[aria-label="Private mathematical point markers"]').count()===0&&await card(peer.p).count()===0&&JSON.stringify(await lesson())===JSON.stringify(base))
    await btn(publicBox,'Discard private preview').click();await publicBox.waitFor({state:'detached'})
    check('discard private graph leaves board and peer unchanged',await card(p).count()===0&&await card(peer.p).count()===0&&!peer.frames.slice(graphStart).some(f=>JSON.parse(f).type==='GRAPH_CREATED'))
    await btn(share,'Add graph').click();await publicBox.waitFor()
    const stale=await until(()=>host.responses.findLast(r=>r.projection==='graph'&&r.items&&r.ticket_id!==graphReview.ticket_id),'second prepared graph')
    const firstPeerShape=await drawPeer()
    await btn(publicBox,'Confirm Add graph').click()
    await share.getByText(/confirmation was rejected before any insertion/).waitFor()
    assert(host.responses.some(r=>r.detail?.code==='ASSISTANCE_BOARD_CHANGED'))
    check('actual peer edit after public preview makes stale base fail closed without replacing peer or adding graph',await card(peer.p).count()===0)
    await btn(publicBox,'Discard private preview').click()
    await btn(share,'Add graph').click();await publicBox.waitFor()
    const review=await until(()=>host.responses.findLast(r=>r.projection==='graph'&&r.items&&r.ticket_id!==graphReview.ticket_id&&r.ticket_id!==stale.ticket_id),'fresh graph review after writer edit')
    const target=JSON.parse(review.items[0].payload)
    await publicBox.scrollIntoViewIfNeeded();await p.locator('.workspace-inspector:has(.assist-workspace)').screenshot({path:join(evidence,'s8-exact-graph-preview.png')})
    // Actual acceptance, intentionally lose the original HTTP receipt.
    let lost=false;await p.route('**/assistance/v1/place',async route=>{
      await route.fetch();lost=true;await route.abort('failed')
    },{times:1})
    await btn(publicBox,'Confirm Add graph').click()
    await until(()=>lost,'server accepted lost receipt')
    await card(peer.p).waitFor();await card(second.p).waitFor()
    const incoming=peer.frames.map(JSON.parse).find(f=>f.type==='GRAPH_CREATED'&&f.payload.graph.id===target.id)
    check('real graph reaches peer and second tab with exact preview despite lost HTTP receipt',assert.deepEqual(incoming.payload.graph,target)===undefined)
    await btn(publicBox,'Retry same confirmation').click()
    await publicBox.getByText(/Existing receipt; no duplicate/).waitFor()
    check('same confirmation recovers accepted receipt with exactly one graph broadcast and one card per tab',peer.frames.map(JSON.parse).filter(f=>f.type==='GRAPH_CREATED'&&f.payload?.graph?.id===target.id).length===1&&await card(p).count()===1&&await card(peer.p).count()===1)
    await btn(publicBox,'Done').click()
    await btn(share,'Add answer').click();await publicBox.waitFor()
    const ar=await until(()=>host.responses.findLast(r=>r.projection==='answer'&&r.items),'exact answer preview'),a=JSON.parse(ar.items[0].payload)
    check('answer separately previewed as ordinary equation; no public equation until confirm',ar.items[0].kind==='equation'&&await eq(peer.p).count()===0)
    await btn(publicBox,'Confirm Add answer').click();await publicBox.getByText(/Acknowledged live by the room/).waitFor();await eq(peer.p).waitFor();await eq(second.p).waitFor()
    check('ordinary equation uses exact accepted latex and same ID on both peers',peer.frames.map(JSON.parse).some(f=>f.type==='EQUATION_CREATED'&&f.payload.equation.id===a.id&&f.payload.equation.latex===a.latex)&&await eq(p).count()===1)
    await btn(publicBox,'Done').click()
    const cb=share.getByRole('checkbox').first();await cb.check();await btn(share,'Add selected steps').click();await publicBox.waitFor()
    const sr=await until(()=>host.responses.findLast(r=>r.projection==='steps'&&r.items),'one chosen complete step'),s=JSON.parse(sr.items[0].payload)
    check('explicit selected one complete step only and no hidden metadata',sr.items.length===1&&s.y>=a.y+100&&s.text===s.originalText&&s.text.startsWith('Step 1')&&!s.customData&&!(await publicBox.textContent()).includes('Step 2'))
    await p.locator('.workspace-inspector:has(.assist-workspace)').screenshot({path:join(evidence,'s8-exact-step-preview.png')})
    await btn(publicBox,'Confirm Add selected steps').click();await publicBox.getByText(/Acknowledged live by the room/).waitFor()
    await until(()=>peer.frames.map(JSON.parse).find(f=>f.type==='BOARD_UPDATE'&&f.payload.elements?.some(e=>e.id===s.id&&e.text===s.text)),'native public text actual peer')
    await until(async()=>{const row=await lesson();return row?.graphs?.some(g=>g.id===target.id)&&row?.equations?.some(e=>e.id===a.id)&&row?.elements?.some(e=>e.id===s.id&&e.text===s.text)},'ordinary autosave of exact accepted graph, equation and step',70000)
    await publicBox.getByText(/Matching public content confirmed in the saved lesson/).waitFor({timeout:15000})
    check('actual normal autosave is durable with separately verified public receipt',true)
    await btn(publicBox,'Done').click()
    const privateIds=host.responses.flatMap(r=>[r.job_id,r.ticket_id,r.public_digest,r.request_id]).filter(Boolean)
    const ordinaryWire=JSON.stringify([...host.frames,...peer.frames,...second.frames])
    const local=await p.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}))
    const saved=await lesson()
    for(const token of privateIds)assert(!ordinaryWire.includes(token)&&!JSON.stringify(saved).includes(token)&&!local.includes(token),'private id leaked')
    check('ordinary socket/lesson/web storage no private request/job/ticket/digest',true)
    await btn(p,'Close inspector').click()
    const laterPeerShape=await drawPeer();assert.notEqual(laterPeerShape.id,firstPeerShape.id)
    // The actual Excalidraw native Undo must delete only this accepted text,
    // not public graph/equation or a remote student's independent drawing.
    const empty=await p.evaluate(()=>{for(let y=600;y<850;y+=31)for(let x=40;x<1280;x+=37)if(document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive'))return {x,y};return null})
    assert(empty,'unoccluded actual native canvas point');await p.mouse.click(empty.x,empty.y)
    const beforeUndo=peer.frames.length
    await p.keyboard.press(process.platform==='darwin'?'Meta+z':'Control+z')
    await until(()=>peer.frames.slice(beforeUndo).map(JSON.parse).find(f=>f.type==='BOARD_UPDATE'&&f.payload.elements?.some(e=>e.id===s.id&&e.isDeleted)&&[firstPeerShape,laterPeerShape].every(shape=>f.payload.elements.some(e=>e.id===shape.id&&!e.isDeleted&&e.x===shape.x&&e.y===shape.y))),'ordinary native Undo of exact approved step',8000)
    await p.keyboard.press(process.platform==='darwin'?'Meta+Shift+z':'Control+Shift+z')
    await until(()=>peer.frames.slice(beforeUndo).map(JSON.parse).find(f=>f.type==='BOARD_UPDATE'&&f.payload.elements?.some(e=>e.id===s.id&&!e.isDeleted&&e.text===s.text)&&[firstPeerShape,laterPeerShape].every(shape=>f.payload.elements.some(e=>e.id===shape.id&&!e.isDeleted&&e.x===shape.x&&e.y===shape.y))),'ordinary native Redo of exact approved step',8000)
    check('native accepted Undo and Redo preserve both earlier and later writer edits plus graph/equation',await card(peer.p).count()===1&&await eq(peer.p).count()===1)
    await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click();const dlg=p.getByRole('dialog',{name:'Export board'}),download=p.waitForEvent('download')
    await dlg.getByRole('button',{name:/Export PDF/}).click();const f=await download,pdf=join(evidence,'s8-confirmed-public-board.pdf');await f.saveAs(pdf);await p.keyboard.press('Escape')
    const pdfText=execFileSync('pdftotext',[pdf,'-'],{encoding:'utf8',timeout:15000})
    assert(pdfText.includes('Disposable S8 math classroom'))
    assert(!privateIds.some(x=>pdfText.includes(x)))
    const raster=join(evidence,'s8-export');execFileSync('pdftoppm',['-f','1','-l','1','-png','-scale-to','1300',pdf,raster],{timeout:20000})
    check('actual private data absent from ordinary PDF and raster generated',true)
    // A normal graph undo/redo is available for the exact originating insert.
    await btn(p,'Board menu').click();await p.getByText('Undo graph: add graph',{exact:true}).click()
    await until(async()=>await card(peer.p).count()===0,'graph undo delivered')
    await btn(p,'Board menu').click();await p.getByText('Redo graph: add graph',{exact:true}).click()
    await card(peer.p).waitFor();check('ordinary graph history undo/redo uses accepted live object',await eq(peer.p).count()===1)
    await peer.p.reload();await card(peer.p).waitFor();await eq(peer.p).waitFor()
    check('reconnect retains accepted graph and answer with native lesson text',await card(peer.p).count()===1&&await eq(peer.p).count()===1&&(await lesson()).elements.some(e=>e.id===s.id))
    await p.mouse.click(1000,800)
    const secondPriv=await entered('x=987654321','solve'),share2=secondPriv.getByRole('region',{name:'Share checked content'})
    await btn(share2,'Add answer').click();const p2=share2.getByRole('region',{name:'Exact public preview'});await p2.waitFor().catch(async e=>{console.error('Second preview state:',await share2.textContent(),'typed server errors',host.responses.filter(r=>r.detail).map(r=>r.detail.code));throw e})
    let release,started;const held=new Promise(r=>{release=r}),start=new Promise(r=>{started=r})
    await p.route('**/assistance/v1/place',async route=>{const response=await route.fetch();started();await held;await route.fulfill({response})},{times:1})
    await btn(p2,'Confirm Add answer').click();await start
    await eq(second.p).nth(1).waitFor()
    await btn(second.p,'Board menu').click();await second.p.getByText('Clear board…',{exact:true}).click();const clear=second.p.getByRole('dialog',{name:'Clear the board?'})
    await clear.getByRole('checkbox',{name:/I understand/}).check();await btn(clear,'Clear board').click()
    await until(async()=>await eq(p).count()===0&&await card(peer.p).count()===0,'actual accepted content cleared before HTTP response')
    release();await sleep(300)
    check('late successful receipt after real Clear cannot reopen workspace or resurrect content',await panel(p).count()===0&&await eq(p).count()===0&&await card(peer.p).count()===0)
  }
  check('no browser runtime exceptions',errors.length===0,{count:errors.length})
  await Promise.all(host.pending)
  await writeFile(join(evidence,'result.json'),JSON.stringify({engine,enabled,checks,errors},null,2)+'\n')
  console.log(`S8 ${checks.length}/${checks.length} actual browser checks passed`)
}catch(error){console.error(error);process.exitCode=1}finally{clearTimeout(deadline);await browser?.close();await stack.stop()}
