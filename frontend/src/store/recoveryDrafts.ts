import type { LessonScene } from './useLessonSync.ts'

const PREFIX = 'inkplot:recovery:v1:' // also discover v1 records; never silently apply them
const DAY = 86_400_000
const MAX_COUNT = 5
export const MAX_DRAFT_BYTES = 400_000
export interface DraftContext {
  writer?: string
  baseRevision?: number
  epoch?: string | null
  lastClearRevision?: number | null
  savedSignature?: string | null
  liveSignature?: string | null
}
export interface RecoveryDraft {
  formatVersion: 1 | 2
  key: string
  recordId: string
  ownerId: string
  roomCode: string
  savedAt: number
  baseRevision: number | null
  epoch: string | null
  lastClearRevision: number | null
  sourceSignatures: { saved: string | null; live: string | null }
  scene: LessonScene
  writer: string | null
}
export const recoveryDraftKey=(owner:string,room:string)=>PREFIX+encodeURIComponent(owner)+':'+encodeURIComponent(room)
function browserStore():Storage|null { try{return typeof window==='undefined'?null:window.localStorage}catch{return null} }
function keys(st:Storage){return Array.from({length:st.length},(_,i)=>st.key(i)).filter((k):k is string=>k!==null)}
function remove(st:Storage,k:string){try{st.removeItem(k)}catch{/* later retry */}}
function id(){return globalThis.crypto?.randomUUID?.()??Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}
let writerId:string|undefined
export function draftWriter(){return writerId??=id()}
// Informational provenance only. Every destructive match uses the exact immutable record key
// or actual scene equality, never a short digest.
function stamp(s:string|null|undefined){if(s==null)return null;let x=2166136261;for(let i=0;i<s.length;i++)x=Math.imul(x^s.charCodeAt(i),16777619);return s.length+':'+(x>>>0).toString(16)}
function decode(st:Storage,key:string,owner:string,now:number):RecoveryDraft|null {
  const pre=PREFIX+encodeURIComponent(owner)+':'
  if(!key.startsWith(pre))return null
  let raw: string | null
  try { raw = st.getItem(key) } catch { return null } // denied reads are not corruption
  if (raw === null) return null
  try{
    const v=JSON.parse(raw)
    if(v && v.formatVersion!==undefined && v.formatVersion!==2)return null // preserve future opaque formats
    const room=decodeURIComponent(key.slice(pre.length).split(':')[0])
    if(!v||!Number.isFinite(v.savedAt)||v.savedAt<0||v.savedAt>now+60_000||now-v.savedAt>=DAY||
       v.roomCode!==room||!v.scene||!Array.isArray(v.scene.elements))throw Error('invalid')
    if(v.formatVersion===2&&(v.ownerId!==owner||typeof v.recordId!=='string'||
      !Array.isArray(v.scene.equations)||!Array.isArray(v.scene.graphs)||!Array.isArray(v.scene.graphAnnotations)))throw Error('scope')
    return {formatVersion:v.formatVersion??1,key,recordId:v.recordId??raw,ownerId:owner,roomCode:room,savedAt:v.savedAt,
      baseRevision:v.baseRevision??null,epoch:v.epoch??null,lastClearRevision:v.lastClearRevision??null,sourceSignatures:v.sourceSignatures??{saved:null,live:null},
      writer:v.writer??null,scene:{elements:v.scene.elements,equations:v.scene.equations??[],graphs:v.scene.graphs??[],graphAnnotations:v.scene.graphAnnotations??[]}}
  }catch{remove(st,key);return null}
}
export function listRecoveryDrafts(owner:string,room:string,storage=browserStore(),now=Date.now()):RecoveryDraft[] {
  if(!owner||!room||!storage)return []
  try{const pre=recoveryDraftKey(owner,room);return keys(storage).filter(k=>k===pre||k.startsWith(pre+':')).map(k=>decode(storage,k,owner,now)).filter((x):x is RecoveryDraft=>!!x).sort((a,b)=>b.savedAt-a.savedAt||b.key.localeCompare(a.key))}catch{return []}
}
export function cleanupRecoveryDrafts(owner:string,storage=browserStore(),now=Date.now(),keep?:string):void {
  if(!owner||!storage)return
  try{const pre=PREFIX+encodeURIComponent(owner)+':'
    const rows=keys(storage).filter(k=>k.startsWith(pre)).map(k=>decode(storage,k,owner,now)).filter((x):x is RecoveryDraft=>!!x)
    rows.sort((a,b)=>Number(b.key===keep)-Number(a.key===keep)||b.savedAt-a.savedAt||b.key.localeCompare(a.key))
    for(const row of rows.slice(MAX_COUNT))remove(storage,row.key)
  }catch{/* no permission to enumerate */}
}
export function saveRecoveryDraft(ownerId:string,roomCode:string,scene:LessonScene,storage=browserStore(),now=Date.now(),ctx:DraftContext={}):boolean {
  if(!ownerId||!roomCode||!storage)return false
  const recordId=id(),writer=ctx.writer??null,key=recoveryDraftKey(ownerId,roomCode)+(writer?':'+recordId:'')
  const draft={formatVersion:2,recordId,writer,ownerId,roomCode,baseRevision:ctx.baseRevision??null,epoch:ctx.epoch??null,
    lastClearRevision:ctx.lastClearRevision??null,sourceSignatures:{saved:stamp(ctx.savedSignature),live:stamp(ctx.liveSignature)},savedAt:now,scene}
  try{
    const raw=JSON.stringify(draft)
    if(new TextEncoder().encode(raw).byteLength>MAX_DRAFT_BYTES)return false
    const previous=writer?listRecoveryDrafts(ownerId,roomCode,storage,now).filter(r=>r.writer===writer):[]
    storage.setItem(key,raw);if(storage.getItem(key)!==raw)return false
    for(const row of previous)if(row.key!==key)remove(storage,row.key)
    cleanupRecoveryDrafts(ownerId,storage,now,key)
    return storage.getItem(key)===raw
  }catch{return false}
}
export function loadRecoveryDraft(owner:string,room:string,storage=browserStore(),now=Date.now()){return listRecoveryDrafts(owner,room,storage,now)[0]??null}
export function discardExactDraft(draft:RecoveryDraft,storage=browserStore(),now=Date.now()):boolean {
  if(!storage)return false
  try{
    const row=decode(storage,draft.key,draft.ownerId,now)
    if(!row||row.roomCode!==draft.roomCode||row.recordId!==draft.recordId)return false
    remove(storage,row.key);return storage.getItem(row.key)===null
  }catch{return false}
}
// Explicit single-slot legacy caller only; the live workflow uses discardExactDraft.
export function clearRecoveryDraft(owner:string,room:string,storage=browserStore()){if(owner&&room&&storage)remove(storage,recoveryDraftKey(owner,room))}
