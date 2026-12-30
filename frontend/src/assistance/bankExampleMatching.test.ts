import {describe,it,expect} from 'vitest'
import {readFileSync} from 'node:fs'
import {matchReviewedExamples,representation,exactFormula,type ReviewedExample} from './bankExampleMatching.ts'
import {poolFreshCount,poolExclusions,recordPool,replacePool,reviewedPools,sameBankIdentity,MAX_POOL_EXCLUSIONS,type PoolHistory} from './bankExclusions.ts'
const row=(id:string,topic:string,question:string[],expressions:string[],tier:ReviewedExample['tier']='Easy'):ReviewedExample=>({id,topic,tier,question,expressions})
const power=row('power','powers',['Differentiate with respect to x.','x^13'],['x^13'])
const system=row('system','linear-systems',['Solve both equations over the real numbers.','x+y=5','x-y=1'],['x+y','5','x-y','1'])
const area=row('area','area-mean',['Find the area under the curve and its mean ordinate from 0 to pi.','sin(x)'],['sin(x)','0','pi'])
const guarded=row('guarded','powers',['Differentiate with respect to x.','x^(1/2)','Assume x > 0.'],['x^(1/2)'])
const integral=row('integral','indefinite-integrals',['Find an indefinite integral with respect to x.','x^13'],['x^13'])
const matrix=row('matrix','bulk-linear-inverse',['Find the inverse, if invertible.','[ 1, 2 ]','[ 3, 4 ]'],['Find the inverse, if invertible. [ 1, 2 ] [ 3, 4 ]'])
const all=[power,system,area,guarded,integral,matrix]
const ids=(input:string,rows=all)=>matchReviewedExamples(rows,input).map(x=>x.id)
const files=['question_bank_catalogue.json','question_bank_packs/reviewed-author-64.json','question_bank_packs/reviewed-engineering-114.json','question_bank_packs/reviewed-engineering-68.json','question_bank_packs/reviewed-distinct-author-86.json']
const pinned:ReviewedExample[]=files.flatMap(f=>JSON.parse(readFileSync(new URL('../../../backend/app/assistance/'+f,import.meta.url),'utf8')).questions.map((q:{id:string;topic:string;tier:ReviewedExample['tier'];match_expressions:string[];question:string[]})=>row(q.id,q.topic,q.question,q.match_expressions,q.tier)))
describe('P08 exact local candidate matching, no automatic exclusion',()=>{
  it('superscript exponent runs match caret and double-star, preserve ordinary identifier, subscript and decimal',()=>{
    for(const s of ['x^13','x**13','x¹³'])expect(ids(s,[power])).toEqual(['power'])
    for(const s of ['x¹3','x^2²','x².5','x²e3','x¹³^2','x₁2'])expect(exactFormula(s)).toBeNull()
    expect(ids('x13',[power])).toEqual([]);expect(ids('x^13\n\n'+'z'.repeat(16000),[power])).toEqual([]);expect(ids('x 13',[power])).toEqual([])
    expect(exactFormula('x₁+2.0')).toBe(exactFormula('x_1+2.0'));expect(exactFormula('x1+2')).not.toBe(exactFormula('x_1+2.0'))
    expect(exactFormula('x⁻²')).toBe(exactFormula('x^(-2)'));expect(exactFormula('xᵃ+1')).toBeNull()
    expect(exactFormula('.5*x')).not.toBe(exactFormula('5*x'));expect(exactFormula('pi')).toBeNull();expect(exactFormula('0')).toBeNull();expect(exactFormula('1')).toBeNull()
  })
  it('prefix removal does not consume minus, alter case/grouping, or match a different explicit operation',()=>{
    for(const s of ['Differentiate -x^13','Differentiate: -x^13','Differentiate −x¹³','X^13','(x)^13','Integrate: x^13','Differentiate with respect to y.\nx^13','Differentiate: x^13\nx=1'])expect(ids(s,[power])).toEqual([])
    expect(ids('Differentiate: x^13',[power,integral])).toEqual(['power']);expect(ids('Integrate: x^13',[power,integral])).toEqual(['integral'])
  })
  it('never drops an unclassified neighbouring constraint or diagram/equation role',()=>{
    for(const extra of ['w.r.t. y','using y as the variable','for positive x','for y','when x is negative','mod 2','shown in the diagram','x=1','a second exercise','Differentiate x+'])expect(ids('Differentiate x^13\n'+extra,[power]),extra).toEqual([])
    for(const input of ['Differentiate x¹3','Differentiate x₁2','Differentiate x₁y','Differentiate ｘ^13'])expect(ids(input,[power])).toEqual([])
    expect(ids('Differentiate x¹³',[power])).toEqual(['power']);expect(ids('x^13',[power])).toEqual(['power'])
    expect(ids('w.r.t. y\n\nDifferentiate x^13',[power])).toEqual(['power'])
  })
  it('retains explicit separate questions and complete single-operation multiline lists',()=>{
    const second=row('second','powers',['Differentiate with respect to x.','x^12'],['x^12'])
    for(const input of ['Differentiate x^13\nDifferentiate x^12','Differentiate x^13\n\nDifferentiate x^12','Differentiate with respect to x.\nx^13\nx^12','Differentiate\nx^13\nx^12'])expect(ids(input,[power,second]),input).toEqual(['power','second'])
    expect(ids('x^13\nx^12',[power,second])).toEqual([])
    expect(ids('Differentiate with respect to x.\nx^13\ny^2',[power])).toEqual([])
    expect(ids('Differentiate x^13\nIntegrate x^13',[power,integral])).toEqual(['power','integral'])
    expect(ids('Differentiate x^13\n---\nDifferentiate x^12',[power,second])).toEqual(['power','second'])
  })
  it('complete ordered system must remain together, never one equation or context across separate examples',()=>{
    expect(ids('Solve: x+y=5\nx-y=1',[system])).toEqual(['system'])
    expect(ids('Solve: x+y=5\n\nSolve: x-y=1',[system])).toEqual([])
    expect(ids('Solve: x-y=1\nx+y=5',[system])).toEqual([])
    expect(ids('Solve: x+y=5\nx-y=2',[system])).toEqual([])
    expect(ids('x+y=5\n0',[system])).toEqual([])
  })
  it('requires full bound roles, conditions and context; scalar fragments and changed bounds do not match',()=>{
    expect(ids(area.question.join('\n'))).toContain('area')
    expect(ids('Find the area under the curve and its mean ordinate from 0 to 1.\nsin(x)')).not.toContain('area')
    expect(ids('sin(x)\n0\npi')).not.toContain('area')
    expect(ids('Differentiate: x^(1/2)')).not.toContain('guarded')
    expect(ids(guarded.question.join('\n'))).toContain('guarded')
    expect(ids(guarded.question.join('\n').replace('>','<'))).not.toContain('guarded')
    expect(ids(matrix.question.join('\n'))).toContain('matrix');expect(ids('[ 1, 2 ]\n[ 3, 4 ]')).not.toContain('matrix')
  })
  it('every exact pinned reviewed row has a complete canonical representation or explicit refusal',()=>{
    expect(pinned.length).toBe(876);const totals:Record<string,number>={};const failures:string[]=[]
    for(const q of pinned){const rep=representation(q);totals[rep.kind]=(totals[rep.kind]??0)+1;expect(rep.reason).not.toBe('')
      if(rep.kind!=='unsupported'&&!ids(q.question.join('\n'),[q]).includes(q.id))failures.push(q.id)
    }
    console.log('PINNED CANONICAL EXAMPLE COVERAGE',JSON.stringify({total:pinned.length,...totals,failures}));expect(failures).toEqual([])
  })
  it('profiles bounded 876-row actual scan without caching, retains all selected candidates only',()=>{
    const blocks:string[]=[];let length=0
    for(const q of pinned){const block=q.question.join('\n');if(length+block.length+2>15500)break;blocks.push(block);length+=block.length+2}
    const text=blocks.join('\n\n');const t=performance.now(),candidates=matchReviewedExamples(pinned,text);const ms=performance.now()-t
    console.log('LOCAL EXAMPLE MATCH PROFILE',JSON.stringify({rows:pinned.length,characters:text.length,blocks:blocks.length,candidates:candidates.length,ms:Math.round(ms)}))
    expect(candidates.length).toBeGreaterThanOrEqual(blocks.length);expect(reviewedPools(candidates,new Set()).size).toBe(0)
    const first=candidates[0],second=candidates.find(q=>q.id!==first.id)!;const selected=reviewedPools(candidates,new Set([first.id]));expect(poolExclusions(new Map(),selected,first.topic,first.tier)).toContain(first.id);expect(poolExclusions(new Map(),selected,second.topic,second.tier)).not.toContain(second.id)
  })
  it('257 unrelated retrieval IDs never block a different pool; caps and clears are scoped and tied to login/revision',()=>{
    let seen:PoolHistory=recordPool(new Map(),'unrelated','Challenge',Array.from({length:257},(_,i)=>'u-'+i));const matched=recordPool(new Map(),'powers','Easy',['power']);
    expect(poolExclusions(seen,matched,'unrelated','Challenge').size).toBeGreaterThan(MAX_POOL_EXCLUSIONS)
    expect(poolExclusions(seen,matched,'powers','Easy')).toEqual(new Set(['power']))
    expect(poolFreshCount(300,new Set(Array.from({length:256},(_,i)=>String(i))))).toBe(44);expect(poolFreshCount(300,poolExclusions(seen,matched,'unrelated','Challenge'))).toBeNull();expect(poolFreshCount(4,poolExclusions(seen,matched,'powers','Easy'))).toBe(3);expect(poolFreshCount(0,new Set(['unknown']))).toBeNull()
    seen=recordPool(seen,'powers','Easy',['p2']);expect(poolExclusions(seen,matched,'powers','Easy')).toEqual(new Set(['p2','power']))
    const cleared=replacePool(seen,'powers','Easy',new Set());expect(poolExclusions(cleared,matched,'powers','Easy')).toEqual(new Set(['power']));expect(poolExclusions(cleared,matched,'unrelated','Challenge').size).toBe(257)
    const identity={roomId:'room-a',generation:1,version:2 as const,revision:'a'.repeat(64)}
    expect(sameBankIdentity(identity,{...identity})).toBe(true)
    for(const changed of [{...identity,roomId:'room-b'},{...identity,generation:2},{...identity,version:1 as const},{...identity,revision:'b'.repeat(64)}])expect(sameBankIdentity(identity,changed)).toBe(false)
  })
})
