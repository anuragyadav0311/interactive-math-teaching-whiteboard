import type { ExcalidrawElement,ExcalidrawFreeDrawElement } from '@excalidraw/excalidraw/element/types'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { visualStillCurrent,type BoardVisualSelection } from './visualSource.ts'
import { INK_MAX_STROKES,INK_MAX_STROKE_POINTS,INK_MAX_TOTAL_POINTS,applyInkMoves,smoothMoves,type InkMove } from './inkSmooth.ts'
import { sourceDigest } from './workspaceSource.ts'

export type InkTidySelection=Extract<BoardVisualSelection,{kind:'ink'}>
export type TidyInkRef={object_id:string;object_version:number;object_version_nonce:number;source_digest:string}
export type TidyInkEdit={id:string;moves:InkMove[]}
const id=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value)
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=1_000_000
const ascii=(value:unknown)=>typeof value==='string'&&value.length<=128&&/^[\x20-\x7e]*$/.test(value)
const point=(p:unknown):p is readonly number[]=>Array.isArray(p)&&p.length>=2&&p.length<=3&&p.every(finite)
const numbers=['x','y','width','height','angle','strokeWidth','opacity','roughness','seed','updated'] as const
const styles=['strokeColor','backgroundColor','fillStyle','strokeStyle'] as const
const rowKeys=new Set<string>(['id','type','version','versionNonce',...numbers,...styles,'index','groupIds','points','pressures','simulatePressure','lastCommittedPoint','isDeleted','locked','frameId','link','roundness','boundElements','customData'])
const error=()=>new Error('Select only complete ordinary unlocked pen strokes. Protected or mixed selections cannot be tidied.')
function eligible(e:ExcalidrawElement):e is ExcalidrawFreeDrawElement{
  if(Object.keys(e).some(k=>!rowKeys.has(k))||e.type!=='freedraw'||e.isDeleted||e.locked||!id(e.id)||!Number.isSafeInteger(e.version)||e.version<1||!Number.isSafeInteger(e.versionNonce)||
    e.frameId!=null||e.link!=null||e.roundness!=null||Boolean(e.boundElements?.length)||!Array.isArray(e.groupIds)||e.groupIds.some(g=>!id(g))||
    !numbers.slice(0,8).every(k=>finite(e[k]))||!Number.isSafeInteger(e.seed)||!Number.isFinite(e.updated)||e.updated<0||
    e.width<0||e.height<0||e.strokeWidth<=0||e.strokeWidth>100||e.opacity<=0||e.opacity>100||!styles.every(k=>ascii(e[k]))||e.index!=null&&!ascii(e.index)||
    !Array.isArray(e.points)||!e.points.length||e.points.length>INK_MAX_STROKE_POINTS||!e.points.every(point)||
    !Array.isArray(e.pressures)||e.pressures.length!==0&&e.pressures.length!==e.points.length||e.pressures.some(v=>!finite(v)||v<0||v>1)||
    typeof e.simulatePressure!=='boolean'||e.lastCommittedPoint!=null&&!point(e.lastCommittedPoint))return false
  const metadata=e.customData
  if(metadata!=null&&(typeof metadata!=='object'||Array.isArray(metadata)||Object.keys(metadata).some(k=>k!=='boardGraphPlacements')||
    Object.hasOwn(metadata,'boardGraphPlacements')&&(!Array.isArray(metadata.boardGraphPlacements)||metadata.boardGraphPlacements.length!==0)))return false
  return true
}
/** Exact authorized selection only, no whole scene raster, no speculative
 * author's identity. A group must be selected completely and compatible. */
export function validateTidyRows(scene:readonly ExcalidrawElement[],wantedIds:readonly string[]):ExcalidrawFreeDrawElement[]{
  const wanted=new Set(wantedIds)
  if(!wanted.size||wanted.size!==wantedIds.length||wanted.size>INK_MAX_STROKES)throw error()
  const selected=scene.filter(e=>wanted.has(e.id))
  if(selected.length!==wanted.size||new Set(selected.map(e=>e.id)).size!==wanted.size||!selected.every(eligible)||selected.reduce((n,e)=>n+e.points.length,0)>INK_MAX_TOTAL_POINTS)throw error()
  const groups=new Set(selected.flatMap(e=>e.groupIds))
  if(groups.size&&scene.some(e=>!e.isDeleted&&!wanted.has(e.id)&&e.groupIds.some(g=>groups.has(g))))throw error()
  return selected
}
/** IEEE-754 binary identity avoids cross-language JSON float formatting or
 * rounding away actual pressure/coordinate precision. The payload stays a
 * hash of selected geometry/style, never full picture or raw points. */
// JSON's actual room transport normalizes -0 to 0. Other finite binary64
// values remain exact; reuse a single local scratch view for this synchronous
// conversion instead of allocating for each coordinate of long strokes.
const hexBytes=Array.from({length:256},(_,v)=>v.toString(16).padStart(2,'0'))
const binaryView=new DataView(new ArrayBuffer(8))
const binary=(value:number)=>{binaryView.setFloat64(0,value===0?0:value,false);let out='';for(let i=0;i<8;i++)out+=hexBytes[binaryView.getUint8(i)];return out}
export function inkSignature(e:ExcalidrawFreeDrawElement):string{
  return JSON.stringify([e.id,e.version,e.versionNonce,numbers.map(k=>binary(e[k])),styles.map(k=>e[k]),e.index??null,e.groupIds,
    e.points.map(p=>p.map(binary)),e.pressures.map(binary),e.simulatePressure,e.lastCommittedPoint?.map(binary)??null])
}
export function currentTidyRows(api:ExcalidrawImperativeAPI,selection:InkTidySelection):ExcalidrawFreeDrawElement[]{
  if(!visualStillCurrent(selection,api))throw error()
  return validateTidyRows(api.getSceneElementsIncludingDeleted(),selection.sources.map(s=>s.id))
}
export function freezeTidyRows(api:ExcalidrawImperativeAPI,selection:InkTidySelection){
  return currentTidyRows(api,selection).map(e=>structuredClone(e))
}
export function sameTidyRows(api:ExcalidrawImperativeAPI,selection:InkTidySelection,frozen:readonly ExcalidrawFreeDrawElement[]){
  try{const rows=currentTidyRows(api,selection);return rows.length===frozen.length&&rows.every((e,i)=>inkSignature(e)===inkSignature(frozen[i]))}catch{return false}
}
/** A delayed copy must use the exact geometry the teacher actually reviewed,
 * not a later recapture even if the ordinary stamp was unchanged. */
export function reviewedInkCopyRows(api:ExcalidrawImperativeAPI,selection:InkTidySelection,frozen:readonly ExcalidrawFreeDrawElement[]):ExcalidrawFreeDrawElement[]{
  if(!frozen.length||!sameTidyRows(api,selection,frozen))throw error()
  return frozen.map(e=>structuredClone(e))
}
export async function tidyRefs(rows:readonly ExcalidrawFreeDrawElement[]):Promise<TidyInkRef[]>{
  return Promise.all(rows.map(e=>sourceDigest(inkSignature(e)).then(source_digest=>({object_id:e.id,object_version:e.version,object_version_nonce:e.versionNonce,source_digest}))))
}
export function tidyEdits(rows:readonly ExcalidrawFreeDrawElement[],strength:number):TidyInkEdit[]{
  return rows.map(e=>({id:e.id,moves:smoothMoves(e.points,e.pressures,e.angle,strength)})).filter(e=>e.moves.length)
}
export function tidyProposalDigest(edits:readonly TidyInkEdit[]):Promise<string>{
  return sourceDigest(JSON.stringify(edits.map(e=>[e.id,e.moves])))
}
export function projectedTidyRows(rows:readonly ExcalidrawFreeDrawElement[],edits:readonly TidyInkEdit[]){
  const byId=new Map(edits.map(e=>[e.id,e.moves]))
  return rows.map(e=>byId.has(e.id)?{...e,points:applyInkMoves(e.points,byId.get(e.id)!) as unknown as ExcalidrawFreeDrawElement['points']}:e)
}
