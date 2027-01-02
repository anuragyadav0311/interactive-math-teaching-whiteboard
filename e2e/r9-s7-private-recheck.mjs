/** S7 actual headless teacher/peer/second tab, independent private revisions.
 * Disposable stack only; no provider, service, placement or real school data. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const engine=process.env.INKPLOT_S7_ENGINE??'chromium',enabled=process.env.INKPLOT_S7_DISABLED!=='1'
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser
const deadline=setTimeout(async()=>{console.error('S7 fixture deadline');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},240000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label,ms=15000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true}), panel=p=>p.getByRole('dialog',{name:'Private math assistance'}), rev=p=>p.getByRole('status',{name:'Recheck outcome'}).first()
const original='x^2-5*x+6=0',edited='x^2-5*x+8=0',comment='S7_PRIVATE_COMMENT_6cc09e',ordinary='y=x+7',oldNumber='123456789',newNumber='987654321'
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),LOG_LEVEL:'INFO',ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:enabled?'1':'0',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:process.env.INKPLOT_S7_FRONTEND??'dev'})
  browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_S7_EVIDENCE??join(stack.runDir,'s7');await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'Passw0rd!23'})
  const owner=await user('Synthetic S7 host','s7host@example.com'),guest=await user('Synthetic S7 writer','s7writer@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable S7 math classroom',subject:'Mathematics'})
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
  await btn(p,'AI tools').waitFor();await btn(second.p,'AI tools').waitFor()
  check('one authorized host action; admitted writer has no private action or probe',await btn(p,'AI tools').count()===1&&await btn(peer.p,'AI tools').count()===0&&peer.requests.every(r=>!r.url.includes('/assistance/v1/')))
  await btn(p,'Insert equation').click();const editor=p.locator('dialog.equation-editor-dialog[open]');await editor.locator('#equation-raw-latex').fill(ordinary);await btn(editor,'Add to Board').click()
  await peer.p.locator('.equation-card').first().waitFor();await p.locator('.equation-card').first().waitFor()
  const lesson=async()=>{const r=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}});return r.status===404?null:r.json()}
  const before=await until(async()=>{const row=await lesson();return row&&JSON.stringify(row).includes(ordinary)&&row},'durable ordinary equation',20000)
  await p.mouse.click(1040,760);await btn(p,'AI tools').click();await panel(p).waitFor();const priv=panel(p)
  const enter=async(formula,operation='solve',domain='reals',variables='x')=>{
    await priv.getByLabel('Private formula').fill(formula);await priv.getByLabel('Variables').fill(variables);await priv.getByLabel('Operation',{exact:true}).selectOption(operation);await priv.getByLabel('Real domain').selectOption(domain)
    await btn(priv,'Review interpretation').click();await priv.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    await btn(priv,({solve_and_graph:'Solve & graph',differentiate:'Differentiate',simplify:'Simplify',evaluate:'Evaluate',critical_points:'Find critical points',solve:'Solve'})[operation]).click();await priv.getByRole('region',{name:'Final answer'}).waitFor()
  }
  await enter(original,'solve_and_graph')
  await priv.locator('[data-private-preview]').waitFor();const answer=priv.getByRole('region',{name:'Final answer'})
  check('real initial checked quadratic and native graph', (await answer.locator('.assist-final').textContent())==='2, 3')
  if(!enabled){
    check('S7 default-off hides all three recheck actions without removing S6 exact workspace',await btn(priv,'Check my reading').count()===0&&await btn(priv,'Check calculation').count()===0&&await btn(priv,'Check graph').count()===0)
  }else{
    const latest=(status,reason)=>host.responses.findLast(r=>r.outcome?.status===status&&(!reason||r.revision?.reason===reason))
    const oldGraph=await until(()=>latest('plot_only'),'canonical initial graph receipt')
    const publicShare=priv.getByRole('region',{name:'Share checked content'}),historyOnly=priv.locator('[aria-label="Previous private result, historical only"]')
    const preview=priv.locator('[data-private-preview]'),svg=preview.locator('.graph-canvas-svg'),circle=preview.locator('svg[aria-label="Private mathematical point markers"] circle').first()
    await svg.scrollIntoViewIfNeeded();const box=await svg.boundingBox(),old=await circle.getAttribute('cx');assert(box)
    await p.mouse.move(box.x+box.width*.35,box.y+box.height*.45);await p.mouse.wheel(0,-240);await until(async()=>await circle.getAttribute('cx')!==old,'local graph pan')
    const commentField=priv.getByLabel('Teacher comment (optional)'),guidance=priv.getByText(/never an instruction that can override/)
    await commentField.fill(comment)
    check('three independent actions and private note expressly cannot override verifier',await btn(priv,'Check my reading').isEnabled()&&await btn(priv,'Check calculation').isEnabled()&&await btn(priv,'Check graph').isEnabled()&&await guidance.count()===1&&await guidance.isVisible())
    const helpId=await guidance.getAttribute('id')
    check('the private note guidance is associated with the actual comment field',Boolean(helpId)&&(await commentField.getAttribute('aria-describedby'))===helpId)
    let releaseGraph,graphStartedResolve
    const graphBlocked=new Promise(r=>{releaseGraph=r}),graphStarted=new Promise(r=>{graphStartedResolve=r})
    await p.route('**/assistance/v1/recheck',async route=>{const response=await route.fetch();graphStartedResolve();await graphBlocked;await route.fulfill({response})},{times:1})
    await btn(priv,'Check graph').click();await graphStarted
    try{
      check('actual pending graph recheck exposes neither prior answer nor graph nor public controls',await publicShare.count()===0&&await answer.count()===0&&await preview.count()===0&&await historyOnly.count()===1)
    }finally{releaseGraph()}
    await until(async()=>await rev(priv).getAttribute('data-revision-outcome')==='unchanged','reconstructed graph check')
    await preview.locator('.graph-canvas-svg').waitFor()
    check('prior graph is labeled historical only, no public control inside history',await historyOnly.count()===1&&await historyOnly.getByRole('button').count()===0)
    const newGraph=await until(()=>latest('plot_only','graph'),'actual graph recheck receipt')
    check('actual graph rechecks independent native orientation bounds and canonical points despite local pan',JSON.stringify(newGraph.outcome.plot)===JSON.stringify(oldGraph.outcome.plot)&&newGraph.revision.method==='native_graph'&&newGraph.revision.teacher_comment===comment&&newGraph.revision.previous.job_id===oldGraph.job_id)
    await btn(priv,'Check calculation').click();await until(async()=>await rev(priv).getAttribute('data-revision-outcome')==='unchanged'&&(await rev(priv).textContent()).includes('discriminant'),'actual calculation recheck')
    await answer.waitFor();const recalc=await until(()=>latest('exact_checked','calculation'),'actual checked revision')
    check('teacher challenge leaves correct roots unchanged with separate independent method and zero provider usage',await answer.locator('.assist-final').textContent()==='2, 3'&&recalc.revision.method==='polynomial_roots'&&recalc.revision.provider_attempts===0&&recalc.revision.actual_paid_cost===0&&await preview.count()===0)
    await btn(priv,'Check my reading').click();await priv.getByLabel('Private formula').fill(edited)
    const diff=priv.getByRole('region',{name:'Reading correction comparison'})
    check('actual correction shows only changed original and edited tokens and immediately removes old checked output',await diff.locator('[aria-label="Original source"] mark').textContent()==='6'&&await diff.locator('[aria-label="Edited source"] mark').textContent()==='8'&&await answer.count()===0&&await preview.count()===0&&await publicShare.count()===0&&await historyOnly.count()===1)
    await diff.scrollIntoViewIfNeeded();await p.locator('.workspace-inspector:has(.assist-workspace)').screenshot({path:join(evidence,'s7-corrected-reading-dark.png')})
    await btn(priv,'Review corrected reading').click();await until(async()=>await rev(priv).getAttribute('data-revision-outcome')==='corrected','corrected interpretation')
    await btn(priv,'Solve & graph').click();await answer.waitFor();await preview.waitFor()
    check('confirmed corrected +8 reading recomputes to no real solutions; private lineage and history shown',await answer.locator('.assist-final').textContent()==='No real solutions'&&(await priv.locator('.assist-revision-history summary').first().textContent()).includes('3'))
    await btn(priv,'Check my reading').click();await priv.getByLabel('Real domain').selectOption('complex');await btn(priv,'Review corrected reading').click()
    await until(async()=>await rev(priv).getAttribute('data-revision-outcome')==='ambiguous','complex domain explicitly unconfirmed')
    check('explicit complex request cannot certify real-only previous answer', (await rev(priv).textContent()).includes('Complex numbers are outside')&&await answer.count()===0&&await preview.count()===0)
    await btn(second.p,'AI tools').click();await panel(second.p).waitFor()
    check('same-account actual second tab has separate empty workspace and no revision history',await panel(second.p).getByLabel('Private formula').inputValue()===''&&await panel(second.p).locator('.assist-revision-history').count()===0)
    await btn(second.p,'Close inspector').click()
    await btn(p,'Close inspector').click();await p.setViewportSize({width:390,height:844});await btn(p,'AI tools').click();await priv.waitFor()
    await priv.getByLabel('Private formula').fill('sin(x)');await priv.getByLabel('Operation',{exact:true}).selectOption('differentiate');await priv.getByLabel('Real domain').selectOption('reals');await priv.getByRole('combobox',{name:'Angle units',exact:true}).selectOption('radians');await btn(priv,'Review interpretation').click();await priv.getByRole('region',{name:'Proposed interpretation'}).waitFor();await btn(priv,'Differentiate').click();await answer.waitFor()
    await btn(priv,'Check calculation').click();await until(async()=>await rev(priv).getAttribute('data-revision-outcome')==='ambiguous','unsupported independent calculation')
    check('390-wide actual unsupported independent method is unconfirmed and no checked output remains',await answer.count()===0&&await publicShare.count()===0&&await historyOnly.count()===1&&(await rev(priv).textContent()).includes('No independent method'))
    await rev(priv).scrollIntoViewIfNeeded();await p.locator('.workspace-inspector:has(.assist-workspace)').screenshot({path:join(evidence,'s7-unconfirmed-390.png')})
    await btn(p,'Close inspector').click();await p.setViewportSize({width:1440,height:960});await btn(p,'AI tools').click();await priv.waitFor();await enter('x='+oldNumber)
    let release,startedResolve,held;const blocked=new Promise(r=>{release=r}),started=new Promise(r=>{startedResolve=r})
    await p.route('**/assistance/v1/recheck',async route=>{const response=await route.fetch();held={body:await response.json(),request:route.request().postDataJSON()};startedResolve();await blocked;await route.fulfill({response})},{times:1})
    await btn(priv,'Check calculation').click();await started
    check('actual pending independent recheck shows historical-only prior, hides all public options',await publicShare.count()===0&&await answer.count()===0&&await historyOnly.count()===1)
    // Let the actual isolated first job terminate while its original HTTP
    // response remains held. The new request can complete before that response.
    const lookup={schema_version:1,kind:'status',request_id:held.body.request_id,job_id:held.body.job_id,input_revision:held.body.input_revision,tab_scope:held.request.tab_scope}
    await until(async()=>{const r=await post('/rooms/'+room.room_code+'/assistance/v1/status',owner.access_token,lookup);return r.outcome.status!=='pending'},'held original computation terminated')
    await btn(priv,'Cancel').click();await enter('x='+newNumber)
    check('second actual request finishes first and only its distinct final answer appears',await answer.locator('.assist-final').textContent()===newNumber)
    release();await until(()=>host.requests.some(r=>r.url.endsWith('/cancel')&&r.body&&JSON.parse(r.body).request_id===held.body.request_id),'late receipt retired by exact identity')
    check('delayed original recheck never overwrites newer answer',await answer.locator('.assist-final').textContent()===newNumber&&!(await priv.textContent()).includes(oldNumber))
    await btn(p,'Close inspector').click();await btn(p,'AI tools').click();await priv.waitFor();await enter(original,'solve_and_graph');await preview.waitFor()
    let serverHeldResolve,cancelledRelease,serverHeld
    const serverHeldReady=new Promise(r=>{serverHeldResolve=r}),serverCancelled=new Promise(r=>{cancelledRelease=r})
    await p.route('**/assistance/v1/recheck',async route=>{const response=await route.fetch();serverHeld={body:await response.json(),request:route.request().postDataJSON()};serverHeldResolve();await serverCancelled;await route.fulfill({response})},{times:1})
    await btn(priv,'Check graph').click();await serverHeldReady
    try{
      assert.equal(serverHeld.body.outcome.status,'pending')
      const cancelled=await post('/rooms/'+room.room_code+'/assistance/v1/cancel',owner.access_token,{schema_version:1,kind:'cancel',request_id:serverHeld.body.request_id,job_id:serverHeld.body.job_id,input_revision:serverHeld.body.input_revision,tab_scope:serverHeld.request.tab_scope})
      assert.equal(cancelled.outcome.status,'cancelled')
    }finally{cancelledRelease()}
    await btn(priv,'Start new private review').waitFor({timeout:6000})
    check('actual server-retired graph receipt has explicit restart and no current/public controls',await publicShare.count()===0&&await answer.count()===0&&await historyOnly.count()===1)
    await btn(priv,'Start new private review').click();check('server interruption restart retains original formula without stale authority',await priv.getByLabel('Private formula').inputValue()===original&&await historyOnly.count()===0&&await publicShare.count()===0)
    const known=[
      ['sqrt(81)+7/9','evaluate','','perfect_rational_value','88/9'],
      ['(x+3)/(x-4)','differentiate','x','rational_derivative','-7/(x - 4)^2'],
      ['(x^2-1)/(x-1)','simplify','x','rational_identity','x + 1'],
      ['x^3-3*x','critical_points','x','polynomial_critical_points','Stationary points: -1, 1'],
    ]
    for(const [formula,operation,variables,method,expected] of known){
      await btn(p,'Close inspector').click();await btn(p,'AI tools').click();await priv.waitFor()
      await enter(formula,operation,'reals',variables);await btn(priv,'Check calculation').click()
      await until(async()=>await rev(priv).getAttribute('data-revision-outcome')==='unchanged','independent '+method)
      const receipt=await until(()=>host.responses.findLast(r=>r.revision?.method===method&&r.outcome?.status==='exact_checked'),'exact independent '+method+' receipt')
      check('actual independent '+method+' confirms exact answer, no auto share, prior historical', (await answer.locator('.assist-final').first().textContent()).includes(expected)&&receipt.revision.provider_attempts===0&&await historyOnly.count()===1)
    }
    await btn(p,'Close inspector').click();await btn(p,'AI tools').click();await priv.waitFor();await enter('ln(x)','differentiate');await btn(priv,'Check calculation').click()
    await until(async()=>await rev(priv).getAttribute('data-revision-outcome')==='ambiguous','ln independent explicitly unsupported')
    check('actual ln remains honestly unconfirmed and no public controls; fresh review preserves original input',await answer.count()===0&&await publicShare.count()===0&&await historyOnly.count()===1&&await btn(priv,'Start new private review').isEnabled())
    await btn(priv,'Start new private review').click();check('restart retains original formula only, no stale authorization',await priv.getByLabel('Private formula').inputValue()==='ln(x)'&&await historyOnly.count()===0&&await publicShare.count()===0)
    // Ordinary export still reads only the native shared scene.
    await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click();const dlg=p.getByRole('dialog',{name:'Export board'}),download=p.waitForEvent('download');await dlg.getByRole('button',{name:/Export PDF/}).click();const f=await download,filename=join(evidence,'ordinary-board-during-s7.pdf');await f.saveAs(filename);await p.keyboard.press('Escape')
    const pdf=execFileSync('pdftotext',[filename,'-'],{encoding:'utf8',timeout:15000})
    const local=await p.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}));const after=await lesson(),normal=JSON.stringify(host.requests.filter(r=>!r.url.includes('/assistance/v1/')).map(r=>r.body)),log=stack.children.findLast(e=>e.name==='backend').child.tail()
    const reqs=host.requests.filter(r=>r.url.includes('/assistance/v1/')&&r.method==='POST'&&r.body).map(r=>JSON.parse(r.body))
    const canaries=[original,edited,comment,oldNumber,newNumber,...reqs.flatMap(r=>[r.request_id,r.tab_scope])].filter(Boolean)
    const ordinaryTraffic=JSON.stringify([...host.frames,...peer.frames,...second.frames])
    for(const token of canaries)assert(!local.includes(token)&&!JSON.stringify(after).includes(token)&&!normal.includes(token)&&!log.includes(token)&&!ordinaryTraffic.includes(token)&&!pdf.includes(token),'private revision canary escaped')
    check('actual ordinary board/peer/second tab/lesson/PDF/storage/logs unaffected; no placement or provider path',JSON.stringify(before)===JSON.stringify(after)&&pdf.includes('Disposable S7 math classroom')&&reqs.every(r=>r.kind!=='place')&&reqs.some(r=>r.teacher_comment===comment))
  }
  check('no browser runtime exceptions',errors.length===0,{count:errors.length})
  await Promise.all(host.pending)
  await writeFile(join(evidence,'result.json'),JSON.stringify({engine,enabled,checks,errors},null,2)+'\n')
  console.log(`S7 ${checks.length}/${checks.length} actual browser checks passed`)
}catch(error){console.error(error);process.exitCode=1}finally{clearTimeout(deadline);await browser?.close();await stack.stop()}
