/** Actual compiled source-backed finite arithmetic/geometric sequence exercise.
 * Synthetic isolated classroom, no providers, no live classroom data. */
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
const topic='finite-sequences',source='wentworth-1904-finite-sequences'
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
try{
  const env=stack.backendEnv.bind(stack);stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PRACTICE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0'})
  await stack.start({frontendMode:'fastapi'});browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const evidence=process.env.INKPLOT_SEQUENCE_EVIDENCE??join(stack.runDir,'sequences');await mkdir(evidence,{recursive:true})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body}),user=(name,email)=>post('/auth/register',undefined,{name,email,password:'SyntheticSequence-42!Only'})
  const owner=await user('Synthetic sequence teacher','sequence-owner@example.com'),guest=await user('Synthetic sequence participant','sequence-guest@example.com')
  const room=await post('/rooms',owner.access_token,{name:'Disposable finite sequence classroom',subject:'Mathematics'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token);await post('/rooms/join',guest.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  const open=async actor=>{const context=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce',acceptDownloads:true}),p=await context.newPage(),requests=[],frames=[],receipts=[];p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message));p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}));p.on('request',r=>requests.push({path:new URL(r.url()).pathname,origin:new URL(r.url()).origin,method:r.method(),body:r.postData()}));p.on('response',r=>{if(r.request().method()==='POST'&&r.url().endsWith('/assistance/v1/practice'))void r.json().then(x=>receipts.push(x)).catch(()=>{})})
    await p.addInitScript(token=>{localStorage.setItem('math-classroom-auth-token-v1',token);localStorage.setItem('math-classroom-theme','light')},actor.access_token);await p.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>frames.some(s=>JSON.parse(s).payload?.joinReady),'actual room join');await p.locator('canvas.excalidraw__canvas.interactive').waitFor();return {p,requests,frames,receipts}}
  const host=await open(owner),peer=await open(guest),p=host.p
  await btn(peer.p,'Board menu').click();check('participant cannot access private practice or request receipts',await btn(peer.p,'Similar practice questions…').count()===0&&peer.requests.every(r=>!r.path.includes('/assistance/v1/practice')));await peer.p.keyboard.press('Escape')
  const state=()=>apiRequest(stack.apiUrl,'GET','/rooms/'+room.id,{token:owner.access_token}),baseline=await state()
  await p.bringToFront();await btn(p,'Board menu').click();await btn(p,'Similar practice questions…').click();await dlg(p).waitFor()
  const picker=()=>dlg(p).getByRole('region',{name:'Generate by maths topic'})
  await picker().getByLabel('1. Maths branch').selectOption('algebra')
  const topics=await picker().getByLabel('2. Topic').locator('option').allTextContents()
  check('finite sequences available beside linear and quadratic equations',topics.includes('Finite sequences and sums')&&topics.includes('Linear equations')&&topics.includes('Quadratic equations'))
  await picker().getByLabel('1. Maths branch').selectOption('calculus')
  await picker().getByLabel('2. Topic').selectOption('calculus-series')
  check('infinite series and differential equations remain unavailable',await btn(picker(),'Generate private questions').isDisabled())
  const cases=[['Easy','arithmetic','8','-3','5','-4','10'],['Standard','geometric','3','0','4','0','3'],['Challenge','geometric','3/2','-1/2','4','-3/16','15/16']],jobs=[]
  async function edit(job,tier,kind,first,step,n,nth,total,mobile=false){
    await btn(card(p,1),'Edit').click();const editor=card(p,1).getByRole('region',{name:'Edit finite sequence question'});await editor.waitFor()
    check(tier+' editing invalidates prior answer and teacher export',await card(p,1).getByText('Editing · old key hidden').count()===1&&await btn(dlg(p),'Export private teacher review PDF').isDisabled())
    if(tier==='Challenge')await editor.getByLabel('Sequence type').selectOption(kind)
    const multiplier=editor.getByLabel(kind==='arithmetic'?'Common difference':'Common multiplier')
    if(mobile){
      await editor.getByLabel('Number of terms').fill('25');check('finite bound above 24 rejected before request',await btn(card(p,1),'Verify edited question').isDisabled())
      await editor.getByLabel('Number of terms').fill('4');await editor.getByLabel('First term').fill('1/0');check('zero denominator rejected before request',await btn(card(p,1),'Verify edited question').isDisabled())
    }
    await editor.getByLabel('First term').fill(first);await multiplier.fill(step);await editor.getByLabel('Number of terms').fill(n)
    check(tier+' bounded explicit sequence can be verified',await btn(card(p,1),'Verify edited question').isEnabled())
    if(mobile){
      await p.setViewportSize({width:390,height:844})
      const layout=await dlg(p).evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth})),heights=await editor.locator('input').evaluateAll(es=>es.map(e=>e.getBoundingClientRect().height))
      console.log('MOBILE_LAYOUT',JSON.stringify({layout,heights}));await dlg(p).screenshot({path:join(evidence,'sequence-mobile-edit.png')});
      check('390px sequence editor fits and controls remain usable',layout.width<=390&&layout.scroll<=layout.width+2&&heights.every(h=>h>=44),{layout,heights});await p.setViewportSize({width:1440,height:960})
    }
    await btn(card(p,1),'Verify edited question').click();await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
    const changed=await until(()=>host.receipts.findLast(v=>v.job_id===job.job_id&&v.status==='ready'&&v.items[0].revision>job.items[0].revision),'actual edited checked result')
    const proof=changed.items[0].keys[0].sequence_checked
    check(tier+' fresh exact term and partial sum',proof.nth===nth&&proof.sum===total&&proof.task.n===Number(n)&&proof.task.kind===kind)
    const answer=card(p,1).getByText('Private answer and checked steps',{exact:true})
    if(await answer.locator('..').getAttribute('open')===null)await answer.click()
    const cardText=await card(p,1).innerText()
    check(tier+' teacher displays independently checked exact term and sum',cardText.includes('Term '+n+' = '+nth)&&cardText.includes('Partial sum of '+n+(n==='1'?' term = ':' terms = ')+total)&&cardText.includes('Independent exact recurrence and finite accumulation agree.'))
    return {job:changed,cardText}
  }
  for(const args of cases){
    const [tier,kind,first,step,n,nth,total]=args
    await picker().getByLabel('1. Maths branch').selectOption('algebra');await picker().getByLabel('2. Topic').selectOption(topic);await picker().getByLabel('3. Difficulty').selectOption(tier);await picker().getByLabel('4. Number of questions').selectOption('5')
    if(tier==='Challenge')await dlg(p).screenshot({path:join(evidence,'sequence-topic.png')})
    const start=performance.now(),prior=host.receipts.length;await btn(picker(),'Generate private questions').focus();await p.keyboard.press('Enter')
    await dlg(p).getByRole('status').filter({hasText:'5 of 5 independently checked'}).waitFor({timeout:35000})
    let job=await until(()=>host.receipts.slice(prior).findLast(v=>v.curriculum_topic_id===topic&&v.tier===tier&&v.status==='ready'),'actual ready independent result')
    jobs.push(job);timings.push({tier,ms:Math.round(performance.now()-start),count:5})
    check(tier+' 5 original checked sequences from pinned 1904 section',job.source_section_id===source&&job.verified_count===5&&new Set(job.items.map(i=>JSON.stringify(i.problem.sequence))).size===5&&job.items.every(i=>i.problem.operation==='finite_sequence'&&i.keys[0].sequence_checked.kind==='finite_sequence_checked'))
    if(tier==='Challenge'){
      check('challenge includes rational AP and signed/zero/one GP rules',job.items.some(i=>i.problem.sequence.kind==='arithmetic')&&['-2','0','1','-1/2'].every(q=>job.items.some(i=>i.problem.sequence.step===q)))
      let edited=await edit(job,tier,'geometric','5/6','0','1','5/6','5/6',true);job=edited.job
      check('q=0 and n=1 explained without 0^0',edited.cardText.includes('The first term is a; no power or 0^0 is needed.'))
      edited=await edit(job,tier,'geometric','-5/6','1','4','-5/6','-10/3');job=edited.job
      check('q=1 constant sequence uses n times a',edited.cardText.includes('q = 1: every term equals a; S_n = n*a = -10/3.'))
      edited=await edit(job,tier,'arithmetic','-5/7','3/2','3','16/7','33/14');job=edited.job
      check('teacher can switch challenge to signed rational arithmetic',edited.cardText.includes('t_n = a + (n - 1)d'))
    }
    const changed=await edit(job,tier,kind,first,step,n,nth,total);job=changed.job
    if(tier==='Challenge'){
      await dlg(p).locator('.practice-curriculum-provenance summary').click()
      check('teacher provenance exact Wentworth 1904 printing',await dlg(p).getByText(/1904 printing/).count()===1&&await dlg(p).getByText(/explicit zero\/constant multiplier extension/).count()===1)
      await dlg(p).screenshot({path:join(evidence,'sequence-teacher-review.png')})
      const pending=p.waitForEvent('download');await btn(dlg(p),'Export private teacher review PDF').click();const pdf=await pending,tp=join(evidence,'sequence-teacher.pdf');await pdf.saveAs(tp)
      const teacher=execFileSync('pdftotext',[tp,'-'],{encoding:'utf8',timeout:15000}).replace(/\s+/g,' ')
      check('teacher PDF has exact negative term, fraction sum and 1904 source',teacher.includes('Term 4 = -3/16')&&teacher.includes('Partial sum of 4 terms = 15/16')&&teacher.includes('Wentworth')&&teacher.includes('1904'))
      await btn(dlg(p),'Preview student worksheet').click();const preview=p.getByRole('dialog',{name:'Student worksheet preview'});await preview.waitFor()
      check('student preview five finite questions only, no checked answers/source',await preview.locator('.student-worksheet-question').count()===5&&!(await preview.innerText()).match(/Term 4 =|Partial sum of 4 terms =|Wentworth|Independent exact recurrence/))
      const studentPending=p.waitForEvent('download');await btn(preview,'Download student worksheet PDF').click();const sf=await studentPending,sp=join(evidence,'sequence-student.pdf');await sf.saveAs(sp)
      const student=execFileSync('pdftotext',[sp,'-'],{encoding:'utf8',timeout:15000}).replace(/\s+/g,' ')
      check('student PDF has specified first term/multiplier and finite question only',student.includes('first term a = 3/2')&&student.includes('common multiplier q = -1/2')&&!/Term 4 =|Partial sum of 4 terms =|Wentworth|Independent exact recurrence/.test(student))
      await btn(preview,'Back to teacher review').click()
    }
    await btn(dlg(p),'Discard private set').click()
  }
  await btn(dlg(p),'Advanced options').click()
  const mix=dlg(p).locator('.practice-families')
  const choices=mix.getByRole('checkbox');for(let i=0;i<5;i++)if(!await choices.nth(i).isChecked())await choices.nth(i).check()
  check('five-question mix cannot select a sixth topic silently',await choices.nth(5).isDisabled()&&await dlg(p).getByText(/Choose up to 5 topics for 5 questions/).count()===1)
  const after=await state(),starts=host.requests.filter(r=>r.method==='POST'&&r.path.endsWith('/assistance/v1/practice')).map(r=>JSON.parse(r.body)).filter(v=>v.kind==='start')
  check('all three indexed requests contain topic only, no book or board data',starts.length===3&&starts.every(v=>v.examples.length===0&&!Object.hasOwn(v,'source_section_id')&&v.curriculum_topic_id===topic))
  check('private sequence work leaves classroom and peer unchanged',baseline.status===after.status&&baseline.active===after.active&&jobs.every(j=>!JSON.stringify(peer.frames).includes(j.job_id))&&!JSON.stringify(peer.frames).includes(source))
  check('no browser runtime errors or external book/API requests',errors.length===0&&host.requests.every(r=>r.origin===stack.webUrl),{errors})
  await writeFile(join(evidence,'result.json'),JSON.stringify({checks,errors,timings},null,2)+'\n')
  console.log('FINITE SEQUENCE REAL '+checks.length+'/'+checks.length,JSON.stringify(timings))
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
