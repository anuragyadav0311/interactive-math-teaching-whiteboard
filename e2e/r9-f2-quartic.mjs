/** Real isolated typed quartic, exact/approx proof, explicit graph and answer
 * publication, private and public actual export. No provider or class data. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir,stat } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { Stack,apiRequest,FRONTEND_DIR,sleep } from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser
const deadline=setTimeout(async()=>{console.error('F2 browser deadline');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},220000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label,ms=20000)=>{const end=performance.now()+ms;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const formula='x^4−2x^3+6x−x^2=12'
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_TIDY:'0',ASSISTANCE_PRACTICE:'0',ASSISTANCE_QUESTION_BANK:'0'})
  await stack.start({frontendMode:'fastapi'})
  const evidence=process.env.INKPLOT_F2_EVIDENCE||join(stack.runDir,'f2');await mkdir(evidence,{recursive:true})
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const user=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticOnly-F2!2026'})
  const owner=await user('Synthetic F2 teacher','f2-teacher@example.com'),guest=await user('Synthetic F2 participant','f2-peer@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable F2 quartic classroom',subject:'Mathematics'})
  const invitation=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:invitation.token})
  await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  const open=async(actor)=>{
    const context=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true})
    const p=await context.newPage(),frames=[],responses=[],requests=[]
    p.setDefaultTimeout(16000)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
    p.on('request',r=>{if(r.url().includes('/assistance/v1/'))requests.push({path:new URL(r.url()).pathname,body:r.postData()})})
    p.on('response',r=>{if(r.url().includes('/assistance/v1/')&&r.request().method()==='POST')void r.json().then(v=>responses.push(v)).catch(()=>{})})
    await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),actor.access_token)
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>f.payload?.joinReady),'joined classroom')
    return {p,frames,responses,requests}
  }
  const host=await open(owner),peer=await open(guest),p=host.p
  const panel=p.getByRole('dialog',{name:'Private math assistance'}),answer=panel.getByRole('region',{name:'Final answer'}),share=panel.getByRole('region',{name:'Share checked content'}),review=share.getByRole('region',{name:'Exact public preview'}),progress=share.getByRole('status',{name:'Guided solution progress'})
  const graphs=peer.p.locator('article[data-graph-view]')
  const ordinary=()=>peer.frames.flatMap(f=>f.payload?.elements??[]).filter(e=>!e.isDeleted&&e.type==='text')
  const openTools=async()=>{await btn(p,'AI tools').click();await panel.waitFor()}
  const reviewFormula=async(text,operation,action)=>{
    await panel.getByLabel('Private formula').fill(text)
    await panel.getByLabel('Variables',{exact:true}).fill('x')
    await panel.getByLabel('Operation',{exact:true}).selectOption(operation)
    await panel.getByLabel('Real domain').selectOption('reals')
    await btn(panel,'Review interpretation').click()
    await panel.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    check('explicit interpretation precedes checked answer',await answer.count()===0)
    await btn(panel,action).click()
  }
  const latest=(status,reason)=>host.responses.findLast(r=>r.outcome?.status===status&&(!reason||r.revision?.reason===reason))
  check('actual teacher private tool only',await btn(peer.p,'AI tools').count()===0&&peer.requests.length===0)
  await openTools();await reviewFormula(formula,'solve','Solve');try{await answer.waitFor()}catch(error){console.log('F2_INITIAL_OUTCOME',JSON.stringify(host.responses.map(r=>({status:r.outcome?.status,reason:r.outcome?.reason,operation:r.operation,revision:r.revision,problem:r.detail?.code,reading:r.outcome?.reading}))));console.log('F2_PANEL',await panel.innerText());await panel.screenshot({path:join(evidence,'initial-check-failed.png')});throw error}
  const expected='≈ -1.90657852717, ≈ 2.29119331539'
  const visibleFinal=await answer.locator('.assist-final').textContent(),certificates=await answer.locator('p').filter({hasText:/^Exact: Unique root/}).allTextContents()
  await panel.screenshot({path:join(evidence,'actual-private-quartic-answer-first.png')})
  check('actual owner formula Solve shows exactly two labeled approximate real roots with exact isolation',visibleFinal===expected&&certificates.length===2&&certificates[0].includes('-1.90657852717231 < x < -1.90657852717230')&&certificates[1].includes('2.29119331538843 < x < 2.29119331538844'),{visibleFinal,certificates})
  const solved=await until(()=>latest('exact_checked'),'actual exact receipt')
  check('actual first answer no nonreal solutions or fabricated radical; distinct real roots multiplicity1',solved.outcome.claims[0].roots.length===2&&solved.outcome.claims[0].roots.every(r=>r.multiplicity===1&&r.value.startsWith('RootOf('))&&await graphs.count()===0&&ordinary().length===0&&peer.requests.length===0)
  await answer.getByText(/Checked steps/).click()
  check('actual checked proof states complete real-root count by square-free Sturm and two engines',await answer.getByText(/Square-free factorization and Sturm/).isVisible()&&solved.outcome.receipts.some(r=>r.engine_version.includes('square-free-Sturm'))&&solved.outcome.receipts.some(r=>r.engine_version.includes('exact-real-algebraic-roots')))
  await panel.screenshot({path:join(evidence,'actual-private-quartic-answer.png')})
  await btn(panel,'Check calculation').click()
  const recalc=await until(()=>latest('exact_checked','calculation'),'independent calculation receipt')
  await answer.waitFor()
  check('independent recheck shows unchanged coefficient/root evidence with no provider',recalc.revision.disposition==='unchanged'&&recalc.revision.method==='polynomial_roots'&&recalc.revision.provider_attempts===0&&recalc.revision.actual_paid_cost===0&&await answer.locator('.assist-final').textContent()===expected)
  const privateDownload=p.waitForEvent('download');await btn(panel,'Save private worksheet PDF').click();const privatePdf=join(evidence,'private-quartic.pdf');await(await privateDownload).saveAs(privatePdf)
  check('actual private answer PDF exists with no peer mutation',(await stat(privatePdf)).size>1000&&await graphs.count()===0&&ordinary().length===0)
  execFileSync('pdftoppm',['-f','1','-l','1','-png','-scale-to','1200',privatePdf,join(evidence,'private-quartic')],{timeout:20000})
  await btn(p,'Close inspector').click();await openTools();await reviewFormula(formula,'solve_and_graph','Solve & graph')
  await answer.waitFor();await panel.locator('[data-private-preview]').waitFor()
  const graph=await until(()=>latest('plot_only'),'actual graph receipt'),markers=graph.outcome.plot.markers
  check('actual approved solve-and-graph private view has two approximate marks, no public graph',markers.length===2&&markers.every(m=>m.label.includes('approx.')&&m.transfer==='private')&&await graphs.count()===0&&ordinary().length===0)
  await panel.screenshot({path:join(evidence,'actual-private-quartic-graph.png')})
  await btn(panel,'Check graph').click()
  const graphChecked=await until(()=>latest('plot_only','graph'),'independent graph receipt')
  await panel.locator('[data-private-preview]').waitFor()
  check('actual independent graph recheck unchanged; approximate markers remain private',graphChecked.revision.disposition==='unchanged'&&graphChecked.revision.provider_attempts===0&&graphChecked.outcome.plot.markers.length===2&&await graphs.count()===0)
  const mark=host.responses.length
  await btn(share,'Review graph + checked answer').click();await review.waitFor()
  const gr=await until(()=>host.responses.slice(mark).findLast(r=>r.projection==='graph'&&r.items),'graph ticket')
  const native=JSON.parse(gr.items[0].payload)
  check('exact public graph ticket contains ordinary native curves only, still unconfirmed',gr.items.length===1&&gr.items[0].kind==='graph'&&!gr.items[0].payload.includes('markers')&&await graphs.count()===0&&ordinary().length===0)
  await btn(review,'Confirm Add graph').click();await progress.getByText(/2 of 2/).waitFor();await btn(review,'Confirm Add answer').waitFor()
  await until(()=>graphs.count().then(n=>n===1),'ordinary peer graph')
  const ar=await until(()=>host.responses.slice(mark).findLast(r=>r.projection==='answer'&&r.items),'answer ticket'),items=ar.items.map(i=>JSON.parse(i.payload)),ids=items.map(i=>i.id)
  check('answer exact native text preview is below authorized graph; still private',ar.items.every(i=>i.kind==='text')&&items.some(i=>i.text.includes('-1.90657852717')&&i.text.includes('Exact polynomial: x^4 - 2*x^3 - x^2 + 6*x - 12 = 0')&&i.text.includes('Unique root: -1.90657852717231 < x < -1.90657852717230')&&i.text.includes('Unique root: 2.29119331538843 < x < 2.29119331538844'))&&items.every(i=>i.y>=native.placement.y+native.placement.height+32)&&ordinary().length===0)
  await btn(review,'Confirm Add answer').click();await progress.getByText('Graph and answer both acknowledged live').waitFor()
  await until(()=>ids.every(id=>ordinary().some(e=>e.id===id)),'actual public exact text')
  const lesson=async()=>{const r=await fetch(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}});return r.status===404?null:r.json()}
  const saved=await until(async()=>{const l=await lesson();return l?.graphs?.some(g=>g.id===native.id)&&ids.every(id=>l.elements?.some(e=>e.id===id&&!e.isDeleted))&&l},'actual durable public graph and answer',70000)
  check('ordinary exact public text and native graph saved; no private tickets',saved.graphs.length===1&&ids.every(id=>saved.elements.some(e=>e.id===id))&&![gr.ticket_id,ar.ticket_id,solved.job_id,recalc.job_id].some(id=>JSON.stringify(saved).includes(id)))
  await peer.p.reload();await peer.p.locator(`article[data-graph-id="${native.id}"]`).waitFor()
  await p.reload();await p.locator(`article[data-graph-id="${native.id}"]`).waitFor()
  await btn(p,'Board menu').click();await p.getByText('Export board…',{exact:true}).click();const dlg=p.getByRole('dialog',{name:'Export board'}),dl=p.waitForEvent('download');await dlg.getByRole('button',{name:/Export PDF/}).click();const publicPdf=join(evidence,'public-quartic-board.pdf');await(await dl).saveAs(publicPdf);await p.keyboard.press('Escape')
  const text=execFileSync('pdftotext',[publicPdf,'-'],{encoding:'utf8'})
  execFileSync('pdftoppm',['-f','1','-l','1','-png','-scale-to','1300',publicPdf,join(evidence,'public-quartic-board')],{timeout:20000})
  check('cold peer/host reload and actual public board PDF preserve approved work only',(await stat(publicPdf)).size>1000&&text.includes('Disposable F2 quartic classroom')&&![gr.ticket_id,ar.ticket_id,solved.job_id].some(id=>text.includes(id)))
  await openTools();await reviewFormula('x^4+1=0','solve','Solve');await answer.waitFor()
  check('actual quartic with no real roots explicitly reports no real solutions',await answer.locator('.assist-final').textContent()==='No real solutions')
  await btn(p,'Close inspector').click();await openTools();await reviewFormula('x^5=2','solve','Solve')
  await panel.getByText('Unsupported for exact checking',{exact:true}).waitFor()
  check('higher degree remains refused; no checked answer, private requests or additional public objects',await answer.count()===0&&peer.requests.length===0&&await graphs.count()===1&&errors.length===0)
  console.log('F2 COMPILED QUARTIC '+checks.length+'/'+checks.length)
}finally{clearTimeout(deadline);await browser?.close();await stack.stop()}
