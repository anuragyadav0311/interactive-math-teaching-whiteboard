/** Actual compiled private tangent and normal practice, real worker and isolated test DB. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),checks=[],errors=[],timings=[]
const topic='tangents-and-normals',source='whitehead-1911-tangent-lines'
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
  const evidence=process.env.INKPLOT_TANGENT_EVIDENCE??join(stack.runDir,'tangents')
  await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const register=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticTangentLines-42!Only'})
  const owner=await register('Synthetic tangents teacher','tangents-owner@example.com'),guest=await register('Synthetic tangents participant','tangents-guest@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable tangents classroom',subject:'Mathematics'})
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
    ['Easy','slope','2','1, 2, 3','17','14',null,null],
    ['Standard','tangent','1/2','1, -2, 0, 3','3/8','1/4','1/4',null],
    ['Challenge','normal','1/2','1, -2, 2','1/2','0','1/2',{kind:'vertical',x:'1/2'}],
  ],jobIds=[]
  for(const [tier,kind,at,poly,y,slope,tangentIntercept,normal] of cases){
    await picker(p).getByLabel('1. Maths branch').selectOption('calculus')
    if(tier==='Easy'){
      await picker(p).getByLabel('2. Topic').selectOption('calculus-series')
      check('unsupported advanced series remains unavailable',await button(picker(p),'Generate private questions').isDisabled())
    }
    await picker(p).getByLabel('2. Topic').selectOption(topic)
    await picker(p).getByLabel('3. Difficulty').selectOption(tier)
    const start=performance.now(),prior=teacher.receipts.length
    await button(picker(p),'Generate private questions').focus();await p.keyboard.press('Enter')
    await dialog(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
    const job=await until(()=>teacher.receipts.slice(prior).findLast(v=>v.curriculum_topic_id===topic&&v.tier===tier&&v.status==='ready'),'verified tangent practice')
    timings.push({tier,ms:Math.round(performance.now()-start),count:5});jobIds.push(job.job_id)
    check(tier+' five unique worker-verified questions with pinned provenance',job.source_section_id===source&&job.verified_count===5&&new Set(job.items.map(i=>JSON.stringify(i.problem.tangent))).size===5&&job.items.every(i=>i.problem.tangent.kind===kind&&i.keys[0].tangent_checked.kind==='tangent_lines_checked'))
    if(tier==='Challenge'){
      const normals=new Set(job.items.map(i=>i.keys[0].tangent_checked.normal.kind))
      check('challenge set includes sloped and vertical normals',normals.has('sloped')&&normals.has('vertical'))
    }
    await button(first(p),'Edit').click()
    const editor=first(p).getByRole('region',{name:'Tangent and normal inputs'})
    await editor.getByLabel('Point x').fill('1/0')
    check(tier+' invalid rational rejected and old private key hidden',await button(first(p),'Verify edited question').isDisabled()&&await button(dialog(p),'Export private teacher review PDF').isDisabled())
    await editor.getByLabel('Point x').fill(at)
    await editor.getByLabel('Polynomial coefficients').fill(poly)
    if(tier==='Challenge'){
      await p.setViewportSize({width:390,height:844})
      const layout=await dialog(p).evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth})),heights=await editor.locator('input').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height))
      check('390px editor fits accessible controls',layout.width<=390&&layout.scroll<=layout.width+2&&heights.every(h=>h>=44),{layout,heights})
      await dialog(p).screenshot({path:join(evidence,'tangents-mobile-edit.png')})
      await p.setViewportSize({width:1440,height:960})
    }
    await button(first(p),'Verify edited question').click()
    const changed=await until(()=>teacher.receipts.findLast(v=>v.job_id===job.job_id&&v.status==='ready'&&v.items[0].revision>job.items[0].revision),'new checked line receipt')
    const proof=changed.items[0].keys[0].tangent_checked
    check(tier+' edit rechecks point, derivative and requested lines',proof.y===y&&proof.slope===slope&&proof.tangent_intercept===tangentIntercept&&JSON.stringify(proof.normal)===JSON.stringify(normal))
    if(tier==='Challenge'){
      await first(p).getByText('Private answer and checked steps',{exact:true}).click()
      check('checked teacher display states vertical normal explicitly',(await first(p).innerText()).includes('Normal line: x = 1/2.')&&(await first(p).innerText()).includes('A horizontal tangent has a vertical normal'))
      await dialog(p).locator('.practice-curriculum-provenance summary').click()
      check('Whitehead exact historical edition visible only in teacher review',await dialog(p).getByText(/original 1911 edition/).count()===1)
      await dialog(p).screenshot({path:join(evidence,'tangents-teacher.png')})
      const pending=p.waitForEvent('download');await button(dialog(p),'Export private teacher review PDF').click()
      const tp=join(evidence,'tangents-teacher.pdf');await (await pending).saveAs(tp)
      const text=path=>execFileSync('pdftotext',[path,'-'],{encoding:'utf8',timeout:15000}).replace(/\s+/g,' ')
      check('private teacher PDF contains exact proof and provenance',text(tp).includes('Normal line: x = 1/2.')&&text(tp).includes('Tangent line: y = 1/2.')&&text(tp).includes('Whitehead'))
      await button(dialog(p),'Preview student worksheet').click()
      const student=p.getByRole('dialog',{name:'Student worksheet preview'});await student.waitFor()
      check('student preview contains questions only',await student.locator('.student-worksheet-question').count()===5&&!/Whitehead|Normal line:|Tangent slope:/.test(await student.innerText()))
      const download=p.waitForEvent('download');await button(student,'Download student worksheet PDF').click()
      const sp=join(evidence,'tangents-student.pdf');await (await download).saveAs(sp)
      check('student PDF includes only prompt, no answer/private receipt',text(sp).includes('At x = 1/2, find both the tangent and normal line equations.')&&!/Whitehead|Normal line:|Tangent slope:/.test(text(sp)))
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
  console.log('TANGENTS AND NORMALS REAL '+checks.length+'/'+checks.length,JSON.stringify(timings))
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
