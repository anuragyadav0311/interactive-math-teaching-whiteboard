/** Actual compiled teacher/peer private checked UI for rational closeout.
 * Synthetic inputs only, no provider, no public deployment. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Stack,apiRequest,FRONTEND_DIR,sleep } from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
process.env.VITE_INKPLOT_ASSISTANCE_UI='1'
const stack=new Stack(),errors=[],checks=[]
let browser
const watchdog=setTimeout(async()=>{console.error('S13 rational UI watchdog');try{await browser?.close();await stack.stop()}finally{process.exit(1)}},180000).unref()
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true})
const panel=p=>p.getByRole('dialog',{name:'Private math assistance'})
const check=(l,ok)=>{assert(ok,l);checks.push(l);console.log('PASS',l)}
async function until(predicate,label,ms=15000){const end=performance.now()+ms;while(performance.now()<end){const v=await predicate();if(v)return v;await sleep(30)}throw Error('Missing '+label)}
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_PLACE:'1',ASSISTANCE_HOSTED:'0',ASSISTANCE_IMAGE:'0',ASSISTANCE_INK:'0',ASSISTANCE_QUESTION_BANK:'0',ASSISTANCE_WORD_PROBLEM:'0'})
  await stack.start({frontendMode:'fastapi'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const password='Synthetic-S13-rational!2026'
  const teacher=await post('/auth/register',undefined,{name:'Synthetic S13 teacher',email:'s13rationalteacher@example.com',password})
  const viewer=await post('/auth/register',undefined,{name:'Synthetic S13 viewer',email:'s13rationalviewer@example.com',password})
  const room=await post('/rooms',teacher.access_token,{name:'Disposable rational private',subject:'Mathematics'}),invite=await post('/rooms/'+room.id+'/invitations',teacher.access_token)
  await post('/rooms/join',viewer.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+viewer.user.id+'/admit',teacher.access_token)
  async function open(actor){
    const page=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce'}),frames=[],requests=[]
    page.setDefaultTimeout(16000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(JSON.parse(payload))}))
    page.on('request',r=>{if(r.url().includes('/assistance/v1/'))requests.push(r.postData())})
    await page.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),actor.access_token)
    await page.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>frames.some(f=>f.payload?.joinReady),'real join')
    await page.locator('canvas.excalidraw__canvas.interactive').waitFor()
    return {page,frames,requests}
  }
  const h=await open(teacher),v=await open(viewer),p=h.page
  const radical='sqrt(361)+sqrt(4/49)',quotient='(5*x+7)/(x-6)',cancelled='(x^2-25)/(x-5)',invalid='sqrt(7)'
  check('actual teacher-only workspace; participant cannot request private calculations',await btn(v.page,'AI tools').count()===0&&v.requests.length===0)
  async function review(input,operation,variables,action){
    await btn(p,'AI tools').click();const work=panel(p);await work.waitFor()
    await work.getByLabel('Private formula').fill(input);await work.getByLabel('Operation',{exact:true}).selectOption(operation)
    const variable=work.getByLabel('Variables',{exact:true});await variable.fill(variables)
    await work.getByLabel('Real domain').selectOption('reals')
    await btn(work,'Review interpretation').click();await work.getByRole('region',{name:'Proposed interpretation'}).waitFor()
    assert.equal(await work.getByRole('region',{name:'Final answer'}).count(),0)
    await btn(work,action).click()
    return work
  }
  const answer=w=>w.getByRole('region',{name:'Final answer'})
  let w=await review(radical,'evaluate','','Evaluate');await answer(w).waitFor()
  check('reviewed exact rational square root renders 135/7, no automatic board mutation',await w.locator('.assist-final').textContent()==='135/7'&&await v.page.locator('.equation-card').count()===0)
  await w.getByText(/Checked steps/).click()
  check('actual UI shows independent exact radical proof',await answer(w).getByText(/Every radical is a nonnegative rational perfect square/).isVisible())
  await btn(p,'Close inspector').click()
  w=await review(quotient,'differentiate','x','Differentiate');await answer(w).waitFor()
  check('actual reviewed quotient derivative and original domain guard',await w.locator('.assist-final').textContent()==="f'(x) = -37/(x - 6)^2"&&await w.getByText('Excluded: x != 6',{exact:true}).isVisible())
  await btn(p,'Close inspector').click()
  w=await review(cancelled,'differentiate','x','Differentiate');await answer(w).waitFor()
  check('cancellation retains original excluded hole in teacher answer',await w.locator('.assist-final').textContent()==="f'(x) = 1"&&await w.getByText('Excluded: x != 5',{exact:true}).isVisible())
  await btn(p,'Close inspector').click()
  w=await review(invalid,'evaluate','','Evaluate');await w.getByText('Unsupported for exact checking',{exact:true}).waitFor()
  check('irrational unsupported input has no green checked claim',await answer(w).count()===0)
  const all=JSON.stringify(v.frames)
  check('all private formulas withheld from actual peer frames and equation objects',[radical,quotient,cancelled,invalid].every(x=>!all.includes(x))&&await v.page.locator('.equation-card').count()===0&&v.requests.length===0)
  check('no browser runtime errors',errors.length===0)
  console.log('S13 RATIONAL COMPILED UI '+checks.length+'/'+checks.length)
}finally{clearTimeout(watchdog);await browser?.close();await stack.stop()}
