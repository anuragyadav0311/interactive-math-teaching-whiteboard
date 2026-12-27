/** Actual compiled teacher/student source-backed descriptive statistics,
 * no provider, real classroom, textbook download or statistical inference. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),checks=[],errors=[],timings=[];let browser
const watchdog=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},180000).unref()
const check=(name,ok,details={})=>{assert(ok,name);checks.push(name);console.log('PASS',name,JSON.stringify(details))}
const until=async(fn,label,ms=25000)=>{const end=performance.now()+ms;while(performance.now()<end){const x=await fn();if(x)return x;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true}),dlg=p=>p.getByRole('dialog',{name:'Similar practice questions'}),card=(p,i)=>dlg(p).getByRole('article',{name:'Practice question '+i,exact:true})
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
try{
  const env=stack.backendEnv.bind(stack);stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PRACTICE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0'})
  await stack.start({frontendMode:'fastapi'});browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_STATS_EVIDENCE??join(stack.runDir,'stats');await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body}),user=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticStats-42!Only'})
  const owner=await user('Synthetic statistics teacher','stats-owner@example.com'),guest=await user('Synthetic statistics participant','stats-guest@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable descriptive stats classroom',subject:'Mathematics'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token);await post('/rooms/join',guest.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  const open=async actor=>{const context=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true}),p=await context.newPage(),requests=[],frames=[],receipts=[];p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message));p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}));p.on('request',r=>requests.push({path:new URL(r.url()).pathname,origin:new URL(r.url()).origin,method:r.method(),body:r.postData()}));p.on('response',r=>{if(r.request().method()==='POST'&&r.url().endsWith('/assistance/v1/practice'))void r.json().then(x=>receipts.push(x)).catch(()=>{})})
    await p.addInitScript(token=>{localStorage.setItem('math-classroom-auth-token-v1',token);localStorage.setItem('math-classroom-theme','light')},actor.access_token);await p.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>frames.some(s=>JSON.parse(s).payload?.joinReady),'actual room join');await p.locator('canvas.excalidraw__canvas.interactive').waitFor();return {p,requests,frames,receipts}}
  const host=await open(owner),peer=await open(guest),p=host.p;await btn(peer.p,'Board menu').click();check('participant has no private practice access or traffic',await btn(peer.p,'Similar practice questions…').count()===0&&peer.requests.every(r=>!r.path.includes('/assistance/v1/practice')));await peer.p.keyboard.press('Escape')
  const state=()=>apiRequest(stack.apiUrl,'GET','/rooms/'+room.id,{token:owner.access_token}),baseline=await state()
  const openPractice=async()=>{await btn(p,'Board menu').click();await btn(p,'Similar practice questions…').click();await dlg(p).waitFor()}
  await p.bringToFront();await openPractice();const picker=()=>dlg(p).getByRole('region',{name:'Generate by maths topic'})
  await picker().getByLabel('1. Maths branch').selectOption('statistics')
  const topics=await picker().getByLabel('2. Topic').locator('option').allTextContents()
  check('real statistics branch includes elementary probability and descriptive statistics, inference remains unavailable',topics.includes('Elementary finite probability')&&topics.includes('Descriptive statistics')&&topics.some(t=>t.includes('Statistical inference and regression')&&t.includes('not ready')))
  await picker().getByLabel('2. Topic').selectOption('statistics-inference');check('unsupported inference cannot be generated',await btn(picker(),'Generate private questions').isDisabled())
  const cases=[['Easy','center_range','8, -3, 4, 8, 6',{mean:'23/5',median:'6',range:'11',variance:null,variance_divisor:null}],['Standard','population_variance','2, 4, 6',{mean:'4',median:'4',range:'4',variance:'8/3',variance_divisor:3}],['Challenge','sample_variance','1/2, -1/2, 3/2, -3/2',{mean:'0',median:'0',range:'3',variance:'5/3',variance_divisor:3}]],jobs=[]
  for(const [tier,kind,data,expected] of cases){
    await picker().getByLabel('1. Maths branch').selectOption('statistics');await picker().getByLabel('2. Topic').selectOption('descriptive-statistics');await picker().getByLabel('3. Difficulty').selectOption(tier);await picker().getByLabel('4. Number of questions').selectOption('5')
    if(tier==='Challenge')await dlg(p).screenshot({path:join(evidence,'stats-topic.png')})
    const start=performance.now(),prior=host.receipts.length;await btn(picker(),'Generate private questions').focus();await p.keyboard.press('Enter')
    await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
    const job=await until(()=>host.receipts.slice(prior).findLast(v=>v.curriculum_topic_id==='descriptive-statistics'&&v.tier===tier&&v.status==='ready'),'actual ready independent result')
    jobs.push(job);timings.push({tier,ms:Math.round(performance.now()-start),count:5})
    check(tier+' generates 5 different checked structured original datasets from pinned Yule section',job.source_section_id==='yule-1911-descriptive-statistics'&&job.verified_count===5&&new Set(job.items.map(i=>JSON.stringify(i.problem.stats.values.slice().sort()))).size===5&&job.items.every(i=>i.problem.operation==='descriptive_stats'&&i.problem.stats.kind===kind&&i.keys[0].stats_checked.kind==='descriptive_statistics_checked'))
    await btn(card(p,1),'Edit').click();const editor=card(p,1).getByRole('region',{name:'Edit descriptive statistics question'});await editor.waitFor()
    check(tier+' editing hides old key and blocks teacher export',await card(p,1).getByText('Editing · old key hidden').count()===1&&await btn(dlg(p),'Export private teacher review PDF').isDisabled())
    if(tier==='Challenge'){
      await editor.getByLabel('Data values').fill('1');check('sample variance of singleton is rejected before submit',await btn(card(p,1),'Verify edited question').isDisabled())
      await editor.getByLabel('Data values').fill('1/0, 2');check('zero fraction denominator rejected',await btn(card(p,1),'Verify edited question').isDisabled())
    }
    await editor.getByLabel('Data values').fill(data)
    check(tier+' bounded dataset is valid',await btn(card(p,1),'Verify edited question').isEnabled())
    if(tier==='Challenge'){
      await p.setViewportSize({width:390,height:844})
      const layout=await dlg(p).evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth})),height=await editor.getByLabel('Data values').evaluate(e=>e.getBoundingClientRect().height)
      check('mobile data editor has no horizontal overflow and generous edit target',layout.width<=390&&layout.scroll<=layout.width+2&&height>=44,{layout,height})
      await dlg(p).screenshot({path:join(evidence,'sample-variance-mobile-edit.png')});await p.setViewportSize({width:1440,height:960})
    }
    await btn(card(p,1),'Verify edited question').click();await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
    const changed=await until(()=>host.receipts.findLast(v=>v.job_id===job.job_id&&v.status==='ready'&&v.items[0].revision>job.items[0].revision),'actual edited checked result')
    const proof=changed.items[0].keys[0].stats_checked
    check(tier+' exact independent fresh answer for teacher edit',Object.entries(expected).every(([k,v])=>proof[k]===v))
    await card(p,1).getByText('Private answer and checked steps',{exact:true}).click()
    const cardText=await card(p,1).innerText()
    check(tier+' actual teacher shows checked mean, median, range and correct variance only where applicable',cardText.includes('Mean = '+expected.mean)&&cardText.includes('Median = '+expected.median)&&cardText.includes('Range = '+expected.range)&&(expected.variance===null?!cardText.includes('variance ='):cardText.includes('variance = '+expected.variance)))
    if(tier==='Challenge'){
      check('explicit sample denominator n - 1 and independent proof in teacher key',cardText.includes('Divisor n - 1 = 3')&&cardText.includes('Independent pairwise squared differences and exact raw moments agree'))
      await dlg(p).locator('.practice-curriculum-provenance summary').click()
      check('teacher sees exact 1911 edition and explicit modern sample extension',await dlg(p).getByText(/first edition, 1911/).count()===1&&await dlg(p).getByText(/modern sample divisor extension/).count()===1)
      await dlg(p).screenshot({path:join(evidence,'stats-teacher-review.png')})
      const pending=p.waitForEvent('download');await btn(dlg(p),'Export private teacher review PDF').click();const pdf=await pending,tp=join(evidence,'stats-teacher.pdf');await pdf.saveAs(tp)
      const teacher=execFileSync('pdftotext',[tp,'-'],{encoding:'utf8',timeout:15000}).replace(/\s+/g,' ')
      check('actual teacher PDF retains exact 5/3 and 1911 source provenance',teacher.includes('Sample variance = 5/3')&&teacher.includes('Yule')&&teacher.includes('1911'))
      await btn(dlg(p),'Preview student worksheet').click();const preview=p.getByRole('dialog',{name:'Student worksheet preview'});await preview.waitFor()
      check('actual student preview contains five question-only datasets and requested n - 1, no checked answers/source',await preview.locator('.student-worksheet-question').count()===5&&await preview.getByText(/exact sample variance \(divisor n - 1\)/).count()===5&&!(await preview.innerText()).match(/Sample variance =|Mean =|Yule|raw moments/))
      const studentPending=p.waitForEvent('download');await btn(preview,'Download student worksheet PDF').click();const sf=await studentPending,sp=join(evidence,'stats-student.pdf');await sf.saveAs(sp)
      const student=execFileSync('pdftotext',[sp,'-'],{encoding:'utf8',timeout:15000}).replace(/\s+/g,' ')
      check('actual student PDF has questions, data and no answer key or source metadata',student.includes('sample variance')&&student.includes('1/2, -1/2, 3/2, -3/2')&&!/Sample variance =|Mean =|Yule|raw moments|Seed 137/.test(student))
      await btn(preview,'Back to teacher review').click();await dlg(p).waitFor()
    }
    await btn(dlg(p),'Discard private set').click()
  }
  const after=await state(),starts=host.requests.filter(r=>r.method==='POST'&&r.path.endsWith('/assistance/v1/practice')).map(r=>JSON.parse(r.body)).filter(v=>v.kind==='start')
  check('all three generation starts contain indexed topic and difficulty only, not a book or board data',starts.length===3&&starts.every(v=>v.examples.length===0&&!Object.hasOwn(v,'source_section_id')&&v.curriculum_topic_id==='descriptive-statistics'))
  check('private statistics work leaves classroom and participant frames unchanged',baseline.status===after.status&&baseline.active===after.active&&jobs.every(j=>!JSON.stringify(peer.frames).includes(j.job_id))&&!JSON.stringify(peer.frames).includes('yule-1911'))
  check('zero browser runtime exceptions or external book/API requests',errors.length===0&&host.requests.every(r=>r.origin===stack.webUrl),{errors})
  await writeFile(join(evidence,'result.json'),JSON.stringify({checks,errors,timings},null,2)+'\n')
  console.log('DESCRIPTIVE STATS REAL '+checks.length+'/'+checks.length,JSON.stringify(timings))
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
