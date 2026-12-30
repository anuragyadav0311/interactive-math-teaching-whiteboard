import type { DraftSnapshot, InterpretRequest, ProposedReading } from './contracts.ts'
import type { PrivateCapabilities } from './client.ts'
import { canonicalData } from '../store/lessonIdentity.ts'
import { ambiguousMathSpan,notationMessage } from '../graph/notation.ts'

export type WorkspaceOperation=Exclude<InterpretRequest['operation'],'word_problem'>
type DomainKind=ProposedReading['domain']['kind']|'complex'
export interface WorkspaceForm {
  text:string
  operation:WorkspaceOperation
  variables:string
  domain:DomainKind
  lower:string;upper:string;lowerClosed:boolean;upperClosed:boolean
  secondLower:string;secondUpper:string;secondLowerClosed:boolean;secondUpperClosed:boolean
  bound:string;side:'lower'|'upper';closed:boolean
  point:string;angles:''|'radians'|'degrees'
}
/** Only the active mathematical fields count. Hidden values from an earlier
 * operation/domain cannot block a new, otherwise complete draft. */
export function workspaceNotationIssues(form:WorkspaceForm){
  const inputs:[string,string][]=[['Private formula',form.text]]
  if(form.domain==='interval'||form.domain==='rectangle')inputs.push(['Lower bound',form.lower],['Upper bound',form.upper])
  if(form.domain==='rectangle')inputs.push(['Second lower bound',form.secondLower],['Second upper bound',form.secondUpper])
  if(form.domain==='halfline')inputs.push(['Bound',form.bound])
  if(form.operation==='evaluate')inputs.push(['Evaluation point',form.point])
  return inputs.flatMap(([label,raw])=>{const span=ambiguousMathSpan(raw);return span?[{label,raw,span}]:[]})
}
export const operationLabels:Record<WorkspaceOperation,string>={
  solve:'Solve',create_graph:'Create graph',solve_and_graph:'Solve & graph',simplify:'Simplify',evaluate:'Evaluate',
  differentiate:'Differentiate',critical_points:'Find critical points',
}
export function initialForm(capabilities:PrivateCapabilities,text=''):WorkspaceForm {
  return {text,operation:capabilities.checked?'solve':'create_graph',variables:'x',domain:'unspecified',
    lower:'',upper:'',lowerClosed:true,upperClosed:true,secondLower:'',secondUpper:'',secondLowerClosed:true,secondUpperClosed:true,
    bound:'',side:'lower',closed:false,point:'',angles:''}
}
export function availableOperations(c:PrivateCapabilities):WorkspaceOperation[]{
  return (Object.keys(operationLabels) as WorkspaceOperation[]).filter(o=>o==='create_graph'?c.plot:o==='solve_and_graph'?c.checked&&c.plot:c.checked)
}
export const calculusGraphAction=(operation:InterpretRequest['operation'])=>operation==='differentiate'?'Preview original and derivative':operation==='critical_points'?'Preview function and critical points':null
export const sameConfirmedReading=(a:ProposedReading,b:ProposedReading)=>canonicalData(a)===canonicalData(b)
/** Reuse the exact checked parent for an optional calculus preview. No fresh
 * interpretation or regenerated expression can stand in for that authority. */
export function checkedCalculusPreview(base:InterpretRequest,parent:DraftSnapshot,reading:ProposedReading):boolean{
  return Boolean(calculusGraphAction(base.operation))&&parent.operation===base.operation&&parent.source_kind===base.source.kind&&
    parent.source_version===base.source.source_version&&parent.input_revision===base.input_revision&&parent.outcome.status==='exact_checked'&&
    sameConfirmedReading(parent.outcome.reading,reading)&&base.source.kind==='typed'&&reading.expressions.length===1&&base.source.text===reading.expressions[0]
}
export type IntentFields=Pick<InterpretRequest,'operation'|'variables'|'domain'|'assumptions'|'units'|'evaluation_point'>
export function buildIntent(form:WorkspaceForm,explicitComplexCorrection=false,sourceUnits:IntentFields['units']=[]):IntentFields {
  const variables=form.variables.trim()?form.variables.split(',').map(v=>v.trim()):[]
  if(variables.length>3||new Set(variables).size!==variables.length||variables.some(v=>!/^[a-z][a-z0-9_]{0,15}$/.test(v)))throw new Error('Use up to three distinct variable names, separated by commas.')
  if(!form.text.trim()||Array.from(form.text).length>2000)throw new Error('Enter an expression or equation up to 2,000 characters.')
  if(ambiguousMathSpan(form.text))throw new Error(notationMessage)
  const interval=(variable:string, lower:string,upper:string,lower_closed:boolean,upper_closed:boolean)=>{
    if(!variable||!lower.trim()||!upper.trim())throw new Error('Enter both interval bounds and the variable.')
    if(ambiguousMathSpan(lower)||ambiguousMathSpan(upper))throw new Error('Interval bound: '+notationMessage)
    return {kind:'interval' as const,variable,lower,upper,lower_closed,upper_closed}
  }
  let domain:IntentFields['domain']
  switch(form.domain){
    case 'interval':domain=interval(variables[0]??'',form.lower,form.upper,form.lowerClosed,form.upperClosed);break
    case 'halfline':
      if(!variables[0]||!form.bound.trim())throw new Error('Enter a variable and half-line bound.')
      if(ambiguousMathSpan(form.bound))throw new Error('Half-line bound: '+notationMessage)
      domain={kind:'halfline',variable:variables[0],bound:form.bound,side:form.side,closed:form.closed};break
    case 'rectangle':domain={kind:'rectangle',first:interval(variables[0]??'',form.lower,form.upper,form.lowerClosed,form.upperClosed),
      second:interval(variables[1]??'',form.secondLower,form.secondUpper,form.secondLowerClosed,form.secondUpperClosed)};break
    case 'complex':
      if(!explicitComplexCorrection)throw new Error('Complex-domain calculation is not supported. A real solution set cannot certify complex roots.')
      domain={kind:'unspecified'};break
    default:domain={kind:form.domain}
  }
  if(form.operation==='evaluate'&&ambiguousMathSpan(form.point))throw new Error('Evaluation point: '+notationMessage)
  if(sourceUnits.length>1||sourceUnits.some(u=>variables.length!==1||u.variable!==variables[0]||!/^INR\/(?:notebook|pencil|pen|book|ticket)$/.test(u.unit))||sourceUnits.length&&form.angles)throw new Error('Check the original unit roles again.')
  return {operation:form.operation,variables,domain,assumptions:[],
    units:form.angles&&variables.length===1?[{variable:variables[0],unit:form.angles}]:sourceUnits.map(u=>({...u})),
    evaluation_point:form.operation==='evaluate'&&form.point.trim()&&variables.length===1?{variable:variables[0],value:form.point}:null}
}
export function domainLabel(domain:ProposedReading['domain']):string {
  if(domain.kind==='reals')return 'All real numbers (subject to expression restrictions)'
  if(domain.kind==='unspecified')return 'Not specified'
  if(domain.kind==='halfline')return domain.variable+(domain.side==='lower'?(domain.closed?' ≥ ':' > '):(domain.closed?' ≤ ':' < '))+domain.bound
  if(domain.kind==='rectangle')return domainLabel(domain.first)+' × '+domainLabel(domain.second)
  return domain.variable+' ∈ '+(domain.lower_closed?'[':'(')+domain.lower+', '+domain.upper+(domain.upper_closed?']':')')
}
