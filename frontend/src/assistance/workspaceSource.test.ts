import { describe, expect, it } from 'vitest'
import { captureSources, sourceStillCurrent, translateEquation, sourceDigest,reviewedSourceDraft } from './workspaceSource.ts'
import type { EquationObject } from '../types/board.ts'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'

const equation=(latex='\\frac{x^2-1}{x-1}=0'):EquationObject=>({id:'equation-safe',type:'equation',latex,x:0,y:0,scale:1,rotation:0})
const elements=[{id:'a',type:'text',text:'display wrap',originalText:'x^2-5*x+6=0',version:2,isDeleted:false},
  {id:'b',type:'text',text:'x>0',originalText:'x>0',version:3,isDeleted:false}]
function api(selected:Record<string,boolean>={a:true}, rows=elements):ExcalidrawImperativeAPI {
  return {getAppState:()=>({selectedElementIds:selected}),getSceneElementsIncludingDeleted:()=>rows} as unknown as ExcalidrawImperativeAPI
}
describe('S6 explicit selected source conversion and lineage',()=>{
  it('retains exact decimal digits and mathematical grouping, refuses ambiguous notation',()=>{
    expect(translateEquation('\\frac{x^2-1}{x-1}=0')).toBe('((x^2-1)/(x-1))=0')
    expect(translateEquation('\\sqrt{x-1}=x-3')).toBe('sqrt(x-1)=x-3')
    expect(translateEquation('x^{2}+0.10000000000000000001')).toBe('x^(2)+0.10000000000000000001')
    expect(translateEquation('x^{23}')).toBe('x^(23)')
    expect(translateEquation('\\sin\\left(x\\right)')).toBe('sin(x)')
    for(const str of ['\\text{hello}','\\frac{1}{2}x_2','\\sqrt[3]{x}','x^12','\\log_{2}(x)','\\int x dx','\\sin x','\\left(x\\right]','\\frac{1}{0','x<3','x^{a=b}','1 2','xy','x2','x\\pi','\\pi x']){
      expect(translateEquation(str),str).toBeNull()
    }
  })
  it('retains unresolved Unicode powers in the selected raw draft without translating them',()=>{
    const native=captureSources(api({a:true},[{...elements[0],originalText:'2²³'}]),[],null).items[0]
    expect(reviewedSourceDraft(native)).toBe('2²³')
    const mathlive=captureSources(api(),[equation('x²³')],'equation:equation-safe').items[0]
    expect(mathlive).toMatchObject({original:'x²³',formula:null})
    expect(reviewedSourceDraft(mathlive)).toBe('x²³')
  })
  it('captures native original text, stable id/version, selected set and revalidates deletion/edit/selection',()=>{
    const set=captureSources(api({a:true,b:true}),[],null)
    expect(set.items.map(x=>[x.id,x.original,x.version])).toEqual([['a','x^2-5*x+6=0',2],['b','x>0',3]])
    expect(sourceStillCurrent(set,api({b:true,a:true}),[])).toBe(true)
    expect(sourceStillCurrent(set,api({a:true}),[])).toBe(false)
    expect(sourceStillCurrent(set,api({a:true,b:true},[{...elements[0],version:3},elements[1]]),[])).toBe(false)
    expect(sourceStillCurrent(set,api({a:true,b:true},[{...elements[0],originalText:'changed'},elements[1]]),[])).toBe(false)
    expect(sourceStillCurrent(set,api({a:true,b:true},[{...elements[0],isDeleted:true},elements[1]]),[])).toBe(false)
  })
  it('defines local equation content revision only, exact source retention and digest',async()=>{
    const set=captureSources(api(),[equation()],'equation:equation-safe')
    expect(set.items[0]).toMatchObject({kind:'equation',id:'equation-safe',version:1,versionKind:'local-content',original:equation().latex})
    expect(sourceStillCurrent(set,api(),[{...equation(),x:100}])).toBe(true)
    expect(sourceStillCurrent(set,api(),[equation('x=3')])).toBe(false)
    expect(sourceStillCurrent(set,api(),[])).toBe(false)
    expect(await sourceDigest('a')).toBe('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb')
    expect(await sourceDigest('a ')).not.toBe(await sourceDigest('a'))
  })
  it('caps selection and exposes omissions instead of silently merging or truncating',()=>{
    const rows=Array.from({length:10},(_,i)=>({...elements[0],id:String(i)}))
    const set=captureSources(api(Object.fromEntries(rows.map(x=>[x.id,true])),rows),[],null)
    expect(set.items).toHaveLength(8);expect(set.omitted).toBe(2)
    expect(set.items[0].original).toBe(elements[0].originalText)
  })
})
