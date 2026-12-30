/** Untrusted semantic reading, never an answer, authority or graph receipt. */
import { localSourceProof,verifySourceMeaning,safeUnverifiedCandidate,HINT_CLARIFICATION,type LocalSourceProof } from './semanticMeaning.ts'
import type { PrivateCapabilities } from './client.ts'
import { availableOperations,initialForm,type WorkspaceForm,type WorkspaceOperation } from './workspaceIntent.ts'

const goals=['solve','solve_and_graph','simplify','evaluate','differentiate','critical_points','create_graph'] as const
const domains=['unspecified','reals','interval','above','below'] as const
const dispositions=['proposed','clarification','unsupported','refusal'] as const
const reasons=['none','missing_detail','ambiguous','unsupported_math','multiple_problems','unrepresented_constraint','not_a_math_problem'] as const
export type SemanticProposal={
  disposition:typeof dispositions[number];goal:''|typeof goals[number];formula:string;variable:string;domain:''|typeof domains[number];
  lower:string;upper:string;include_lower:boolean;include_upper:boolean;point:string;evidence:string[];reason:typeof reasons[number]
}
const fields=['disposition','goal','formula','variable','domain','lower','upper','include_lower','include_upper','point','evidence','reason']
const failure=()=>new Error('The reader did not return a supported private problem extraction.')
export const validSemanticText=(s:unknown):s is string=>typeof s==='string'&&!!s.trim()&&Array.from(s).length<=2000&&new TextEncoder().encode(s).length<=8000&&Array.from(s).every(c=>{const n=c.codePointAt(0)!;return (n>=32||'\t\r\n'.includes(c))&&!(n>=0xd800&&n<=0xdfff)})
export function decodeSemanticProposal(text:string,value:unknown):SemanticProposal{
  if(!validSemanticText(text)||!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==fields.length||!fields.every(k=>Object.hasOwn(value,k)))throw failure()
  const p=value as SemanticProposal
  if(!dispositions.includes(p.disposition)||!reasons.includes(p.reason)||![p.goal,p.formula,p.variable,p.domain,p.lower,p.upper,p.point].every(v=>typeof v==='string')||typeof p.include_lower!=='boolean'||typeof p.include_upper!=='boolean'||!Array.isArray(p.evidence))throw failure()
  if(p.disposition!=='proposed'){
    if(p.reason==='none'||[p.goal,p.formula,p.variable,p.domain,p.lower,p.upper,p.point].some(Boolean)||p.include_lower||p.include_upper||p.evidence.length)throw failure()
    return p
  }
  const {goal:g,formula:f,variable:v,domain:d,lower:lo,upper:hi,include_lower:il,include_upper:iu,point}=p
  if(p.reason!=='none'||!goals.includes(g as WorkspaceOperation)||!domains.includes(d as typeof domains[number])||!f.trim()||!/^[A-Za-z0-9.()+*/^= \t-]{1,512}$/.test(f)||(f.match(/=/g)?.length??0)>1||
    !(/^[a-z][a-z0-9_]{0,15}$/.test(v)||!v&&['evaluate','simplify'].includes(g))||
    ['solve','solve_and_graph'].includes(g)&&!f.includes('=')||g==='create_graph'&&(v!=='x'||!/^y\s*=/.test(f))||!['solve','solve_and_graph','create_graph'].includes(g)&&f.includes('='))throw failure()
  if(['solve','solve_and_graph'].includes(g)){const [a,b]=f.split('=').map(x=>x.trim());if(a===v&&!/[A-Za-z]/.test(b)||b===v&&!/[A-Za-z]/.test(a))throw failure()}
  if(d==='interval'&&!(lo&&hi&&v)||d==='above'&&!(lo&&!hi&&!iu&&v)||d==='below'&&!(hi&&!lo&&!il&&v)||['reals','unspecified'].includes(d)&&Boolean(lo||hi||il||iu)||point&&(g!=='evaluate'||!v))throw failure()
  if([lo,hi,point].some(x=>x&&(x.length>64||!/^[-+]?(?:\d{1,18}(?:\.\d{1,18})?|\.\d{1,18})(?:\s*\/\s*[-+]?\d{1,18})?$/.test(x))))throw failure()
  if(p.evidence.length<1||p.evidence.length>8||new Set(p.evidence).size!==p.evidence.length||p.evidence.some(x=>typeof x!=='string'||!x.trim()||Array.from(x).length>160||text.indexOf(x)<0||text.indexOf(x)!==text.lastIndexOf(x)))throw failure()
  verifySourceMeaning(text,p)
  return p
}
export interface UnverifiedSemanticHint{schema_version:2;disposition:'unverified_private_hint';candidate:SemanticProposal;clarification:typeof HINT_CLARIFICATION}
export interface SemanticReviewV2{schema_version:2;proposal:SemanticProposal;unverified_hint:UnverifiedSemanticHint|null}
export type SemanticReview=SemanticProposal|SemanticReviewV2
export function decodeSemanticReviewV2(text:string,value:unknown):SemanticReviewV2{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==3||!['schema_version','proposal','unverified_hint'].every(k=>Object.hasOwn(value,k)))throw failure()
  const v=value as SemanticReviewV2;if(v.schema_version!==2)throw failure()
  const proposal=decodeSemanticProposal(text,v.proposal),hint=v.unverified_hint
  if(hint!==null){if(!hint||typeof hint!=='object'||Array.isArray(hint)||Object.keys(hint).length!==4||!['schema_version','disposition','candidate','clarification'].every(k=>Object.hasOwn(hint,k))||hint.schema_version!==2||hint.disposition!=='unverified_private_hint'||hint.clarification!==HINT_CLARIFICATION||proposal.disposition!=='clarification'||proposal.reason!=='unrepresented_constraint'||!safeUnverifiedCandidate(text,hint.candidate))throw failure()}
  return {schema_version:2,proposal,unverified_hint:hint}
}
export function decodeSemanticReview(text:string,value:unknown):{proposal:SemanticProposal;hint:UnverifiedSemanticHint|null}{
  if(value&&typeof value==='object'&&Object.hasOwn(value,'schema_version')){const review=decodeSemanticReviewV2(text,value);return {proposal:review.proposal,hint:review.unverified_hint}}
  return {proposal:decodeSemanticProposal(text,value),hint:null}
}
export function proposalToForm(proposal:SemanticProposal,capabilities:PrivateCapabilities):WorkspaceForm{
  if(proposal.disposition!=='proposed'||!availableOperations(capabilities).includes(proposal.goal as WorkspaceOperation))throw failure()
  const p=proposal,form={...initialForm(capabilities,p.formula),operation:p.goal as WorkspaceOperation,variables:p.variable}
  if(p.domain==='interval')return {...form,domain:'interval',lower:p.lower,upper:p.upper,lowerClosed:p.include_lower,upperClosed:p.include_upper,point:p.point}
  if(p.domain==='above'||p.domain==='below')return {...form,domain:'halfline',bound:p.domain==='above'?p.lower:p.upper,side:p.domain==='above'?'lower':'upper',closed:p.domain==='above'?p.include_lower:p.include_upper,point:p.point}
  return {...form,domain:p.domain==='reals'?'reals':'unspecified',point:p.point}
}
/** V2 comparison proof remains private; only its exact ordered formula enters
 * the already-existing teacher-confirmed native work flow. Re-derive it from
 * the current ORIGINAL just before accepting; never trust a mutated proof. */
export function localProofToForm(text:string,proof:LocalSourceProof,capabilities:PrivateCapabilities):WorkspaceForm{
  const exact=localSourceProof(text)
  if(!exact||exact.disposition!=='local'||!exact.domain||JSON.stringify(exact)!==JSON.stringify(proof))throw failure()
  return proposalToForm({disposition:'proposed',goal:exact.operation,formula:exact.formula,variable:exact.unknowns[0]??'',...exact.domain,evidence:[],reason:'none'},capabilities)
}
export const reasonText:Record<SemanticProposal['reason'],string>={
  none:'Review each quantity and constraint against your original question.',
  missing_detail:'A needed quantity or constraint is missing. Enter the exact formula yourself.',
  ambiguous:'The question has more than one possible interpretation.',
  unsupported_math:'This problem is outside the supported single-expression tools.',
  multiple_problems:'Separate the problem into one mathematical question at a time.',
  unrepresented_constraint:'The reader could not safely preserve the formula, evidence or constraints.',
  not_a_math_problem:'This does not appear to be a supported mathematical problem.'
}
