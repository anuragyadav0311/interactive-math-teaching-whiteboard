import {logicQuestionLines,logicProofLines} from './propositionalLogicPractice.ts'
import {partitionQuestionLines,partitionProofLines} from './partitionProbabilityPractice.ts'
import {matrixTaskQuestionLines,matrixTaskProofLines} from './matrixBasicsPractice.ts'
import {geometryQuestionLines,geometryProofLines} from './vectorGeometryPractice.ts'
import {inequalityQuestionLines,inequalityProofLines} from './inequalityPractice.ts'
import {unitCircleQuestionLines,unitCircleProofLines} from './unitCirclePractice.ts'
import {surfaceQuestionLines,surfaceProofLines} from './quadraticSurfacePractice.ts'
import {seriesQuestionLines,seriesProofLines} from './infiniteSeriesPractice.ts'
import {areaQuestionLines,areaProofLines} from './areaPractice.ts'
import {tangentQuestionLines,tangentProofLines} from './tangentPractice.ts'
import {limitQuestionLines,limitProofLines} from './finiteLimitPractice.ts'
import {sequenceQuestionLines,sequenceProofLines} from './finiteSequencePractice.ts'
import {statsQuestionLines,statsProofLines} from './descriptiveStatsPractice.ts'
/** Deliberate one-way data projections. No answer-bearing object, raw wording,
 * seed, ID, revision, graph, receipt or source provenance crosses the student
 * formatter boundary. Both outputs are local downloads, never room objects. */
import type {PracticeSnapshot,PracticeItem,Problem} from './practiceClient.ts'
import {worksheetLines} from './privateWorksheet.ts'
import {sectionById,practiceSectionRevision} from './practiceSections.ts'
import {curriculumTopicById,curriculumRevision} from './practiceCurriculum.ts'
import {systemQuestionLines,systemProofLines} from './linearSystemPractice.ts'

import {integralQuestionLines,integralProofLines} from './polynomialIntegralPractice.ts'
import {finiteQuestionLines,finiteProofLines} from './finiteMathPractice.ts'
import {numberQuestionLines,numberProofLines} from './numberTheoryPractice.ts'

export type StudentQuestion={readonly number:number;readonly lines:readonly string[]}
export type StudentWorksheetProjection={readonly kind:'student';readonly questions:readonly StudentQuestion[]}
export type TeacherQuestion={readonly number:number;readonly questionLines:readonly string[];readonly keyLines:readonly string[]}
export type TeacherKeyProjection={readonly kind:'teacher';readonly summary:string;readonly questions:readonly TeacherQuestion[]}

function safeFormula(value:string):string {
  const unsafe=Array.from(value).some(c=>{const cp=c.codePointAt(0)!;return cp<32||cp>=127&&cp<=159||cp>=0x202a&&cp<=0x202e||cp>=0x2066&&cp<=0x2069||c==='<'||c==='>'})
  if(!value.trim()||Array.from(value).length>512||unsafe)throw new Error('This question cannot be exported safely.')
  return value
}
/** Reconstruct only the requested skill and verified structured expressions;
 * neither arbitrary prose nor solution strings are read by this function. */
function questionLines(problem:Problem):readonly string[]{
  if(problem.operation==='propositional_logic')return logicQuestionLines(problem.logic)
  if(problem.operation==='partition_probability')return partitionQuestionLines(problem.partition)
  if(problem.operation==='matrix_basics')return matrixTaskQuestionLines(problem.matrix_task)
  if(problem.operation==='vector_geometry')return geometryQuestionLines(problem.geometry)
  if(problem.operation==='linear_inequality')return inequalityQuestionLines(problem.inequality)
  if(problem.operation==='unit_circle')return unitCircleQuestionLines(problem.unit_circle)
  if(problem.operation==='quadratic_surface')return surfaceQuestionLines(problem.surface)
  if(problem.operation==='infinite_series')return seriesQuestionLines(problem.series)
  if(problem.operation==='polynomial_area')return areaQuestionLines(problem.area)
  if(problem.operation==='tangent_lines')return tangentQuestionLines(problem.tangent)
  if(problem.operation==='finite_limit')return limitQuestionLines(problem.limit)
  if(problem.operation==='finite_sequence')return sequenceQuestionLines(problem.sequence)
  if(problem.operation==='descriptive_stats')return statsQuestionLines(problem.stats)
  if(problem.operation==='number_theory')return numberQuestionLines(problem.number)
  if(problem.operation==='finite_math')return finiteQuestionLines(problem.finite)
  if(problem.operation==='integrate_polynomial')return integralQuestionLines(problem.integral)
  if(problem.operation==='solve_system')return systemQuestionLines(problem.system)
  const formulas=problem.expressions.map(safeFormula)
  if(problem.mode==='parameter'){
    if(problem.operation!=='solve'||formulas.length!==3||problem.parameter_values.length!==3||problem.parameter_values.some(n=>!Number.isSafeInteger(n)||Math.abs(n)>512))throw new Error('Invalid practice question.')
    return ['For each listed k, classify the real roots of its equation:',...formulas.map((f,i)=>`k = ${problem.parameter_values[i]}: ${f}`)]
  }
  if(formulas.length!==1)throw new Error('Invalid practice question.')
  if(problem.operation==='differentiate'&&problem.mode==='ordinary')return ['Differentiate with respect to x (real domain; trigonometric arguments in radians):',formulas[0]]
  if(problem.operation==='critical_points'&&problem.mode==='ordinary')return ['Find every real stationary point (x, y). Classify it as a local maximum, local minimum, or stationary inflection. If none, state that.','f(x) = '+formulas[0]]
  if(problem.operation==='solve')return [problem.mode==='discriminant'?'Use the discriminant to classify and solve over the reals:':'Solve over the reals:',formulas[0]]
  throw new Error('Unsupported practice question.')
}
function validNumbering(job:PracticeSnapshot):boolean{
  return (job.requested_count===5||job.requested_count===10)&&job.items.length===job.requested_count&&job.items.every((item,i)=>item.index===i)&&new Set(job.items.map(item=>item.item_id)).size===job.items.length
}
/** Generated originals are not textbook copies. Their public projection is
 * source-free, but a claimed guide must still be exact and current before
 * either projection. Teacher-only examples/lineage never cross the boundary. */
function checkedGuide(job:PracticeSnapshot){
  const id=job.source_section_id,rev=job.source_section_revision
  const source=id?sectionById(id):undefined
  if((id!==undefined)!==(rev!==undefined)||id!==undefined&&(!source||rev!==practiceSectionRevision||source.rights!=='Public domain in the USA; original historical edition'||!(source.tiers as readonly string[]).includes(job.tier)||job.items.some(i=>i.family!==source.family)))throw new Error('Reviewed source provenance is unavailable.')
  const topic=job.curriculum_topic_id,topicRev=job.curriculum_revision
  if((topic!==undefined)!==(topicRev!==undefined))throw new Error('Reviewed curriculum provenance is unavailable.')
  if(topic!==undefined){const curriculum=curriculumTopicById(topic);if(!curriculum||topicRev!==curriculumRevision||curriculum.tiers[job.tier].section_id!==id||job.items.some(i=>i.family!==curriculum.family))throw new Error('Reviewed curriculum provenance is unavailable.')}
  return source
}
export function projectStudentWorksheet(job:PracticeSnapshot):StudentWorksheetProjection {
  if(!validNumbering(job)||job.status!=='ready'||job.verified_count!==job.requested_count||job.expires_in_ms<=0||job.items.some(item=>item.status!=='verified'||!item.problem))throw new Error('Finish checking every question before exporting a student worksheet.')
  checkedGuide(job)
  return {kind:'student',questions:job.items.map((item,i)=>({number:i+1,lines:questionLines(item.problem!)}))}
}

const reason:Record<string,string>={exhausted_candidates:'No new valid question was found.',unsupported_family:'The edit is outside the supported family/tier.',duplicate_or_source_copy:'Equivalent to another question or reviewed example.',independent_check_unavailable:'Independent calculation did not finish or agree.',deadline:'The bounded deadline was reached.',answer_too_large:'The complete checked answer exceeded the review size limit.'}
function keyLines(item:PracticeItem,includeSteps:boolean):readonly string[]{
  if(item.status!=='verified')return ['NOT VERIFIED — no answer key. '+(reason[item.reason??'']??'Retry before use.')]
  const lines:string[]=[]
  item.keys.forEach((key,i)=>{
    if(item.keys.length>1)lines.push(`Case ${i+1}`)
    if(key.discriminant!==null)lines.push('Discriminant: '+key.discriminant)
    if('system_checked' in key){if(item.problem?.operation!=='solve_system')throw new Error('Invalid structured practice key.');lines.push(...systemProofLines(key.system_checked,includeSteps,item.problem.system));return}
    if('integral_checked' in key){if(item.problem?.operation!=='integrate_polynomial')throw new Error('Invalid structured practice key.');lines.push(...integralProofLines(key.integral_checked,includeSteps,item.problem.integral));return}
    if('logic_checked' in key){if(item.problem?.operation!=='propositional_logic')throw new Error('Invalid propositional logic practice key.');lines.push(...logicProofLines(key.logic_checked,includeSteps,item.problem.logic));return}
    if('partition_checked' in key){if(item.problem?.operation!=='partition_probability')throw new Error('Invalid conditional probability practice key.');lines.push(...partitionProofLines(key.partition_checked,includeSteps,item.problem.partition));return}
    if('matrix_task_checked' in key){if(item.problem?.operation!=='matrix_basics')throw new Error('Invalid two-by-two matrix practice key.');lines.push(...matrixTaskProofLines(key.matrix_task_checked,includeSteps,item.problem.matrix_task));return}
    if('geometry_checked' in key){if(item.problem?.operation!=='vector_geometry')throw new Error('Invalid vector practice key.');lines.push(...geometryProofLines(key.geometry_checked,includeSteps,item.problem.geometry));return}
    if('inequality_checked' in key){if(item.problem?.operation!=='linear_inequality')throw new Error('Invalid linear-inequality practice key.');lines.push(...inequalityProofLines(key.inequality_checked,includeSteps,item.problem.inequality));return}
    if('unit_circle_checked' in key){if(item.problem?.operation!=='unit_circle')throw new Error('Invalid unit-circle practice key.');lines.push(...unitCircleProofLines(key.unit_circle_checked,includeSteps,item.problem.unit_circle));return}
    if('surface_checked' in key){if(item.problem?.operation!=='quadratic_surface')throw new Error('Invalid quadratic-surface practice key.');lines.push(...surfaceProofLines(key.surface_checked,includeSteps,item.problem.surface));return}
    if('series_checked' in key){if(item.problem?.operation!=='infinite_series')throw new Error('Invalid infinite-series practice key.');lines.push(...seriesProofLines(key.series_checked,includeSteps,item.problem.series));return}
    if('area_checked' in key){if(item.problem?.operation!=='polynomial_area')throw new Error('Invalid geometric-area practice key.');lines.push(...areaProofLines(key.area_checked,includeSteps,item.problem.area));return}
    if('tangent_checked' in key){if(item.problem?.operation!=='tangent_lines')throw new Error('Invalid tangent line practice key.');lines.push(...tangentProofLines(key.tangent_checked,includeSteps,item.problem.tangent));return}
    if('limit_checked' in key){if(item.problem?.operation!=='finite_limit')throw new Error('Invalid finite-point limit practice key.');lines.push(...limitProofLines(key.limit_checked,includeSteps,item.problem.limit));return}
    if('sequence_checked' in key){if(item.problem?.operation!=='finite_sequence')throw new Error('Invalid finite sequence practice key.');lines.push(...sequenceProofLines(key.sequence_checked,includeSteps,item.problem.sequence));return}
    if('stats_checked' in key){if(item.problem?.operation!=='descriptive_stats')throw new Error('Invalid descriptive statistics practice key.');lines.push(...statsProofLines(key.stats_checked,includeSteps,item.problem.stats));return}
    if('number_checked' in key){if(item.problem?.operation!=='number_theory')throw new Error('Invalid number theory practice key.');lines.push(...numberProofLines(key.number_checked,includeSteps,item.problem.number));return}
    if('finite_checked' in key){if(item.problem?.operation!=='finite_math')throw new Error('Invalid finite practice key.');lines.push(...finiteProofLines(key.finite_checked,includeSteps,item.problem.finite));return}
    // Only steps actually checked and selected for this teacher key. No private
    // IDs are formatted by worksheetLines, regardless of receipt content.
    const formatted=worksheetLines(includeSteps?key.checked:{...key.checked,steps:[]})
    // The private heading/footer is repeated on every page already. Keep all
    // mathematical contents and checked step/assumption lines, with the
    // actual S11 real-domain contract written in human-readable form.
    lines.push(...formatted.slice(1,-1).map(line=>line==='Real domain: {"kind":"reals"}'?'Domain: Real numbers':line))
  })
  lines.push('Difficulty is a designed family progression, not human-calibrated.','Teacher review: Similarity ______   Difficulty ______   Comments ______')
  return lines
}
/** Keep reviewed source metadata searchable in the native PDF without
 * rewriting question or solution glyphs. Current sources use Latin labels. */
const printableSourceLabel=(value:string)=>value.replaceAll('æ','ae').replaceAll('Æ','Ae')
  .replaceAll('–','-').replaceAll('—','-').replace(/§§\s*/g,'Sections ').replace(/§\s*/g,'Section ')
export function projectTeacherKey(job:PracticeSnapshot,selectedQuestionSteps:ReadonlySet<number>):TeacherKeyProjection {
  if(!validNumbering(job)||!['ready','partial'].includes(job.status)||!job.verified_count||job.expires_in_ms<=0)throw new Error('No verified practice key is available.')
  const source=checkedGuide(job)
  const attribution=source?['Original questions guided by: '+printableSourceLabel(source.title)+' - '+printableSourceLabel(source.author)+', '+printableSourceLabel(source.edition)+'. '+printableSourceLabel(source.section)+'.', 'Source: '+source.source_url, 'Rights: '+source.rights+'.', 'Teacher edits are separately checked. Source rule: '+source.rule]:[]
  return {kind:'teacher',summary:`${job.verified_count} of ${job.requested_count} independently checked | ${job.tier} | Seed ${job.seed}`,questions:job.items.map((item,i)=>({number:i+1,questionLines:item.problem?questionLines(item.problem):['No checked question for this slot yet.'],keyLines:[...keyLines(item,selectedQuestionSteps.has(i+1)),...(i===0?attribution:[])]}))}
}
