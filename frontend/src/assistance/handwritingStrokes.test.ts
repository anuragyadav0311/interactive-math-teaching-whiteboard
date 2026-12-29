import {describe,it,expect} from 'vitest'
import {normalizeHandwritingStrokes,strokePacketDigest} from './handwritingStrokes.ts'
import {createHash} from 'node:crypto'
const geometry=[{x:100,y:100,width:20,height:10,angle:0,points:[[0,0,999],[20,10,123]]},{x:110,y:110,width:0,height:0,angle:0,points:[[0,0,500]]}]
describe('P13 selected normalized handwriting-only packet',()=>{
 it('keeps every pen-up, aspect, order and tiny mark without ids/pressure/guessed time',async()=>{
  const packet=normalizeHandwritingStrokes(geometry)
  expect(packet).toEqual({schema_version:1,coordinate_space:'aspect-fit-1024',order:'scene_order',strokes:[[[0,0],[1024,512]],[[512,512]]]})
  await expect(strokePacketDigest(packet)).resolves.toBe(createHash('sha256').update(JSON.stringify(packet)).digest('hex'))
  await expect(strokePacketDigest(packet)).resolves.toBe('b0f0c59f309ecfb79b7e98e44e3367227928f7618d89bcb0d3684551c7ff1b85')
  expect(JSON.stringify(packet)).not.toMatch(/999|123|500|time|pressure|object_id/)
  expect(geometry[0].points[0]).toEqual([0,0,999])
 })
 it('handles rotation, refuses blank and preserves row ordering',()=>{
  expect(normalizeHandwritingStrokes([{x:0,y:0,width:20,height:0,angle:Math.PI/2,points:[[0,0],[20,0]]}]).strokes).toEqual([[[0,0],[0,1024]]])
  expect(normalizeHandwritingStrokes([...geometry].reverse()).strokes[0]).toEqual([[512,512]])
  for(const rows of [[],[{...geometry[0],points:[]}],[{...geometry[0],points:[[0,0]]}],[{...geometry[0],points:[[NaN,0],[1,0]]}],Array.from({length:33},()=>geometry[0])])expect(()=>normalizeHandwritingStrokes(rows)).toThrow()
 })
})
