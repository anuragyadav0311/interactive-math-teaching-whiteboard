/** Actual compiled private partition probability practice, real worker and isolated test DB. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),checks=[],errors=[],timings=[]
const topic='conditional-and-bayes-probability',source='laplace-1902-conditional-probability'
let browser
const watchdog=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},180000).unref()
const check=(name,ok,details={})=>{assert(ok,name);checks.push(name);console.log('PASS',name,JSON.stringify(details))}
const until=async(fn,label,ms=25000)=>{const end=performance.now()+ms;while(performance.now()<end){const x=await fn();if(x)return x;await sleep(40)}throw Error('Missing '+label)}
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const dialog=p=>p.getByRole('dialog',{name:'Similar practice questions'})
const picker=p=>dialog(p).getByRole('region',{name:'Generate by maths topic'})
const first=p=>dialog(p).getByRole('article',{name:'Practice question 1',exact:true})
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PRACTICE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0'})
  await stack.start({frontendMode:'fastapi'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_PARTITION_EVIDENCE??join(stack.runDir,'partition-probability')
  await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const register=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticPartitionProbability-42!Only'})
  const owner=await register('Synthetic probability practice teacher','partition-owner@example.com'),guest=await register('Synthetic probability practice participant','partition-guest@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable probability practice classroom',subject:'Mathematics'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:invite.token})
  await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  const open=async actor=>{
    const context=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true}),p=await context.newPage()
    const requests=[],frames=[],receipts=[]
    p.setDefaultTimeout(15000)
    p.on('pageerror',e=>errors.push(e.message))
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}))
    p.on('request',r=>requests.push({path:new URL(r.url()).pathname,origin:new URL(r.url()).origin,method:r.method(),body:r.postData()}))
    p.on('response',r=>{if(r.request().method()==='POST'&&r.url().endsWith('/assistance/v1/practice'))void r.json().then(x=>receipts.push(x)).catch(()=>{})})
    await p.addInitScript(token=>{localStorage.setItem('math-classroom-auth-token-v1',token);localStorage.setItem('math-classroom-theme','light')},actor.access_token)
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(s=>JSON.parse(s).payload?.joinReady),'room join')
    await p.locator('canvas.excalidraw__canvas.interactive').waitFor()
    return {p,requests,frames,receipts}
  }
  const teacher=await open(owner),peer=await open(guest),p=teacher.p
  const state=()=>apiRequest(stack.apiUrl,'GET','/rooms/'+room.id,{token:owner.access_token})
  const before=await state()
  await button(peer.p,'Board menu').click()
  check('participant cannot open private practice',await button(peer.p,'Similar practice questions…').count()===0)
  await peer.p.keyboard.press('Escape')
  await p.bringToFront();await button(p,'Board menu').click();await button(p,'Similar practice questions…').click()
  const cases=[
    ['Easy','joint',['1/3','2/3'],['3/4','1/2'],0,'1/4','7/12'],
    ['Standard','total',['1/3','2/3'],['3/4','1/2'],null,'7/12','7/12'],
    ['Challenge','posterior',['1/6','1/3','1/2'],['1/2','1/4','3/4'],2,'9/13','13/24'],
  ],jobIds=[]
  for(const [tier,kind,priors,rates,target,answer,marked] of cases){
    await picker(p).getByLabel('1. Maths branch').selectOption('statistics')
    if(tier==='Easy'){
      await picker(p).getByLabel('2. Topic').selectOption('statistics-inference')
      check('general inference stays reference-only',await button(picker(p),'Generate private questions').isDisabled())
    }
    await picker(p).getByLabel('2. Topic').selectOption(topic)
    await picker(p).getByLabel('3. Difficulty').selectOption(tier)
    const start=performance.now(),prior=teacher.receipts.length
    await button(picker(p),'Generate private questions').focus();await p.keyboard.press('Enter')
    await dialog(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
    const job=await until(()=>teacher.receipts.slice(prior).findLast(v=>v.curriculum_topic_id===topic&&v.tier===tier&&v.status==='ready'),'verified conditional probability')
    timings.push({tier,ms:Math.round(performance.now()-start),count:5});jobIds.push(job.job_id)
    check(tier+' five distinct verified questions from exact source',job.source_section_id===source&&job.verified_count===5&&new Set(job.items.map(i=>JSON.stringify(i.problem.partition))).size===5&&job.items.every(i=>i.problem.partition.kind===kind&&i.keys[0].partition_checked.kind==='partition_probability_checked'))
    if(tier==='Challenge'){
      const a=job.items.map(i=>i.keys[0].partition_checked)
      check('a zero posterior is possible even with legitimate total evidence',a.some(x=>x.answer==='0'&&x.marked!=='0')&&a.some(x=>x.answer!=='0'))
    }
    await button(first(p),'Edit').click()
    const editor=first(p).getByRole('region',{name:'Conditional probability inputs'})
    await editor.getByLabel('Box A choice probability').fill('1/0')
    check(tier+' invalid fraction refused and stale key hidden',await button(first(p),'Verify edited question').isDisabled()&&await button(dialog(p),'Export private teacher review PDF').isDisabled())
    for(const [i,pv] of priors.entries()){
      const box='ABC'[i]
      await editor.getByLabel('Box '+box+' choice probability').fill(pv)
      await editor.getByLabel('Box '+box+' marked probability').fill('0')
    }
    if(tier==='Challenge'){
      check('no positive evidence means no reverse probability',await button(first(p),'Verify edited question').isDisabled())
    }else{
      check(tier+' impossible draw still gives a valid total/joint zero',await button(first(p),'Verify edited question').isEnabled())
    }
    for(const [i,rate] of rates.entries())await editor.getByLabel('Box '+'ABC'[i]+' marked probability').fill(rate)
    if(target!==null)await editor.getByLabel('Target box').selectOption(String(target))
    if(tier==='Challenge'){
      await p.setViewportSize({width:390,height:844})
      const layout=await dialog(p).evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth})),heights=await editor.locator('input,select').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height))
      check('390px probability editor controls stay sized and legible',layout.width<=390&&layout.scroll<=layout.width+2&&heights.length===7&&heights.every(h=>h>=44),{layout,heights})
      await dialog(p).screenshot({path:join(evidence,'partition-mobile-edit.png')})
      await p.setViewportSize({width:1440,height:960})
    }
    await button(first(p),'Verify edited question').click()
    const changed=await until(()=>teacher.receipts.findLast(v=>v.job_id===job.job_id&&v.status==='ready'&&v.items[0].revision>job.items[0].revision),'edited exact probability receipt')
    const proof=changed.items[0].keys[0].partition_checked
    check(tier+' exact edit rechecks the total and requested answer',proof.answer===answer&&proof.marked===marked,{revision:changed.items[0].revision})
    if(tier==='Challenge'){
      await first(p).getByText('Private answer and checked steps',{exact:true}).click()
      const textAnswer='Posterior probability of box C: 9/13.'
      check('teacher displays the exact Bayes result',(await first(p).locator('details[open] pre').innerText()).includes(textAnswer))
      await dialog(p).locator('.practice-curriculum-provenance summary').click()
      check('Laplace source is visible only in teacher review',await dialog(p).getByText(/Laplace/).count()>=1)
      await dialog(p).screenshot({path:join(evidence,'partition-teacher.png')})
      const pending=p.waitForEvent('download');await button(dialog(p),'Export private teacher review PDF').click()
      const tp=join(evidence,'partition-teacher.pdf');await (await pending).saveAs(tp)
      const text=path=>execFileSync('pdftotext',[path,'-'],{encoding:'utf8',timeout:15000}).replace(/\s+/g,' ')
      check('teacher PDF has the verified fraction and source name',text(tp).includes(textAnswer)&&text(tp).includes('Laplace'))
      await button(dialog(p),'Preview student worksheet').click()
      const student=p.getByRole('dialog',{name:'Student worksheet preview'});await student.waitFor()
      check('student preview contains questions and does not expose teacher results',await student.locator('.student-worksheet-question').count()===5&&!/Laplace|Posterior probability of box|9\/13/.test(await student.innerText()))
      const download=p.waitForEvent('download');await button(student,'Download student worksheet PDF').click()
      const sp=join(evidence,'partition-student.pdf');await (await download).saveAs(sp)
      check('student PDF states conditional questions without the keys',text(sp).includes('Given a marked token, find P(box C | marked).')&&!/Laplace|Posterior probability of box|9\/13/.test(text(sp)))
      await button(student,'Back to teacher review').click()
    }
    await button(dialog(p),'Discard private set').click()
  }
  const after=await state()
  const starts=teacher.requests.filter(r=>r.method==='POST'&&r.path.endsWith('/assistance/v1/practice')).map(r=>JSON.parse(r.body)).filter(v=>v.kind==='start')
  check('only topic intent, no book or board payload',starts.length===3&&starts.every(x=>x.curriculum_topic_id===topic&&x.examples.length===0&&!Object.hasOwn(x,'source_section_id')))
  check('no room state changes or private receipts on peer websocket',before.status===after.status&&before.active===after.active&&jobIds.every(id=>!JSON.stringify(peer.frames).includes(id))&&!JSON.stringify(peer.frames).includes(source))
  check('no browser errors, external providers or peer practice requests',errors.length===0&&teacher.requests.every(r=>r.origin===stack.webUrl)&&peer.requests.every(r=>!r.path.endsWith('/assistance/v1/practice')),{errors})
  await writeFile(join(evidence,'result.json'),JSON.stringify({checks,errors,timings},null,2)+'\n')
  console.log('PARTITION PROBABILITY REAL '+checks.length+'/'+checks.length,JSON.stringify(timings))
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
