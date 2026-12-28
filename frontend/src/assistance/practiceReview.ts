import {seriesQuestionLines,seriesProofLines} from './infiniteSeriesPractice.ts'
import {areaQuestionLines,areaProofLines} from './areaPractice.ts'
import {tangentQuestionLines,tangentProofLines} from './tangentPractice.ts'
import {limitQuestionLines,limitProofLines} from './finiteLimitPractice.ts'
import {sequenceQuestionLines,sequenceProofLines} from './finiteSequencePractice.ts'
import {statsQuestionLines,statsProofLines} from './descriptiveStatsPractice.ts'
import type { PracticeSnapshot,Family } from './practiceClient.ts'
import { worksheetLines } from './privateWorksheet.ts'
import {systemQuestionLines,systemProofLines} from './linearSystemPractice.ts'
import {integralQuestionLines,integralProofLines} from './polynomialIntegralPractice.ts'
import {finiteQuestionLines,finiteProofLines} from './finiteMathPractice.ts'
import {numberQuestionLines,numberProofLines} from './numberTheoryPractice.ts'
const familyLabel:Record<Family,string>={linear:'Linear equations',quadratic:'Quadratic equations',derivative:'Derivatives',critical:'Critical points',system:'Linear systems',integral:'Polynomial integrals',counting:'Counting & combinatorics',probability:'Elementary finite probability','number-theory':'Elementary number theory','descriptive-statistics':'Descriptive statistics','finite-sequences':'Finite sequences and sums','finite-limits':'Limits and continuity','tangent-lines':'Tangents and normals','polynomial-area':'Area between curves','infinite-series':'Geometric and p-series'}
const reasons:Record<string,string>={exhausted_candidates:'No new valid question found in the attempt limit.',unsupported_family:'This expression does not match the selected supported family and tier.',duplicate_or_source_copy:'Equivalent to another question or reviewed source.',independent_check_unavailable:'Independent calculation did not finish or agree.',deadline:'The bounded generation deadline was reached.',answer_too_large:'The complete checked answer exceeded the review size limit.'}
export function practiceReviewLines(job:PracticeSnapshot):string[]{
  const lines=['Private teacher practice review',`${job.verified_count} of ${job.requested_count} independently checked · ${job.tier} · Seed ${job.seed}`,'Difficulty is a designed family progression, not human-calibrated. Review similarity, difficulty and wording. This is not a student worksheet.','']
  for(const item of job.items){
    lines.push(`${item.index+1}. ${familyLabel[item.family]}${item.locked?' · Locked':''}`)
    if(item.problem)lines.push(...(item.problem.operation==='solve_system'?systemQuestionLines(item.problem.system):item.problem.operation==='integrate_polynomial'?integralQuestionLines(item.problem.integral):item.problem.operation==='finite_math'?finiteQuestionLines(item.problem.finite):item.problem.operation==='infinite_series'?seriesQuestionLines(item.problem.series):item.problem.operation==='polynomial_area'?areaQuestionLines(item.problem.area):item.problem.operation==='tangent_lines'?tangentQuestionLines(item.problem.tangent):item.problem.operation==='finite_limit'?limitQuestionLines(item.problem.limit):item.problem.operation==='finite_sequence'?sequenceQuestionLines(item.problem.sequence):item.problem.operation==='descriptive_stats'?statsQuestionLines(item.problem.stats):item.problem.operation==='number_theory'?numberQuestionLines(item.problem.number):[item.problem.wording]))
    if(item.status==='verified'){
      item.keys.forEach((key,i)=>{if(item.keys.length>1)lines.push('Case '+(i+1));if(key.discriminant!==null)lines.push('Discriminant: '+key.discriminant);lines.push(...('system_checked' in key?systemProofLines(key.system_checked,true,item.problem?.operation==='solve_system'?item.problem.system:undefined):'integral_checked' in key?integralProofLines(key.integral_checked,true,item.problem?.operation==='integrate_polynomial'?item.problem.integral:undefined):'finite_checked' in key?finiteProofLines(key.finite_checked,true,item.problem?.operation==='finite_math'?item.problem.finite:undefined):'series_checked' in key?seriesProofLines(key.series_checked,true,item.problem?.operation==='infinite_series'?item.problem.series:undefined):'area_checked' in key?areaProofLines(key.area_checked,true,item.problem?.operation==='polynomial_area'?item.problem.area:undefined):'tangent_checked' in key?tangentProofLines(key.tangent_checked,true,item.problem?.operation==='tangent_lines'?item.problem.tangent:undefined):'limit_checked' in key?limitProofLines(key.limit_checked,true,item.problem?.operation==='finite_limit'?item.problem.limit:undefined):'sequence_checked' in key?sequenceProofLines(key.sequence_checked,true,item.problem?.operation==='finite_sequence'?item.problem.sequence:undefined):'stats_checked' in key?statsProofLines(key.stats_checked,true,item.problem?.operation==='descriptive_stats'?item.problem.stats:undefined):'number_checked' in key?numberProofLines(key.number_checked,true,item.problem?.operation==='number_theory'?item.problem.number:undefined):worksheetLines(key.checked)))})
      lines.push('Teacher review: Similarity ______   Difficulty ______   Comments ______')
    }else lines.push('NOT VERIFIED — no answer key. '+(reasons[item.reason??'']??'Retry before use.'))
    lines.push('')
  }
  return lines
}
