/** Actual compiled private unit-circle practice, real worker and isolated test DB. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),checks=[],errors=[],timings=[]
const topic='exact-unit-circle',source='blackburn-1871-exact-unit-circle'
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
  const evidence=process.env.INKPLOT_UNIT_CIRCLE_EVIDENCE??join(stack.runDir,'unit-circle')
  await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const register=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticUnitCircle-42!Only'})
  const owner=await register('Synthetic trig teacher','trig-owner@example.com'),guest=await register('Synthetic trig participant','trig-guest@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable trig classroom',subject:'Mathematics'})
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
  await button(dialog(p),'Advanced options').click()
  const advanced=dialog(p).locator('.practice-library')
  await advanced.locator('summary').click()
  const sectionRegion=advanced.getByRole('region',{name:'Reviewed source sections'})
  await advanced.getByLabel('Maths branch').selectOption('calculus')
  check('advanced Calculus uses exact curriculum source taxonomy',await sectionRegion.getByText('Finite-point limits and continuity',{exact:true}).count()===1&&await sectionRegion.getByText(/Circular trigonometric ratios, signs/).count()===0)
  await advanced.getByLabel('Maths branch').selectOption('algebra')
  check('advanced Algebra finds Blackburn without misfiled calculus sources',await sectionRegion.getByText(/Circular trigonometric ratios, signs/).count()===1&&await sectionRegion.getByText('Finite-point limits and continuity',{exact:true}).count()===0)
  await button(dialog(p),'By topic').click()
  const jobIds=[]
  for(const tier of ['Easy','Standard','Challenge']){
    await picker(p).getByLabel('1. Maths branch').selectOption('algebra')
    if(tier==='Easy'){
      await picker(p).getByLabel('2. Topic').selectOption('algebra-functions')
      check('arbitrary algebra remains reference-only',await button(picker(p),'Generate private questions').isDisabled())
    }
    await picker(p).getByLabel('2. Topic').selectOption(topic)
    await picker(p).getByLabel('3. Difficulty').selectOption(tier)
    const start=performance.now(),prior=teacher.receipts.length
    await button(picker(p),'Generate private questions').focus();await p.keyboard.press('Enter')
    await dialog(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
    const job=await until(()=>teacher.receipts.slice(prior).findLast(v=>v.curriculum_topic_id===topic&&v.tier===tier&&v.status==='ready'),'verified unit-circle practice')
    timings.push({tier,ms:Math.round(performance.now()-start),count:5});jobIds.push(job.job_id)
    const original=job.items.map(i=>i.problem.unit_circle)
    const kind={Easy:'first_quadrant',Standard:'signed_angle',Challenge:'one_turn'}[tier]
    check(tier+' five unique worker-verified questions and exact source',job.source_section_id===source&&new Set(original.map(i=>JSON.stringify(i))).size===5&&job.items.every(i=>i.problem.unit_circle.kind===kind&&i.keys[0].unit_circle_checked.kind==='unit_circle_checked'))
    await button(first(p),'Edit').click()
    const editor=first(p).getByRole('region',{name:'Unit-circle exercise inputs'})
    let expectedValue=null,expectedAngles=[],displayAnswer=''
    if(tier==='Challenge'){
      const possible=[['sin','1/2',[30,150],'pi/6, 5*pi/6'],['sin','-1/2',[210,330],'7*pi/6, 11*pi/6'],
        ['cos','1/2',[60,300],'pi/3, 5*pi/3'],['cos','-1/2',[120,240],'2*pi/3, 4*pi/3'],
        ['tan','1',[45,225],'pi/4, 5*pi/4'],['tan','-1',[135,315],'3*pi/4, 7*pi/4'],
        ['sin','0',[0,180],'0, pi']]
      const [fn,target,angles,shown]=possible.find(([f,t])=>!original.some(o=>o.function===f&&o.target===t))
      expectedAngles=angles;displayAnswer=shown
      await editor.getByLabel('Function').selectOption(fn)
      await editor.getByLabel('Exact target').selectOption(target)
      check('Challenge allows only exact valid target choices and hides old key',await editor.getByLabel('Exact target').locator('option').count()>=7&&await button(dialog(p),'Export private teacher review PDF').isDisabled())
      await p.setViewportSize({width:390,height:844})
      const layout=await dialog(p).evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth})),heights=await editor.locator('select').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height))
      check('390px trig editor fits accessible controls',layout.width<=390&&layout.scroll<=layout.width+2&&heights.every(h=>h>=44),{layout,heights})
      await dialog(p).screenshot({path:join(evidence,'unit-circle-mobile-edit.png')})
      await p.setViewportSize({width:1440,height:960})
    }else{
      const easy=[['sin',0,'0'],['sin',30,'1/2'],['sin',45,'sqrt(2)/2'],['sin',60,'sqrt(3)/2'],['sin',90,'1'],
        ['cos',0,'1'],['cos',30,'sqrt(3)/2'],['cos',45,'sqrt(2)/2'],['tan',60,'sqrt(3)']]
      const [fn,angle,v]=tier==='Easy'?easy.find(([f,a])=>!original.some(o=>o.function===f&&o.angle_degrees===a)):['tan',-270,'undefined']
      expectedValue=v
      await editor.getByLabel('Function').selectOption(fn)
      await editor.getByLabel('Angle in degrees').fill('15')
      check(tier+' unsupported angle refused and old key hidden',await button(first(p),'Verify edited question').isDisabled()&&await button(dialog(p),'Export private teacher review PDF').isDisabled())
      await editor.getByLabel('Angle in degrees').fill(String(angle))
    }
    await button(first(p),'Verify edited question').click()
    const changed=await until(()=>teacher.receipts.findLast(v=>v.job_id===job.job_id&&v.status==='ready'&&v.items[0].revision>job.items[0].revision),'fresh checked unit-circle result')
    const proof=changed.items[0].keys[0].unit_circle_checked
    check(tier+' edit supplies exact value or every solution with no extra endpoint',proof.value===expectedValue&&JSON.stringify(proof.angles_degrees)===JSON.stringify(expectedAngles))
    if(tier==='Standard'){
      await first(p).getByText('Private answer and checked steps',{exact:true}).click()
      check('undefined tangent has exact signed-radian context and explanation',(await first(p).innerText()).includes('tan(-3*pi/2)')&&(await first(p).innerText()).includes('cosine coordinate is zero'))
    }
    if(tier==='Challenge'){
      await first(p).getByText('Private answer and checked steps',{exact:true}).click()
      check('teacher displays all solutions in exact radians',(await first(p).innerText()).includes('All solutions: '+displayAnswer+'.'))
      await dialog(p).locator('.practice-curriculum-provenance summary').click()
      check('historical Blackburn edition visible in teacher review',await dialog(p).getByText(/original 1871 edition/).count()===1)
      await dialog(p).screenshot({path:join(evidence,'unit-circle-teacher.png')})
      const pending=p.waitForEvent('download');await button(dialog(p),'Export private teacher review PDF').click()
      const tp=join(evidence,'unit-circle-teacher.pdf');await (await pending).saveAs(tp)
      const text=path=>execFileSync('pdftotext',[path,'-'],{encoding:'utf8',timeout:15000}).replace(/\s+/g,' ')
      check('teacher PDF contains exact full solution set and provenance',text(tp).includes('All solutions: '+displayAnswer+'.')&&text(tp).includes('Blackburn'))
      await button(dialog(p),'Preview student worksheet').click()
      const student=p.getByRole('dialog',{name:'Student worksheet preview'});await student.waitFor()
      check('student preview contains prompts only',await student.locator('.student-worksheet-question').count()===5&&!/Blackburn|All solutions:|Exact value:/.test(await student.innerText()))
      const download=p.waitForEvent('download');await button(student,'Download student worksheet PDF').click()
      const sp=join(evidence,'unit-circle-student.pdf');await (await download).saveAs(sp)
      check('student PDF retains one-turn domain without solutions',text(sp).includes('in [0, 2*pi)')&&!/Blackburn|All solutions:|Exact value:/.test(text(sp)))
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
  console.log('UNIT CIRCLE REAL '+checks.length+'/'+checks.length,JSON.stringify(timings))
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
