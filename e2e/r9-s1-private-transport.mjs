/** Real disposable loopback HTTP + WebSocket S1 acceptance. No job seeding,
 * model, solver, actual classroom or browser visibility. Trusted synthetic
 * in-memory result isolation separately runs in test_assistance_s1.py.
 */
import assert from 'node:assert/strict'
import { Stack, apiRequest } from './lib/stack.mjs'
import { randomBytes, randomUUID } from 'node:crypto'

const CANARY='PRIVATE_S1_REAL_TRANSPORT_CANARY_301b'
let activeStack
const timer=setTimeout(async()=>{console.error('Private transport exceeded 3-minute whole-run deadline');try{await activeStack?.stop()}finally{process.exit(1)}},180_000).unref()
let checks=0
const pass=label=>{checks++;console.log('PASS '+label)}
function wsPeer(stack,room,token){
  const frames=[]
  let ws, cursor=0
  async function open(){
    const {ticket}=await apiRequest(stack.apiUrl,'POST','/auth/ws-ticket',{token,body:{}})
    ws=new WebSocket(stack.apiUrl.replace('http:','ws:')+'/ws/rooms/'+room.room_code)
    ws.addEventListener('message',e=>frames.push(JSON.parse(e.data)))
    await new Promise((resolve,reject)=>{
      const deadline=setTimeout(()=>reject(Error('socket open deadline')),5000)
      ws.addEventListener('open',()=>{clearTimeout(deadline);resolve()},{once:true})
      ws.addEventListener('error',()=>{clearTimeout(deadline);reject(Error('socket open error'))},{once:true})
    })
    ws.send(JSON.stringify({type:'AUTH',ticket}))
    await until('BOARD_SNAPSHOT')
  }
  async function until(kind){
    const deadline=Date.now()+5000
    while(Date.now()<deadline){
      while(cursor<frames.length){const frame=frames[cursor++];if(frame.type===kind)return frame}
      await new Promise(r=>setTimeout(r,20))
    }
    throw Error('Missing actual peer frame '+kind)
  }
  return {open,until,frames,send(frame){ws.send(JSON.stringify(frame))},close(){ws?.close()}}
}
async function exercise(core){
  for(const k of ['CORE','HOSTED','IMAGE','INK','PRACTICE','EXACT','CHECKED'])process.env['ASSISTANCE_'+k]='0'
  process.env.ASSISTANCE_CORE=core?'1':'0'
  const stack=new Stack()
  activeStack=stack
  const backendEnv=stack.backendEnv.bind(stack)
  stack.backendEnv=()=>({...backendEnv(),LOG_LEVEL:"INFO"})
  let ownerWs,peerWs
  try{
    await stack.start({frontendMode:'dev'})
    const owner=await apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'Synthetic Host',email:'s1-real-host@example.com',password:'SyntheticTest23!'}})
    const peer=await apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'Synthetic Peer',email:'s1-real-peer@example.com',password:'SyntheticTest23!'}})
    const room=await apiRequest(stack.apiUrl,'POST','/rooms',{token:owner.access_token,body:{name:'Synthetic S1 room',subject:'Mathematics'}})
    const invite=await apiRequest(stack.apiUrl,'POST','/rooms/'+room.id+'/invitations',{token:owner.access_token,body:{}})
    await apiRequest(stack.apiUrl,'POST','/rooms/join',{token:peer.access_token,body:{token:invite.token}})
    await apiRequest(stack.apiUrl,'POST','/rooms/'+room.id+'/members/'+peer.user.id+'/admit',{token:owner.access_token,body:{}})
    await apiRequest(stack.apiUrl,'PATCH','/rooms/'+room.id+'/members/'+peer.user.id+'/permissions',{token:owner.access_token,body:{can_write:true}})
    await apiRequest(stack.apiUrl,'PUT','/rooms/'+room.id+'/lesson',{token:owner.access_token,body:{elements:[],equations:[],notes:'Ordinary lesson',base_revision:0}})
    const before=await apiRequest(stack.apiUrl,'GET','/rooms/'+room.id+'/lesson',{token:owner.access_token})
    ownerWs=wsPeer(stack,room,owner.access_token);await ownerWs.open()
    peerWs=wsPeer(stack,room,peer.access_token);await peerWs.open()
    const request_id=randomUUID().replaceAll('-',''),job_id=randomUUID().replaceAll('-',''),tab_scope=randomBytes(32).toString('hex')
    const base={schema_version:1,request_id,tab_scope}
    const input={...base,kind:'interpret',input_revision:1,source:{kind:'typed',origin:'synthetic',source_version:1,text:CANARY},operation:'solve',variables:['x'],domain:{kind:'reals'},assumptions:[],units:[]}
    const prefix=stack.apiUrl+'/rooms/'+room.id+'/assistance/v1/'
    async function post(action,body,token,expected,query=''){
      const headers={'Content-Type':'application/json','X-Request-ID':CANARY}
      if(token)headers.Authorization='Bearer '+token
      const r=await fetch(prefix+action+query,{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(5000)})
      const text=await r.text()
      assert.equal(r.status,expected)
      assert.equal(r.headers.get('cache-control'),'private, no-store')
      assert.notEqual(r.headers.get('x-request-id'),CANARY)
      assert(!text.includes(CANARY)&&!text.includes(request_id)&&!text.includes(tab_scope))
    }
    const started=performance.now()
    await post('interpret',input,owner.access_token,503)
    await post('interpret',input,peer.access_token,403)
    await post('interpret',input,null,401)
    await post('status',{...base,kind:'status',job_id,input_revision:1},owner.access_token,core?404:503)
    await post('place',{...base,kind:'place',target:{request_id,job_id,input_revision:1},projection:{kind:'graph'}},owner.access_token,503)
    await post('interpret',{...input,unknown:CANARY},owner.access_token,core?422:503)
    if(core)await post('interpret',input,owner.access_token,422,'?source='+CANARY)
    pass((core?'core-on but unconnected':'all flags off')+': owner unavailable, writer/anon denied, no job or raw echo; explicit loopback calls '+(performance.now()-started).toFixed(1)+'ms (not a load benchmark)')
    ownerWs.send({type:'CURSOR_MOVE',roomId:room.room_code,payload:{x:123,y:456}})
    assert.equal((await peerWs.until('CURSOR_UPDATE')).payload.x,123)
    const after=await apiRequest(stack.apiUrl,'GET','/rooms/'+room.id+'/lesson',{token:owner.access_token})
    assert.deepEqual(after,before)
    const privateValues=[CANARY,request_id,job_id,tab_scope]
    const peerTraffic=JSON.stringify(peerWs.frames)
    const backend=stack.children.find(entry=>entry.name==='backend').child
    const logDeadline=Date.now()+2000
    while(!backend.tail().includes('/assistance/v1/interpret')&&Date.now()<logDeadline)
      await new Promise(r=>setTimeout(r,20))
    const log=backend.tail()
    assert(log.includes('/assistance/v1/interpret'),'actual request log was collected')
    for(const privateValue of privateValues){
      assert(!peerTraffic.includes(privateValue))
      assert(!JSON.stringify(after).includes(privateValue))
      assert(!log.includes(privateValue))
    }
    pass((core?'core-on':'core-off')+': real peer snapshot/cursor stream, exact lesson JSON and collected request log contain zero private canaries')
  }finally{ownerWs?.close();peerWs?.close();await stack.stop();activeStack=undefined}
}
try{
  await exercise(false)
  await exercise(true)
  assert.equal(checks,4)
  console.log('S1 PRIVATE TRANSPORT: 4/4 real loopback checks passed (no provider or job submission available)')
}finally{clearTimeout(timer)}
