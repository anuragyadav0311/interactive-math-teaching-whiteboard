/** One brief isolated headful-Chrome P06 visibility control. No manipulation
 * of visibility getters or synthetic visibility events, no owner browser
 * profile/window. Browser traffic is restricted to the synthetic loopback
 * origin by explicit proxy/no external DNS rules and request routing. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
import {createRoom,start,pen,eventOf,until,partialInkMetadata,syntheticIdDigest} from './board-delivery.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack();let ctx
const out=process.env.INKPLOT_P06_EVIDENCE
assert.ok(out,'explicit owned evidence directory required')
const trace=[],providerAttempts=[],sent=[],snapshots=[],errors=[]
const mark=(kind,g,p={},extra={})=>{const x={kind,g,sequence:trace.length+1,t:Math.round(performance.now()*1000)/1000,operation:syntheticIdDigest(p.operationId),boardRevision:p.version??p.revision??null,ink:partialInkMetadata(p.elements),...extra};trace.push(x);return x}
const live=a=>(a??[]).filter(e=>e.type==='freedraw'&&!e.isDeleted)
const content=a=>(a??[]).filter(e=>e.type==='freedraw').map(e=>[e.id,!!e.isDeleted,e.points]).sort((a,b)=>a[0].localeCompare(b[0]))
const same=(a,b)=>JSON.stringify(content(a))===JSON.stringify(content(b))
let result={status:'INCOMPLETE',trace,providerAttempts}
const stop=async()=>{await ctx?.close().catch(()=>{});await stack.stop()}
process.once('SIGTERM',async()=>{await stop();process.exit(15)})
const deadline=setTimeout(async()=>{await stop();process.exit(1)},60000).unref()
try{
 await mkdir(out,{recursive:true});await stack.start({frontendMode:'fastapi'})
 const profile=join(out,'isolated-headful-profile')
 ctx=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:false,viewport:{width:980,height:700},args:['--window-size=980,700','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-sync','--disable-component-update','--disable-quic','--disable-crash-reporter','--disable-breakpad','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],ignoreHTTPSErrors:false})
 // Reject all external page HTTP even before a network request can be sent.
 await ctx.route(u=>['http:','https:'].includes(u.protocol)&&u.origin!==stack.webUrl,async r=>{providerAttempts.push('external-request-blocked');await r.abort('blockedbyclient')})
 const writer=ctx.pages()[0]??await ctx.newPage();writer.on('pageerror',e=>errors.push(e.message))
 const accounts=await Promise.all(['owner','peer'].map(name=>apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'P06 Synthetic visibility '+name,email:'p06-visibility-'+name+'@example.com',password:'Synthetic-Visibility!42'}})))
 const [owner,peer]=accounts,room=await createRoom(stack,owner,peer,'P06 genuine tab lifecycle')
 const fixtureHost=new URL(stack.apiUrl).host
 let g=0,first=null,held=null
 await writer.addInitScript(()=>{window.__p06ActualVisibility=[];document.addEventListener('visibilitychange',()=>window.__p06ActualVisibility.push({state:document.visibilityState,event:'visibilitychange',t:performance.now()}))})
 await writer.routeWebSocket(u=>u.host===fixtureHost&&u.pathname.startsWith('/ws/rooms/'),ws=>{
  const connection=++g,server=ws.connectToServer(),pending=[]
  const forward=raw=>{
   const m=eventOf(raw),p=m?.payload;ws.send(raw)
   if(m?.type==='BOARD_SNAPSHOT')mark('snapshot-forwarded',connection,p)
   if(p?.joinReady)mark('join-ready-forwarded',connection,p)
   if(m?.type==='BOARD_ACK'){
    const event=mark('ack-forwarded',connection,p,{applied:!!p.applied,duplicate:!!p.duplicate})
    if(!first&&connection===1&&p.applied&&live(p.elements).some(el=>el.points.length>1))first={ws,connection,p,event}
   }
  }
  mark('socket-open',connection)
  ws.onMessage(raw=>{const m=eventOf(raw);if(m?.type==='BOARD_UPDATE'){mark('native-send',connection,m.payload);sent.push({connection,p:m.payload})}server.send(raw)})
  server.onMessage(raw=>{
   const m=eventOf(raw),p=m?.payload
   if(m?.type==='BOARD_SNAPSHOT'){snapshots.push({connection,p});mark('snapshot-received',connection,p)}
   if(p?.joinReady){mark('join-ready-received',connection,p);if(connection>1&&g===connection&&!held)held={connection,release:()=>{assert.equal(g,connection);held.released=true;for(const r of pending)forward(r);pending.length=0}}}
   if(connection>1&&connection<3&&held&&!held.released){pending.push(raw);return}
   forward(raw)
  })
 })
 // One isolated window, one normal app tab, one blank tab for an exact hidden
 // transition. No external sites, no repeated minimize/restore cycles.
 await start(writer,stack,room,owner);await writer.bringToFront()
 const initial=await writer.evaluate(()=>document.visibilityState);assert.equal(initial,'visible')
 await pen(writer)
 const from={x:510,y:330},middle={x:555,y:345},end={x:730,y:395}
 assert.ok(await writer.evaluate(({x,y})=>document.elementFromPoint(x,y)?.matches('canvas.excalidraw__canvas.interactive'),from))
 await writer.mouse.move(from.x,from.y);await writer.mouse.down();await writer.mouse.move(middle.x,middle.y,{steps:4})
 const acknowledged=await until(()=>first,'first actual acknowledged movement before visibility control',8000),id=live(acknowledged.p.elements).find(el=>el.points.length>1).id
 await writer.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 mark('close-requested',acknowledged.connection,acknowledged.p)
 await acknowledged.ws.close({code:1012,reason:'Synthetic visibility recovery'})
 for(let i=1;i<=10;i++){await writer.mouse.move(middle.x+(end.x-middle.x)*i/10,middle.y+(end.y-middle.y)*i/10);await writer.evaluate(()=>new Promise(r=>requestAnimationFrame(r)))}
 await writer.mouse.up();mark('offline-pen-up',g,{}, {movementEvents:10})
 const gate=await until(()=>held,'genuine new join receipt withheld',8000)
 const background=await ctx.newPage();await background.bringToFront();await sleep(150)
 let hidden=await writer.evaluate(()=>document.visibilityState)
 if(hidden!=='hidden')try{hidden=await until(async()=>{const s=await writer.evaluate(()=>document.visibilityState);return s==='hidden'?s:null},'genuine browser hidden state',1500)}catch{}
 await writer.bringToFront()
 let visible=await writer.evaluate(()=>document.visibilityState)
 if(visible!=='visible')try{visible=await until(async()=>{const s=await writer.evaluate(()=>document.visibilityState);return s==='visible'?s:null},'genuine browser restored visible state',1500)}catch{}
 const actualEvents=await writer.evaluate(()=>window.__p06ActualVisibility)
 result.visibility={initial,hidden,visible,actualEvents}
 await background.close()
 if(hidden!=='hidden'||visible!=='visible'){
   result.status='HELD_VISIBILITY_NOT_OBSERVED';result.reason='The headful browser did not report a genuine hidden then visible transition; no fabricated events.'
 }else{
   const states=actualEvents.map(e=>e.state),index=states.lastIndexOf('hidden')
   assert.ok(index>=0&&states.slice(index+1).includes('visible'),'actual browser visibilitychange events observed in order')
   assert.ok(!sent.some(x=>x.connection>acknowledged.connection),'no native replay while readiness withheld even across visibility lifecycle')
   gate.release();await writer.getByText('Live',{exact:true}).waitFor()
   const snapshot=snapshots.findLast(s=>s.connection===gate.connection);assert.ok(snapshot&&live(snapshot.p.elements).some(e=>e.id===id))
   const stored=await until(async()=>{
    const response=await writer.request.get(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}})
    if(!response.ok())return false
    const data=await response.json(),el=live(data.elements).find(e=>e.id===id),firstEl=live(acknowledged.p.elements).find(e=>e.id===id)
    const latest=sent.flatMap(x=>live(x.p.elements)).filter(e=>e.id===id).at(-1)
    return data.revision>0&&live(data.elements).length===1&&el&&latest&&el.points.length>firstEl.points.length&&JSON.stringify(el.points)===JSON.stringify(latest.points)&&data
   },'actual durable recovery after visibility transition',12000)
   // A cold read of this same synthetic lesson must preserve exact native ink.
   await writer.reload();await writer.getByText('Live',{exact:true}).waitFor()
   await until(()=>snapshots.some(s=>s.connection>gate.connection&&same(s.p.elements,stored.elements)),'actual cold snapshot after visible lifecycle',8000)
   assert.deepEqual(errors,[]);assert.equal(providerAttempts.length,0)
   result.status='PASS';result.durable={revision:stored.revision,ink:partialInkMetadata(stored.elements)}
 }
}catch(error){result.status='FAIL';result.failure=error.message;process.exitCode=1}
finally{
 clearTimeout(deadline);await stop();await writeFile(join(out,'result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log('P06_VISIBILITY',JSON.stringify({status:result.status,visibility:result.visibility??null,failure:result.failure??null,durable:result.durable??null}))
}
