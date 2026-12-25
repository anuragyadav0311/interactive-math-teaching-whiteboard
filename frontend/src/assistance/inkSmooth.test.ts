import { describe,expect,it } from 'vitest'
import { applyInkMoves,smoothMoves } from './inkSmooth.ts'

const points=[[0,0],[10,10],[20,9],[30,11],[40,9],[50,11],[60,8],[70,10],[80,0]]
describe('S10 bounded deterministic path proposal',()=>{
  it('uses local arc-length weighting and strength without changing hull, endpoints, dots or source',()=>{
    const original=structuredClone(points)
    const moves=smoothMoves(points,[],0,100)
    expect(moves).toEqual([[2,5081,2436],[4,10240,2483]])
    const output=applyInkMoves(points,moves)
    expect(output[0]).toEqual(points[0]);expect(output.at(-1)).toEqual(points.at(-1))
    expect(output).toHaveLength(points.length);expect(points).toEqual(original)
    expect(smoothMoves(points,[],0,0)).toEqual([])
    expect(smoothMoves([[0,0],[1,1],[2,0]],[],0,100)).toEqual([])
    expect(smoothMoves([[0,0],[10,.1],[20,0],[30,.2],[40,0]],[],0,100)).toEqual([])
    for(const symbol of [ [[0,0],[1,1],[2,0],[2,1],[0,1]],[[0,0],[4,0],[8,0],[12,0],[16,0]],[[0,0],[1,3],[3,5],[1,7],[4,9]],[[0,0],[6,8],[12,0],[8,4],[2,2]] ])expect(smoothMoves(symbol,[],0,100)).toEqual([])
  })
  it('preserves hard corners, pressure peaks, disconnected jumps, third coordinates and rotated frame support',()=>{
    const pressure=[0.4,0.4,0.95,0.4,0.4,0.4,0.4,0.4,0.4]
    expect(smoothMoves(points,pressure,0,100).some(m=>m[0]===2)).toBe(false)
    const rotated=smoothMoves(points,[],.72,100)
    const changed=applyInkMoves(points.map((p,i)=>[...p,i/10]),rotated)
    expect(changed.map(p=>p[2])).toEqual(points.map((_,i)=>i/10))
    const support=(rows:readonly (readonly number[])[])=>[...Array(4)].map((_,i)=>Math.max(...rows.map(p=>p[0]*Math.cos(.72+i*Math.PI/2)+p[1]*Math.sin(.72+i*Math.PI/2))))
    const a=support(points),b=support(changed);a.forEach((n,i)=>expect(b[i]).toBeCloseTo(n,9))
    expect(smoothMoves([[0,0],[10,1],[20,0],[100,10],[110,12],[120,10],[130,0]],[],0,100).some(m=>m[0]===2||m[0]===3)).toBe(false)
    expect(()=>smoothMoves([[0,0],[NaN,1]],[],0,100)).toThrow()
  })
  it('is bounded over a long stroke without reallocating or changing counts',()=>{
    const long=Array.from({length:10000},(_,i)=>[i*.5,Math.sin(i/10)*8+(i%3)*.01])
    const timings:number[]=[]
    for(let i=0;i<5;i++){
      const start=performance.now(),moves=smoothMoves(long,[],0,100),output=applyInkMoves(long,moves)
      timings.push(performance.now()-start)
      expect(output).toHaveLength(10000);expect(output[0]).toEqual(long[0]);expect(output.at(-1)).toEqual(long.at(-1))
    }
    const ordered=timings.slice().sort((a,b)=>a-b)
    console.log('S10_SYNTHETIC_10K_TS_MS',JSON.stringify({samples:timings,p50:ordered[2],p95:ordered[4]}))
    expect(ordered[4]).toBeLessThan(1000)
    expect(()=>smoothMoves([...long,[0,0]],[],0,100)).toThrow()
  })
})
