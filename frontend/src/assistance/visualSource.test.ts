import { describe,expect,it } from 'vitest'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { captureSources,sourceStillCurrent } from './workspaceSource.ts'
import { captureVisualSelection,isolatedInk,MAX_INK_POINTS } from './visualSource.ts'

const base={version:1,versionNonce:23,isDeleted:false,x:10,y:10,width:24,height:24,angle:0,strokeWidth:2,opacity:100}
const img={...base,type:'image',id:'image1',fileId:'file1',scale:[1,-1],crop:{x:5,y:7,width:10,height:12,naturalWidth:20,naturalHeight:24}}
const pen={...base,type:'freedraw',id:'pen1',points:[[0,0],[10,10]],pressures:[],simulatePressure:true,strokeColor:'#112233',backgroundColor:'transparent',customData:{hidden:'unrelated'},link:'https://example.invalid',frameId:'unrelated',groupIds:['other'],boundElements:[{id:'other',type:'text'}]}
const other={...base,type:'rectangle',id:'other',customData:{unrelated:1}}
function api(ids:string[],rows:unknown[]=[img,pen,other]){return {getAppState:()=>({selectedElementIds:Object.fromEntries(ids.map(x=>[x,true]))}),getSceneElementsIncludingDeleted:()=>rows} as unknown as ExcalidrawImperativeAPI}
describe('S9 explicit visual selections',()=>{
  it('only one selected current image; existing crop and flipping retained, no mixed or disabled capture',()=>{
    const a=api(['image1']),set=captureSources(a,[],null,{image:true,ink:true})
    expect(set).toMatchObject({items:[],omitted:0,visual:{kind:'image',source:{id:'image1',version:1,nonce:23},fileId:'file1',crop:{x:.25,y:7/24,width:.5,height:.5},cropNatural:{width:20,height:24},flipX:false,flipY:true}})
    expect(sourceStillCurrent(set,a,[])).toBe(true)
    for(const next of [api(['image1','other']),api(['image1'],[{...img,version:2}]),api(['image1'],[{...img,fileId:'file2'}]),api(['image1'],[{...img,isDeleted:true}])])expect(sourceStillCurrent(set,next,[])).toBe(false)
    expect(captureVisualSelection(api(['image1','pen1']),['image1','pen1'],{image:true,ink:true})).toBeNull()
    expect(captureVisualSelection(a,['image1'],{})).toBeNull()
    expect(captureVisualSelection(api(['image1'],[{...img,crop:{...img.crop,width:30}}]),['image1'],{image:true})).toBeNull()
  })
  it('selected native ink only; copy geometry without underlying content, links, custom data or frame/group authority',()=>{
    const a=api(['pen1']),set=captureSources(a,[],null,{ink:true})
    expect(set.visual?.kind).toBe('ink')
    if(set.visual?.kind!=='ink')throw new Error('Expected ink selection')
    const copy=isolatedInk(set.visual,a)
    expect(copy.map(x=>x.id)).toEqual(['pen1'])
    expect(copy[0]).toMatchObject({points:[[0,0],[10,10]],strokeColor:'#112233',groupIds:[],frameId:null,link:null,boundElements:null})
    expect(copy[0]).not.toHaveProperty('customData');expect(copy[0].points).not.toBe(pen.points)
    expect(pen.frameId).toBe('unrelated')
    expect(captureVisualSelection(api(['pen1','other']),['pen1','other'],{ink:true})).toBeNull()
    expect(sourceStillCurrent(set,api(['pen1'],[{...pen,versionNonce:29}]),[])).toBe(false)
    expect(()=>isolatedInk(set.visual as Extract<NonNullable<typeof set.visual>,{kind:'ink'}>,api(['other']))).toThrow()
    for(const p of [{...pen,points:Array.from({length:MAX_INK_POINTS+1},()=>[1,2])},{...pen,points:undefined},{...pen,pressures:[1,2]},{...pen,isDeleted:true}]){
      expect(captureVisualSelection(api(['pen1'],[p]),['pen1'],{ink:true})).toBeNull()
    }
  })
})
