import {describe,expect,it} from 'vitest'
import {decodeSeriesInput,decodeSeriesProof,draftFromSeries,normalizeSeriesDraft,seriesTierSuitable,seriesQuestionLines,seriesProofLines,type SeriesInput,type SeriesProof} from './infiniteSeriesPractice.ts'
import {decodePractice,type PracticeSnapshot} from './practiceClient.ts'
import {projectStudentWorksheet,projectTeacherKey} from './practicePublication.ts'
import {practiceSectionRevision} from './practiceSections.ts'
import {curriculumRevision} from './practiceCurriculum.ts'

const harmon:SeriesInput={kind:'p_series',power:'1'}
const geo:SeriesInput={kind:'signed_geometric',first:'-4',ratio:'-255/256'}
const proof:SeriesProof={schema_version:1,kind:'infinite_series_checked',engine_version:'inkplot-infinite-series-v1',task:harmon,converges:false,reason:'harmonic',sum:null}
const finite:SeriesProof={...proof,task:geo,converges:true,reason:'geometric_converges',sum:'-1024/511'}

describe('exact geometric and p-series work',()=>{
  it('verifies the exact rational geometric sum while recognizing the harmonic boundary',()=>{
    expect(decodeSeriesProof(proof,harmon)).toEqual(proof)
    expect(decodeSeriesProof(finite,geo)).toEqual(finite)
    expect(seriesProofLines(finite,false)).toEqual(['Convergent.','Exact sum: -1024/511.'])
    expect(seriesProofLines(proof,true).join(' ')).toContain('The harmonic series diverges')
    expect(seriesProofLines(proof,false)).toEqual(['Divergent.'])
  })
  it('refuses forged convergence, unsupported exact sums and stale receipts',()=>{
    for(const bad of [{...proof,sum:'2'},{...proof,converges:true},{...proof,reason:'p_above_one'},
      {...finite,sum:'-2048/1022'},{...finite,reason:'alternating_unit_ratio'}]){
      expect(()=>decodeSeriesProof(bad,bad.task)).toThrow()
    }
    expect(()=>decodeSeriesProof(finite,harmon)).toThrow()
  })
  it('canonicalizes rational edits and rejects unsupported boundary or zero first terms',()=>{
    expect(seriesTierSuitable(harmon,'Challenge')).toBe(true)
    expect(seriesTierSuitable(harmon,'Standard')).toBe(false)
    expect(normalizeSeriesDraft({...draftFromSeries(harmon),parameter:'2/2'})).toEqual(harmon)
    expect(normalizeSeriesDraft({...draftFromSeries(geo),parameter:'1/0'})).toBeNull()
    expect(normalizeSeriesDraft({...draftFromSeries(geo),first:'0'})).toBeNull()
    expect(()=>decodeSeriesInput({...harmon,power:'1/1234'})).toThrow()
    expect(seriesQuestionLines(harmon)[1]).toContain('no sum is requested')
  })
  it('keeps reasons and provenance in the teacher worksheet only',()=>{
    const data:PracticeSnapshot={schema_version:1,job_id:'series_case_job_01',start_id:'series_case_start_01',seed:137,tier:'Challenge',requested_count:5,verified_count:5,status:'ready',reason:null,expires_in_ms:1000,
      curriculum_topic_id:'geometric-and-p-series',curriculum_revision:curriculumRevision,source_section_id:'hardy-1921-p-series',source_section_revision:practiceSectionRevision,
      items:Array.from({length:5},(_,i)=>({item_id:'series_case_item_'+i,index:i,family:'infinite-series',revision:1,locked:false,status:'verified',reason:null,problem:{operation:'infinite_series',mode:'series',expressions:[],parameter_base:[],parameter_values:[],series:harmon,wording:'Private raw text'},keys:[{series_checked:proof,discriminant:null}]}))}
    const checked=decodePractice(data)
    const teacher=projectTeacherKey(checked,new Set([1])),student=projectStudentWorksheet(checked)
    expect(teacher.questions[0].keyLines.join(' ')).toMatch(/harmonic series diverges.*Hardy/)
    expect(teacher.questions[1].keyLines.join(' ')).not.toContain('harmonic series diverges')
    expect(JSON.stringify(student)).not.toMatch(/Hardy|Divergent\.|Private raw text|series_case|137/)
  })
})
