/** Real isolated editor image delivery lifecycle regression (dev module timing
 * instrumentation only to observe the actual mounted API; never ships to product).
 * Images use synthetic 48px solid PNGs. No production data or services.
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { Stack, apiRequest, FRONTEND_DIR } from './lib/stack.mjs'
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(FRONTEND_DIR,'.pw-browsers')
const {chromium,webkit} = createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const useWebKit=process.env.INKPLOT_IMAGE_WEBKIT==='1'
const stack = new Stack()
let browser
let browserImageUploads=0
const fileId = 'isolated-fixture-image'
const wait = ms => new Promise(r=>setTimeout(r,ms))
function pngChunk(type,data){
  let crc=0xffffffff;const body=Buffer.concat([Buffer.from(type),data])
  for(const byte of body){crc^=byte;for(let bit=0;bit<8;bit++)crc=crc&1?(crc>>>1)^0xedb88320:crc>>>1}
  const length=Buffer.alloc(4),sum=Buffer.alloc(4);length.writeUInt32BE(data.length);sum.writeUInt32BE((crc^0xffffffff)>>>0)
  return Buffer.concat([length,body,sum])
}
function pngData([r,g,b]){
  const raw=Buffer.alloc(48*(48*4+1))
  for(let y=0;y<48;y++)for(let x=0;x<48;x++){const i=y*(48*4+1)+1+x*4;raw[i]=r;raw[i+1]=g;raw[i+2]=b;raw[i+3]=255}
  const h=Buffer.alloc(13);h.writeUInt32BE(48);h.writeUInt32BE(48,4);h[8]=8;h[9]=6
  return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',h),pngChunk('IDAT',deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]).toString('base64')
}
const magenta=pngData([255,0,255]),cyan=pngData([0,255,255])
function element(id){return {type:'image',id,fileId,x:120,y:120,width:300,height:300,angle:0,strokeColor:'transparent',backgroundColor:'transparent',fillStyle:'solid',strokeWidth:1,strokeStyle:'solid',roughness:0,opacity:100,groupIds:[],frameId:null,roundness:null,seed:424242,version:1,versionNonce:424242,isDeleted:false,boundElements:[],updated:1700000000000,link:null,locked:false,status:'saved',scale:[1,1],crop:null}}
async function register(name,email){return apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name,email,password:'SyntheticFixture23!'}})}
async function seed(host,name,imageId,dataURL){
  const room=await apiRequest(stack.apiUrl,'POST','/rooms',{token:host.access_token,body:{name,subject:'Mathematics'}})
  await apiRequest(stack.apiUrl,'POST',`/rooms/${room.room_code}/lesson/files`,{token:host.access_token,body:{file_id:fileId,data_url:dataURL}})
  const lesson=await apiRequest(stack.apiUrl,'PUT',`/rooms/${room.room_code}/lesson`,{token:host.access_token,body:{elements:[element(imageId)],equations:[],graphs:[],graph_annotations:[],notes:'',schema_version:3,base_revision:0}})
  assert.deepEqual(lesson.missing_file_ids,[]);return room
}
async function admit(host,peer,room){
  const invite=await apiRequest(stack.apiUrl,'POST',`/rooms/${room.id}/invitations`,{token:host.access_token,body:{}})
  await apiRequest(stack.apiUrl,'POST','/rooms/join',{token:peer.access_token,body:{token:invite.token}})
  await apiRequest(stack.apiUrl,'POST',`/rooms/${room.id}/members/${peer.user.id}/admit`,{token:host.access_token,body:{}})
}
async function context(actor){
  const ctx=await browser.newContext({viewport:{width:1440,height:900}})
  ctx.on('request',request=>{if(request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/lesson/files'))browserImageUploads++})
  await ctx.addInitScript(token=>{
    localStorage.setItem('math-classroom-auth-token-v1',token)
    window.__imageFixtureObserve = (cb,api) => {window.__imageFixtureAPI=api;cb?.(api)}
  }, actor.access_token)
  await ctx.route('**/src/components/Whiteboard/ExcalidrawWrapper.tsx*',async route=>{
    const response=await route.fetch(),body=await response.text()
    const marker=/excalidrawAPI:\s*onExcalidrawAPI\b/g
    assert.equal([...body.matchAll(marker)].length,1)
    await route.fulfill({response,body:body.replace(marker,'excalidrawAPI: (api) => window.__imageFixtureObserve(onExcalidrawAPI, api)')})
  })
  return ctx
}
async function open(page,room,elementId){
  await page.goto(stack.webUrl+'/classroom/'+room.room_code)
  await page.getByText('Live',{exact:true}).waitFor()
  await page.waitForFunction(id=>window.__imageFixtureAPI?.getSceneElementsIncludingDeleted().some(e=>e.id===id&&!e.isDeleted),elementId)
}
const snapshot=(page,id)=>page.evaluate(({id,fileId})=>{
  const api=window.__imageFixtureAPI
  return {referenced:!!api?.getSceneElementsIncludingDeleted().some(e=>e.id===id&&!e.isDeleted),cached:api?.getFiles()[fileId]?.dataURL??null,canvas:!!document.querySelector('.excalidraw canvas')}
},{id,fileId})
async function settle(page){await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))}
async function holdRead(page,room){
  const url=stack.apiUrl+`/rooms/${room.room_code}/lesson/files/${fileId}`
  let unblock,observed,settled
  const blocked=new Promise(r=>unblock=r),seen=new Promise(r=>observed=r),done=new Promise(r=>settled=r)
  const record={seen:false,aborted:false,fulfilled:false}
  page.on('requestfailed',req=>{if(req.url()===url)record.aborted=true})
  await page.route(url,async route=>{
    try {
      // Hold an actual authenticated successful response, not a simulated fake.
      const response=await route.fetch();assert.equal(response.status(),200)
      record.seen=true;observed()
      await blocked
      try{await route.fulfill({response});record.fulfilled=true}catch{record.aborted=true}
    }finally{settled()}
  })
  return {record,async wait(){let timer;try{await Promise.race([seen,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('no actual image read to hold')),15_000)})])}finally{clearTimeout(timer)}},
    async release(){unblock();let timer;try{await Promise.race([done,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('held route not settled')),10_000)})])}finally{clearTimeout(timer)}}
  }
}
const timer=setTimeout(async()=>{console.error('Image lifecycle watchdog');await browser?.close();await stack.stop();process.exit(1)},5*60_000).unref()
try{
  await stack.start()
  const host=await register('Synthetic image host','image-lifecycle-host@example.com')
  const viewer=await register('Synthetic image viewer','image-lifecycle-viewer@example.com')
  const cleared=await seed(host,'Image lifecycle clear','clear-image',magenta)
  const from=await seed(host,'Image lifecycle room A','old-image',magenta)
  const target=await seed(host,'Image lifecycle room B','new-image',cyan)
  const revoked=await seed(host,'Image lifecycle remove','revoked-image',magenta)
  const accountRoom=await seed(host,'Image lifecycle account','account-image',magenta)
  await admit(host,viewer,revoked)
  browser=useWebKit?await webkit.launch({headless:true}):await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,channel:process.env.CHROME_PATH?undefined:'chrome',headless:true,args:['--disable-breakpad','--disable-crash-reporter']})
  const owner=await context(host)
  // Same-browser, same-account tabs: one has the real bytes, one has the
  // same authoritative image while its real read is awaiting delivery.
  const a=await owner.newPage(),b=await owner.newPage()
  await open(a,cleared,'clear-image')
  await a.waitForFunction(id=>Boolean(window.__imageFixtureAPI?.getFiles()[id]),fileId)
  await a.waitForFunction(()=>{
    const canvas=document.querySelector('canvas.excalidraw__canvas.static')||document.querySelector('canvas.excalidraw__canvas')
    if(!canvas)return false
    const data=canvas.getContext('2d',{willReadFrequently:true}).getImageData(0,0,canvas.width,canvas.height).data
    let count=0
    for(let i=0;i<data.length;i+=4)if(data[i]>240&&data[i+1]<16&&data[i+2]>240&&data[i+3]>240)count++
    return count>2000
  })
  console.log('PASS actual restored image paints more than 2000 magenta canvas pixels',useWebKit?'managed WebKit':'Chromium')
  const clearHold=await holdRead(b,cleared)
  try{
    await open(b,cleared,'clear-image');await clearHold.wait()
    assert.equal((await snapshot(b,'clear-image')).cached,null)
    await a.getByRole('button',{name:'Board menu',exact:true}).click()
    await a.getByText('Clear board…',{exact:true}).click()
    const dialog=a.getByRole('dialog',{name:'Clear the board?'})
    await dialog.getByRole('checkbox',{name:/I understand/}).check()
    await dialog.getByRole('button',{name:'Clear board',exact:true}).click()
    await dialog.waitFor({state:'hidden'})
    await b.waitForFunction(()=>!window.__imageFixtureAPI?.getSceneElementsIncludingDeleted().some(e=>e.id==='clear-image'&&!e.isDeleted))
    await clearHold.release();await settle(b)
    const after=await snapshot(b,'clear-image')
    assert(!after.referenced&&!after.cached)
    const lesson=await apiRequest(stack.apiUrl,'GET',`/rooms/${cleared.room_code}/lesson`,{token:host.access_token})
    assert.equal(lesson.elements.length,0)
    console.log('PASS actual authorized Clear on same-account tab: late image read cannot hydrate the cleared board; durable board empty',JSON.stringify(clearHold.record))
  }finally{await a.close();await b.close()}
  // Same file ID in another room is not cache authority. Old magenta bytes
  // remain withheld while the actual dashboard navigation opens room B.
  const p=await owner.newPage(),switchHold=await holdRead(p,from)
  try{
    await open(p,from,'old-image');await switchHold.wait()
    await p.locator('.lesson-save-dot.dot-loaded, .lesson-save-dot.dot-saved').waitFor()
    assert.equal((await snapshot(p,'old-image')).cached,null)
    await p.getByRole('link',{name:'Back to classrooms'}).click()
    await p.getByRole('listitem').filter({has:p.getByRole('heading',{name:'Image lifecycle room B',exact:true})}).getByRole('link',{name:'Open room',exact:true}).click()
    await p.waitForFunction(id=>window.__imageFixtureAPI?.getSceneElementsIncludingDeleted().some(e=>e.id===id&&!e.isDeleted),'new-image')
    await p.waitForFunction(({fileId,cyan})=>window.__imageFixtureAPI?.getFiles()[fileId]?.dataURL===cyan,{fileId,cyan})
    await switchHold.release();await settle(p)
    const fresh=await snapshot(p,'new-image'),old=await snapshot(p,'old-image')
    assert(fresh.referenced&&fresh.cached===cyan&&!old.referenced)
    console.log('PASS actual room switch with same file ID and different bytes: late old-room image cannot replace new-room cache',JSON.stringify(switchHold.record))
  }finally{await p.close()}
  // Actual backend membership removal while a viewer's authenticated file
  // response is held. No explicit grant is broadened by the test.
  const readers=await context(viewer),v=await readers.newPage(),removeHold=await holdRead(v,revoked)
  try{
    await open(v,revoked,'revoked-image');await removeHold.wait()
    assert.equal((await snapshot(v,'revoked-image')).cached,null)
    await apiRequest(stack.apiUrl,'DELETE',`/rooms/${revoked.id}/members/${viewer.user.id}`,{token:host.access_token})
    await v.getByText(/You were removed from this session/).waitFor()
    await removeHold.release()
    const current=await snapshot(v,'revoked-image')
    assert(!current.canvas&&!current.cached)
    const forbidden=await fetch(stack.apiUrl+`/rooms/${revoked.room_code}/lesson/files/${fileId}`,{headers:{Authorization:'Bearer '+viewer.access_token}})
    assert([403,404].includes(forbidden.status))
    console.log('PASS actual membership removal retires in-flight image; no canvas/cache delivery, future file access denied',JSON.stringify(removeHold.record),forbidden.status)
  }finally{await readers.close()}
  // Use the actual session service shared by sign-in and cross-tab auth
  // transitions; the old viewer is not admitted to this room. The current
  // account changes while the same page's real authenticated response waits.
  const accountContext=await context(host),accountPage=await accountContext.newPage(),accountHold=await holdRead(accountPage,accountRoom)
  try{
    await open(accountPage,accountRoom,'account-image');await accountHold.wait()
    assert.equal((await snapshot(accountPage,'account-image')).cached,null)
    await accountPage.evaluate(async token=>{
      const {setStoredAuthToken}=await import('/src/services/session.ts')
      setStoredAuthToken(token)
    },viewer.access_token)
    await accountPage.locator('.excalidraw canvas').first().waitFor({state:'detached'})
    await accountHold.release()
    const current=await snapshot(accountPage,'account-image')
    assert(!current.canvas&&!current.cached)
    console.log('PASS actual account-session transition aborts old authenticated image and does not render it for new account',JSON.stringify(accountHold.record))
  }finally{await accountContext.close()}
  assert.equal(browserImageUploads,0,'hydrating stored images must not re-upload them, including after Clear, room switch, removal and account change')
  console.log('IMAGE_HYDRATION_LIFECYCLE_PASS 4/4 plus real paint, engine =',useWebKit?'WebKit':'Chromium',', browser image uploads =',browserImageUploads)
}finally{clearTimeout(timer);await browser?.close().catch(()=>{});await stack.stop()}
