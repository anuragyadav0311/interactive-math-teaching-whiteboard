/** Teacher-only, in-memory interpretation notes. This is neither an exact
 * math authority nor data to serialize in a request, board, export or storage. */
import type {WorkspaceForm} from './workspaceIntent.ts'
export type QuestionSourceKind='typed'|'image'|'ink'
export type AxisGuidance='x_of_y'|'z_of_xy'
const VERSION_BOUND_TTL=5*60_000
export interface QuestionLineage {
  sourceKind:QuestionSourceKind;original:string;readerLabel:string;readerKey:string;
  reviewedForm:WorkspaceForm;expiresAt:number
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
export function createQuestionLineage(sourceKind:QuestionSourceKind,original:string,reader:{key:string;label:string},reviewedForm:WorkspaceForm,now=Date.now()):QuestionLineage {
  return {sourceKind,original,readerKey:reader.key,readerLabel:reader.label,reviewedForm:{...reviewedForm},expiresAt:now+VERSION_BOUND_TTL}
}
export function currentQuestionLineage(lineage:QuestionLineage|null,readerKey:string|null,now=Date.now()):QuestionLineage|null {
  return lineage&&lineage.readerKey===readerKey&&now<lineage.expiresAt?lineage:null
}
export function questionReadingChanged(lineage:QuestionLineage,form:WorkspaceForm):boolean {
  return (Object.keys(lineage.reviewedForm) as (keyof WorkspaceForm)[]).some(key=>lineage.reviewedForm[key]!==form[key])
}
