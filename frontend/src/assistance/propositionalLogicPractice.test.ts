import {describe,expect,it} from 'vitest'
import {decodeLogicInput,decodeLogicProof,defaultLogicDraft,logicProofLines,normalizeLogicDraft,type LogicInput} from './propositionalLogicPractice.ts'
const proof=(task:LogicInput,left_rows:string,right_rows:string|null,result:string,counterexample:boolean[]|null=null)=>({schema_version:1,kind:'propositional_logic_checked',engine_version:'inkplot-propositional-logic-v1',task,left_rows,right_rows,result,counterexample})
describe('propositional truth receipts',()=>{
  it('honors a true premise and false consequent',()=>{
    const a=defaultLogicDraft('Easy')
    expect(logicProofLines(decodeLogicProof(proof(a,'0',null,'false'),a),false)).toEqual(['Truth value: false.'])
    expect(()=>decodeLogicProof(proof(a,'1',null,'true'),a)).toThrow()
  })
  it('requires all eight rows for classification',()=>{
    const a=defaultLogicDraft('Standard')
    expect(logicProofLines(decodeLogicProof(proof(a,'11111111',null,'tautology'),a),true)).toEqual(['Classification: tautology.','True in 8 of the 8 truth assignments.'])
    expect(()=>decodeLogicProof(proof(a,'1111',null,'tautology'),a)).toThrow()
  })
  it('verifies an explicit differing row and refuses a false counterexample',()=>{
    const a=defaultLogicDraft('Challenge'),left='11110111',right='10001111'
    expect(logicProofLines(decodeLogicProof(proof(a,left,right,'not_equivalent',[false,false,true]),a),false)).toContain('Counterexample: p = false, q = false, r = true.')
    expect(()=>decodeLogicProof(proof(a,left,right,'not_equivalent',[true,true,true]),a)).toThrow()
  })
  it('canonicalizes parenthesized safe formulae and rejects ambiguity',()=>{
    const a=defaultLogicDraft('Standard')
    expect(normalizeLogicDraft({...a,left:'P or not p OR (q and r)'})).toEqual(a)
    expect(normalizeLogicDraft({...a,left:'p implies q implies r'})).toBeNull()
    expect(normalizeLogicDraft({...a,left:'p and (q or r'})).toBeNull()
    expect(()=>decodeLogicInput({...a,left:'p or not p or (q and r)'})).toThrow()
  })
})
