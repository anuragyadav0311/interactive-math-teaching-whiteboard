import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { captureVisualSelection,visualStillCurrent,type BoardVisualSelection } from './visualSource.ts'
import type { EquationObject } from '../types/board.ts'
import { ambiguousMathSpan } from '../graph/notation.ts'

export interface CapturedSource {
  id:string
  kind:'native_text'|'equation'
  original:string
  version:number
  versionKind:'native-version'|'local-content'
  formula:string|null
}
export interface CapturedSelection {
  items:CapturedSource[]
  nativeSelection:string[]
  equationId:string|null
  omitted:number
  visual?:BoardVisualSelection
}
const MAX_SOURCES=8
const bounded=(text:string)=>text.trim().length>0&&Array.from(text).length<=2000
/** An ambiguous selected equation is not translated. Its original text is
 * available as a private, unresolved draft for an explicit teacher correction. */
export function reviewedSourceDraft(source:CapturedSource):string{
  return source.formula??(ambiguousMathSpan(source.original)?source.original:'')
}

/** A deliberately small presentation-to-grammar translator. No arbitrary
 * macros, rendered HTML, numeric conversion, inferred operator or units.
 * Every translated copy still requires teacher review and server grammar check.
 * Unhandled presentation syntax requests a manual correction. */
export function translateEquation(latex:string):string|null {
  if(!bounded(latex)||latex.length>2000||ambiguousMathSpan(latex))return null
  let index=0, nodes=0
  const fail=()=>{throw new Error('Unsupported notation')}
  const spaces=()=>{while(/\s/.test(latex[index]??''))index++}
  const command=()=>{
    const match=/^\\([A-Za-z]+)/.exec(latex.slice(index))
    if(!match)return fail()
    index+=match[0].length;return match[1]
  }
  const group=(depth:number)=>{
    spaces();if(latex[index++]!=='{')return fail()
    const value=sequence('}',depth+1)
    if(!value)return fail()
    return value
  }
  function sequence(end:string,depth:number):string {
    if(depth>12)return fail()
    let result=''
    while(index<latex.length){
      if(++nodes>512)return fail()
      const before=index
      spaces()
      const char=latex[index]
      if(before!==index&&/[0-9a-z.]$/.test(result)&&/[0-9a-z.]/.test(char??''))return fail()
      if(char===undefined)break
      if(end&&char===end){index++;return result}
      if(char==='\\'){
        const cmd=command()
        if(cmd==='right'){
          if(end!=='right')return fail()
          spaces();if(latex[index++]!==')')return fail()
          return result
        }
        if(cmd==='left'){
          spaces();if(latex[index++]!=='(')return fail()
          const inner=sequence('right',depth+1);if(!inner)return fail()
          result+='('+inner+')'
        } else if(cmd==='frac'){
          const a=group(depth),b=group(depth)
          result+='(('+a+')/('+b+'))'
        } else if(cmd==='sqrt'){if(/[a-z]$/.test(result))return fail();result+='sqrt('+group(depth)+')'}
        else if(cmd==='cdot'||cmd==='times')result+='*'
        else if(cmd==='div')result+='/'
        else if(cmd==='pi'){if(/[a-z]$/.test(result))return fail();spaces();if(/[a-z0-9_]/.test(latex[index]??''))return fail();result+='pi'}
        else if(['sin','cos','tan','ln','log','exp','asin','acos','atan'].includes(cmd??'')){
          if(/[a-z]$/.test(result))return fail()
          spaces()
          if(latex[index]==='{')result+=cmd+'('+group(depth)+')'
          else if(latex[index]==='('){index++;result+=cmd+'('+sequence(')',depth+1)+')'}
          else if(latex.slice(index,index+5)==='\\left'){
            if(command()!=='left')return fail()
            spaces();if(latex[index++]!=='(')return fail()
            result+=cmd+'('+sequence('right',depth+1)+')'
          }else return fail()
        }else return fail()
      }else if(char==='('){
        index++;result+='('+sequence(')',depth+1)+')'
      }else if(char==='^'){
        index++;spaces()
        if(latex[index]==='{')result+='^('+group(depth)+')'
        else {
          const exponent=latex[index++]
          if(!exponent||!/[0-9a-z]/.test(exponent)||/[0-9a-z.]/.test(latex[index]??''))return fail()
          result+='^'+exponent
        }
      }else if(/[0-9a-z.+*/-]/.test(char)||char==='='&&!end){
        if(/[a-z]$/.test(result)&&/[0-9a-z.]/.test(char))return fail()
        index++;result+=char
      }else return fail()
    }
    if(end)return fail()
    return result
  }
  try{
    const result=sequence('',0)
    return bounded(result)&&result.split('=').length<=2?result:null
  }catch{return null}
}

const selected=(api:ExcalidrawImperativeAPI|null)=>Object.entries(api?.getAppState().selectedElementIds??{}).filter(([,enabled])=>enabled).map(([id])=>id).sort()
export function captureSources(api:ExcalidrawImperativeAPI|null,equations:readonly EquationObject[],inspectorKey:string|null,visualFlags?:{image?:true;ink?:true}):CapturedSelection {
  const equationId=inspectorKey?.startsWith('equation:')?inspectorKey.slice(9):null
  if(equationId){
    const equation=equations.find(e=>e.id===equationId)
    return {nativeSelection:[],equationId,omitted:equation&&bounded(equation.latex)?0:1,
      items:equation&&bounded(equation.latex)?[{kind:'equation',id:equation.id,original:equation.latex,formula:translateEquation(equation.latex),version:1,versionKind:'local-content'}]:[]}
  }
  const ids=selected(api),wanted=new Set(ids),items:CapturedSource[]=[]
  const visual=visualFlags?captureVisualSelection(api,ids,visualFlags):null
  if(visual)return {nativeSelection:ids,equationId:null,omitted:0,items:[],visual}
  // Bound the copied content, not just the eventual transport body. Scene
  // elements are read in board order, never auto-combined into a formula.
  for(const element of api?.getSceneElementsIncludingDeleted()??[]){
    if(!wanted.has(element.id)||element.isDeleted||element.type!=='text'||items.length>=MAX_SOURCES)continue
    const original=element.originalText??element.text
    if(!bounded(original))continue
    items.push({id:element.id,kind:'native_text',version:element.version,versionKind:'native-version',original,formula:original})
  }
  return {items,nativeSelection:ids,equationId:null,omitted:ids.length-items.length}
}
export function sourceStillCurrent(capture:CapturedSelection,api:ExcalidrawImperativeAPI|null,equations:readonly EquationObject[]):boolean {
  if(capture.visual)return visualStillCurrent(capture.visual,api)
  if(capture.equationId){
    const original=capture.items[0],live=equations.find(e=>e.id===capture.equationId)
    return Boolean(original&&live&&live.latex===original.original)
  }
  if(capture.nativeSelection.length===0)return true
  const liveSelection=api?.getAppState().selectedElementIds??{}
  if(Object.values(liveSelection).filter(Boolean).length!==capture.nativeSelection.length||capture.nativeSelection.some(id=>!liveSelection[id]))return false
  const wanted=new Map(capture.items.map(item=>[item.id,item]))
  for(const e of api?.getSceneElementsIncludingDeleted()??[]){
    const item=wanted.get(e.id)
    if(!item)continue
    if(e.type!=='text'||e.isDeleted||e.version!==item.version||(e.originalText??e.text)!==item.original)return false
    wanted.delete(e.id)
    if(!wanted.size)return true
  }
  return wanted.size===0
}
export async function sourceDigest(source:string):Promise<string> {
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source))
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}
