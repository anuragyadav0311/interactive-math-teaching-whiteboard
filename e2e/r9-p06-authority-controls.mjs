/** Actual permission-loss and room-switch authority controls for P06.
 * Only disposable classroom accounts, scoped storage, and metadata evidence. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR} from './lib/stack.mjs'
import {createRoom,start,pen,drag,eventOf,until,draftRows,partialInkMetadata,partialRowMetadata,installPartialRecoveryDiagnostic,syntheticIdDigest} from './board-delivery.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack(),viewport={width:1440,height:900};let browser
const live=items=>(items??[]).filter(e=>e.type==='freedraw'&&!e.isDeleted)
const ink=items=>(items??[]).filter(e=>e.type==='freedraw').map(e=>[e.id,!!e.isDeleted,e.points]).sort((a,b)=>a[0].localeCompare(b[0]))
const compare=(a,b)=>JSON.stringify(ink(a))===JSON.stringify(ink(b))
const post=(path,actor,body={})=>apiRequest(stack.apiUrl,'POST',path,{token:actor?.access_token,body})
async function read(page,room,owner){
 const r=await page.request.get(stack.apiUrl+'/rooms/'+room.id+'/lesson',{headers:{Authorization:'Bearer '+owner.access_token}})
 return r.ok()?{status:r.status(),...await r.json()}:{status:r.status(),elements:[],revision:null}
}
const receipt=l=>({status:l.status,revision:l.revision,ink:partialInkMetadata(l.elements)})
const watchPeer=page=>{const boards=[];page.on('websocket',socket=>socket.on('framereceived',({payload})=>{const m=eventOf(payload);if(['BOARD_UPDATE','BOARD_SNAPSHOT'].includes(m?.type))boards.push(m.payload.elements)}));return boards}
async function controlSocket(page,oldRoom,newRoom,audit){
 const oldKey=oldRoom.room_code,otherKey=newRoom?.room_code,trace=audit.trace=[],wire=[],allSnapshots=[]
 const state={generations:{old:0,new:0},latest:null,firstAck:null,wire,allSnapshots,trace}
 const stamp=(kind,alias,g,p={},extra={})=>{const x={sequence:trace.length+1,t:Math.round(performance.now()*1000)/1000,kind,alias,g,operation:syntheticIdDigest(p.operationId),boardRevision:p.version??p.revision??null,ink:partialInkMetadata(p.elements),...extra};trace.push(x);return x}
 state.stamp=stamp
 const host=new URL(stack.apiUrl).host
 await page.routeWebSocket(u=>u.host===host&&u.pathname.startsWith('/ws/rooms/'),ws=>{
  // Route is bound to exactly these two synthetic classroom identifiers.
  const code=decodeURIComponent(ws.url().split('/').at(-1)),alias=code===oldKey?'old':code===otherKey?'new':null
  assert.ok(alias,'unexpected socket scope in isolated control')
  const g=++state.generations[alias],server=ws.connectToServer(),entry={alias,g,ws,held:[],snapshot:null,ready:false}
  stamp('socket-open',alias,g);if(alias==='old'&&g>1)state.latest=entry
  const forward=(raw,m=eventOf(raw))=>{
   const p=m?.payload
   ws.send(raw)
   if(m?.type==='BOARD_SNAPSHOT')stamp('snapshot-forwarded',alias,g,p,{viewerCanWrite:p.viewer?.isHost===true||p.viewer?.canWrite===true})
   if(p?.joinReady)stamp('join-ready-forwarded',alias,g,p)
   if(m?.type==='BOARD_ACK'){
    const a=stamp('ack-forwarded',alias,g,p,{applied:!!p.applied,duplicate:!!p.duplicate})
    if(alias==='old'&&g===1&&!state.firstAck&&p.applied&&live(p.elements).some(e=>e.points.length>1))state.firstAck={alias,g,ws,p,a}
   }
  }
  entry.release=()=>{
   assert.equal(state.latest,entry,'only current old generation may release')
   entry.released=true
   for(const raw of entry.held)forward(raw);entry.held=[]
  }
  ws.onMessage(raw=>{const m=eventOf(raw);if(m?.type==='BOARD_UPDATE'){const a=stamp('native-send',alias,g,m.payload);wire.push({alias,g,payload:m.payload,a})}server.send(raw)})
  server.onMessage(raw=>{
   const m=eventOf(raw),p=m?.payload
   if(m?.type==='BOARD_SNAPSHOT'){entry.snapshot=p;allSnapshots.push({alias,g,p});stamp('snapshot-received',alias,g,p,{viewerCanWrite:p.viewer?.isHost===true||p.viewer?.canWrite===true})}
   if(p?.joinReady){entry.ready=true;stamp('join-ready-received',alias,g,p)}
   if(m?.type==='BOARD_ACK')stamp('ack-received',alias,g,p,{applied:!!p.applied,duplicate:!!p.duplicate})
   if(alias==='old'&&g>1&&!entry.released){entry.held.push(raw);return}
   forward(raw,m)
  })
 })
 return state
}
async function partial(writer,state){
 await pen(writer);assert.ok(await writer.evaluate(()=>document.elementFromPoint(620,405)?.matches('canvas.excalidraw__canvas.interactive')))
 await writer.mouse.move(620,405);await writer.mouse.down();await writer.mouse.move(665,416,{steps:4})
 const first=await until(()=>state.firstAck,'actual old acknowledged movement'),el=live(first.p.elements).find(e=>e.points.length>1)
 await writer.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
 state.stamp('close-requested','old',first.g,first.p);await first.ws.close({code:1012,reason:'Synthetic P06 authority loss'})
 for(let i=1;i<=10;i++){await writer.mouse.move(665+(802-665)*i/10,416+(446-416)*i/10);await writer.evaluate(()=>new Promise(r=>requestAnimationFrame(r)))}
 await writer.mouse.up();state.stamp('offline-pen-up','old',state.generations.old,{}, {movementEvents:10})
 return el
}
async function permissions(owner,student,audit){
 const room=await createRoom(stack,owner,student,'P06 revoked writer pending ink')
 await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+student.user.id+'/permissions',{token:owner.access_token,body:{can_write:true,can_highlight:true}})
 const host=await browser.newPage({viewport}),writer=await browser.newPage({viewport}),boards=watchPeer(host);let state
 const errors=[];for(const p of [host,writer])p.on('pageerror',e=>errors.push(e.message))
 try{
  state=await controlSocket(writer,room,null,audit)
  await Promise.all([start(host,stack,room,owner),start(writer,stack,room,student)])
  const initial=await partial(writer,state)
  // Revoke write on actual authoritative HTTP before release of the held join.
  await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+student.user.id+'/permissions',{token:owner.access_token,body:{can_write:false,can_highlight:false}})
  state.stamp('authoritative-permission-revoked','old',state.generations.old)
  let next=await until(()=>state.latest?.snapshot&&state.latest?.ready&&state.latest,'first held new generation')
  if(next.snapshot.viewer?.canWrite!==false){
   state.stamp('close-unready-stale-permission','old',next.g);await next.ws.close({code:1012,reason:'Synthetic revoke before join'})
   const old=next.g
   next=await until(()=>state.latest?.g>old&&state.latest.snapshot&&state.latest.ready&&state.latest,'new authority after revocation')
  }
  assert.equal(next.snapshot.viewer?.canWrite,false,'real snapshot adopts revoked write permission')
  assert.ok(!state.wire.some(x=>x.g>1),'no private pending replay before matching authority')
  const remote=live(next.snapshot.elements).find(e=>e.id===initial.id);assert.ok(remote&&remote.points.length>=initial.points.length)
  next.release()
  await writer.getByText('View only',{exact:true}).first().waitFor()
  await until(()=>boards.flatMap(b=>b??[]).findLast(e=>e.id===initial.id&&!e.isDeleted)?.points.length===remote.points.length,'host has only acknowledged pre-revoke ink')
  const durable=await until(async()=>{const l=await read(host,room,owner);return l.revision>0&&compare(l.elements,next.snapshot.elements)?l:null},'actual host durable copy matches revoked snapshot',18000)
  assert.ok(!state.wire.some(x=>x.g>1),'revoked writer must not transmit pending local changes after ready')
  const cold=await browser.newPage({viewport}),coldBoards=watchPeer(cold)
  try{await start(cold,stack,room,owner);await until(()=>coldBoards.some(b=>compare(b,durable.elements)),'cold exact readback after revoke')}finally{await cold.close()}
  audit.initial=partialInkMetadata([initial]);audit.authority=partialInkMetadata(next.snapshot.elements);audit.durable=receipt(durable);audit.result={noPostRevocationPublish:true,cold:true,generation:next.g,viewerCanWrite:false}
  assert.deepEqual(errors,[])
 }finally{await Promise.all([writer.close(),host.close()])}
}
async function roomSwitch(owner,student,audit){
 const oldRoom=await createRoom(stack,owner,student,'P06 old scoped partial'),newRoom=await createRoom(stack,owner,student,'P06 independent next classroom')
 const ctx=await browser.newContext({viewport}),writer=await ctx.newPage(),observer=await browser.newPage({viewport}),oldBoards=watchPeer(observer);let state,newPeer
 await writer.addInitScript(installPartialRecoveryDiagnostic,{ownerId:owner.user.id,roomCode:oldRoom.room_code})
 // Only disposable fixture; accept native beforeunload so room switch is real.
 writer.on('dialog',d=>d.accept())
 try{
  state=await controlSocket(writer,oldRoom,newRoom,audit)
  await Promise.all([start(writer,stack,oldRoom,owner),start(observer,stack,oldRoom,student)])
  const first=await partial(writer,state)
  const held=await until(()=>state.latest?.snapshot&&state.latest?.ready&&state.latest,'old room new snapshot held')
  assert.ok(!state.wire.some(w=>w.alias==='old'&&w.g>1),'no unfinished old stroke replay before old join')
  const before=(await draftRows(writer,owner,oldRoom)).map(r=>partialRowMetadata(r,owner,oldRoom))
  audit.beforeSwitchPrivate=before;state.stamp('switch-to-independent-room','old',held.g)
  await start(writer,stack,newRoom,owner)
  await until(()=>state.allSnapshots.some(r=>r.alias==='new'),'new independent classroom receives actual snapshot')
  const newFirst=state.allSnapshots.find(r=>r.alias==='new');assert.deepEqual(live(newFirst.p.elements),[],'independent new room starts empty')
  assert.ok(!state.wire.some(r=>r.alias==='new'&&r.payload.elements.some(e=>e.id===first.id)),'old native stroke may not become new room traffic')
  const rows=await draftRows(writer,owner,oldRoom),scope=rows.find(row=>row.ownerId===owner.user.id&&row.roomCode===oldRoom.room_code&&live(row.scene.elements).some(e=>e.id===first.id))
  assert.ok(scope,'old unconfirmed work is retained under the old room only')
  audit.afterSwitchOldPrivate=rows.map(r=>partialRowMetadata(r,owner,oldRoom))
  assert.ok(!(await draftRows(writer,owner,newRoom)).some(row=>live(row.scene.elements).some(e=>e.id===first.id)),'new room recovery never acquires old private ink')
  newPeer=await browser.newPage({viewport});const peerBoards=watchPeer(newPeer);await start(newPeer,stack,newRoom,student)
  await pen(writer);await drag(writer,{x:610,y:530},{x:800,y:570})
  const confirmed=await until(async()=>{const l=await read(writer,newRoom,owner);const newInk=live(l.elements);return l.revision>0&&newInk.length===1&&newInk[0].id!==first.id&&peerBoards.some(b=>compare(b,l.elements))?l:null},'one new room stroke alone reaches peer and durable',18000)
  assert.ok(state.wire.filter(r=>r.alias==='new').every(r=>r.payload.elements.every(e=>e.id!==first.id)),'no prior room’s queued ink enters current room')
  audit.newDurable=receipt(confirmed);audit.oldAuthority=partialInkMetadata(oldBoards.at(-1));audit.oldDurable=receipt(await read(observer,oldRoom,owner))
  audit.result={oldDraftKept:true,newRoomExact:true,oldSocketNeverReplayed:true}
 }finally{await newPeer?.close();await Promise.all([ctx.close(),observer.close()])}
}
try{
 await stack.start({frontendMode:'fastapi'});browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad','--disable-background-networking']})
 const out=process.env.INKPLOT_P06_EVIDENCE??join(stack.runDir,'p06-controls');await mkdir(out,{recursive:true})
 const owner=await post('/auth/register',null,{name:'P06 control owner',email:'p06-control-owner@example.com',password:'P06-Synthetic-Only!42'}),student=await post('/auth/register',null,{name:'P06 control student',email:'p06-control-student@example.com',password:'P06-Synthetic-Only!42'})
 const results=[]
 for(const [mode,test] of [['permission-loss',permissions],['room-switch',roomSwitch]]){
  const audit={mode}
  try{await test(owner,student,audit);audit.status='PASS'}catch(error){audit.status='FAIL';audit.firstFailure=error.message;process.exitCode=1}
  await writeFile(join(out,mode+'.json'),JSON.stringify(audit,null,2)+'\n',{flag:'wx'})
  let result={mode,status:audit.status,error:audit.firstFailure??null,result:audit.result??null};results.push(result);console.log('P06_AUTHORITY_CONTROL',JSON.stringify(result))
 }
 await writeFile(join(out,'result.json'),JSON.stringify(results,null,2)+'\n',{flag:'wx'})
}finally{await browser?.close();await stack.stop()}
