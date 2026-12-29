/** Actual compiled private bank attribution boundary, with exact known
 * synthetic classroom and deliberate local-response tampering only. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const indexed=!process.argv.includes('--legacy')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),checks=[],errors=[];let browser,evidence
const until=async(fn,name,ms=20000)=>{const end=performance.now()+ms;while(performance.now()<end){const result=await fn();if(result)return result;await sleep(40)}throw Error('Missing '+name)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const check=(name,ok,detail={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(detail));assert(ok,name);checks.push(name)}
const KEY='P09_PRIVATE_KEY_CANARY_981743',REVIEW='P09_PRIVATE_REVIEW_CANARY_621009'
const deadline=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},150000).unref()
try{
 const env=stack.backendEnv.bind(stack);stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PRACTICE:'1',ASSISTANCE_QUESTION_BANK:'1',ASSISTANCE_QUESTION_BANK_INDEXED:indexed?'1':'0',ASSISTANCE_HOSTED:'0'})
 await stack.start({frontendMode:'fastapi'})
 evidence=process.env.INKPLOT_P09_BANK_EVIDENCE||join(stack.runDir,'p09-bank');await mkdir(evidence,{recursive:true})
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
 const owner=await post('/auth/register',undefined,{name:'Synthetic P09 bank owner',email:'p09-bank@example.com',password:'SyntheticBankOnly-57!2026'})
 const room=await post('/rooms',owner.access_token,{name:'Disposable P09 bank provenance',subject:'Mathematics'})
 const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',acceptDownloads:true})
 const frames=[],requests=[];p.on('pageerror',e=>errors.push(e.message));p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}));p.on('request',r=>requests.push({url:r.url(),method:r.method()}))
 await p.addInitScript(token=>localStorage.setItem('math-classroom-auth-token-v1',token),owner.access_token);await p.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>frames.some(f=>f.payload?.joinReady),'actual room')
 await btn(p,'Board menu').click();await btn(p,'Similar practice questions…').click()
 const bank=p.getByRole('region',{name:'Source question bank'});await bank.waitFor()
 await bank.getByLabel('Question bank maths branch').selectOption('calculus');await bank.getByLabel('Question bank topic').selectOption('powers');await bank.getByLabel('Question bank difficulty').selectOption('Easy');await bank.getByLabel('Question bank count').selectOption('1')
 const endpoint=indexed?'**/question-bank/v2':'**/question-bank'
 let mode='rights',last=null
 await p.route(endpoint,async route=>{
   if(route.request().method()!=='POST'){await route.continue();return}
   const response=await route.fetch()
   const body=await response.json();assert(response.ok()&&body.questions.length===1)
   last=body.questions[0].source
   const changed=structuredClone(body)
   if(mode==='rights')changed.questions[0].source.rights='Unreviewed license / P09 synthetic tamper'
   else if(mode==='edition')changed.questions[0].source.edition='Unreviewed modern edition'
   else {changed.questions[0].answer.push(KEY);changed.questions[0].review_note=REVIEW}
   await route.fulfill({response,json:changed})
 })
 for(const kind of ['rights','edition']){
   mode=kind;await btn(bank,'Retrieve stored questions').click()
   await bank.getByRole('alert').waitFor()
   check('actual '+kind+' tampered known-source response fails closed',last.title==='Calculus Made Easy'&&/Invalid or unavailable reviewed question bank/i.test(await bank.getByRole('alert').innerText())&&await btn(bank,'Preview student worksheet').count()===0&&await btn(bank,'Export private teacher review PDF').count()===0)
   await p.screenshot({path:join(evidence,'refused-'+kind+'.png')})
 }
 mode='canary';await btn(bank,'Retrieve stored questions').click();await bank.getByText(/1 of 1 stored exercises retrieved/).waitFor()
 check('exact current reviewed edition recovers actual stored retrieval without duplicate exclusions',last.title==='Calculus Made Easy'&&await btn(bank,'Preview student worksheet').isEnabled())
 await btn(bank,'Show private answer key').click()
 check('teacher-only actual response canaries present only in the private review',await bank.getByText(KEY,{exact:true}).count()===1&&await bank.getByText(REVIEW,{exact:true}).count()===1)
 async function pdf(button,tag){
   const dl=p.waitForEvent('download');await button.click();const file=join(evidence,tag+'.pdf');await(await dl).saveAs(file)
   execFileSync('pdftoppm',['-f','1','-l','1','-png','-scale-to','1200',file,join(evidence,tag)],{timeout:20000})
   return {text:execFileSync('pdftotext',[file,'-'],{encoding:'utf8'}),meta:execFileSync('pdfinfo',[file],{encoding:'utf8'})}
 }
 const teacher=await pdf(btn(bank,'Export private teacher review PDF'),'teacher')
 check('actual private teacher PDF contains both private canaries, original title/author and no canary metadata',teacher.text.includes(KEY)&&teacher.text.includes(REVIEW)&&teacher.text.includes('Calculus Made Easy')&&teacher.text.includes('Silvanus P. Thompson')&&!teacher.meta.includes(KEY)&&!teacher.meta.includes(REVIEW))
 await btn(bank,'Preview student worksheet').click();const student=p.locator('.student-worksheet-preview[aria-label="Student worksheet preview"]');await student.waitFor()
 check('actual student preview contains exact public attribution without answer or reviewer canary',await student.getByText(/Calculus Made Easy/).count()>0&&!((await student.innerText()).includes(KEY)||(await student.innerText()).includes(REVIEW))&&await p.getByText(KEY,{exact:true}).count()===0)
 const plain=await pdf(btn(student,'Download student worksheet PDF'),'student')
 check('actual student PDF contains correct known source, title/author, and no answer/reviewer canaries in extracted text or metadata',plain.text.includes('Calculus Made Easy')&&plain.text.includes('Silvanus P. Thompson')&&!plain.text.includes(KEY)&&!plain.text.includes(REVIEW)&&!plain.meta.includes(KEY)&&!plain.meta.includes(REVIEW))
 check('actual work remains private, no external requests or live board publication',requests.every(r=>new URL(r.url).origin===new URL(stack.webUrl).origin)&&!frames.some(f=>f.payload?.elements?.some(e=>!e.isDeleted))&&errors.length===0)
 console.log('P09 BANK PROVENANCE',indexed?'indexed':'legacy',checks.length+'/'+checks.length)
}finally{if(evidence)await writeFile(join(evidence,'result.json'),JSON.stringify({checks,indexed,errors},null,2)+'\n');clearTimeout(deadline);await browser?.close();await stack.stop()}
