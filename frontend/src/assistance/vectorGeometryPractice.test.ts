import {describe,expect,it} from 'vitest'
import {decodeGeometryInput,decodeGeometryProof,defaultGeometryDraft,draftFromGeometry,geometryProofLines,normalizeGeometryDraft,type GeometryInput} from './vectorGeometryPractice.ts'
const input=(tier:'Easy'|'Standard'|'Challenge')=>normalizeGeometryDraft(defaultGeometryDraft(tier))!
const checked=(t:GeometryInput,result:unknown)=>({schema_version:1,kind:'vector_geometry_checked',engine_version:'inkplot-vector-geometry-v1',task:t,result})
describe('reviewed vector geometry',()=>{
  it('checks a negative scalar product',()=>{
    const t=input('Easy'),v=checked(t,{kind:'scalar',value:'-7'})
    expect(geometryProofLines(decodeGeometryProof(v,t),false)).toEqual(['Dot product: -7.'])
    expect(()=>decodeGeometryProof(checked(t,{kind:'scalar',value:'7'}),t)).toThrow()
  })
  it('checks cross-product orientation, not just orthogonality or length',()=>{
    const t=input('Standard'),v=checked(t,{kind:'vector',components:['-8','0','2']})
    expect(geometryProofLines(decodeGeometryProof(v,t),false)).toEqual(['Cross product: (-8, 0, 2).'])
    expect(()=>decodeGeometryProof(checked(t,{kind:'vector',components:['8','0','-2']}),t)).toThrow()
  })
  it('checks unique, no and infinitely many line-plane intersections',()=>{
    const t=input('Challenge'),r={kind:'point',parameter:'1/3',coordinates:['4/3','2/3','0']}
    expect(geometryProofLines(decodeGeometryProof(checked(t,r),t),false)[0]).toContain('t = 1/3')
    expect(()=>decodeGeometryProof(checked(t,{...r,coordinates:['1','1','0']}),t)).toThrow()
    const p={...t,vectors:[t.vectors[0],['1','-1','0'],t.vectors[2]]}
    expect(geometryProofLines(decodeGeometryProof(checked(p,{kind:'parallel'}),p),false)[0]).toContain('No intersection')
    const u={...p,offset:'1'}
    expect(geometryProofLines(decodeGeometryProof(checked(u,{kind:'contained'}),u),false)[0]).toContain('entire line')
    expect(()=>decodeGeometryProof(checked(u,{kind:'parallel'}),u)).toThrow()
  })
  it('validates vectors, lengths, independent proofs, and bounded nonzero directions',()=>{
    const t=input('Challenge'),d=draftFromGeometry(t)
    expect(normalizeGeometryDraft({...d,offset:'2/2'})?.offset).toBe('1')
    for(const bad of ['0, 0, 0','1, 1/0, 2','1, 2','1, 2, 3, 4','9999, 1, 0'])
      expect(normalizeGeometryDraft({...d,vectors:[d.vectors[0],bad,d.vectors[2]]})).toBeNull()
    expect(()=>decodeGeometryInput({...t,unknown:'answer'})).toThrow()
    expect(()=>decodeGeometryInput({...t,vectors:[t.vectors[0],t.vectors[1],['2/2','1','1']]})).toThrow()
    expect(()=>decodeGeometryProof(checked(t,{kind:'parallel',raw:'bad'}),t)).toThrow()
  })
})
