import { createHash } from 'node:crypto'
import { expect,it } from 'vitest'
import type { ExcalidrawElement,ExcalidrawFreeDrawElement } from '@excalidraw/excalidraw/element/types'
import { inkSignature,validateTidyRows,freezeTidyRows,currentTidyRows,reviewedInkCopyRows } from './inkTidySource.ts'
const points=[[0,0],[10,10],[20,9],[30,11],[40,9],[50,11],[60,8],[70,10],[80,0]]
const row={id:'fixture-pen',type:'freedraw',x:-0,y:150.00000000000003,width:80,height:11,angle:.72,strokeColor:'#1e1e1e',backgroundColor:'transparent',fillStyle:'solid',strokeWidth:2,strokeStyle:'solid',roughness:0,opacity:100,groupIds:['group-one'],frameId:null,roundness:null,seed:123,version:9,versionNonce:19,isDeleted:false,boundElements:null,updated:1700000000000,link:null,locked:false,index:'a0',points,pressures:Array(9).fill(.4),simulatePressure:false,lastCommittedPoint:null,customData:{boardGraphPlacements:[]}} as unknown as ExcalidrawFreeDrawElement
const hash=(e:ExcalidrawFreeDrawElement)=>createHash('sha256').update(inkSignature(e)).digest('hex')
it('preserves exact binary64 geometry and pressure identity shared with server across the actual JSON boundary',()=>{
  expect(hash(row)).toBe('87e87b9307e2085969d2ef74320e57aee41568245955f2998a447f5ab3860aaf')
  expect(hash(JSON.parse(JSON.stringify(row)))).toBe(hash(row))
  expect(hash({...row,y:150})).not.toBe(hash(row));expect(hash({...row,versionNonce:20})).not.toBe(hash(row))
  expect(hash({...row,pressures:[.4000000000000001,...row.pressures.slice(1)]})).not.toBe(hash(row))
})
it('admits only exact complete ordinary native compatible groups',()=>{
  const second={...row,id:'next-pen'}
  expect(validateTidyRows([row,second],['fixture-pen','next-pen'])).toEqual([row,second])
  for(const candidate of [{...row,locked:true},{...row,customData:{boardGraphPlacements:[{}]}},{...row,type:'rectangle'},{...row,pressures:[.2]},{...row,points:[[NaN,1]]}]){
    expect(()=>validateTidyRows([candidate as ExcalidrawElement],['fixture-pen'])).toThrow()
  }
  expect(()=>validateTidyRows([row,second],['fixture-pen'])).toThrow();expect(()=>validateTidyRows([row],['missing'])).toThrow()
})


it('refuses same-stamp changed geometry after a teacher reviewed the original ink, rather than recapturing it for copy',()=>{
  const original={...row,groupIds:[]},selection={kind:'ink' as const,sources:[{id:original.id,version:original.version,nonce:original.versionNonce}]}
  let scene:ExcalidrawElement[]=[original]
  const api={getSceneElementsIncludingDeleted:()=>scene,getAppState:()=>({selectedElementIds:{[original.id]:true}})} as Parameters<typeof freezeTidyRows>[0]
  const frozen=freezeTidyRows(api,selection)
  expect(reviewedInkCopyRows(api,selection,frozen)).toEqual(frozen)
  const changed={...original,points:original.points.map((p,i)=>i===1?[p[0]+.25,p[1]]:p)} as ExcalidrawFreeDrawElement
  scene=[changed]
  expect(currentTidyRows(api,selection)[0].version).toBe(original.version) // old recapture alone accepts wrong geometry
  expect(typeof reviewedInkCopyRows).toBe('function')
  expect(()=>reviewedInkCopyRows(api,selection,frozen)).toThrow()
})
