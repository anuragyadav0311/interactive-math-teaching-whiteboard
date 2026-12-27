import {describe,expect,it} from 'vitest'
import proofs from '../../../backend/tests/fixtures/assistance-descriptive-stats-proofs.json' with {type:'json'}
import {decodeStatsInput,decodeStatsProof,draftFromStats,normalizeStatsDraft,statsTierSuitable,statsQuestionLines,statsProofLines,type StatsProof} from './descriptiveStatsPractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'

const decoded=(i:number)=>decodeStatsProof(proofs[i],decodeStatsInput(proofs[i].task))
describe('bounded descriptive stats and independent exact receipt',()=>{
  it('checks actual backend fixtures including ties, signed rational values, singleton population and n-1 sample',()=>{
    for(let i=0;i<proofs.length;i++)expect(decoded(i)).toEqual(proofs[i])
    expect(decoded(2)).toMatchObject({variance:'8/3',variance_divisor:3,mean:'4',median:'4',range:'4'})
    expect(decoded(3)).toMatchObject({variance:'4',variance_divisor:2})
    expect(decoded(4)).toMatchObject({variance:'5/3',variance_divisor:3,mean:'0',median:'0',range:'3'})
    expect(decoded(5).variance).toBe('0')
    expect(statsProofLines(decoded(4),true)).toContain('Divisor n - 1 = 3; variance = 5 / 3 = 5/3.')
  })
  it('rejects forged mathematical quantities, denominator, sample singleton, changed source, duplicate order-stat witness and fields',()=>{
    const good=decoded(4)
    for(const bad of [{...good,mean:'1/2'},{...good,variance:'5/4'},{...good,variance_divisor:4},{...good,range:'2'},
      {...good,median:'1/2'},{...good,middle:['-3/2','3/2']},{...good,count:true},{...good,answer:'forged'},{...good,variance:'10/6'}])
      expect(()=>decodeStatsProof(bad,good.task)).toThrow()
    const altered={...good.task,values:good.task.values.slice().reverse()};expect(()=>decodeStatsProof(good,altered)).toThrow()
    expect(normalizeStatsDraft({kind:'sample_variance',values:'1'})).toBeNull()
    for(const values of ['1/0, 2','1/257, 2','1.5, 2','2^3, 2','4097, 2',Array(13).fill('1').join(',')])expect(normalizeStatsDraft({kind:'sample_variance',values})).toBeNull()
    expect(normalizeStatsDraft({kind:'sample_variance',values:' 2/4, -2/4 '})).toEqual({kind:'sample_variance',values:['1/2','-1/2']})
    expect(statsTierSuitable(decoded(4).task,'Challenge')).toBe(true)
    expect(statsTierSuitable(decoded(4).task,'Standard')).toBe(false)
    expect(draftFromStats(good.task).values).toBe('1/2, -1/2, 3/2, -3/2')
  })
  it('questions-only student projection never reads raw wording, keys or source metadata',()=>{
    const good=decoded(4)
    const job:PracticeSnapshot={schema_version:1,job_id:'stats_practice_job_001',start_id:'stats_practice_start_1',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:60_000,source_section_id:'yule-1911-descriptive-statistics',source_section_revision:practiceSectionRevision,curriculum_topic_id:'descriptive-statistics',curriculum_revision:curriculumRevision,
      items:Array.from({length:5},(_,i)=>({item_id:'stats_practice_item_'+i,index:i,family:'descriptive-statistics',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'descriptive_stats',mode:'stats',expressions:[],parameter_base:[],parameter_values:[],wording:'UNTRUSTED_PRIVATE_ANSWER',stats:good.task},keys:[{stats_checked:good,discriminant:null}]}))}
    const trusted=decodePractice(job),student=JSON.stringify(projectStudentWorksheet(trusted)),teacher=JSON.stringify(projectTeacherKey(trusted,new Set([1])))
    expect(statsQuestionLines(good.task)).toContain('Also find the exact sample variance (divisor n - 1).')
    for(const forbidden of ['UNTRUSTED_PRIVATE_ANSWER','Sample variance = 5/3','Yule','source_url','engine_version','stats_checked'])expect(student).not.toContain(forbidden)
    expect(teacher).toContain('Sample variance = 5/3');expect(teacher).toContain('George Udny Yule');expect(teacher).toContain('1911')
    const clone=structuredClone(job);(clone.items[0].keys[0] as {stats_checked:StatsProof}).stats_checked.variance='5/4'
    expect(()=>decodePractice(clone)).toThrow()
  })
})
