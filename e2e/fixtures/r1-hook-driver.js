import {draftWriter, listRecoveryDrafts, loadRecoveryDraft, saveRecoveryDraft} from '/src/store/recoveryDrafts.ts'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { useLessonSync } from '/src/store/useLessonSync.ts'
import { createLessonIdentity } from '/src/store/lessonIdentity.ts'
const root=createRoot(document.querySelector('#root'))
const sig=createLessonIdentity()
const data=(v)=>({elements:[],equations:v?[{id:'e',type:'equation',latex:v,x:0,y:0,scale:1,rotation:0}]:[],graphs:[],graphAnnotations:[]})
let scene=data(''), room='R', owner='u', reads=0, writers=[], sync, writes=[],pending=[],store={R:'A',S:'Z'}, rev={R:1,S:4,N:0}, results={}, readFailed=false, enabled=true, heldRead=false, readbackWaiters=[], readbackOverride=null
const rec=(r,missing=[])=>({id:r,room_id:r,room_code:r,title:'',schema_version:3,revision:rev[r],archived:false,...data(store[r]),graph_annotations:[],notes:'',missing_file_ids:missing,updated_at:'2025-01-01T12:00:00Z',created_at:null})
const json=(s,status=200)=>new Response(JSON.stringify(s),{status,headers:{'Content-Type':'application/json'}})
const realFetch=window.fetch
window.fetch=(url,o)=>{
 const m=String(url).match(/\/rooms\/([^/]+)\/lesson$/)
 if(!m)return realFetch(url,o)
 const r=m[1]
 if(o.method!=='PUT'){
  reads++
  const result=()=>{const override=readbackOverride;readbackOverride=null;
    return readFailed ? json({detail:'offline'},503) : r==='N'&&!rev.N ? json({detail:'new room'},404) :
      json(override?{...rec(r),...override}:rec(r))}
  if(heldRead){heldRead=false;return new Promise(resolve=>readbackWaiters.push(()=>resolve(result())))}
  return Promise.resolve(result())
 }
 const b=JSON.parse(o.body),v=b.equations[0]?.latex??''; writers.push(owner);writes.push([r,v,b.base_revision]);return new Promise(resolve=>pending.push(kind=>{
  if(kind==='conflict')return resolve(json({detail:{code:'STALE_LESSON',message:'conflict',current_revision:rev[r]+1}},409))
  if(['conflictSame','conflictMissing','conflictElsewhere','conflictWrongRoom'].includes(kind)){
   store[r]=kind==='conflictElsewhere'?'DIFFERENT':v;rev[r]++
   if(kind==='conflictMissing')readbackOverride={missing_file_ids:['f']}
   if(kind==='conflictWrongRoom')readbackOverride={room_code:'OTHER'}
   return resolve(json({detail:{code:'STALE_LESSON',message:'conflict',current_revision:rev[r]}},409))
  }
  if(kind==='external'){store[r]='DIFFERENT';rev[r]++;return resolve(json({detail:'response lost'},502))}
  if(kind==='reject')return resolve(json({detail:'not written'},500))
  store[r]=v;rev[r]++;if(kind==='lost')return resolve(json({detail:'response lost'},502));resolve(json(rec(r,kind==='missing'?['f']:[])))
 }))
}
function App(){sync=useLessonSync({roomCode:room,draftOwnerId:owner,enabled,getScene:()=>scene,signatureOf:sig,onRestore:s=>{scene=s},recoveryEvidence:()=>({epoch:'fixture',observedRevision:rev[room],lastClearRevision:null,revisions:{elements:0,equations:0,graphs:0,graphAnnotations:0},deleted:{equations:[],graphs:[],graphAnnotations:[]}}),hasLiveContent:()=>scene.elements.length>0,onMissingFiles:async()=>true});return React.createElement('output',null,sync.state.status)}
function render(){flushSync(()=>root.render(React.createElement(App)))}
function seedComparisons(){
 for(const [value,writer] of [['B',draftWriter()],['C','synthetic-other-tab']]){
   if(!saveRecoveryDraft(owner,room,data(value),undefined,Date.now(),{writer,baseRevision:rev[room]}))throw Error('Cannot seed private fixture draft')
 }
 sync.retryLoad()
}
const draftRows=rows=>rows.map(d=>[d.scene.equations[0]?.latex,d.recordId]).sort((a,b)=>a[0].localeCompare(b[0]))
globalThis.r1={seedComparisons,review:()=>draftRows(sync.recoveryChoices),records:()=>draftRows(listRecoveryDrafts(owner,room)),ready:r=>room===r&&sync?.loadStatus==='ready'&&sync.state.status==='loaded',status:()=>sync.state.status,count:()=>writes.length,readCount:()=>reads,writeOwners:()=>writers,account:()=>{owner='v';scene=data('');render()},scopedDraft:id=>loadRecoveryDraft(id,'R')?.scene.equations[0]?.latex??null,rows:()=>writes,failReads:()=>{readFailed=true},holdRead:()=>{heldRead=true},
 pendingReadCount:()=>readbackWaiters.length,releaseRead:()=>readbackWaiters.shift()(),
 revoke:()=>{enabled=false;render()},persist:()=>sync.persistDraftNow(),exit:()=>sync.flushForExit(),newLive:()=>{room='N';scene={...data('live'),elements:[{id:'native',type:'rectangle',version:1}]};render()},draft:()=>loadRecoveryDraft('u','R')?.scene.equations[0]?.latex??null,edit:v=>{scene=data(v);sync.notifyChange()},answer:k=>pending.shift()(k),start:k=>{delete results[k];const p=k==='flush'?sync.flush().then(s=>s.status):sync.saveNow();p.then(v=>results[k]=v)},read:k=>results[k]??null,clear:()=>{scene=data('');sync.acceptDurableClear(8)},switch:()=>{room='S';scene=data('');render()}}
render()
