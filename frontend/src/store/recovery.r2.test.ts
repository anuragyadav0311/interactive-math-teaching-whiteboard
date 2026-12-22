import {describe,expect,it} from 'vitest'
import {saveRecoveryDraft,loadRecoveryDraft,listRecoveryDrafts,discardExactDraft,recoveryDraftKey,cleanupRecoveryDrafts} from './recoveryDrafts.ts'
import {lessonWireBody} from './lessonWire.ts'
import {canSendKeepalive} from './lessonPersistence.ts'
import type {LessonSavePayload} from '../types/lesson.ts'
const scene=(v:string)=>({elements:[{id:'x',type:'text',text:v}],equations:[],graphs:[],graphAnnotations:[]})
function storage(){const m=new Map<string,string>();return {get length(){return m.size},key:(i:number)=>[...m.keys()][i]??null,getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v)},removeItem:(k:string)=>{m.delete(k)},clear:()=>m.clear()} as Storage}
describe('scoped bounded recovery',()=>{
 it('keeps previous valid draft when multibyte replacement exceeds the serialized byte limit',()=>{
  const st=storage();expect(saveRecoveryDraft('u','R',scene('mine'),st,1)).toBe(true)
  expect(saveRecoveryDraft('u','R',scene('漢'.repeat(150000)),st,2)).toBe(false)
  expect(loadRecoveryDraft('u','R',st,2)?.scene).toEqual(scene('mine'))
 })
 it('enforces five records immediately, even with adjacent corrupt entries and another owner',()=>{
  const st=storage();saveRecoveryDraft('v','private',scene('theirs'),st,1)
  for(let i=0;i<3;i++)st.setItem(recoveryDraftKey('u','bad'+i),'corrupt')
  st.setItem('inkplot:recovery:v1:%x:o','corrupt')
  for(let i=0;i<7;i++)expect(saveRecoveryDraft('u','R'+i,scene('v'+i),st,10+i)).toBe(true)
  expect(loadRecoveryDraft('u','R1',st,20)).toBeNull();expect(st.getItem(recoveryDraftKey('u','bad1'))).toBeNull()
  expect(loadRecoveryDraft('v','private',st,20)?.scene).toEqual(scene('theirs'))
 })
 it('represents a 60kB fetch keepalive budget in UTF-8 over the actual wire object',()=>{
  const p:LessonSavePayload={...scene('漢'.repeat(25000)),notes:'',baseRevision:0}
  expect(canSendKeepalive(p)).toBe(false)
 })
 it('expires old drafts, not unrelated account keys',()=>{
  const st=storage();saveRecoveryDraft('u','R',scene('u'),st,5);saveRecoveryDraft('v','R',scene('v'),st,5)
  cleanupRecoveryDrafts('u',st,86400006)
  expect(st.getItem(recoveryDraftKey('u','R'))).toBeNull();expect(st.getItem(recoveryDraftKey('v','R'))).not.toBeNull()
 })
})

it('separates owner tabs, records provenance and discards only the exact selected record',()=>{
 const st=storage(), context={baseRevision:5,epoch:'first-process',lastClearRevision:3,savedSignature:'confirmed-A',liveSignature:'unsaved-B'}
 expect(saveRecoveryDraft('u','R',scene('first tab'),st,3,{...context,writer:'one'})).toBe(true)
 const original=loadRecoveryDraft('u','R',st,3)!
 expect(original).toMatchObject({formatVersion:2,ownerId:'u',roomCode:'R',baseRevision:5,epoch:'first-process',lastClearRevision:3,savedAt:3})
 expect(original.sourceSignatures.saved).not.toBe(original.sourceSignatures.live)
 expect(saveRecoveryDraft('u','R',scene('second tab'),st,4,{writer:'two'})).toBe(true)
 expect(listRecoveryDrafts('u','R',st,4)).toHaveLength(2)
 expect(saveRecoveryDraft('u','R',scene('changed first tab'),st,5,{writer:'one'})).toBe(true)
 expect(discardExactDraft(original,st,5)).toBe(false)
 const selected=listRecoveryDrafts('u','R',st,5).find(r=>r.writer==='two')!
 expect(discardExactDraft(selected,st,5)).toBe(true);expect(discardExactDraft(selected,st,5)).toBe(false)
 expect(listRecoveryDrafts('v','R',st,5)).toEqual([])
 expect(listRecoveryDrafts('u','other',st,5)).toEqual([])
 expect(loadRecoveryDraft('u','R',st,5)?.scene).toEqual(scene('changed first tab'))
})
it('keeps existing valid local work when the browser refuses a replacement and accepts the exact UTF-8 wire boundary',()=>{
 const st=storage(),ctx={writer:'t'};saveRecoveryDraft('u','R',scene('previous'),st,100,ctx)
 st.setItem=()=>{throw new Error('quota')}
 expect(saveRecoveryDraft('u','R',scene('new'),st,101,ctx)).toBe(false)
 expect(loadRecoveryDraft('u','R',st,102)?.scene).toEqual(scene('previous'))
 const p:LessonSavePayload={...scene(''),notes:'',baseRevision:6}
 const room=60000-new TextEncoder().encode(JSON.stringify(lessonWireBody(p))).length
 p.notes='漢'.repeat(Math.floor(room/3))+'a'.repeat(room%3)
 expect(new TextEncoder().encode(JSON.stringify(lessonWireBody(p))).length).toBe(60000)
 expect(canSendKeepalive(p)).toBe(true);p.notes+='a';expect(canSendKeepalive(p)).toBe(false)
})
it('keeps a legacy draft exportable, isolates malformed data and does not remove an unknown version',()=>{
 const st=storage(),now=Date.now();const key=recoveryDraftKey('u','R')
 st.setItem(key,JSON.stringify({roomCode:'R',savedAt:now,scene:{elements:[{id:'legacy'}]}}))
 st.setItem(key+':future',JSON.stringify({formatVersion:4,roomCode:'R',savedAt:now,scene:{elements:[]}}))
 const draft=loadRecoveryDraft('u','R',st,now)!
 expect(draft.formatVersion).toBe(1);expect(draft.scene.equations).toEqual([])
 expect(discardExactDraft(draft,st,now)).toBe(true);expect(st.getItem(key+':future')).not.toBeNull()
})

it('keeps the exact 400000-byte UTF-8 draft and refuses its one-byte larger replacement',()=>{
 const st=storage(),c={writer:'tab'};const at=Date.now()
 saveRecoveryDraft('u','R',scene(''),st,at,c)
 const prior=loadRecoveryDraft('u','R',st,at)!
 const overhead=new TextEncoder().encode(st.getItem(prior.key)!).byteLength
 const remain=400000-overhead, value='漢'.repeat(Math.floor(remain/3))+'a'.repeat(remain%3)
 expect(saveRecoveryDraft('u','R',scene(value),st,at,c)).toBe(true)
 const exact=loadRecoveryDraft('u','R',st,at)!
 expect(new TextEncoder().encode(st.getItem(exact.key)!).byteLength).toBe(400000)
 expect(saveRecoveryDraft('u','R',scene(value+'a'),st,at,c)).toBe(false)
 expect(loadRecoveryDraft('u','R',st,at)?.recordId).toBe(exact.recordId)
})

it('does not delete unreadable entries when storage access is temporarily denied',()=>{
 const st=storage();saveRecoveryDraft('u','R',scene('intact'),st,1)
 const get=st.getItem;st.getItem=()=>{throw new Error('permission unavailable')}
 expect(loadRecoveryDraft('u','R',st,2)).toBeNull()
 st.getItem=get;expect(loadRecoveryDraft('u','R',st,2)?.scene).toEqual(scene('intact'))
})
