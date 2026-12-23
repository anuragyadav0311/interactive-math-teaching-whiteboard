import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { Stack, apiRequest, FRONTEND_DIR, sleep } from './lib/stack.mjs'
const { chromium } = createRequire(join(FRONTEND_DIR,'package.json'))('playwright')
const stack=new Stack();let browser
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const until=async(f,ms=10000)=>{const end=Date.now()+ms;do{ if(await f())return;await sleep(30) }while(Date.now()<end);throw Error('wait timed out')}
const stats=times=>{const gaps=times.slice(1).map((x,i)=>x-times[i]);return {frames:times.length,medianMs:gaps.length?Math.round([...gaps].sort((a,b)=>a-b)[Math.floor(gaps.length/2)]):null,maxMs:gaps.length?Math.round(Math.max(...gaps)):null}}
async function open(user,room){
 const p=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'no-preference'}); const sent=[],recv=[]
 p.on('websocket',s=>{for(const [event,stack] of [['framesent',sent],['framereceived',recv]])s.on(event,({payload})=>{if(typeof payload==='string'){const x=JSON.parse(payload);stack.push({type:x.type,t:Date.now(),payload:x.payload})}})})
 p.setDefaultTimeout(9000)
 await p.addInitScript(t=>localStorage.setItem('math-classroom-auth-token-v1',t),user.access_token)
 await p.goto(stack.webUrl+'/classroom/'+room.room_code);await until(()=>recv.some(f=>f.payload?.joinReady))
 return {p,sent,recv}
}
async function add(host,type){
 await btn(host.p,'Add graph').click();await host.p.locator('.add-graph-option').filter({hasText:type}).click()
 const dlg=host.p.locator('dialog.graph-editor-dialog[open]')
 if(type==='3D scene')await dlg.locator('.editor-choice').filter({hasText:'Surface'}).first().click()
 await btn(dlg,'Add to board').click()
}
async function observe(p,selector,attr){
 await p.evaluate(({selector,attr})=>{
  const element=document.querySelector(selector);if(!element)throw Error(selector)
  const times=[];const motion={times,active:true};window.__motion=motion
  const value=()=>attr?element.getAttribute(attr):element.getBoundingClientRect().x.toFixed(1)
  let last=value()
  const tick=t=>{if(!motion.active)return;const v=value();if(v!==last){times.push(t);last=v}requestAnimationFrame(tick)};requestAnimationFrame(tick)
 },{selector,attr})
}
async function attrValue(p,selector,attr){return p.locator(selector).first().evaluate((e,a)=>a?e.getAttribute(a):e.getBoundingClientRect().x.toFixed(1),attr)}
async function result(p){return p.evaluate(()=>{window.__motion.active=false;return window.__motion.times})}
async function motion(host,peer,label,selector,attribute,hit,event){
 await host.p.locator(selector).first().waitFor();await peer.p.locator(selector).first().waitFor();await observe(host.p,selector,attribute);await observe(peer.p,selector,attribute)
 const start=Date.now()
 const box=await host.p.locator(hit).first().boundingBox(); assert.ok(box)
 const x=box.x+box.width*.48,y=box.y+box.height*.50
 await host.p.mouse.move(x,y);await host.p.mouse.down()
 for(let i=1;i<=45;i++){await host.p.mouse.move(x+i*2,y+i*.55);await sleep(15)}
 await host.p.mouse.up();const end=Date.now();await sleep(450)
 const sent=host.sent.filter(f=>f.t>=start&&f.type===event[0]),recv=peer.recv.filter(f=>f.t>=start&&f.type===event[1])
 const finalValue=async tab=>attrValue(tab.p,selector,attribute)
 const hostFinal=await finalValue(host),peerFinal=await finalValue(peer)
 const aligned=attribute?hostFinal===peerFinal:Math.abs(Number(hostFinal)-Number(peerFinal))<1
 const report={label,gestureMs:end-start,aligned,sent:stats(sent.map(f=>f.t)),received:stats(recv.map(f=>f.t)),hostVisual:stats(await result(host.p)),peerVisual:stats(await result(peer.p))}
 console.log(JSON.stringify(report))
 assert.ok(aligned,label+' final geometry mismatch');
 if(process.env.R8_EXPECT_SMOOTH==='1') {assert.ok(report.peerVisual.frames>=report.received.frames*1.5, label+' insufficient interpolated visible frames');assert.ok(report.peerVisual.medianMs<80,label+' visual frame gap');}
}
try{
 await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-crash-reporter','--disable-breakpad']})
 const post=(path,token,body)=>apiRequest(stack.apiUrl,'POST',path,{token,body})
 const h=await post('/auth/register',undefined,{name:'Motion host',email:'motionhost@example.com',password:'Disposable-InkPlot-Only!2026'})
 const v=await post('/auth/register',undefined,{name:'Motion peer',email:'motionpeer@example.com',password:'Disposable-InkPlot-Only!2026'})
 const room=await post('/rooms',h.access_token,{name:'Motion probe',subject:'Maths'}),i=await post('/rooms/'+room.id+'/invitations',h.access_token,{})
 await post('/rooms/join',v.access_token,{token:i.token});await post('/rooms/'+room.id+'/members/'+v.user.id+'/admit',h.access_token,{})
 const a=await open(h,room),b=await open(v,room)
 console.log('canvas filter capability',await a.p.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=1;const x=c.getContext('2d');x.filter='invert(93%) hue-rotate(180deg)';x.fillStyle='#1e1e1e';x.fillRect(0,0,1,1);return {reported:x.filter,rgba:[...x.getImageData(0,0,1,1).data]}}))
 await add(a,'2D graph');await b.p.locator('[data-graph-view]').first().waitFor()
 await motion(a,b,'2D card placement','[data-graph-view]',null,'[data-graph-view] .graph-drag-handle',['GRAPH_PLACEMENT_PREVIEW','GRAPH_PLACEMENT_PREVIEW'])
 await motion(a,b,'2D plot pan','[data-graph-view]','data-graph-view','[data-graph-view] .graph-canvas',['GRAPH_VIEW_PUSH','GRAPH_VIEW_PREVIEW'])
 await add(a,'3D scene');await b.p.locator('[data-graph3d-card]').waitFor()
 await motion(a,b,'3D orbit','[data-graph3d-card] .scene-annotation-layer','data-camera-frame','[data-graph3d-card] .graph3d-viewport',['GRAPH_CAMERA_PUSH','GRAPH_CAMERA_CHANGED'])
}finally{await browser?.close();await stack.stop()}
