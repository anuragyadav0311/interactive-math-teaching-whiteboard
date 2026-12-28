import {describe,expect,it} from 'vitest'
import {decodeMatrixTaskInput,decodeMatrixTaskProof,defaultMatrixTaskDraft,matrixTaskProofLines,normalizeMatrixTaskDraft,type MatrixTaskInput} from './matrixBasicsPractice.ts'
const proof=(task:MatrixTaskInput,result:unknown)=>({schema_version:1,kind:'matrix_basics_checked',engine_version:'inkplot-matrix-basics-v1',task,result})
describe('bounded exact 2x2 practice',()=>{
  it('checks determinant and the exact rational inverse',()=>{
    const a=defaultMatrixTaskDraft('Easy'),b=defaultMatrixTaskDraft('Standard')
    expect(matrixTaskProofLines(decodeMatrixTaskProof(proof(a,{kind:'determinant',value:'11'}),a),false)).toEqual(['Determinant: 11.'])
    expect(matrixTaskProofLines(decodeMatrixTaskProof(proof(b,{kind:'inverse',matrix:[['2','-2/3'],['0','1/3']]}),b),false)).toEqual(['Inverse: [2, -2/3; 0, 1/3].'])
    expect(()=>decodeMatrixTaskProof(proof(b,{kind:'singular'}),b)).toThrow()
  })
  it('checks two exact roots, completeness and canonical order',()=>{
    const a=defaultMatrixTaskDraft('Challenge')
    const roots=[{value:'2',dimension:1,multiplicity:1},{value:'5',dimension:1,multiplicity:1}]
    expect(matrixTaskProofLines(decodeMatrixTaskProof(proof(a,{kind:'eigen',roots}),a),false)).toHaveLength(2)
    for(const wrong of [roots.slice(1),[...roots].reverse(),[{...roots[0],value:'-2'},roots[1]]])
      expect(()=>decodeMatrixTaskProof(proof(a,{kind:'eigen',roots:wrong}),a)).toThrow()
  })
  it('distinguishes singular, repeated scalar and repeated Jordan cases and nonreal spectra',()=>{
    const a:MatrixTaskInput={kind:'inverse',matrix:[['1/2','1'],['1','2']]}
    expect(matrixTaskProofLines(decodeMatrixTaskProof(proof(a,{kind:'singular'}),a),false)).toEqual(['No inverse: the determinant vanishes.'])
    const jordan:MatrixTaskInput={kind:'eigen',matrix:[['3','1'],['0','3']]}
    expect(()=>decodeMatrixTaskProof(proof(jordan,{kind:'eigen',roots:[{value:'3',dimension:2,multiplicity:2}]}),jordan)).toThrow()
    expect(decodeMatrixTaskProof(proof(jordan,{kind:'eigen',roots:[{value:'3',dimension:1,multiplicity:2}]}),jordan).result.kind).toBe('eigen')
    const scalar:MatrixTaskInput={...jordan,matrix:[['3','0'],['0','3']]}
    expect(decodeMatrixTaskProof(proof(scalar,{kind:'eigen',roots:[{value:'3',dimension:2,multiplicity:2}]}),scalar).result.kind).toBe('eigen')
    const complex:MatrixTaskInput={...jordan,matrix:[['3','-1'],['1','3']]}
    expect(decodeMatrixTaskProof(proof(complex,{kind:'no_real'}),complex).result.kind).toBe('no_real')
  })
  it('does not silently round surds or accept malformed entries',()=>{
    const a=defaultMatrixTaskDraft('Challenge')
    expect(normalizeMatrixTaskDraft({...a,matrix:[['0','1'],['2','0']]})).toBeNull()
    expect(normalizeMatrixTaskDraft({...a,matrix:[['1/0','1'],['2','0']]})).toBeNull()
    expect(normalizeMatrixTaskDraft({...a,matrix:[['8/2','1'],['2','3']]})).toEqual(a)
    expect(()=>decodeMatrixTaskInput({...a,matrix:[['8/2','1'],['2','3']]})).toThrow()
  })
})
