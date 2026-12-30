/** Conservative local-only literal matching. No algebraic equivalence,
 * fuzzy exclusion, regrouping, case folding or arbitrary expression eval. */
import type {BankTier} from './questionBankClient.ts'
import {ambiguousMathSpan} from '../graph/notation.ts'
import {validPlainVisualNotation} from './visualNotation.ts'
export type ExampleProvenance={title:string;author:string;edition:string;locator:string}
export type ReviewedExample={id:string;topic:string;tier:BankTier;expressions:string[];question:string[];source?:ExampleProvenance}
export type ExampleCandidate={id:string;topic:string;tier:BankTier;question:string[];source?:ExampleProvenance;kind:'complete-context'|'simple-formula'|'ordered-system'}
export type MatchRepresentation={kind:'complete-context'|'simple-formula'|'ordered-system'|'unsupported';reason:string;canonical:string;shorthand?:string[];intent?:'differentiate'|'solve'|'integrate'|'simplify'}
const superDigits:Readonly<Record<string,string>>=Object.fromEntries(Array.from('⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁽⁾ⁿⁱ').map((x,i)=>[x,Array.from('0123456789+-()ni')[i]]))
const subDigits:Readonly<Record<string,string>>=Object.fromEntries(Array.from('₀₁₂₃₄₅₆₇₈₉₊₋₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ').map((x,i)=>[x,Array.from('0123456789+-()aehijklmnoprstuvx')[i]]))
const supers=/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁽⁾ⁿⁱ]+/gu,subs=/[₀₁₂₃₄₅₆₇₈₉₊₋₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ]+/gu
const mapped=(s:string,table:Readonly<Record<string,string>>)=>Array.from(s,c=>table[c]).join('')
export function foldExampleMath(value:string):string{
  // A complete script run is meaningful, but never join baseline digits or
  // a second caret to it (x¹3 is not x^13; x₁2 is not x_12).
  if(ambiguousMathSpan(value,true)||/[₀₁₂₃₄₅₆₇₈₉₊₋₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ][A-Za-z0-9_.]/u.test(value)||/[0-9_][₀₁₂₃₄₅₆₇₈₉₊₋₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ]/u.test(value))return ''
  const converted=value.replace(supers,s=>{const x=mapped(s,superDigits);return '^'+(/^[+-]/.test(x)?'('+x+')':x)})
    .replace(subs,s=>'_'+mapped(s,subDigits))
  // Never compatibility-fold an unrecognized superscript/subscript modifier
  // into an ordinary identifier. It requires explicit corrected review.
  if(/[\u2070-\u209f\u1d2c-\u1d6a\u1d9b-\u1dbf]/u.test(converted))return ''
  return converted.replace(/[−–]/g,'-').replace(/[×·]/g,'*').replace(/\*\*/g,'^')
}
const safe=(s:string)=>!Array.from(s,c=>c.codePointAt(0)!).some(n=>(n<32&&n!==9&&n!==10&&n!==13)||n>=127&&n<=159||n>=0x202a&&n<=0x202e||n>=0x2066&&n<=0x2069)
// Exact full text preserves punctuation, word/token boundaries, decimal
// spelling, minus and case. Only line wrapping and space around operators
// are normalized (never turn two identifiers/numbers into one).
function contextText(value:string):string{
  if(!safe(value))return ''
  return foldExampleMath(value).replace(/\s+/gu,' ').trim().replace(/\s*([=+*/^()[\]<>:,;])\s*/gu,'$1').replace(/\s*-\s*/gu,'-')
}
const token=/[\p{L}_][\p{L}\p{N}_]*|(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)|[=+*/^()[\],<>!|'-]/uy
export function exactFormula(value:string):string|null{
  if(!safe(value))return null
  const input=foldExampleMath(value).trim();if(!input||input.length>512)return null
  const out:string[]=[];let k=0,hasVariable=false,space=false
  while(k<input.length){
    if(/\s/u.test(input[k])){space=true;k++;continue}
    token.lastIndex=k;const m=token.exec(input);if(!m)return null
    if(space&&out.length&&/^[\p{L}0-9_]/u.test(out[out.length-1])&&/^[\p{L}0-9_]/u.test(m[0]))return null
    out.push(m[0]);if(/^[\p{L}_]/u.test(m[0]))hasVariable=true;k=token.lastIndex;space=false
  }
  if(!hasVariable||out.length<2)return null
  // Do not equate x 13 with x13 or two adjacent identifiers; token boundary
  // remains explicit. This is an exact comparison, not a math evaluator.
  return out.join('\u001f')
}
type Intent=NonNullable<MatchRepresentation['intent']>
const prefix=/^\s*(differentiate|solve|integrate|simplify)\b(?:\s*:\s*|\.\s+|\s+)/iu
function splitIntent(value:string):{intent:Intent|null;value:string}{
  const match=prefix.exec(value);return match?{intent:match[1].toLowerCase() as Intent,value:value.slice(match[0].length)}:{intent:null,value}
}
const simpleIntent=(value:string):Intent|null=>/^Differentiate with respect to [\p{L}_][\p{L}\p{N}_]*\.$/u.test(value)?'differentiate':/^Solve over the real numbers\.$/u.test(value)?'solve':/^Find an indefinite integral with respect to [\p{L}_][\p{L}\p{N}_]*\.$/u.test(value)?'integrate':/^Collect like terms\.$/u.test(value)?'simplify':null
const systemIntent=(value:string)=>value==='Solve both equations over the real numbers.'||value==='Solve the linear system.'
const genericHeading=(value:string):Intent|null=>{const match=/^(differentiate|solve|integrate|simplify)\s*[:.]?$/i.exec(value);return match?match[1].toLowerCase() as Intent:null}
const role=(value:string)=>/with respect to ([\p{L}_][\p{L}\p{N}_]*)\.$/u.exec(value)?.[1]
const validFunctionNames=new Set(['sin','cos','tan','sec','csc','cot','sqrt','exp','log','ln','pi','e','abs'])
/** A lexical match must be one complete supported-looking expression, not a
 * prefix of prose or a dangling operator. The placeholder only checks the
 * known theta spelling's structure; exact comparison retains every token. */
function completeFormula(value:string,intent:Intent|null,variable?:string){
  const folded=foldExampleMath(value);if(!folded||!exactFormula(value))return false
  const names=folded.match(/[\p{L}_][\p{L}\p{N}_]*/gu)??[]
  if(variable&&names.some(name=>name!==variable&&!validFunctionNames.has(name)))return false
  if(!validPlainVisualNotation(folded.replace(/\btheta\b/g,'x').replace(/\b(?:sec|csc|cot)(?=\()/g,'sin')))return false
  const relations=folded.match(/[=<>]/g)??[]
  return intent==='solve'?relations.length===1&&relations[0]==='=':intent===null?relations.length<=1&&relations.every(r=>r==='='):!relations.length
}
export function representation(row:ReviewedExample):MatchRepresentation{
  if(!row.question.length||row.question.length>12||row.question.some(line=>!line.trim()||!safe(line)))return {kind:'unsupported',reason:'The reviewed example has no complete safe textual premise.',canonical:''}
  const canonical=contextText(row.question.join(' '));if(!canonical||canonical.length>16000)return {kind:'unsupported',reason:'Complete context exceeds the bounded local reader.',canonical:''}
  const intent=simpleIntent(row.question[0]);const formula=row.question.length===2?exactFormula(row.question[1]):null
  // Shorthand without an explicit variable role is safe only for a
  // single-variable derivative/integral. Additional identifiers require
  // complete original premise instead of assuming what is held constant.
  let roleSafe=true
  if(formula&&(intent==='differentiate'||intent==='integrate')){
    const variable=/with respect to ([\p{L}_][\p{L}\p{N}_]*)\.$/u.exec(row.question[0])?.[1]
    const known=new Set([variable,'sin','cos','tan','sec','csc','cot','sqrt','exp','log','ln','pi','e','abs'])
    roleSafe=Boolean(variable)&&formula.split('\u001f').filter(t=>/^[\p{L}_]/u.test(t)).every(x=>known.has(x))
  }
  if(intent&&formula&&roleSafe&&completeFormula(row.question[1],intent,role(row.question[0])))return {kind:'simple-formula',reason:'Complete single expression or ordered equation; no extra conditions or ambiguous variable roles in the reviewed premise.',canonical,shorthand:[formula],intent}
  if(systemIntent(row.question[0])&&row.question.length>=3&&row.question.slice(1).every(line=>completeFormula(line,'solve')))return {kind:'ordered-system',reason:'All ordered equations in one complete reviewed system; no separated/partial equations.',canonical,shorthand:row.question.slice(1).map(line=>exactFormula(line)!),intent:'solve'}
  return {kind:'complete-context',reason:'Full question text required: operation, bound roles, conditions, prose or matrix parts are meaningful. Bare matching fields are insufficient.',canonical}
}
function localBlocks(input:string){
  if(input.length>16000)return []
  return input.replace(/\r\n?/g,'\n').split(/\n\s*\n|\n\s*---\s*\n/g).map(block=>block.split('\n').map(s=>s.trim()).filter(Boolean)).filter(lines=>lines.length).map(lines=>{
    const parsed=lines.map(line=>{const p=splitIntent(line);return {...p,formula:exactFormula(p.value),complete:completeFormula(p.value,p.intent)}})
    return {lines,canonical:contextText(lines.join(' ')),parsed,heading:simpleIntent(lines[0]),generic:genericHeading(lines[0]),systemHeading:systemIntent(lines[0])}
  })
}
// The bounded max-size 876-row scan measured 314ms; parse each local
// block only once within this review (no cache, storage or cross-review data).
function matchOne(row:ReviewedExample,rep:MatchRepresentation,blocks:ReturnType<typeof localBlocks>,matchedBlocks:Set<number>):ExampleCandidate['kind']|null{
  if(rep.kind==='unsupported')return null
  let found:ExampleCandidate['kind']|null=null
  for(const [index,block] of blocks.entries()){
    if(block.canonical&&block.canonical===rep.canonical){found='complete-context';matchedBlocks.add(index);continue}
    if(rep.kind==='complete-context'||!rep.shorthand||!block.canonical)continue
    const {lines,parsed}=block
    if(rep.kind==='ordered-system'){
      const chosen=block.systemHeading?parsed.slice(1):parsed
      if(chosen.length!==rep.shorthand.length||chosen.some((item,i)=>!completeFormula(item.value,'solve')||item.intent!==null&&(i!==0||item.intent!=='solve')))continue
      if(chosen.every((item,i)=>item.formula===rep.shorthand![i])){found??='ordered-system';matchedBlocks.add(index)}
    }else{
      // Do not classify individual lines from an incompletely understood
      // block. A recognized shared operation heading can cover several
      // complete scalar expressions; separate explicit commands can coexist.
      // A bare equation list might be a system, so require a manual split.
      if(block.heading&&(block.heading!==rep.intent||contextText(lines[0])!==contextText(row.question[0])))continue
      const heading=block.heading||block.generic
      if(heading&&heading!==rep.intent)continue
      const chosen=heading?parsed.slice(1):parsed
      if(!chosen.length)continue
      if(heading){
        if(chosen.length>1&&heading==='solve'&&chosen.some(item=>item.intent!=='solve'))continue
        if(chosen.some(item=>item.intent!==null&&item.intent!==heading||!completeFormula(item.value,heading,block.heading?role(lines[0]):undefined)))continue
      }else if(chosen.length>1){
        if(chosen.some(item=>item.intent===null||!item.complete))continue
      }else if(!chosen[0].complete)continue
      for(const item of chosen){
        if(item.intent!==null&&item.intent!==rep.intent)continue
        if(item.formula===rep.shorthand[0]&&completeFormula(item.value,rep.intent??null,role(row.question[0]))){found??='simple-formula';matchedBlocks.add(index)}
      }
    }
  }
  return found
}
export function inspectReviewedExamples(rows:readonly ReviewedExample[],source:string):{candidates:ExampleCandidate[];uncertainBlocks:number[]}{
  const blocks=localBlocks(source),out:ExampleCandidate[]=[],matchedBlocks=new Set<number>()
  for(const row of rows){const kind=matchOne(row,representation(row),blocks,matchedBlocks);if(kind)out.push({id:row.id,topic:row.topic,tier:row.tier,question:row.question,source:row.source,kind})}
  return {candidates:out,uncertainBlocks:blocks.flatMap((b,i)=>!matchedBlocks.has(i)&&b.lines.length>1&&b.parsed.some(item=>item.formula!==null)?[i+1]:[])}
}
export function matchReviewedExamples(rows:readonly ReviewedExample[],source:string):ExampleCandidate[]{return inspectReviewedExamples(rows,source).candidates}
