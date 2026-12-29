/** S6 real opt-in teacher-private workspace. Synthetic loopback classroom,
 * actual native UI/solver/graph/transport. No provider or placement. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir,readFile,writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readPpm } from './lib/pdfRaster.mjs'
import { Stack,apiRequest,FRONTEND_DIR,sleep } from './lib/stack.mjs'
const {chromium,webkit}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const engine=process.env.INKPLOT_S6_ENGINE??'chromium'
const enabled=process.env.INKPLOT_S6_DISABLED!=='1'
const plotDisabled=process.env.INKPLOT_S6_PLOT_DISABLED==='1'
process.env.VITE_INKPLOT_ASSISTANCE_UI=enabled?'1':'0'
const stack=new Stack(),checks=[],errors=[]
let browser
const deadline=setTimeout(async()=>{console.error('S6 fixture deadline');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},240000).unref()
const check=(name,condition,details={})=>{console.log(condition?'PASS':'FAIL',name,JSON.stringify(details));assert(condition,name);checks.push(name)}
const until=async(fn,label,ms=12000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const panel=p=>p.getByRole('dialog',{name:'Private math assistance'})
const canary='x^2-5*x+6=0'
const ordinary='y=x+7'
const mode=process.env.INKPLOT_S6_FRONTEND??'dev'
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),LOG_LEVEL:'INFO',ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:plotDisabled?'0':'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_PRACTICE:'0'})
  await stack.start({frontendMode:mode})
  browser=engine==='webkit'?await webkit.launch({headless:true}):await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_S6_EVIDENCE??join(stack.runDir,'s6');await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'Synthetic-S6-only!2026'})
  const owner=await user('Synthetic workspace host','s6host@example.com'),guest=await user('Synthetic workspace viewer','s6viewer@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable private math classroom',subject:'Mathematics'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:invite.token})
  await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+guest.user.id+'/permissions',{token:owner.access_token,body:{can_write:true,can_highlight:true}})
  const hostContext=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true})
  const peerContext=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'})
  async function open(context,actor,theme='dark'){
    const p=await context.newPage(),frames=[],sent=[],requests=[],privateResponses=[]
    p.setDefaultTimeout(12000)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>{
      ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)})
      ws.on('framesent',({payload})=>{if(typeof payload==='string')sent.push(payload)})
    })
    p.on('request',r=>{const url=new URL(r.url());requests.push({url:url.pathname,method:r.method(),body:r.postData()})})
    p.on('response',r=>{if(r.url().includes('/assistance/v1/')&&r.request().method()==='POST')void r.json().then(body=>privateResponses.push(body)).catch(()=>{})})
    await p.addInitScript(({token,theme})=>{localStorage.setItem('math-classroom-auth-token-v1',token);if(!localStorage.getItem('math-classroom-theme'))localStorage.setItem('math-classroom-theme',theme)}, {token:actor.access_token,theme})
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'joined actual classroom')
    return {p,frames,sent,requests,privateResponses}
  }
  const host=await open(hostContext,owner),viewer=await open(peerContext,guest)
  const p=host.p
  if(enabled&&plotDisabled){
    await btn(p,'AI tools').click();const calc=panel(p);await calc.waitFor();await btn(calc,'Solve & check tools').click()
    const ops=await calc.getByLabel('Operation',{exact:true}).locator('option').allTextContents()
    assert(!ops.includes('Create graph')&&!ops.includes('Solve & graph'))
    await calc.getByLabel('Private formula').fill('x^2');await calc.getByLabel('Operation',{exact:true}).selectOption('differentiate');await calc.getByLabel('Real domain').selectOption('reals');await btn(calc,'Review interpretation').click();await calc.getByRole('region',{name:'Proposed interpretation'}).waitFor();await btn(calc,'Differentiate').click();await calc.getByRole('region',{name:'Final answer'}).waitFor()
    check('actual plot-disabled deployment keeps checked differentiation, no optional or retry graph action or preview request',await btn(calc,'Preview original and derivative').count()===0&&await btn(calc,'Retry graph preview').count()===0&&host.requests.every(r=>!r.url.endsWith('/preview'))&&errors.length===0)
  }else if(!enabled){
    await sleep(1200)
    check('ordinary flags-off build makes zero assistance requests and exposes no action',await btn(p,'AI tools').count()===0&&host.requests.every(r=>!r.url.includes('/assistance/v1/'))&&viewer.requests.every(r=>!r.url.includes('/assistance/v1/')))
  }else{
    await btn(p,'AI tools').waitFor()
    check('one host-only math action, even admitted writer gets neither action nor capability probe',
      await btn(p,'AI tools').count()===1&&await btn(viewer.p,'AI tools').count()===0&&viewer.requests.every(r=>!r.url.includes('/assistance/v1/')))
    // Ordinary shared equation proves the real classroom remains live.
    await btn(p,'Insert equation').click()
    const editor=p.locator('dialog.equation-editor-dialog[open]')
    await editor.locator('#equation-raw-latex').fill(ordinary);await btn(editor,'Add to Board').click()
    await viewer.p.locator('.equation-card').first().waitFor()
    await p.locator('.equation-card').first().waitFor()
    const lesson=async()=>{
      const r=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}})
      return r.status===404?null:r.json()
    }
    const before=await until(async()=>{const l=await lesson();return l&&JSON.stringify(l).includes(ordinary)&&l},'ordinary equation durable',15000)
    await sleep(5500)
    const exportPdf=async(name)=>{
      await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click()
      const dlg=p.getByRole('dialog',{name:'Export board'}),download=p.waitForEvent('download')
      await dlg.getByRole('button',{name:/Export PDF/}).click()
      const file=await download,filename=join(evidence,name+'.pdf');await file.saveAs(filename)
      await p.keyboard.press('Escape')
      await dlg.waitFor({state:'hidden'})
      return filename
    }
    const baselinePdf=await exportPdf('ordinary-board-before-private')
    const second=await open(hostContext,owner,'dark')
    await btn(second.p,'AI tools').waitFor()
    // Select the shared equation only when requested; typed private input is
    // a distinct path with no board source capture.
    await p.mouse.click(1040,760)
    await btn(p,'AI tools').click();await panel(p).waitFor()
    await until(()=>p.evaluate(()=>document.activeElement?.textContent==='Solve & graph tools'),'initial AI navigation focus')
    await btn(panel(p),'Solve & graph tools').click()
    await until(()=>p.evaluate(()=>document.activeElement?.getAttribute('spellcheck')==='false'),'explicit math navigation focuses formula')
    const priv=panel(p)
    await priv.getByLabel('Private formula').fill(canary)
    await priv.getByLabel('Operation',{exact:true}).selectOption('solve_and_graph')
    await priv.getByLabel('Real domain').selectOption('reals')
    await btn(priv,'Review interpretation').click()
    await priv.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    check('real interpretation displays exact confirmed formula and explicit real domain, no unconfirmed answer',
      (await priv.textContent()).includes(canary)&&await priv.getByRole('region',{name:'Final answer'}).count()===0)
    await btn(priv,'Solve & graph').click()
    await priv.getByRole('region',{name:'Final answer'}).waitFor()
    await priv.getByRole('region',{name:'Private graph preview'}).waitFor({timeout:15000})
    const preview=priv.getByRole('region',{name:'Private graph preview'})
    check('actual provider-off checked quadratic answer 2,3, verified steps and native plot',
      (await priv.getByRole('region',{name:'Final answer'}).textContent()).includes('2, 3')&&await preview.locator('.graph-canvas-svg').count()===1)
    await priv.locator('details summary').click()
    check('checked steps expand and distinctly identify checked reading, not original-problem certification',await priv.locator('details[open] li').count()>0&&(await priv.textContent()).includes('does not certify'))
    await priv.locator('details summary').click()
    const circle=preview.locator('svg[aria-label="Private mathematical point markers"] circle').first()
    const old=await circle.getAttribute('cx')
    const box=await preview.locator('.graph-canvas-svg').boundingBox()
    assert(box);await preview.locator('.graph-canvas-svg').scrollIntoViewIfNeeded()
    const viewBox=await preview.locator('.graph-canvas-svg').boundingBox()
    await p.mouse.move(viewBox.x+viewBox.width*.35,viewBox.y+viewBox.height*.45);await p.mouse.wheel(0,-240)
    await until(async()=>await circle.getAttribute('cx')!==old,'real private pan/zoom marker projection')
    await btn(preview,'Reset preview view').click()
    await until(async()=>await circle.getAttribute('cx')===old,'reset preview local view')
    check('native 2D view navigation updates marker projection and reset is local',true)
    await preview.scrollIntoViewIfNeeded()
    await p.locator('.workspace-inspector:has(.assist-workspace)').screenshot({path:join(evidence,'workspace-1440-dark.png')})
    await btn(second.p,'AI tools').click();await panel(second.p).waitFor()
    check('same-account second actual tab starts with empty independent draft',await panel(second.p).getByLabel('Private formula').inputValue()===''&&!(await panel(second.p).textContent()).includes(canary))
    const local=await p.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}))
    const after=await lesson()
    const privateRequests=host.requests.filter(r=>r.url.includes('/assistance/v1/')&&r.method==='POST').map(r=>JSON.parse(r.body))
    const tokens=[canary,...privateRequests.flatMap(r=>[r.request_id,r.tab_scope])].filter(Boolean)
    const privateBody=JSON.stringify(privateRequests)
    const normal=JSON.stringify(host.requests.filter(r=>!r.url.includes('/assistance/v1/')).map(r=>r.body))
    const log=stack.children.findLast(e=>e.name==='backend').child.tail()
    for(const token of tokens){
      assert(!local.includes(token)&&!JSON.stringify(after).includes(token)&&!normal.includes(token)&&!log.includes(token)&&
        !JSON.stringify([...host.sent,...host.frames,...viewer.frames,...second.frames]).includes(token),'private source or scope escaped')
    }
    check('actual teacher+peer+same-account network, lesson, request logs and browser storage contain zero private canaries',
      privateBody.includes(canary)&&JSON.stringify(after)===JSON.stringify(before)&&privateRequests.every(r=>r.kind==='status'||r.source?.kind==='typed'))
    // Real PDF export from the ordinary board excludes the private math.
    const filename=await exportPdf('ordinary-board-private-open')
    const pdf=execFileSync('pdftotext',[filename,'-'],{encoding:'utf8',timeout:15000})
    const bytes=await readFile(filename)
    const raster=path=>{
      const prefix=path.slice(0,-4);execFileSync('pdftoppm',['-scale-to','900','-singlefile',path,prefix],{timeout:15000})
      const r=readPpm(prefix+'.ppm'),start=Math.floor(r.height*.14)*r.width*3,end=Math.floor(r.height*.94)*r.width*3
      return {width:r.width,height:r.height,hash:createHash('sha256').update(r.pixels.subarray(start,end)).digest('hex')}
    }
    const beforeRaster=raster(baselinePdf),afterRaster=raster(filename)
    check('actual exported PDF board region is pixel-identical before and during private result display',JSON.stringify(beforeRaster)===JSON.stringify(afterRaster),{before:beforeRaster,after:afterRaster})
    check('actual ordinary PDF contains classroom metadata, excludes private source/answer UI and job tokens',pdf.includes('Disposable private math classroom')&&!pdf.includes(canary)&&!pdf.includes('Private workspace')&&tokens.every(t=>!bytes.includes(Buffer.from(t))))
    if(await panel(p).count())await btn(p,'Close inspector').click()
    await until(()=>btn(p,'AI tools').count(),'entry remains after close')
    await btn(second.p,'Close inspector').click()
    // Each calculus action uses a real checked answer first, optionally asks
    // for its graph, and never shares or reinterprets without review.
    const beginCalc=async(formula,operation,tiny=false)=>{
      await btn(p,'AI tools').click();const calc=panel(p);await calc.waitFor();await btn(calc,'Solve & graph tools').click()
      const from=host.privateResponses.length
      await calc.getByLabel('Private formula').fill(formula);await calc.getByLabel('Operation',{exact:true}).selectOption(operation);await calc.getByLabel('Real domain').selectOption(tiny?'interval':'reals')
      if(tiny){await calc.getByLabel('Lower bound',{exact:true}).fill('0');await calc.getByLabel('Upper bound',{exact:true}).fill('0.00000001')}
      await btn(calc,'Review interpretation').click();await calc.getByRole('region',{name:'Proposed interpretation'}).waitFor()
      await btn(calc,operation==='differentiate'?'Differentiate':'Find critical points').click();await calc.getByRole('region',{name:'Final answer'}).waitFor()
      const verified=await until(()=>host.privateResponses.slice(from).findLast(v=>v.outcome?.status==='exact_checked'),'exact checked calculus parent')
      assert.equal(await calc.getByRole('region',{name:'Private graph preview'}).count(),0);assert.equal(await calc.getByLabel('Graph representation').count(),0)
      return {calc,verified,formula,action:operation==='differentiate'?'Preview original and derivative':'Preview function and critical points'}
    }
    const optionalCalcPlot=async({calc,verified,formula,action},failure=false)=>{
      const from=host.requests.length
      await btn(calc,action).click()
      if(failure)await calc.getByText('No suitable graph',{exact:true}).waitFor({timeout:15000})
      else await calc.getByRole('region',{name:'Private graph preview'}).waitFor({timeout:15000})
      const requests=host.requests.slice(from).filter(r=>r.method==='POST'&&r.url.includes('/assistance/v1/')).map(r=>JSON.parse(r.body)),pr=requests.find(r=>r.kind==='preview')
      assert.equal(requests.filter(r=>r.kind==='preview').length,1);assert(requests.every(r=>r.kind==='status'||r.kind==='preview'));assert.equal(pr.source.text,formula);assert.equal(pr.operation,verified.operation);assert.equal(pr.choice,'residual');assert.deepEqual(pr.target,{request_id:verified.request_id,job_id:verified.job_id,input_revision:verified.input_revision});assert.equal(pr.input_revision,verified.input_revision);assert.equal(pr.source.source_version,verified.source_version);assert.deepEqual(pr.confirmed_reading,verified.outcome.reading);assert.equal(await calc.getByRole('region',{name:'Final answer'}).count(),1)
    }
    const derivative=await beginCalc('x^2','differentiate')
    check('checked differentiation is useful without an automatic plot or equation graph setting',true)
    await optionalCalcPlot(derivative)
    check('optional derivative plot uses exact previous checked parent, reading, source and revision, no reinterpretation',await derivative.calc.getByRole('region',{name:'Private graph preview'}).getByText(/Derivative f/).count()>0)
    await btn(derivative.calc,'Edit / back').click()
    check('editing the typed calculus input retires both checked answer and graph',await derivative.calc.getByRole('region',{name:'Final answer'}).count()===0&&await derivative.calc.getByRole('region',{name:'Private graph preview'}).count()===0)
    await btn(p,'Close inspector').click()
    for(const [formula,expected] of [['2*x+1','No stationary points'],['4','Every allowed real value is stationary'],['x^3','stationary inflection']]){
      const critical=await beginCalc(formula,'critical_points');assert((await critical.calc.getByRole('region',{name:'Final answer'}).textContent()).includes(expected));await optionalCalcPlot(critical)
      check('actual critical workflow '+formula+' keeps its exact checked answer and classified private plot',await critical.calc.getByRole('region',{name:'Private graph preview'}).count()===1&&!(await critical.calc.getByRole('region',{name:'Final answer'}).textContent()).includes('No real solutions'))
      await btn(p,'Close inspector').click()
    }
    const limited=await beginCalc('x^2','differentiate',true);await optionalCalcPlot(limited,true)
    const checkedText=await limited.calc.getByRole('region',{name:'Final answer'}).textContent();await btn(limited.calc,'Retry graph preview').click();await limited.calc.getByText('No suitable graph',{exact:true}).waitFor()
    check('actual unrepresentably narrow checked-domain graph failure supports retry without discarding the checked answer',await limited.calc.getByRole('region',{name:'Final answer'}).textContent()===checkedText&&await limited.calc.getByRole('region',{name:'Private graph preview'}).count()===0)
    await btn(p,'Close inspector').click()
    const cancelCalc=await beginCalc('x^2','differentiate');let releaseCalc,startCalc
    const holdCalc=new Promise(r=>releaseCalc=r),startedCalc=new Promise(r=>startCalc=r)
    await p.route('**/assistance/v1/preview',async route=>{const response=await route.fetch();startCalc();await holdCalc;await route.fulfill({response})},{times:1})
    await btn(cancelCalc.calc,cancelCalc.action).click();await startedCalc;await btn(cancelCalc.calc,'Cancel').click();releaseCalc();await sleep(300)
    check('late real calculus preview after cancel cannot restore a private graph or checked result',await cancelCalc.calc.getByRole('region',{name:'Private graph preview'}).count()===0&&await cancelCalc.calc.getByRole('region',{name:'Final answer'}).count()===0)
    await btn(p,'Close inspector').click()
    if(process.env.INKPLOT_S6_SMOKE==='1'){
      check('no runtime page errors',errors.length===0,errors)
      console.log('S6 smoke '+checks.length+' checks');await writeFile(join(evidence,'smoke.json'),JSON.stringify({checks,errors},null,2))
    }else{
      // Actual source selection, late response, mobile and 3D checks below.
      await p.locator('.equation-card').first().click()
      await btn(p,'AI tools').click();await panel(p).waitFor()
      const eqPanel=panel(p)
      check('actual selected equation translated to editable reviewed typed source, original preserved',
        (await eqPanel.getByLabel('Private formula').inputValue())===ordinary&&(await eqPanel.textContent()).includes('local content revision'))
      await until(()=>eqPanel.getByText(/Source digest/).count(),'selected equation SHA-256')
      const attachedPlot=async(formula)=>{
        await btn(eqPanel,'Review selected sources').click();await btn(p,'Use included source').click()
        await eqPanel.getByLabel('Private formula').fill(formula);await eqPanel.getByLabel('Operation',{exact:true}).selectOption('differentiate');await eqPanel.getByLabel('Real domain').selectOption('reals')
        await btn(eqPanel,'Review interpretation').click();await eqPanel.getByRole('region',{name:'Proposed interpretation'}).waitFor();await btn(eqPanel,'Differentiate').click();await eqPanel.getByRole('region',{name:'Final answer'}).waitFor();await btn(eqPanel,'Preview original and derivative').click();await eqPanel.getByRole('region',{name:'Private graph preview'}).waitFor()
      }
      await attachedPlot('x+7')
      // Independently edit that equation in the other actual owner tab.
      await second.p.locator('.equation-card').first().click()
      await btn(second.p.locator('.equation-card').first(),'Edit equation').click()
      const edit=second.p.locator('dialog.equation-editor-dialog[open]')
      await edit.locator('#equation-raw-latex').fill('y=x+8')
      await btn(edit,'Save Equation').click()
      await eqPanel.getByText('Source changed',{exact:true}).waitFor()
      check('selected equation change from another admitted owner tab immediately retires calculus graph, answer and copied input',await eqPanel.getByRole('region',{name:'Final answer'}).count()===0&&await eqPanel.getByRole('region',{name:'Private graph preview'}).count()===0&&await eqPanel.getByLabel('Private formula').count()===0)
      await btn(p,'Close inspector').click();await p.locator('.equation-card').first().click();await btn(p,'AI tools').click();await eqPanel.waitFor();await until(()=>eqPanel.getByText(/Source digest/).count(),'reselected source digest')
      await attachedPlot('x+8');await second.p.locator('.equation-card').first().click();await btn(second.p.locator('.equation-card').first(),'Delete equation').click()
      await eqPanel.getByText('Source changed',{exact:true}).waitFor()
      check('deleting the actual attached source retires its checked calculus result and optional graph',await eqPanel.getByRole('region',{name:'Final answer'}).count()===0&&await eqPanel.getByRole('region',{name:'Private graph preview'}).count()===0)
      await btn(eqPanel,'Start with typed input').click()
      // Delay delivery of a real initial request receipt and cancel locally.
      let release,startedResolve
      const hold=new Promise(r=>release=r),started=new Promise(r=>startedResolve=r)
      const lateRoute=async route=>{const response=await route.fetch();startedResolve();await hold;await route.fulfill({response})}
      await p.route('**/assistance/v1/interpret',lateRoute,{times:1})
      await eqPanel.getByLabel('Private formula').fill('x=1234567');await eqPanel.getByLabel('Real domain').selectOption('reals')
      await btn(eqPanel,'Review interpretation').click();await started
      const delayed=JSON.parse(host.requests.findLast(r=>r.url.endsWith('/interpret')).body)
      await btn(eqPanel,'Cancel').click();release()
      await until(()=>host.requests.some(r=>r.url.endsWith('/cancel')&&r.body&&JSON.parse(r.body).request_id===delayed.request_id),'late initial receipt retired')
      check('cancel during real in-flight initial response never attaches stale reading',await eqPanel.getByRole('region',{name:'Proposed interpretation'}).count()===0)
      await eqPanel.getByLabel('Private formula').fill('x=7');await btn(eqPanel,'Review interpretation').click()
      await eqPanel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
      await btn(eqPanel,'Solve').click();await eqPanel.getByRole('region',{name:'Final answer'}).waitFor()
      check('new input after cancellation yields only its own checked answer',(await eqPanel.getByRole('region',{name:'Final answer'}).textContent()).includes('7')&&!(await eqPanel.textContent()).includes('1234567'))
      await btn(p,'Close inspector').click()
      // Viewport/theme acceptance uses actual normal browser controls. A
      // layout migration may close the inspector, so open from the toolbar.
      for(const [width,theme] of [[768,'light'],[390,'dark']]){
        await p.setViewportSize({width,height:width===390?844:960})
        await p.evaluate(t=>{localStorage.setItem('math-classroom-theme',t)},theme)
        await p.reload();await btn(p,'AI tools').waitFor()
        await btn(p,'AI tools').click();const small=panel(p);await small.waitFor()
        await small.getByLabel('Private formula').focus();await p.keyboard.type('x=4');await small.getByLabel('Real domain').selectOption('reals')
        const geometry=await small.evaluate(el=>({width:el.getBoundingClientRect().width,client:el.clientWidth,scroll:el.scrollWidth,viewport:innerWidth,theme:document.documentElement.dataset.theme,overflow:[...el.querySelectorAll('input,textarea,select,button')].some(n=>{const b=n.getBoundingClientRect();return b.width>el.clientWidth+2})}))
        check('actual responsive '+width+' '+theme+' private input and controls fit',geometry.width<=width&&geometry.scroll<=geometry.client+2&&!geometry.overflow&&geometry.theme===theme,geometry)
        await p.locator('.workspace-inspector:has(.assist-workspace)').screenshot({path:join(evidence,'workspace-'+width+'-'+theme+'.png')})
        await btn(small,'Review interpretation').click();await small.getByRole('region',{name:'Proposed interpretation'}).waitFor();await btn(small,'Solve').click();await small.getByRole('region',{name:'Final answer'}).waitFor()
        check('actual responsive '+width+' checked flow',(await small.getByRole('region',{name:'Final answer'}).textContent()).includes('4'))
        await btn(p,'Close inspector').click()
      }
      check('no runtime page errors',errors.length===0,errors)
      await writeFile(join(evidence,'result.json'),JSON.stringify({checks,errors,engine,mode},null,2))
      console.log('S6 WORKSPACE '+checks.length+'/'+checks.length+' real browser checks')
    }
  }
}finally{clearTimeout(deadline);await browser?.close();await stack.stop()}
