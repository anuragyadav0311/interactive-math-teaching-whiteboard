import {describe,expect,it} from 'vitest'
import proofs from '../../../backend/tests/fixtures/assistance-finite-sequence-proofs.json' with {type:'json'}
import {decodeSequenceInput,decodeSequenceProof,draftFromSequence,normalizeSequenceDraft,sequenceTierSuitable,sequenceQuestionLines,sequenceProofLines,type SequenceProof} from './finiteSequencePractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'
const decoded=(i:number)=>decodeSequenceProof(proofs[i],decodeSequenceInput(proofs[i].task))
describe('bounded exact finite sequences',()=>{
  it('checks backend fixture proofs including ratio zero/one/negative, singleton and bounded edge cases',()=>{
    for(let i=0;i<proofs.length;i++)expect(decoded(i)).toEqual(proofs[i])
    expect(decoded(0)).toMatchObject({nth:'-4',sum:'10'})
    expect(decoded(4)).toMatchObject({nth:'-3/16',sum:'15/16'})
    expect(decoded(5)).toMatchObject({nth:'0',sum:'5/6'})
    expect(decoded(6)).toMatchObject({nth:'5/6',sum:'5/6'})
    expect(decoded(7)).toMatchObject({nth:'-5/6',sum:'-10/3'})
    expect(sequenceProofLines(decoded(6),true)).toContain('The first term is a; no power or 0^0 is needed.')
    expect(sequenceProofLines(decoded(7),true)).toContain('q = 1: every term equals a; S_n = n*a = -10/3.')
  })
  it('refuses invalid fields, changed input, noncanonical rational, oversized ratio, malicious proof, wrong term or sum',()=>{
    const good=decoded(4),draft=draftFromSequence(good.task)
    for(const bad of [{...good,nth:'3/16'},{...good,sum:'-15/16'},{...good,sum:'30/32'},{...good,schema_version:true},{...good,answer:'forged'}])expect(()=>decodeSequenceProof(bad,good.task)).toThrow()
    expect(()=>decodeSequenceProof(good,{...good.task,n:3})).toThrow()
    for(const patch of [{n:'0'},{n:'25'},{n:'4.0'},{first:'1/0'},{step:'33'},{step:'1/17'},{first:'4097'},{step:'2^3'}])expect(normalizeSequenceDraft({...draft,...patch})).toBeNull()
    expect(normalizeSequenceDraft({...draft,first:'6/4',step:'-2/4'})).toEqual(good.task)
    expect(sequenceTierSuitable(good.task,'Challenge')).toBe(true)
    expect(sequenceTierSuitable(good.task,'Standard')).toBe(false)
    expect(sequenceTierSuitable(decoded(0).task,'Easy')).toBe(true)
    expect(sequenceTierSuitable(decoded(3).task,'Standard')).toBe(true)
    expect(sequenceTierSuitable(decoded(1).task,'Challenge')).toBe(true)
  })
  it('questions-only student projection never reads raw wording, keys or source metadata',()=>{
    const good=decoded(4)
    const job:PracticeSnapshot={schema_version:1,job_id:'finite_sequence_job_001',start_id:'finite_sequence_start_01',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:60_000,source_section_id:'wentworth-1904-finite-sequences',source_section_revision:practiceSectionRevision,curriculum_topic_id:'finite-sequences',curriculum_revision:curriculumRevision,
      items:Array.from({length:5},(_,i)=>({item_id:'finite_sequence_item_'+i,index:i,family:'finite-sequences',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'finite_sequence',mode:'sequence',expressions:[],parameter_base:[],parameter_values:[],wording:'UNTRUSTED_PRIVATE_ANSWER',sequence:good.task},keys:[{sequence_checked:good,discriminant:null}]}))}
    const trusted=decodePractice(job),student=JSON.stringify(projectStudentWorksheet(trusted)),teacher=JSON.stringify(projectTeacherKey(trusted,new Set([1])))
    expect(sequenceQuestionLines(good.task)).toContain('Find term 4 and the finite sum of its first 4 terms.')
    for(const f of ['UNTRUSTED_PRIVATE_ANSWER','Term 4 = -3/16','Partial sum of 4 terms = 15/16','Wentworth','source_url','engine_version','sequence_checked'])expect(student).not.toContain(f)
    expect(teacher).toContain('Term 4 = -3/16');expect(teacher).toContain('Partial sum of 4 terms = 15/16');expect(teacher).toContain('Wentworth');expect(teacher).toContain('1904')
    const clone=structuredClone(job);(clone.items[0].keys[0] as {sequence_checked:SequenceProof}).sequence_checked.sum='-15/16'
    expect(()=>decodePractice(clone)).toThrow()
  })
})
