/** P06 local-only actual browser recovery trials. Existing board-delivery
 * predicates are unchanged; the held cohort invokes those original checks.
 * Synthetic identifiers are hashed in saved evidence; no coordinates, tokens,
 * raw scenes, invitation codes or unrelated storage entries are recorded. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile,appendFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {Stack,apiRequest,FRONTEND_DIR,sleep} from './lib/stack.mjs'
import {verify,verifyOfflineDurable,createRoom,start,pen,eventOf,until,draftRows,
 installPartialRecoveryDiagnostic,partialInkMetadata,partialRowMetadata,syntheticIdDigest} from './board-delivery.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),viewport={width:1440,height:900},password='Synthetic-P06-Only!42'
const cohort=process.env.INKPLOT_P06_COHORT??'both',count=Number(process.env.INKPLOT_P06_CASE_LIMIT??30),offset=Number(process.env.INKPLOT_P06_CASE_OFFSET??0)
assert(['ordinary','held','both','controls'].includes(cohort)&&Number.isSafeInteger(count)&&count>=1&&count<=30&&Number.isSafeInteger(offset)&&offset>=0&&offset+count<=30)
let browser
const liveInk=elements=>(elements??[]).filter(e=>e.type==='freedraw'&&!e.isDeleted)
const content=elements=>(elements??[]).filter(e=>e.type==='freedraw').map(e=>[e.id,Boolean(e.isDeleted),e.points]).sort((a,b)=>a[0].localeCompare(b[0]))
const readLesson=async(page,room,owner)=>{
 const response=await page.request.get(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token},timeout:3000})
 return response.ok()?{status:response.status(),...await response.json()}:{status:response.status(),revision:null,elements:[]}
}
const metaLesson=lesson=>({status:lesson.status,revision:lesson.revision??null,ink:partialInkMetadata(lesson.elements)})
const subset=(element,id)=>element?.id===id&&!element.isDeleted
const prefixEqual=(full,short)=>JSON.stringify(full.points.slice(0,short.points.length))===JSON.stringify(short.points)
const sameInk=(a,b)=>JSON.stringify(content(a))===JSON.stringify(content(b))
const redactedTrace=(kind,generation,p={},extra={})=>({kind,generation,t:Math.round(performance.now()*1000)/1000,operation:syntheticIdDigest(p.operationId),
 boardRevision:Number.isSafeInteger(p.version)?p.version:Number.isSafeInteger(p.revision)?p.revision:null,epoch:syntheticIdDigest(p.epoch),
 lease:syntheticIdDigest(p.annotationLease??p.joinReady?.lease),revisions:p.recovery?.revisions??p.joinReady?.recovery?.revisions??null,ink:partialInkMetadata(p.elements),...extra})
/** Acquire a short write lock against the Stack-created, isolated SQLite file.
 * It never executes a schema change/write nor touches the real classroom DB. */
async function slowDbLock(){
 const db=join(stack.runDir,'e2e.db');assert.equal(stack.databaseUrl,'sqlite:///'+db)
 const child=spawn('python3',['-B','-c','import sqlite3,sys,time; c=sqlite3.connect(sys.argv[1],timeout=2); c.execute("BEGIN IMMEDIATE"); print("LOCKED",flush=True); time.sleep(0.8); c.rollback(); c.close(); print("RELEASED",flush=True)',db],{stdio:['ignore','pipe','pipe']})
 let buf='';const done=new Promise((res,rej)=>{child.once('error',rej);child.once('exit',code=>code===0&&buf.includes('RELEASED')?res():rej(Error('Synthetic DB lock exit '+code)))})
 await new Promise((res,rej)=>{const t=setTimeout(()=>rej(Error('synthetic DB lock not acquired')),3000);child.once('error',rej);child.once('exit',()=>{clearTimeout(t);rej(Error('DB lock exited before acquired'))});child.stdout.on('data',b=>{buf+=b.toString();if(buf.includes('LOCKED')){clearTimeout(t);res()}})})
 return {done,child}
}
async function ordinary({owner,peer,iteration,throttle,audit}){
 const room=await createRoom(stack,owner,peer,'P06 ordinary partial '+iteration),writerContext=await browser.newContext({viewport}),writer=await writerContext.newPage(),observer=await browser.newPage({viewport})
 const trace=audit.trace=[],sent=[],peerBoards=[],snapshots=[],acks=[],errors=[],stages=audit.stages=[]
 const mark=(kind,generation,p={},extra={})=>{const row=redactedTrace(kind,generation,p,extra);row.sequence=trace.length+1;trace.push(row);return row}
 const observation=async(label)=>{const local=(await draftRows(writer,owner,room)).map(d=>partialRowMetadata(d,owner,room)),durable=await readLesson(writer,room,owner)
   stages.push({label,local,durable:metaLesson(durable),peer:partialInkMetadata(peerBoards.at(-1)),sequence:trace.length});return {local,durable}}
 const fixtureHost=new URL(stack.apiUrl).host
 await writer.addInitScript(installPartialRecoveryDiagnostic,{ownerId:owner.user.id,roomCode:room.room_code})
 let generation=0,firstAck=null,allowSave,sawPut=false,saveReply=null,stepSession,background,lock
 const writeBarrier=new Promise(res=>{allowSave=res})
 for(const page of [writer,observer])page.on('pageerror',e=>errors.push(e.message))
 observer.on('websocket',socket=>socket.on('framereceived',({payload})=>{const m=eventOf(payload);if(['BOARD_UPDATE','BOARD_SNAPSHOT'].includes(m?.type))peerBoards.push(m.payload.elements)}))
 writer.on('response',r=>{if(new URL(r.url()).pathname.endsWith('/lesson')){const req=r.request();if(req.method()==='PUT'){const q=mark('lesson-response',generation,{}, {status:r.status(),baseRevision:req.postDataJSON().base_revision});if(!saveReply)saveReply=q}else if(req.method()==='GET')mark('lesson-read-response',generation,{}, {status:r.status()})}})
 try{
  await writer.route(url=>url.host===fixtureHost&&url.pathname.endsWith('/lesson'),async route=>{
   if(route.request().method()==='PUT'){const body=route.request().postDataJSON();sawPut=true;mark('lesson-put-held',generation,{elements:body.elements},{baseRevision:body.base_revision});await writeBarrier;mark('lesson-put-released',generation,{elements:body.elements},{baseRevision:body.base_revision})}
   await route.continue()
  })
  await writer.routeWebSocket(url=>url.host===fixtureHost&&url.pathname.startsWith('/ws/rooms/'),ws=>{
   const g=++generation,server=ws.connectToServer();mark('socket-open',g)
   ws.onMessage(raw=>{const m=eventOf(raw);if(m?.type==='BOARD_UPDATE'){const event=mark('native-send',g,m.payload);sent.push({g,payload:m.payload,event})}server.send(raw)})
   server.onMessage(raw=>{
    const m=eventOf(raw),p=m?.payload
    if(m?.type==='BOARD_SNAPSHOT'){snapshots.push({g,items:p.elements});mark('snapshot-received',g,p)}
    if(p?.joinReady)mark('join-ready-received',g,p)
    if(m?.type==='BOARD_ACK'){const event=mark('ack-received',g,p,{duplicate:!!p.duplicate,applied:!!p.applied});acks.push({g,p,event})}
    ws.send(raw)
    if(m?.type==='BOARD_SNAPSHOT')mark('snapshot-forwarded',g,p)
    if(p?.joinReady)mark('join-ready-forwarded',g,p)
    if(m?.type==='BOARD_ACK'){
     const forwarded=mark('ack-forwarded',g,p,{duplicate:!!p.duplicate,applied:!!p.applied})
     if(!firstAck&&g===1&&p.applied===true&&liveInk(p.elements).some(el=>el.points.length>1))firstAck={g,p,ws,forwarded}
    }
   })
  })
  if(throttle>1){stepSession=await writer.context().newCDPSession(writer);await stepSession.send('Emulation.setCPUThrottlingRate',{rate:throttle})}
  const initial=writer.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/lesson')&&r.request().method()==='GET')
  await Promise.all([start(writer,stack,room,owner),start(observer,stack,room,peer),initial])
  await pen(writer)
  assert.ok(await writer.evaluate(()=>document.elementFromPoint(620,405)?.matches('canvas.excalidraw__canvas.interactive')))
  await writer.mouse.move(620,405);await writer.mouse.down();await writer.mouse.move(665,416,{steps:4})
  const first=await until(()=>firstAck,'genuine first movement ACK actually forwarded to the writer')
  const initialInk=liveInk(first.p.elements).find(el=>el.points.length>1),id=initialInk.id
  // Let the genuine ACK already forwarded be processed in the originating
  // page (two real animation frames); no premature disconnection from send.
  await writer.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
  await until(()=>peerBoards.some(board=>liveInk(board).some(el=>el.id===id&&el.points.length>=initialInk.points.length)),'initial live authoritative movement at true peer')
  await observation('first-acknowledged-movement')
  mark('close-requested',first.g,first.p)
  await first.ws.close({code:1012,reason:'Synthetic ordinary partial loss'})
  // No artificial join hold in this cohort. Actual pointer-up while offline,
  // with/without new points, must survive an independently timed reconnect.
  const extra=iteration%6!==0
  if(extra){for(let i=1;i<=10;i++){await writer.mouse.move(665+(802-665)*i/10,416+(446-416)*i/10);await writer.evaluate(()=>new Promise(r=>requestAnimationFrame(r)))}}
  await writer.mouse.up()
  const up=mark('offline-pen-up',generation,{}, {movementEvents:extra?10:0})
  assert.equal(up.generation,first.g,'pen-up occurred before the real next socket opened')
  await observation('outage-pen-up-before-join-or-save')
  await until(()=>trace.find(q=>q.generation>first.g&&q.kind==='join-ready-forwarded'),'real ordinary second socket and its matching join-ready')
  await writer.getByText('Live',{exact:true}).waitFor()
  const snapshot=snapshots.findLast(s=>s.g>first.g);assert.ok(snapshot)
  const serverInk=liveInk(snapshot.items).find(el=>el.id===id)
  assert.ok(serverInk&&prefixEqual(serverInk,initialInk),'new authority snapshot retains first acknowledged points')
  const resumed=trace.find(q=>q.generation>first.g&&q.kind==='native-send')
  if(resumed){assert.ok(trace.some(q=>q.generation===resumed.generation&&q.kind==='snapshot-forwarded'&&q.sequence<resumed.sequence));assert.ok(trace.some(q=>q.generation===resumed.generation&&q.kind==='join-ready-forwarded'&&q.sequence<resumed.sequence),'new native work cannot leave before matching join-ready')}
  await observation('actual-ordinary-join')
  // Headless browser may expose actual tab visibility; observe only real
  // document state. No synthetic overriding of visibility or user settings.
  if(iteration%10===0){
   background=await writer.context().newPage();await background.bringToFront();await sleep(100)
   const tabHidden=await writer.evaluate(()=>document.visibilityState)
   await writer.bringToFront();await sleep(100)
   let hidden=tabHidden,restored=await writer.evaluate(()=>document.visibilityState),method='actual-tab-switch'
   // A headless tab may remain visible even after a real activation change.
   // Use a real isolated browser window minimize/restore if supported by CDP;
   // never override document.visibilityState or fabricate a visibility event.
   if(hidden!=='hidden'){
    const visibilitySession=await writer.context().newCDPSession(writer);let windowId
    try{({windowId}=await visibilitySession.send('Browser.getWindowForTarget'));await visibilitySession.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'minimized'}});await sleep(200);hidden=await writer.evaluate(()=>document.visibilityState);method='actual-window-minimize'}
    catch{method='minimize-unavailable'}
    finally{if(windowId!==undefined)await visibilitySession.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}}).catch(()=>{});await visibilitySession.detach().catch(()=>{})}
    restored=await writer.evaluate(()=>document.visibilityState)
   }
   audit.visibility={tabHidden,hidden,restored,method,actual:hidden==='hidden'&&restored==='visible'};mark('tab-visibility-observed',generation,{},audit.visibility)
   await background.close();background=null
  }
  await until(()=>sawPut,'actual authorized lesson save is delayed')
  const before=await observation('actual-put-held')
  assert.ok(before.durable.status===404||before.durable.revision===0,'no private row was published as durable during held PUT')
  if(iteration%10===0){lock=await slowDbLock();mark('actual-disposable-db-write-lock',generation)}
  allowSave()
  if(lock){await lock.done;mark('actual-disposable-db-lock-released',generation);audit.slowDb=true;lock=null}
  const stored=await until(async()=>{
   const lesson=await readLesson(writer,room,owner),latest=liveInk(lesson.elements).find(el=>el.id===id)
   const emitted=sent.flatMap(f=>liveInk(f.payload.elements)).filter(el=>el.id===id)
   const longest=emitted.reduce((a,b)=>a.points.length>=b.points.length?a:b,initialInk)
   const peerPoint=peerBoards.flatMap(b=>b??[]).findLast(el=>subset(el,id))
   return latest&&liveInk(lesson.elements).length===1&&peerPoint&&lesson.revision>0&&
    (!extra||longest.points.length>initialInk.points.length)&&JSON.stringify(latest.points)===JSON.stringify(longest.points)&&JSON.stringify(peerPoint.points)===JSON.stringify(longest.points)&&prefixEqual(latest,initialInk)?lesson:null
  },'complete ordinary stroke matches actual outbound native ink, peer and durable readback',18000)
  // The durable GET can beat the browser response event by a few ms. Retain
  // the exact PUT receipt requirement; await its actual first response.
  await until(()=>saveReply,'actual delayed authorized lesson PUT response observed')
  assert.equal(saveReply.status,200,'actual delayed authorized lesson PUT confirmed')
  if(audit.slowDb){const released=trace.find(q=>q.kind==='actual-disposable-db-lock-released');assert.ok(released.sequence<saveReply.sequence,'durable response only after real database lock released')}
  await observation('durable-after-reconnect')
  const cold=await browser.newPage({viewport}),coldBoards=[]
  cold.on('websocket',socket=>socket.on('framereceived',({payload})=>{const m=eventOf(payload);if(m?.type==='BOARD_SNAPSHOT')coldBoards.push(m.payload.elements)}))
  try{await start(cold,stack,room,peer);await until(()=>coldBoards.some(b=>sameInk(b,stored.elements)),'fresh cold room snapshot exactly equals durable ink');audit.cold=partialInkMetadata(coldBoards.findLast(b=>sameInk(b,stored.elements)));audit.coldDurableRevision=stored.revision}finally{await cold.close()}
  const finalRows=(await draftRows(writer,owner,room)).map(d=>partialRowMetadata(d,owner,room))
  audit.finalPrivate=finalRows
  const prior=before.local.filter(d=>d.writer&&d.elements.some(el=>el.idDigest===syntheticIdDigest(id)))
  const finalStroke=liveInk(stored.elements)[0]
  for(const r of prior){
   const rowInk=r.elements.find(el=>el.idDigest===syntheticIdDigest(id))
   if(rowInk.points!==finalStroke.points.length)assert.ok(finalRows.some(d=>d.recordDigest===r.recordDigest),'different private recovery row may not silently retire on later durable content')
  }
  assert.deepEqual(errors,[])
  audit.result={initialPoints:initialInk.points.length,finalPoints:finalStroke.points.length,extraMovement:extra,reconnects:generation-1,revision:stored.revision,exactCold:true}
 }catch(error){
  audit.firstFailure={message:error.message,stage:stages.at(-1)??null}
  try{await observation('first-failure')}catch{}
  throw error
 }finally{
  allowSave();if(lock){lock.child.kill('SIGTERM');await lock.done.catch(()=>{})};await stepSession?.detach().catch(()=>{});await background?.close().catch(()=>{});await Promise.all([writerContext.close(),observer.close()])
 }
}

async function main(){
 await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad','--disable-background-networking']})
 const out=process.env.INKPLOT_P06_EVIDENCE??join(stack.runDir,'p06');await mkdir(out,{recursive:true})
 const account=(name,email)=>apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name,email,password}})
 const owner=await account('P06 Synthetic owner','p06-owner@example.com'),peer=await account('P06 Synthetic peer','p06-peer@example.com')
 const results=[]
 for(let iteration=offset+1;iteration<=offset+count;iteration++){
  const throttle=iteration%5===0?2:1
  for(const mode of cohort==='both'?['ordinary','held']:cohort==='controls'?[]:[cohort]){
   const audit={mode,iteration,throttle},name=mode+'-'+String(iteration).padStart(2,'0')
   try{if(mode==='held')await verify({stack,browser,owner,peer,mode:'reconnect-partial',iteration,throttle,audit});else await ordinary({owner,peer,iteration,throttle,audit});audit.status='PASS'}
   catch(error){audit.status='FAIL';audit.error=error.message;process.exitCode=1}
   await writeFile(join(out,name+'.json'),JSON.stringify(audit,null,2)+'\n',{flag:'wx'})
   const result={mode,iteration,throttle,status:audit.status,error:audit.error??null,result:audit.result??null};results.push(result)
   await appendFile(join(out,'progress.jsonl'),JSON.stringify(result)+'\n');console.log('P06_TRIAL',JSON.stringify(result))
  }
 }
 if(cohort==='controls'){
  for(const mode of ['reconnect-complete','timer']){
   const audit={mode,iteration:1,throttle:2}
   try{await verify({stack,browser,owner,peer,mode,iteration:1,throttle:2,audit});audit.status='PASS'}catch(e){audit.status='FAIL';audit.error=e.message;process.exitCode=1}
   await writeFile(join(out,mode+'.json'),JSON.stringify(audit,null,2)+'\n',{flag:'wx'});results.push({mode,status:audit.status,error:audit.error??null})
  }
  try{await verifyOfflineDurable({stack,browser,owner,peer});results.push({mode:'offline-durable',status:'PASS'})}catch(e){results.push({mode:'offline-durable',status:'FAIL',error:e.message});process.exitCode=1}
 }
 await writeFile(join(out,'result.json'),JSON.stringify({cohort,count,offset,results},null,2)+'\n',{flag:'wx'})
 console.log('P06_MATRIX',JSON.stringify({cohort,count,offset,passed:results.filter(r=>r.status==='PASS').length,total:results.length}))
}
try{await main()}finally{await browser?.close();await stack.stop()}
