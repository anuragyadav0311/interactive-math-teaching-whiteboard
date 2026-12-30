/** Actual compiled indexed teacher-first practice, local synthetic classroom. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),checks=[],errors=[],timings=[];let browser
const watchdog=setTimeout(async()=>{console.error('Curriculum watchdog');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},150000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label,ms=25000)=>{const end=performance.now()+ms;while(performance.now()<end){const x=await fn();if(x)return x;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true}),dlg=p=>p.getByRole('dialog',{name:'Similar practice questions'})
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
try{
  const env=stack.backendEnv.bind(stack);stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_RECHECK:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'1',ASSISTANCE_PRACTICE:'1'})
  await stack.start({frontendMode:'fastapi'});browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_CURRICULUM_EVIDENCE??join(stack.runDir,'curriculum');await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const register=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticCurriculum-42!Only'})
  const owner=await register('Synthetic curriculum teacher','curriculum-owner@example.com'),guest=await register('Synthetic curriculum participant','curriculum-guest@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable curriculum classroom',subject:'Mathematics'})
  const invitation=await post('/rooms/'+room.id+'/invitations',owner.access_token);await post('/rooms/join',guest.access_token,{token:invitation.token});await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  const open=async(actor,theme='light')=>{
    const ctx=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true}),p=await ctx.newPage(),frames=[],requests=[],receipts=[];p.setDefaultTimeout(15000)
    p.on('pageerror',e=>errors.push(e.message));p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}))
    p.on('request',r=>requests.push({path:new URL(r.url()).pathname,origin:new URL(r.url()).origin,method:r.method(),body:r.postData()}));p.on('response',r=>{if(r.request().method()==='POST'&&r.url().endsWith('/assistance/v1/practice'))void r.json().then(v=>receipts.push(v)).catch(()=>{})})
    await p.addInitScript(({token,theme})=>{localStorage.setItem('math-classroom-auth-token-v1',token);localStorage.setItem('math-classroom-theme-v1',theme)},{token:actor.access_token,theme})
    await p.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>frames.some(s=>JSON.parse(s).payload?.joinReady),'room ready');await p.locator('canvas.excalidraw__canvas.interactive').waitFor();return {p,frames,requests,receipts}
  }
  const teacher=await open(owner),student=await open(guest),p=teacher.p;await p.bringToFront()
  const openPractice=async()=>{await btn(p,'Board menu').click();await btn(p,'Similar practice questions…').click();await dlg(p).waitFor()}
  const activeState=()=>apiRequest(stack.apiUrl,'GET','/rooms/'+room.id,{token:owner.access_token})
  await btn(student.p,'Board menu').click();check('participant cannot see private generation option',await btn(student.p,'Similar practice questions…').count()===0&&student.requests.every(r=>!r.path.includes('/assistance/v1/practice')));await student.p.keyboard.press('Escape')
  await p.bringToFront();await openPractice();const picker=dlg(p).getByRole('region',{name:'Generate by maths topic'});await picker.waitFor()
  check('clean default mode is topic workflow with four fields and no book/example consent step',await btn(dlg(p),'By topic').getAttribute('aria-pressed')==='true'&&await picker.getByRole('combobox').count()===4&&await dlg(p).getByText('Review examples (optional)',{exact:true}).count()===0&&await picker.getByText('Local generator',{exact:true}).count()===1)
  await dlg(p).screenshot({path:join(evidence,'topic-first-desktop.png')})
  await picker.getByLabel('1. Maths branch').selectOption('statistics');const unsupported=await picker.getByRole('option').allTextContents();await picker.getByLabel('2. Topic').selectOption('statistics-inference')
  check('unsupported broader statistics remains reference only despite elementary finite probability being available',unsupported.includes('Elementary finite probability')&&unsupported.some(x=>x.includes('Broader probability and distributions'))&&!unsupported.some(x=>x.includes('Linear equations'))&&await picker.getByLabel('3. Difficulty').isDisabled()&&await picker.getByLabel('4. Number of questions').isDisabled()&&await btn(picker,'Generate private questions').isDisabled()&&await picker.getByText('Not yet available for generation',{exact:true}).count()===1)
  await dlg(p).screenshot({path:join(evidence,'topic-unsupported-desktop.png')})
  check('browsing topics never sends a private start or outside source request',teacher.requests.every(r=>!(r.method==='POST'&&r.path.endsWith('/assistance/v1/practice')))&&teacher.requests.every(r=>!r.origin.includes('gutenberg')))
  await picker.getByLabel('1. Maths branch').selectOption('calculus');const calculusOptions=await picker.getByLabel('2. Topic').locator('option').allTextContents()
  check('calculus branches show only correct ready or reference-only calculus topics',calculusOptions.includes('Derivatives')&&calculusOptions.includes('Critical points')&&calculusOptions.includes('Polynomial integrals')&&calculusOptions.includes('Limits and continuity')&&calculusOptions.some(x=>x.includes('Other limit techniques')&&x.includes('not ready'))&&!calculusOptions.includes('Linear systems'))
  await picker.getByLabel('2. Topic').focus();await p.keyboard.press('Home');check('native topic selector is keyboard operable',await picker.getByLabel('2. Topic').inputValue()==='derivatives')
  await picker.getByLabel('2. Topic').selectOption('polynomial-integrals');await picker.getByLabel('3. Difficulty').selectOption('Standard');await picker.getByLabel('4. Number of questions').selectOption('10')
  check('specific selected difficulty displays actual verified integral subskill',await picker.getByText('Definite polynomial combinations',{exact:true}).count()===1)
  await p.setViewportSize({width:390,height:844});const mobile=await dlg(p).evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth})),targets=await picker.getByRole('combobox').evaluateAll(els=>els.map(e=>({height:e.getBoundingClientRect().height,width:e.getBoundingClientRect().width})))
  check('390px source-free selection has no horizontal scroll and all 44px targets',mobile.width<=390&&mobile.scroll<=mobile.width+2&&targets.every(x=>x.height>=44),{mobile,targets})
  await dlg(p).screenshot({path:join(evidence,'topic-first-mobile.png')});await p.setViewportSize({width:1440,height:960});await dlg(p).screenshot({path:join(evidence,'topic-first-calculus.png')})
  const stateBefore=await activeState(),beforeFrames=student.frames.length,t0=performance.now();await btn(picker,'Generate private questions').focus();await p.keyboard.press('Enter')
  const pending=await until(()=>teacher.receipts.find(v=>v.curriculum_topic_id==='polynomial-integrals'&&v.status==='pending'),'real bounded pending receipt');const pendingMs=performance.now()-t0
  await dlg(p).getByRole('status').filter({hasText:'10 of 10 independently checked'}).waitFor({timeout:35000});const final=await until(()=>teacher.receipts.findLast(v=>v.curriculum_topic_id==='polynomial-integrals'&&v.status==='ready'),'real verified topic receipt')
  timings.push({topic:'polynomial-integrals',tier:'Standard',count:10,firstPendingMs:Math.round(pendingMs),completeMs:Math.round(performance.now()-t0)})
  const request=teacher.requests.filter(r=>r.path.endsWith('/assistance/v1/practice')&&r.method==='POST').map(r=>JSON.parse(r.body)).find(x=>x.kind==='start')
  check('explicit one keyboard activation sends topic, difficulty, count only; no book choice, user samples or private board data',request.curriculum_topic_id==='polynomial-integrals'&&JSON.stringify(request.families)===JSON.stringify(['integral'])&&request.count===10&&request.tier==='Standard'&&request.seed===null&&request.examples.length===0&&!Object.hasOwn(request,'source_section_id')&&Object.keys(request).every(k=>['schema_version','request_id','tab_scope','kind','count','tier','families','seed','examples','confirmed','curriculum_topic_id'].includes(k)),timings[0])
  check('actual independent keys and server-selected reviewed source, not fabricated readiness',pending.verified_count<10&&final.source_section_id==='demorgan-1899-polynomial-integrals'&&typeof final.curriculum_revision==='string'&&final.items.length===10&&final.items.every(i=>i.status==='verified'&&i.problem.operation==='integrate_polynomial'&&i.keys[0].integral_checked.kind==='polynomial_integral_checked'))
  const provenance=dlg(p).locator('.practice-curriculum-provenance');check('teacher source details collapsed initially, no distracting book title',await provenance.getAttribute('open')===null&&await dlg(p).getByRole('region',{name:'Practice source provenance'}).count()===0)
  await dlg(p).screenshot({path:join(evidence,'topic-verified-review.png')});await provenance.locator('summary').click()
  check('optional expanded teacher provenance preserves exact historical author, rights and source link',await provenance.getByText(/Augustus De Morgan/).count()===1&&await provenance.getByText(/Public domain in the USA/).count()===1&&await provenance.getByRole('link',{name:'Read source'}).getAttribute('href')==='https://www.gutenberg.org/files/39041/39041-pdf.pdf#page=154')
  await dlg(p).screenshot({path:join(evidence,'topic-optional-provenance.png')})
  const dl=p.waitForEvent('download');await btn(dlg(p),'Export private teacher review PDF').click();const pdf=await dl,teacherPdf=join(evidence,'curriculum-teacher.pdf');await pdf.saveAs(teacherPdf)
  const content=execFileSync('pdftotext',[teacherPdf,'-'],{encoding:'utf8',timeout:15000});check('actual teacher PDF keeps source attribution and exact checked keys',content.includes('De Morgan')&&content.includes('Exact signed integral ='))
  await btn(dlg(p),'Preview student worksheet').click();const preview=p.getByRole('dialog',{name:'Student worksheet preview'});await preview.waitFor();check('student projection contains questions only, no source, checked key or private identifiers',await preview.locator('.student-worksheet-question').count()===10&&!(await preview.innerText()).match(/De Morgan|Exact signed integral =|Checked steps|Private answer|Curriculum revision/))
  await btn(preview,'Close').click();await openPractice();await dlg(p).getByRole('status').filter({hasText:'10 of 10 independently checked'}).waitFor()
  const stateAfter=await activeState();check('topic generation and review never mutate room or send private facts to participant',stateBefore.status===stateAfter.status&&stateBefore.active===stateAfter.active&&!JSON.stringify(student.frames.slice(beforeFrames)).includes(final.job_id)&&!JSON.stringify(student.frames.slice(beforeFrames)).includes(final.source_section_id))
  await btn(dlg(p),'Discard private set').click();await btn(dlg(p),'Advanced options').click();check('advanced explicit topic/source/example controls remain available',await dlg(p).getByText('Review examples (optional)',{exact:true}).count()===1&&await dlg(p).getByLabel('Seed (optional)').count()===1&&await dlg(p).locator('.practice-library summary').count()===1)
  await btn(dlg(p),'Add typed sample').click();await dlg(p).getByLabel('Reviewed formula 1').fill('x+101=0');await btn(dlg(p),'By topic').click();check('switching to indexed workflow keeps advanced examples private and warns they are not sent',await dlg(p).getByText(/Your reviewed examples remain in Advanced options/).count()===1&&await dlg(p).getByLabel('Reviewed formula 1').count()===0)
  await btn(dlg(p),'Advanced options').click();check('advanced example preserved after mode switches',await dlg(p).getByLabel('Reviewed formula 1').inputValue()==='x+101=0')
  check('no browser runtime errors or outside book/model requests',errors.length===0&&teacher.requests.every(r=>!r.origin.includes('gutenberg')&&!r.origin.includes('api.openai')&&!r.origin.includes('mathpix')),{errors})
  await writeFile(join(evidence,'result.json'),JSON.stringify({checks,timings,errors},null,2)+'\n');console.log(`CURRICULUM REAL ${checks.length}/${checks.length}`,JSON.stringify(timings))
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
