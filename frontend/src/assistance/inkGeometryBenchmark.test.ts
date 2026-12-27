import { describe,expect,it } from 'vitest'
import { applyInkMoves,smoothMoves } from './inkSmooth.ts'

type Coord=number[]
const plateau=[[0,0],[10,10],[20,9],[30,11],[40,9],[50,11],[60,8],[70,10],[80,0]]
type Fixture={name:string;raw:Coord[];ideal:Coord[]}
const fixtures:Fixture[]=[{name:'plateau',raw:plateau,ideal:plateau.map(([x],i)=>[x,(i===0||i===8)?0:10])}]
const curves:[string,(i:number)=>number][]=[
  ['sine',i=>16*Math.sin(i*.16)],['arc',i=>12-.035*(i-20)**2],['diagonal',i=>.35*i+3*Math.sin(i*.15)],
]
for(const [name,f] of curves){
  const ideal=Array.from({length:41},(_,i)=>[i*5,f(i)])
  const raw=ideal.map(([x,y],i)=>[x,y+(i===0||i===40?0:((i%5)-2)*.65)])
  fixtures.push({name,raw,ideal})
}
const rmse=(points:Coord[],ideal:Coord[])=>Math.sqrt(points.reduce((total,[x,y],i)=>total+(x-ideal[i][0])**2+(y-ideal[i][1])**2,0)/points.length)

describe('synthetic geometry benchmark — NOT handwriting recognition',()=>{
  it('measures modest noise reduction against known synthetic ideal trajectories without rewriting the source',()=>{
    const records=fixtures.map(({name,raw,ideal})=>{
      const original=structuredClone(raw),moves=smoothMoves(raw,[],0,100),copy=applyInkMoves(raw,moves)
      expect(raw).toEqual(original);expect(copy).toHaveLength(raw.length)
      expect(copy[0]).toEqual(raw[0]);expect(copy.at(-1)).toEqual(raw.at(-1))
      const before=rmse(raw,ideal),after=rmse(copy,ideal)
      // Synthetic geometry only. A conservative correction may leave some
      // paths intact or make a negligible change; no OCR inference is made.
      expect(after).toBeLessThanOrEqual(before+.01)
      return {name,changedInteriorSamples:moves.length,before,after,relativeImprovement:1-after/before}
    })
    console.log('SYNTHETIC_GEOMETRY_BOUNDARY',JSON.stringify(records))
    expect(records.filter(row=>row.relativeImprovement>0).length).toBeGreaterThanOrEqual(3)
  })
  it('keeps small math marks intact rather than guessing symbol meaning',()=>{
    const syntheticMarks=[
      [[0,0],[.4,.6],[.6,.4]], // dot
      [[0,0],[4,0],[8,0],[12,0],[16,0]], // minus or fraction bar
      [[0,0],[1,3],[3,5],[1,7],[4,9]], // tiny superscript
      [[0,0],[6,8],[12,0],[8,4],[2,2]], // tight turn
    ]
    for(const points of syntheticMarks)expect(smoothMoves(points,[],0,100)).toEqual([])
  })
})
