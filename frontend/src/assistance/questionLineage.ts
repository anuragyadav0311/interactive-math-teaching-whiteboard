/** Teacher-only, in-memory interpretation notes. This is neither an exact
 * math authority nor data to serialize in a request, board, export or storage. */
import type {WorkspaceForm} from './workspaceIntent.ts'
import {LOCAL_READER_KEY,localSourceProof,type LocalSourceProof} from './semanticMeaning.ts'
export type QuestionSourceKind='typed'|'image'|'ink'
export type AxisGuidance='x_of_y'|'z_of_xy'
const VERSION_BOUND_TTL=5*60_000
export interface QuestionLineage {
  sourceKind:QuestionSourceKind;original:string;readerLabel:string;readerKey:string;
  reviewedForm:WorkspaceForm;expiresAt:number;localProof?:LocalSourceProof
}
/** Recognize only an explicitly named non-y=f(x) graph shape for truthful
 * guidance. Do not parse prose into a new expression, axis or range. */
export function axisGuidance(text:string):AxisGuidance|null {
  const match=/^\s*(?:Graph\s+)?([xz])\s*=\s*(.+)/i.exec(text)
  if(!match||match[1]!==match[1].toLowerCase())return null
  const relation=match[2].split(/\s+(?:over|on|for|with|where)\s+/i,1)[0]
  const variables=new Set(relation.match(/[A-Za-z][A-Za-z0-9_]*/g)??[])
  if(match[1]==='x'&&variables.has('y')&&!variables.has('x')&&!variables.has('z'))return 'x_of_y'
  if(match[1]==='z'&&variables.has('x')&&variables.has('y')&&!variables.has('z'))return 'z_of_xy'
  return null
}
export function createQuestionLineage(sourceKind:QuestionSourceKind,original:string,reader:{key:string;label:string},reviewedForm:WorkspaceForm,now=Date.now(),localProof?:LocalSourceProof):QuestionLineage {
  const proof=reader.key===LOCAL_READER_KEY&&localProof?localSourceProof(original):null
  if(reader.key===LOCAL_READER_KEY&&(!proof||proof.disposition!=='local'||JSON.stringify(proof)!==JSON.stringify(localProof)))throw new Error('Source reading changed; check the question again.')
  return {sourceKind,original,readerKey:reader.key,readerLabel:reader.label,reviewedForm:{...reviewedForm},expiresAt:now+VERSION_BOUND_TTL,...(proof?{localProof:proof}:{})}
}
export function currentQuestionLineage(lineage:QuestionLineage|null,readerKey:string|null,now=Date.now()):QuestionLineage|null {
  return lineage&&(lineage.readerKey===readerKey||lineage.readerKey===LOCAL_READER_KEY)&&now<lineage.expiresAt?lineage:null
}
export function questionReadingChanged(lineage:QuestionLineage,form:WorkspaceForm):boolean {
  return (Object.keys(lineage.reviewedForm) as (keyof WorkspaceForm)[]).some(key=>lineage.reviewedForm[key]!==form[key])
}

/** Verified source-unit metadata may be used only with the same equation,
 * variable and operation, not a changed interpretation or angle setting.
 * Selecting an explicit domain is a subsequent teacher choice, not a unit
 * conversion. The native checker checks the mathematical input separately. */
export function sourceUnitsForForm(lineage:QuestionLineage|null,form:WorkspaceForm,now=Date.now()){
  if(!lineage?.localProof||lineage.readerKey!==LOCAL_READER_KEY||now>=lineage.expiresAt||form.angles||lineage.reviewedForm.text!==form.text||lineage.reviewedForm.variables!==form.variables||lineage.reviewedForm.operation!==form.operation)return []
  const p=localSourceProof(lineage.original)
  if(!p||p.disposition!=='local'||JSON.stringify(p)!==JSON.stringify(lineage.localProof))return []
  return p.units.map(u=>({...u}))
}
