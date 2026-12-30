/** Exact actual API control for the bounded abandoned-tab condition which
 * the former cumulative browser fixture reached. No cap/TTL relaxation and no
 * provider, browser-session, or real classroom data. */
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,sleep} from './lib/stack.mjs'
const stack=new Stack(),checks=[]
const check=(label,ok)=>{assert.ok(ok,label);checks.push(label);console.log('PASS',label)}
const token=n=>randomBytes(n).toString('hex')
const deadline=setTimeout(async()=>{await stack.stop();process.exit(1)},180000).unref()
try{
 const env=stack.backendEnv.bind(stack)
 stack.backendEnv=()=>({...env(),ASSISTANCE_CORE:'1',ASSISTANCE_EXACT:'1',ASSISTANCE_CHECKED:'1',ASSISTANCE_PLOT:'1'})
 await stack.start({frontendMode:'fastapi'})
 const owner=await apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'Synthetic capacity owner',email:'synthetic-capacity@example.com',password:'Synthetic-P07-capacity!42'}})
 const room=await apiRequest(stack.apiUrl,'POST','/rooms',{token:owner.access_token,body:{name:'Synthetic capacity control'}})
 const path='/rooms/'+room.room_code+'/assistance/v1/'
 const raw=async(kind,body)=>{
  const r=await fetch(stack.apiUrl+path+kind,{method:'POST',headers:{Authorization:'Bearer '+owner.access_token,'Content-Type':'application/json'},body:JSON.stringify(body)})
  return {status:r.status,body:await r.json()}
 }
 const exactBody=(scope,operation='solve')=>({schema_version:1,kind:'interpret',request_id:token(16),tab_scope:scope,input_revision:1,source:{kind:'typed',origin:'teacher_authored',source_version:1,text:operation==='create_graph'?'y=x^2':'2*x=14'},operation,variables:['x'],domain:operation==='create_graph'?{kind:'interval',variable:'x',lower:'-2',upper:'2',lower_closed:true,upper_closed:true}:{kind:'reals'},assumptions:[],units:[],evaluation_point:null})
 const ref=s=>({request_id:s.request_id,job_id:s.job_id,input_revision:s.input_revision})
 const lookup=(scope,s,kind='status')=>({schema_version:1,kind,tab_scope:scope,...ref(s)})
 const finish=async(scope,snapshot)=>{
  const expiry=performance.now()+12000;let s=snapshot
  while(s.outcome.status==='pending'&&performance.now()<expiry){await sleep(100);const r=await raw('status',lookup(scope,s));assert.equal(r.status,200);s=r.body}
  assert.notEqual(s.outcome.status,'pending');return s
 }
 const active=[]
 for(let i=0;i<8;i++){
  const scope=token(32),body=exactBody(scope,i===7?'create_graph':'solve'),r=await raw('interpret',body)
  assert.equal(r.status,200,r.body?.detail?.message);const snapshot=await finish(scope,r.body)
  assert.equal(snapshot.outcome.status,'reading_ready');active.push({scope,body,snapshot})
 }
 check('eight actual independent owner-tab readings retained with unchanged cap',active.length===8)
 const graph=active[7],preview={...graph.body,kind:'preview',request_id:token(16),target:ref(graph.snapshot),confirmed_reading:graph.snapshot.outcome.reading,choice:'residual'}
 const denied=await raw('preview',preview)
 check('ninth independent active graph preview is refused before allocation',denied.status===429&&denied.body.detail?.code==='ASSISTANCE_BUSY'&&!(denied.body.job_id))
 const still=await raw('status',lookup(graph.scope,graph.snapshot))
 check('capacity refusal retains exact same confirmed graph reading',still.status===200&&still.body.outcome.status==='reading_ready'&&JSON.stringify(still.body.outcome.reading)===JSON.stringify(graph.snapshot.outcome.reading))
 const foreign=await raw('cancel',lookup(graph.scope,active[0].snapshot,'cancel'))
 check('unrelated tab cannot release another private capacity slot',foreign.status===404)
 const cancel=await raw('cancel',lookup(active[0].scope,active[0].snapshot,'cancel'))
 check('exact originating tab cancellation retires prior draft and removes content',cancel.status===200&&cancel.body.outcome.status==='cancelled'&&!JSON.stringify(cancel.body).includes('2*x=14'))
 const permitted=await raw('preview',preview)
 assert.equal(permitted.status,200,permitted.body?.detail?.message)
 const plotted=await finish(graph.scope,permitted.body)
 check('same previously nonallocated preview request allowed after exact slot release and graph actually validated',plotted.outcome.status==='plot_only'&&plotted.outcome.plot.kind==='2d')
 check('successful actual native graph remains private with exact closed interval',JSON.stringify(plotted.outcome.reading.domain)===JSON.stringify(graph.body.domain))
 const evidence=process.env.INKPLOT_P07_EVIDENCE??join(stack.runDir,'p07-capacity-control');await mkdir(evidence,{recursive:true});await writeFile(join(evidence,'results.json'),JSON.stringify({checks,actualProviderCalls:0,initialActiveReadings:8,capacityResponse:denied.status,foreignCancelResponse:foreign.status,originCancelResponse:cancel.status,actualPlot:plotted.outcome.status},null,2)+'\n',{flag:'wx'})
}finally{clearTimeout(deadline);await stack.stop()}
