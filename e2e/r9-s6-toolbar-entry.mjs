/** Final S6 toolbar glyph discoverability and accessible keyboard only.
 * The actual broader S6 workflow is tested by the other exact suites. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir,writeFile } from 'node:fs/promises'
import { Stack,apiRequest,FRONTEND_DIR,sleep } from './lib/stack.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const enabled=process.env.INKPLOT_S6_DISABLED!=='1'
process.env.VITE_INKPLOT_ASSISTANCE_UI=enabled?'1':'0'
const stack=new Stack(),checks=[]
let browser
const timeout=setTimeout(async()=>{try{await browser?.close();await stack.stop()}finally{process.exit(1)}},150000).unref()
const check=(name,ok,details={})=>{console.log(ok?'PASS':'FAIL',name,JSON.stringify(details));assert(ok,name);checks.push(name)}
const until=async(fn,label)=>{const end=performance.now()+12000;while(performance.now()<end){const v=await fn();if(v)return v;await sleep(40)}throw Error('Missing '+label)}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
try{
  const env=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1',ASSISTANCE_HOSTED:'0'})
  await stack.start({frontendMode:'fastapi'})
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
  const post=(path,token,body={})=>apiRequest(stack.apiUrl,'POST',path,{token,body})
  const owner=await post('/auth/register',undefined,{name:'Synthetic toolbar teacher',email:'s6toolbarhost@example.com',password:'Synthetic-S6-only!2026'})
  const guest=await post('/auth/register',undefined,{name:'Synthetic toolbar guest',email:'s6toolbarguest@example.com',password:'Synthetic-S6-only!2026'})
  const room=await post('/rooms',owner.access_token,{name:'Synthetic toolbar check',subject:'Math'})
  const invite=await post('/rooms/'+room.id+'/invitations',owner.access_token)
  await post('/rooms/join',guest.access_token,{token:invite.token});await post('/rooms/'+room.id+'/members/'+guest.user.id+'/admit',owner.access_token)
  await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+guest.user.id+'/permissions',{token:owner.access_token,body:{can_write:true}})
  async function open(actor){
    const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'}),frames=[],requests=[]
    p.on('websocket',ws=>ws.on('framereceived',({payload})=>{if(typeof payload==='string')frames.push(payload)}))
    p.on('request',r=>requests.push([r.method(),new URL(r.url()).pathname]))
    await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),actor.access_token)
    await p.goto(stack.webUrl+'/classroom/'+room.room_code)
    await until(()=>frames.some(f=>JSON.parse(f).payload?.joinReady),'real room join')
    return {p,requests}
  }
  const host=await open(owner),peer=await open(guest)
  const evidence=process.env.INKPLOT_S6_EVIDENCE??join(stack.runDir,'toolbar');await mkdir(evidence,{recursive:true})
  if(enabled){
    const assist=btn(host.p,'Math assist');await assist.waitFor()
    const glyph=locator=>locator.locator('svg path').first().getAttribute('d')
    const math=await glyph(assist),equation=await glyph(btn(host.p,'Insert equation'))
    check('actual compiled host toolbar has distinct existing glyph for Math assist and unchanged Sigma Insert equation',await assist.count()===1&&math&&equation&&math!==equation&&await btn(peer.p,'Math assist').count()===0,{math,equation})
    await host.p.locator('.math-toolbar').screenshot({path:join(evidence,'compiled-toolbar.png')})
    await assist.focus();await host.p.keyboard.press('Enter')
    const panel=host.p.getByRole('dialog',{name:'Private math assistance'});await panel.waitFor()
    await until(()=>host.p.evaluate(()=>document.activeElement?.tagName==='TEXTAREA'),'private textarea autofocus')
    await host.p.keyboard.press('Escape');await panel.waitFor({state:'hidden'})
    await until(()=>host.p.evaluate(()=>document.activeElement?.getAttribute('aria-label')==='Math assist'),'opener focus return')
    check('actual compiled distinct action opens with Enter, focuses textarea and restores labelled opener on Escape',host.requests.every(([method,path])=>!path.includes('/assistance/v1/')||method==='GET')&&peer.requests.every(([,path])=>!path.includes('/assistance/v1/')))
  }else{
    await sleep(500)
    check('final compiled ordinary toolbar has existing equation but no Math assist and zero private requests',await btn(host.p,'Insert equation').count()===1&&await btn(host.p,'Math assist').count()===0&&host.requests.every(([,path])=>!path.includes('/assistance/v1/')))
  }
  await writeFile(join(evidence,'result.json'),JSON.stringify({checks,enabled},null,2))
}finally{clearTimeout(timeout);await browser?.close();await stack.stop()}
