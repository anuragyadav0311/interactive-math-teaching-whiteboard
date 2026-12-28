import {describe,expect,it} from 'vitest'
import {decodePartitionInput,decodePartitionProof,defaultPartitionDraft,normalizePartitionDraft,partitionProofLines,type PartitionInput} from './partitionProbabilityPractice.ts'
const proof=(task:PartitionInput,answer:string,marked:string,selected:string|null)=>({schema_version:1,kind:'partition_probability_checked',engine_version:'inkplot-partition-probability-v1',task,answer,marked,selected})
describe('partition probability exact receipt',()=>{
  it('distinguishes joint, total and posterior',()=>{
    const a=defaultPartitionDraft('Easy'),b=defaultPartitionDraft('Standard'),c=defaultPartitionDraft('Challenge')
    expect(partitionProofLines(decodePartitionProof(proof(a,'1/4','7/12','1/4'),a),false)).toEqual(['Joint probability: 1/4.'])
    expect(decodePartitionProof(proof(b,'7/12','7/12',null),b).answer).toBe('7/12')
    expect(decodePartitionProof(proof(c,'9/13','13/24','3/8'),c).answer).toBe('9/13')
    expect(()=>decodePartitionProof(proof(c,'3/4','13/24','3/8'),c)).toThrow()
    expect(()=>decodePartitionProof(proof(a,'1/4','3/4','1/4'),a)).toThrow()
  })
  it('accepts a zero selected posterior but forbids impossible evidence',()=>{
    const c=defaultPartitionDraft('Challenge')
    const zero={...c,target:0,rates:['0','1/4','3/4']}
    expect(decodePartitionProof(proof(zero,'0','11/24','0'),zero).answer).toBe('0')
    expect(normalizePartitionDraft({...c,rates:['0','0','0']})).toBeNull()
  })
  it('bounds case weights, preserves the sum and refuses untrusted extra fields',()=>{
    const a=defaultPartitionDraft('Easy')
    expect(normalizePartitionDraft({...a,priors:['2/6','4/6']})).toEqual(a)
    for(const x of [{...a,priors:['1/3','1/3']},{...a,priors:['0','1']},{...a,priors:['1/0','1/3']},{...a,target:3},{...a,rates:['3/2','0']}])expect(normalizePartitionDraft(x)).toBeNull()
    expect(()=>decodePartitionInput({...a,answer:'fake'})).toThrow()
    expect(()=>decodePartitionProof({...proof(a,'1/4','7/12','1/4'),shortcut:1},a)).toThrow()
  })
})
