import { privateSharingGuidance } from './privateSharingGuidance.ts'
import {limitQuestionLines,limitProofLines,defaultLimitDraft,draftFromLimit,normalizeLimitDraft,limitTierSuitable,type LimitDraft} from './finiteLimitPractice.ts'
import {tangentQuestionLines,tangentProofLines,defaultTangentDraft,draftFromTangent,normalizeTangentDraft,tangentTierSuitable,type TangentDraft} from './tangentPractice.ts'
import {areaQuestionLines,areaProofLines,defaultAreaDraft,draftFromArea,normalizeAreaDraft,areaTierSuitable,type AreaDraft} from './areaPractice.ts'
import {seriesQuestionLines,seriesProofLines,defaultSeriesDraft,draftFromSeries,normalizeSeriesDraft,seriesTierSuitable,type SeriesDraft} from './infiniteSeriesPractice.ts'
import {surfaceQuestionLines,surfaceProofLines,defaultSurfaceDraft,draftFromSurface,normalizeSurfaceDraft,surfaceTierSuitable,type SurfaceDraft} from './quadraticSurfacePractice.ts'
import {unitCircleQuestionLines,unitCircleProofLines,defaultUnitCircleDraft,draftFromUnitCircle,normalizeUnitCircleDraft,unitCircleTierSuitable,type UnitCircleDraft} from './unitCirclePractice.ts'
import {logicQuestionLines,logicProofLines,defaultLogicDraft,normalizeLogicDraft,logicTierSuitable,type LogicInput} from './propositionalLogicPractice.ts'
import LogicPracticeEditor from './LogicPracticeEditor.tsx'
import {partitionQuestionLines,partitionProofLines,defaultPartitionDraft,normalizePartitionDraft,partitionTierSuitable,type PartitionInput} from './partitionProbabilityPractice.ts'
import PartitionProbabilityPracticeEditor from './PartitionProbabilityPracticeEditor.tsx'
import {matrixTaskQuestionLines,matrixTaskProofLines,defaultMatrixTaskDraft,normalizeMatrixTaskDraft,matrixTaskTierSuitable,type MatrixTaskInput} from './matrixBasicsPractice.ts'
import MatrixBasicsPracticeEditor from './MatrixBasicsPracticeEditor.tsx'
import {geometryQuestionLines,geometryProofLines,defaultGeometryDraft,draftFromGeometry,normalizeGeometryDraft,geometryTierSuitable,type GeometryDraft} from './vectorGeometryPractice.ts'
import GeometryPracticeEditor from './GeometryPracticeEditor.tsx'
import {inequalityQuestionLines,inequalityProofLines,defaultInequalityDraft,draftFromInequality,normalizeInequalityDraft,inequalityTierSuitable,type InequalityDraft} from './inequalityPractice.ts'
import InequalityPracticeEditor from './InequalityPracticeEditor.tsx'
import UnitCirclePracticeEditor from './UnitCirclePracticeEditor.tsx'
import QuadraticSurfacePracticeEditor from './QuadraticSurfacePracticeEditor.tsx'
import InfiniteSeriesPracticeEditor from './InfiniteSeriesPracticeEditor.tsx'
import AreaPracticeEditor from './AreaPracticeEditor.tsx'
import TangentPracticeEditor from './TangentPracticeEditor.tsx'
import LimitPracticeEditor from './LimitPracticeEditor.tsx'
import {statsQuestionLines,statsProofLines,defaultStatsDraft,draftFromStats,normalizeStatsDraft,statsTierSuitable,type StatsDraft} from './descriptiveStatsPractice.ts'
import {sequenceQuestionLines,sequenceProofLines,defaultSequenceDraft,draftFromSequence,normalizeSequenceDraft,sequenceTierSuitable,type SequenceDraft} from './finiteSequencePractice.ts'
import SequencePracticeEditor from './SequencePracticeEditor.tsx'
import StatsPracticeEditor from './StatsPracticeEditor.tsx'
import { useCallback,useEffect,useId,useRef,useState,useSyncExternalStore } from 'react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { EquationObject } from '../types/board.ts'
import type { LessonRecord } from '../types/lesson.ts'
import { ApiError } from '../services/api.ts'
import { Icon } from '../components/ui/Icon.tsx'
import { fetchRoomLesson } from '../services/lessons.ts'
import { getSessionGeneration,isSessionCurrent,subscribeSession } from '../services/session.ts'
import { createPrivateTabScope } from './contracts.ts'
import { sourceStillCurrent,translateEquation,type CapturedSelection } from './workspaceSource.ts'
import PrivateVisualEditor from './PrivateVisualEditor.tsx'
import { families,tiers,practiceFeatures,practiceScope,hasPractice,practiceMutation,practiceSnapshotCurrent,subscribePracticeReceipt,resumePractice,startPractice,amendPractice,discardPractice,type Family,type Tier,type Example,type PracticeSnapshot,type PracticeItem,type ItemAction,type ItemEdit } from './practiceClient.ts'
import { worksheetLines } from './privateWorksheet.ts'
import { normalizeSystemInput,systemQuestionLines,systemProofLines,type SystemInput } from './linearSystemPractice.ts'
import { normalizeIntegralInput,integralQuestionLines,integralProofLines,type IntegralInput } from './polynomialIntegralPractice.ts'
import {normalizeFiniteDraft,defaultFiniteDraft,draftFromFinite,finiteTierSuitable,finiteQuestionLines,finiteProofLines,type FiniteFamily,type FiniteDraft} from './finiteMathPractice.ts'
import FinitePracticeEditor from './FinitePracticeEditor.tsx'
import {normalizeNumberDraft,defaultNumberDraft,draftFromNumber,numberTierSuitable,numberQuestionLines,numberProofLines,type NumberDraft} from './numberTheoryPractice.ts'
import NumberPracticeEditor from './NumberPracticeEditor.tsx'
import { projectStudentWorksheet,projectTeacherKey,type StudentWorksheetProjection } from './practicePublication.ts'
import { downloadStudentWorksheet,downloadTeacherKey } from './practicePublicationPdf.ts'
import StudentWorksheetPreview from './StudentWorksheetPreview.tsx'
import PracticeTopicBrowser from './PracticeTopicBrowser.tsx'
import PracticeCurriculumPicker from './PracticeCurriculumPicker.tsx'
import QuestionBankPanel,{type BankRecall} from './QuestionBankPanel.tsx'
import {defaultCurriculumChoice,curriculumSelection,bankHandoff,type BankHandoff,type BankHandoffRequest,type CurriculumChoice} from './practiceCurriculumSelection.ts'
import {curriculumTopicById} from './practiceCurriculum.ts'
import { sectionById,type PracticeSection } from './practiceSections.ts'
import './workspace.css'
import './practice.css'

type SourceReview={id:string;original:string;expression:string;operation:Example['operation'];origin:'live'|'saved'|'manual'|'ink'}
export type LivePracticeSource={api:ExcalidrawImperativeAPI;capture:CapturedSelection;readEquations:()=>readonly EquationObject[]}
const familyLabel:Record<Family,string>={linear:'Linear equations',quadratic:'Quadratic equations',derivative:'Derivatives',critical:'Critical points',system:'Linear systems',integral:'Polynomial integrals',counting:'Counting & combinatorics',probability:'Elementary finite probability','number-theory':'Elementary number theory','descriptive-statistics':'Descriptive statistics','finite-sequences':'Finite sequences and sums','finite-limits':'Limits and continuity','tangent-lines':'Tangents and normals','polynomial-area':'Area between curves','infinite-series':'Geometric and p-series','quadratic-surfaces':'Quadratic surfaces','unit-circle':'Unit-circle trigonometry','linear-inequalities':'Linear inequalities','vector-geometry':'Vector geometry','matrix-basics':'Two-by-two matrices','partition-probability':'Conditional probability','propositional-logic':'Propositional logic'}
const review=(id:string,original:string,expression:string,origin:SourceReview['origin']):SourceReview=>({id,original,expression,origin,operation:expression.includes('=')?'solve':'differentiate'})
const sampleFamilies:Record<Example['operation'],readonly Family[]>={solve:['linear','quadratic'],differentiate:['derivative'],critical_points:['critical']}
function sampleOperationMismatch(source:SourceReview,selected:readonly Family[]):boolean{
  return !sampleFamilies[source.operation].some(f=>selected.includes(f))
}
const description:Record<Tier,string>={Easy:'One-step integers, small integer-factor quadratics, power rule, quadratic stationary points, unique 2×2 integer systems, indefinite monomials, ordered selections, one uniform draw and GCD/LCM.',Standard:'Variables on both sides, nonmonic or repeated roots, polynomial combinations, two cubic stationary points, unique 3×3 rational systems, definite polynomial sums, distinct combinations, independent replacement draws and integer remainders.',Challenge:'Bounded rational equations, discriminants, supported chain rule, cubic stationary points, systems with unique, no or infinitely many solutions, rational polynomial integrals, repeated-group arrangements, uniform samples without replacement and modular power cycles.'}
const reasons:Record<string,string>={exhausted_candidates:'No new valid question found in the attempt limit.',unsupported_family:'This expression does not match the selected supported family and tier.',duplicate_or_source_copy:'Equivalent to another question or reviewed source.',independent_check_unavailable:'Independent calculation did not finish or agree.',deadline:'The bounded generation deadline was reached.',answer_too_large:'The complete checked answer exceeded the review size limit.'}
function initialReviews(live?:LivePracticeSource){return live?.capture.items.map(x=>review(x.id,x.original,x.formula??'','live'))??[]}
function message(e:unknown){return e instanceof Error?e.message:'Private practice could not be completed.'}

/** Browser wall clock and auth generation are external mutable state. React
 * must read a current snapshot before committing any private preview/key, not
 * wait for a delayed background timer or read an impure ref during render. */
function usePublicationCurrent(deadline:number,sessionAtOpen:number):boolean{
  const subscribe=useCallback((notify:()=>void)=>{
    const stop=subscribeSession(notify),timer=deadline?setTimeout(notify,Math.max(0,deadline-Date.now())):null
    document.addEventListener('visibilitychange',notify);window.addEventListener('focus',notify)
    return()=>{stop();if(timer!==null)clearTimeout(timer);document.removeEventListener('visibilitychange',notify);window.removeEventListener('focus',notify)}
  },[deadline])
  const snapshot=useCallback(()=>deadline>0&&Date.now()<deadline&&isSessionCurrent(sessionAtOpen),[deadline,sessionAtOpen])
  return useSyncExternalStore(subscribe,snapshot,()=>false)
}


function SavedChoices({saved,onChoose,chosen}:{saved:LessonRecord;onChoose:(value:SourceReview)=>void;chosen:readonly SourceReview[]}){
  const [query,setQuery]=useState('')
  // Called only after the explicit read-only saved-source action. Nothing
  // extracts ink, images, notes, roster, chat, graph metadata or other fields.
  const rows:SourceReview[]=[]
  for(const eq of saved.equations){if(eq.latex.length<=2000)rows.push(review(eq.id,eq.latex,translateEquation(eq.latex)??'','saved'))}
  for(const raw of saved.elements){
    if(!raw||typeof raw!=='object')continue
    const e=raw as Record<string,unknown>
    if(e.type!=='text'||e.isDeleted===true||typeof e.id!=='string')continue
    const text=e.originalText??e.text
    if(typeof text==='string'&&text.length<=2000&&text.trim())rows.push(review(e.id,text,text,'saved'))
  }
  const matching=rows.filter(x=>x.original.toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="practice-source-list" aria-label="Choose saved examples"><p className="assist-note">Read-only saved revision {saved.revision}. Select only examples you actually want. No ink, chat or names are collected.</p>
    <label>Find an equation or text example<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search saved examples" spellCheck={false}/></label>
    <div className="practice-choices">{matching.slice(0,30).map((x,i)=><button key={x.id+'-'+i} type="button" className="btn btn-secondary" disabled={chosen.length>=8||chosen.some(y=>y.id===x.id)} onClick={()=>onChoose(x)}>{x.original}</button>)}</div>
    {!matching.length?<p>No matching text or equations. Type a sample or choose a topic.</p>:matching.length>30?<p>Showing 30 of {matching.length}. Narrow your search to see more.</p>:null}
  </section>
}

const defaultSystem=(n:number):SystemInput=>({coefficients:Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>i===j?'1':'0')),constants:Array.from({length:n},()=>'1')})
function SystemGrid({system,onChange,busy}:{system:SystemInput;onChange:(value:SystemInput)=>void;busy:boolean}){
  const n=system.constants.length,variables=['x','y','z'].slice(0,n)
  const edit=(i:number,j:number,v:string)=>onChange(j===n?{coefficients:system.coefficients,constants:system.constants.map((b,k)=>k===i?v:b)}:{constants:system.constants,coefficients:system.coefficients.map((row,k)=>k===i?row.map((a,l)=>j===l?v:a):row)})
  return <section className="practice-system-editor" aria-label="Edit structured linear system">
    <label>System size<select value={n} disabled={busy} onChange={e=>onChange(defaultSystem(Number(e.target.value)))}><option value="2">2 × 2</option><option value="3">3 × 3</option></select></label>
    <p className="assist-note">Enter whole numbers or fractions such as -2/3. Easy uses 2×2 integer systems; Standard uses 3×3 rational solutions; Challenge accepts either size. No arbitrary expressions.</p>
    <div className="practice-system-grid" style={{gridTemplateColumns:`repeat(${n+1}, minmax(0,1fr))`}}>{[...variables,'Constant'].map(v=><strong key={v}>{v}</strong>)}{system.coefficients.flatMap((row,i)=>[...row,system.constants[i]].map((value,j)=><input key={i+':'+j} aria-label={j===n?'Constant row '+(i+1):'Coefficient row '+(i+1)+' '+variables[j]} maxLength={16} inputMode="text" spellCheck={false} disabled={busy} value={value} onChange={e=>edit(i,j,e.target.value)}/>))}</div>
  </section>
}

const defaultIntegral:IntegralInput={coefficients:['0','1'],bounds:null}
function IntegralGrid({integral,onChange,busy}:{integral:IntegralInput;onChange:(value:IntegralInput)=>void;busy:boolean}){
  const degree=integral.coefficients.length-1
  return <section className="practice-system-editor" aria-label="Edit structured polynomial integral">
    <div className="practice-config"><label>Polynomial degree<select disabled={busy} value={degree} onChange={e=>{const size=Number(e.target.value)+1;onChange({...integral,coefficients:Array.from({length:size},(_,i)=>integral.coefficients[i]??(i===size-1?'1':'0'))})}}>{Array.from({length:7},(_,i)=><option key={i} value={i}>{i}</option>)}</select></label><label>Integral type<select value={integral.bounds===null?'indefinite':'definite'} disabled={busy} onChange={e=>onChange({...integral,bounds:e.target.value==='indefinite'?null:['0','1']})}><option value="indefinite">Indefinite (+ C)</option><option value="definite">Definite</option></select></label></div>
    <p className="assist-note">Enter exact coefficients, whole numbers or fractions (like -2/3). Degree 0–6; real endpoints -16 to 16. The selected difficulty still applies. No arbitrary expressions.</p>
    <div className="practice-integral-grid">{integral.coefficients.map((value,i)=><label key={i}>{i===0?'Constant':i===1?'x':'x^'+i}<input aria-label={'Coefficient of '+(i===0?'constant':i===1?'x':'x^'+i)} maxLength={16} inputMode="text" spellCheck={false} disabled={busy} value={value} onChange={e=>onChange({...integral,coefficients:integral.coefficients.map((c,j)=>i===j?e.target.value:c)})}/></label>)}</div>
    {integral.bounds?<div className="practice-integral-grid">{(['Lower endpoint','Upper endpoint'] as const).map((label,i)=><label key={label}>{label}<input aria-label={label} maxLength={16} inputMode="text" spellCheck={false} disabled={busy} value={integral.bounds![i]} onChange={e=>{const bounds:[string,string]=[...integral.bounds!];bounds[i]=e.target.value;onChange({...integral,bounds})}}/></label>)}</div>:null}
  </section>
}

function ItemCard({item,tier,busy,edit,onEdit,onAction,includeSteps,onIncludeSteps,keysAllowed}:{item:PracticeItem;tier:Tier;busy:boolean;edit:boolean;onEdit:(value:boolean)=>void;onAction:(action:ItemAction)=>Promise<boolean>;includeSteps:boolean;onIncludeSteps:(value:boolean)=>void;keysAllowed:boolean}){
  const [formula,setFormula]=useState(item.problem?.expressions[0]??'')
  const parameter=item.problem?.mode==='parameter'
  const isSystem=item.family==='system',isIntegral=item.family==='integral',isFinite=item.family==='counting'||item.family==='probability',isNumber=item.family==='number-theory',isStats=item.family==='descriptive-statistics',isSequence=item.family==='finite-sequences',isLimit=item.family==='finite-limits',isTangent=item.family==='tangent-lines',isArea=item.family==='polynomial-area',isSeries=item.family==='infinite-series',isSurface=item.family==='quadratic-surfaces',isUnitCircle=item.family==='unit-circle',isInequality=item.family==='linear-inequalities',isGeometry=item.family==='vector-geometry',isMatrix=item.family==='matrix-basics',isPartition=item.family==='partition-probability',isLogic=item.family==='propositional-logic'
  const [logic,setLogic]=useState<LogicInput>(()=>item.problem?.operation==='propositional_logic'?structuredClone(item.problem.logic):defaultLogicDraft(tier))
  const [partition,setPartition]=useState<PartitionInput>(()=>item.problem?.operation==='partition_probability'?structuredClone(item.problem.partition):defaultPartitionDraft(tier))
  const [matrix,setMatrix]=useState<MatrixTaskInput>(()=>item.problem?.operation==='matrix_basics'?structuredClone(item.problem.matrix_task):defaultMatrixTaskDraft(tier))
  const [geometry,setGeometry]=useState<GeometryDraft>(()=>item.problem?.operation==='vector_geometry'?draftFromGeometry(item.problem.geometry):defaultGeometryDraft(tier))
  const [inequality,setInequality]=useState<InequalityDraft>(()=>item.problem?.operation==='linear_inequality'?draftFromInequality(item.problem.inequality):defaultInequalityDraft(tier))
  const [unitCircle,setUnitCircle]=useState<UnitCircleDraft>(()=>item.problem?.operation==='unit_circle'?draftFromUnitCircle(item.problem.unit_circle):defaultUnitCircleDraft(tier))
  const [surface,setSurface]=useState<SurfaceDraft>(()=>item.problem?.operation==='quadratic_surface'?draftFromSurface(item.problem.surface):defaultSurfaceDraft(tier))
  const [series,setSeries]=useState<SeriesDraft>(()=>item.problem?.operation==='infinite_series'?draftFromSeries(item.problem.series):defaultSeriesDraft(tier))
  const [area,setArea]=useState<AreaDraft>(()=>item.problem?.operation==='polynomial_area'?draftFromArea(item.problem.area):defaultAreaDraft(tier))
  const [tangent,setTangent]=useState<TangentDraft>(()=>item.problem?.operation==='tangent_lines'?draftFromTangent(item.problem.tangent):defaultTangentDraft(tier))
  const [limit,setLimit]=useState<LimitDraft>(()=>item.problem?.operation==='finite_limit'?draftFromLimit(item.problem.limit):defaultLimitDraft(tier))
  const [sequence,setSequence]=useState<SequenceDraft>(()=>item.problem?.operation==='finite_sequence'?draftFromSequence(item.problem.sequence):defaultSequenceDraft(tier))
  const [stats,setStats]=useState<StatsDraft>(()=>item.problem?.operation==='descriptive_stats'?draftFromStats(item.problem.stats):defaultStatsDraft(tier))
  const [number,setNumber]=useState<NumberDraft>(()=>item.problem?.operation==='number_theory'?draftFromNumber(item.problem.number):defaultNumberDraft(tier))
  const [finite,setFinite]=useState<FiniteDraft>(()=>item.problem?.operation==='finite_math'?draftFromFinite(item.problem.finite):defaultFiniteDraft(item.family==='probability'?'probability':'counting',tier))
  const [integral,setIntegral]=useState<IntegralInput>(()=>item.problem?.operation==='integrate_polynomial'?structuredClone(item.problem.integral):structuredClone(defaultIntegral))
  const [system,setSystem]=useState<SystemInput>(()=>item.problem?.operation==='solve_system'?structuredClone(item.problem.system):defaultSystem(2))
  const [parameters,setParameters]=useState(()=>parameter?[...item.problem!.parameter_base,...item.problem!.parameter_values].map(String):[])
  const normalizedSystem=isSystem?normalizeSystemInput(system):null
  const normalizedIntegral=isIntegral?normalizeIntegralInput(integral):null
  const normalizedFinite=isFinite?normalizeFiniteDraft(finite):null
  const normalizedNumber=isNumber?normalizeNumberDraft(number):null
  const normalizedStats=isStats?normalizeStatsDraft(stats):null
  const normalizedSequence=isSequence?normalizeSequenceDraft(sequence):null
  const normalizedLimit=isLimit?normalizeLimitDraft(limit):null
  const normalizedTangent=isTangent?normalizeTangentDraft(tangent):null
  const normalizedArea=isArea?normalizeAreaDraft(area):null
  const normalizedSeries=isSeries?normalizeSeriesDraft(series):null
  const normalizedSurface=isSurface?normalizeSurfaceDraft(surface):null
  const normalizedUnitCircle=isUnitCircle?normalizeUnitCircleDraft(unitCircle):null
  const normalizedLogic=isLogic?normalizeLogicDraft(logic):null
  const normalizedPartition=isPartition?normalizePartitionDraft(partition):null
  const normalizedMatrix=isMatrix?normalizeMatrixTaskDraft(matrix):null
  const normalizedGeometry=isGeometry?normalizeGeometryDraft(geometry):null
  const normalizedInequality=isInequality?normalizeInequalityDraft(inequality):null
  const valid=isLogic?Boolean(normalizedLogic&&logicTierSuitable(normalizedLogic,tier)):isPartition?Boolean(normalizedPartition&&partitionTierSuitable(normalizedPartition,tier)):isMatrix?Boolean(normalizedMatrix&&matrixTaskTierSuitable(normalizedMatrix,tier)):isGeometry?Boolean(normalizedGeometry&&geometryTierSuitable(normalizedGeometry,tier)):isInequality?Boolean(normalizedInequality&&inequalityTierSuitable(normalizedInequality,tier)):isUnitCircle?Boolean(normalizedUnitCircle&&unitCircleTierSuitable(normalizedUnitCircle,tier)):isSurface?Boolean(normalizedSurface&&surfaceTierSuitable(normalizedSurface,tier)):isSeries?Boolean(normalizedSeries&&seriesTierSuitable(normalizedSeries,tier)):isArea?Boolean(normalizedArea&&areaTierSuitable(normalizedArea,tier)):isTangent?Boolean(normalizedTangent&&tangentTierSuitable(normalizedTangent,tier)):isLimit?Boolean(normalizedLimit&&limitTierSuitable(normalizedLimit,tier)):isSequence?Boolean(normalizedSequence&&sequenceTierSuitable(normalizedSequence,tier)):isStats?Boolean(normalizedStats&&statsTierSuitable(normalizedStats,tier)):isNumber?Boolean(normalizedNumber&&numberTierSuitable(normalizedNumber,tier)):isFinite?Boolean(normalizedFinite&&finiteTierSuitable(normalizedFinite,item.family as FiniteFamily,tier)):isIntegral?normalizedIntegral!==null:isSystem?normalizedSystem!==null:parameter?parameters.length===5&&parameters.every(s=>/^-?\d+$/.test(s)&&Number.isSafeInteger(Number(s))&&Math.abs(Number(s))<=512)&&Number(parameters[0])!==0&&new Set(parameters.slice(2).map(Number)).size===3:Boolean(formula.trim())&&formula.length<=512
  const apply=async()=>{if(!valid)return;const body:ItemEdit=isLogic&&normalizedLogic?{logic:normalizedLogic}:isPartition&&normalizedPartition?{partition:normalizedPartition}:isMatrix&&normalizedMatrix?{matrix_task:normalizedMatrix}:isGeometry&&normalizedGeometry?{geometry:normalizedGeometry}:isInequality&&normalizedInequality?{inequality:normalizedInequality}:isUnitCircle&&normalizedUnitCircle?{unit_circle:normalizedUnitCircle}:isSurface&&normalizedSurface?{surface:normalizedSurface}:isSeries&&normalizedSeries?{series:normalizedSeries}:isArea&&normalizedArea?{area:normalizedArea}:isTangent&&normalizedTangent?{tangent:normalizedTangent}:isLimit&&normalizedLimit?{limit:normalizedLimit}:isSequence&&normalizedSequence?{sequence:normalizedSequence}:isStats&&normalizedStats?{stats:normalizedStats}:isNumber&&normalizedNumber?{number:normalizedNumber}:isFinite&&normalizedFinite?{finite:normalizedFinite}:isIntegral&&normalizedIntegral?{integral:normalizedIntegral}:isSystem&&normalizedSystem?{system:normalizedSystem}:parameter?{parameter_base:parameters.slice(0,2).map(Number),parameter_values:parameters.slice(2).map(Number)}:{expression:formula.trim()};if(await onAction({kind:'edit',...body}))onEdit(false)}
  return <article className="practice-item" aria-label={`Practice question ${item.index+1}`}>
    <header><strong>{item.index+1}. {familyLabel[item.family]}</strong><span className={'practice-badge '+(item.status==='verified'&&!edit&&keysAllowed?'verified':'')}>{!keysAllowed?'Awaiting confirmation':edit?'Editing · old key hidden':item.status==='verified'?'Independently checked':item.status==='pending'?'Checking…':item.status==='cancelled'?'Discarded':'Not verified'}{item.locked?' · Locked':''}</span></header>
    {edit?<div className="practice-edit">
      {isLogic?<LogicPracticeEditor draft={logic} onChange={setLogic} busy={busy}/>:isPartition?<PartitionProbabilityPracticeEditor draft={partition} onChange={setPartition} busy={busy}/>:isMatrix?<MatrixBasicsPracticeEditor draft={matrix} onChange={setMatrix} busy={busy}/>:isGeometry?<GeometryPracticeEditor draft={geometry} onChange={setGeometry} busy={busy}/>:isInequality?<InequalityPracticeEditor draft={inequality} onChange={setInequality} busy={busy}/>:isUnitCircle?<UnitCirclePracticeEditor draft={unitCircle} onChange={setUnitCircle} busy={busy}/>:isSurface?<QuadraticSurfacePracticeEditor draft={surface} onChange={setSurface} busy={busy}/>:isSeries?<InfiniteSeriesPracticeEditor draft={series} onChange={setSeries} busy={busy}/>:isArea?<AreaPracticeEditor draft={area} onChange={setArea} busy={busy}/>:isTangent?<TangentPracticeEditor draft={tangent} onChange={setTangent} busy={busy}/>:isLimit?<LimitPracticeEditor draft={limit} onChange={setLimit} busy={busy}/>:isSequence?<SequencePracticeEditor draft={sequence} onChange={setSequence} busy={busy} tier={tier}/>:isStats?<StatsPracticeEditor draft={stats} onChange={setStats} busy={busy}/>:isNumber?<NumberPracticeEditor draft={number} onChange={setNumber} busy={busy}/>:isFinite?<FinitePracticeEditor draft={finite} onChange={setFinite} busy={busy}/>:isIntegral?<IntegralGrid integral={integral} onChange={setIntegral} busy={busy}/>:isSystem?<SystemGrid system={system} onChange={setSystem} busy={busy}/>:parameter?<div className="practice-config">{['a','b','k 1','k 2','k 3'].map((label,i)=><label key={label}>{label}<input type="number" value={parameters[i]??''} min={-512} max={512} onChange={e=>setParameters(values=>values.map((v,j)=>j===i?e.target.value:v))}/></label>)}</div>:<label>Exact mathematical expression<textarea value={formula} maxLength={512} rows={2} spellCheck={false} onChange={e=>setFormula(e.target.value)}/></label>}
      <p className="assist-note">The prior answer is not valid for your edit. Only a fresh independent check can restore a key.</p>
      <div className="practice-actions"><button type="button" className="btn btn-primary" disabled={!valid||busy} onClick={()=>void apply()}>Verify edited question</button><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>onEdit(false)}>Cancel edit</button></div>
    </div>:<>
      {item.problem?<p className="practice-wording">{item.problem.operation==='solve_system'?systemQuestionLines(item.problem.system).join('\n'):item.problem.operation==='integrate_polynomial'?integralQuestionLines(item.problem.integral).join('\n'):item.problem.operation==='finite_math'?finiteQuestionLines(item.problem.finite).join('\n'):item.problem.operation==='propositional_logic'?logicQuestionLines(item.problem.logic).join('\n'):item.problem.operation==='partition_probability'?partitionQuestionLines(item.problem.partition).join('\n'):item.problem.operation==='matrix_basics'?matrixTaskQuestionLines(item.problem.matrix_task).join('\n'):item.problem.operation==='vector_geometry'?geometryQuestionLines(item.problem.geometry).join('\n'):item.problem.operation==='linear_inequality'?inequalityQuestionLines(item.problem.inequality).join('\n'):item.problem.operation==='unit_circle'?unitCircleQuestionLines(item.problem.unit_circle).join('\n'):item.problem.operation==='quadratic_surface'?surfaceQuestionLines(item.problem.surface).join('\n'):item.problem.operation==='infinite_series'?seriesQuestionLines(item.problem.series).join('\n'):item.problem.operation==='polynomial_area'?areaQuestionLines(item.problem.area).join('\n'):item.problem.operation==='tangent_lines'?tangentQuestionLines(item.problem.tangent).join('\n'):item.problem.operation==='finite_limit'?limitQuestionLines(item.problem.limit).join('\n'):item.problem.operation==='finite_sequence'?sequenceQuestionLines(item.problem.sequence).join('\n'):item.problem.operation==='descriptive_stats'?statsQuestionLines(item.problem.stats).join('\n'):item.problem.operation==='number_theory'?numberQuestionLines(item.problem.number).join('\n'):item.problem.wording}</p>:<p className="assist-note">No checked question for this slot yet.</p>}
      {item.reason?<p className="assist-note">{reasons[item.reason]??'Retry this question.'}</p>:null}
      {item.status==='verified'&&keysAllowed?<details className="practice-key"><summary>Private answer and checked steps</summary>{item.keys.map((key,i)=><div key={i}>{key.discriminant!==null?<p>Discriminant: {key.discriminant}</p>:null}<pre>{('system_checked' in key?systemProofLines(key.system_checked,true,item.problem?.operation==='solve_system'?item.problem.system:undefined):'integral_checked' in key?integralProofLines(key.integral_checked,true,item.problem?.operation==='integrate_polynomial'?item.problem.integral:undefined):'finite_checked' in key?finiteProofLines(key.finite_checked,true,item.problem?.operation==='finite_math'?item.problem.finite:undefined):'logic_checked' in key?logicProofLines(key.logic_checked,true,item.problem?.operation==='propositional_logic'?item.problem.logic:undefined):'partition_checked' in key?partitionProofLines(key.partition_checked,true,item.problem?.operation==='partition_probability'?item.problem.partition:undefined):'matrix_task_checked' in key?matrixTaskProofLines(key.matrix_task_checked,true,item.problem?.operation==='matrix_basics'?item.problem.matrix_task:undefined):'geometry_checked' in key?geometryProofLines(key.geometry_checked,true,item.problem?.operation==='vector_geometry'?item.problem.geometry:undefined):'inequality_checked' in key?inequalityProofLines(key.inequality_checked,true,item.problem?.operation==='linear_inequality'?item.problem.inequality:undefined):'unit_circle_checked' in key?unitCircleProofLines(key.unit_circle_checked,true,item.problem?.operation==='unit_circle'?item.problem.unit_circle:undefined):'surface_checked' in key?surfaceProofLines(key.surface_checked,true,item.problem?.operation==='quadratic_surface'?item.problem.surface:undefined):'series_checked' in key?seriesProofLines(key.series_checked,true,item.problem?.operation==='infinite_series'?item.problem.series:undefined):'area_checked' in key?areaProofLines(key.area_checked,true,item.problem?.operation==='polynomial_area'?item.problem.area:undefined):'tangent_checked' in key?tangentProofLines(key.tangent_checked,true,item.problem?.operation==='tangent_lines'?item.problem.tangent:undefined):'limit_checked' in key?limitProofLines(key.limit_checked,true,item.problem?.operation==='finite_limit'?item.problem.limit:undefined):'sequence_checked' in key?sequenceProofLines(key.sequence_checked,true,item.problem?.operation==='finite_sequence'?item.problem.sequence:undefined):'stats_checked' in key?statsProofLines(key.stats_checked,true,item.problem?.operation==='descriptive_stats'?item.problem.stats:undefined):'number_checked' in key?numberProofLines(key.number_checked,true,item.problem?.operation==='number_theory'?item.problem.number:undefined):worksheetLines(key.checked).slice(1,-1)).join('\n')}</pre></div>)}<label className="assist-check"><input type="checkbox" checked={includeSteps} disabled={busy} onChange={e=>onIncludeSteps(e.target.checked)}/>Include checked steps for question {item.index+1} in the private teacher key</label></details>:null}
      <div className="practice-actions">
        {item.status==='verified'?<button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void onAction({kind:'lock',locked:!item.locked})}>{item.locked?'Unlock':'Lock question'}</button>:null}
        {!item.locked&&item.status!=='cancelled'?<><button type="button" className="btn btn-secondary" disabled={busy||item.status==='pending'} onClick={()=>{setFormula(item.problem?.expressions[0]??'');if(item.problem?.operation==='solve_system')setSystem(structuredClone(item.problem.system));if(item.problem?.operation==='integrate_polynomial')setIntegral(structuredClone(item.problem.integral));if(item.problem?.operation==='finite_math')setFinite(draftFromFinite(item.problem.finite));if(item.problem?.operation==='propositional_logic')setLogic(structuredClone(item.problem.logic));if(item.problem?.operation==='partition_probability')setPartition(structuredClone(item.problem.partition));if(item.problem?.operation==='matrix_basics')setMatrix(structuredClone(item.problem.matrix_task));if(item.problem?.operation==='vector_geometry')setGeometry(draftFromGeometry(item.problem.geometry));if(item.problem?.operation==='linear_inequality')setInequality(draftFromInequality(item.problem.inequality));if(item.problem?.operation==='unit_circle')setUnitCircle(draftFromUnitCircle(item.problem.unit_circle));if(item.problem?.operation==='quadratic_surface')setSurface(draftFromSurface(item.problem.surface));if(item.problem?.operation==='infinite_series')setSeries(draftFromSeries(item.problem.series));if(item.problem?.operation==='polynomial_area')setArea(draftFromArea(item.problem.area));if(item.problem?.operation==='tangent_lines')setTangent(draftFromTangent(item.problem.tangent));if(item.problem?.operation==='finite_limit')setLimit(draftFromLimit(item.problem.limit));if(item.problem?.operation==='finite_sequence')setSequence(draftFromSequence(item.problem.sequence));if(item.problem?.operation==='descriptive_stats')setStats(draftFromStats(item.problem.stats));if(item.problem?.operation==='number_theory')setNumber(draftFromNumber(item.problem.number));onEdit(true)}}>Edit</button><button type="button" className="btn btn-secondary" disabled={busy||item.status==='pending'} onClick={()=>void onAction({kind:'regenerate'})}>{item.status==='unverified'?'Retry this question':'Regenerate one'}</button></>:null}
      </div>
    </>}
  </article>
}

export default function PracticeDialog({roomId,live,saved,onClose}:{roomId:string;live?:LivePracticeSource;saved?:boolean;onClose:()=>void}){
  const title=useId(),dialog=useRef<HTMLDialogElement>(null),alive=useRef(false),operation=useRef(false),closeRef=useRef(onClose)
  const [sessionAtOpen]=useState(getSessionGeneration)
  const [sources,setSources]=useState(()=>initialReviews(live)),[choice,setChoice]=useState<Family[]>(['linear']),[tier,setTier]=useState<Tier>('Easy'),[count,setCount]=useState<5|10>(5),[seed,setSeed]=useState(''),[confirmed,setConfirmed]=useState(false)
  const [sourceSection,setSourceSection]=useState<PracticeSection|null>(null)
  const [bankEnabled,setBankEnabled]=useState(false),[bankIndexed,setBankIndexed]=useState(false),[preferBankAtOpen]=useState(()=>!initialReviews(live).length&&live?.capture.visual?.kind!=='ink')
  const [practiceMode,setPracticeMode]=useState<'bank'|'topic'|'custom'>(()=>initialReviews(live).length||live?.capture.visual?.kind==='ink'?'custom':'topic'),[quickChoice,setQuickChoice]=useState<CurriculumChoice>(()=>({...defaultCurriculumChoice})),[handoff,setHandoff]=useState<BankHandoff|null>(null)
  const bankRecall=useRef<BankRecall|null>(null)
  const getBankRecall=useCallback(()=>bankRecall.current,[]),rememberBankRecall=useCallback((value:BankRecall|null)=>{bankRecall.current=value},[])
  const [editingId,setEditingId]=useState<string|null>(null),[pollTick,setPollTick]=useState(0),[scope]=useState(practiceScope)
  const [job,setJob]=useState<PracticeSnapshot|null>(null),[deadline,setDeadline]=useState(0),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[savedCopy,setSavedCopy]=useState<LessonRecord|null>(null),[visual,setVisual]=useState(false)
  const [student,setStudent]=useState<StudentWorksheetProjection|null>(null),studentRef=useRef<StudentWorksheetProjection|null>(null),[selectedSteps,setSelectedSteps]=useState<ReadonlySet<number>>(()=>new Set(Array.from({length:10},(_,i)=>i+1))),[mutationUncertain,setMutationUncertain]=useState(()=>Boolean(practiceMutation(roomId)))
  const resetSteps=()=>setSelectedSteps(new Set(Array.from({length:10},(_,i)=>i+1)))
  const closeStudent=()=>{studentRef.current=null;setStudent(null);setError('')}
  const liveRef=useRef(live);useEffect(()=>{liveRef.current=live;closeRef.current=onClose},[live,onClose])
  const current=()=>alive.current&&isSessionCurrent(sessionAtOpen)
  const receive=(value:PracticeSnapshot|null)=>{if(!current())return;if(value?.status==='cancelled'||value&&value.expires_in_ms<=0)value=null;setJob(value);setDeadline(value?Date.now()+value.expires_in_ms:0)}
  useEffect(()=>{
    alive.current=true;const generationAtOpen=sessionAtOpen
    const el=dialog.current;if(el&&!el.open)el.showModal()
    // A previous same-tab job (including a live job started before End) can
    // resume on the saved-board action; a second tab has no such handle.
    void (async()=>{try{
      if(hasPractice(roomId)){const result=await resumePractice(roomId);if(alive.current&&isSessionCurrent(generationAtOpen)){setJob(result?.status==='cancelled'?null:result);setDeadline(result?Date.now()+result.expires_in_ms:0);setMutationUncertain(Boolean(practiceMutation(roomId)))}}
      else {
        const features=await practiceFeatures(roomId)
        if(!features.practice)throw new Error('Private practice is unavailable.')
        if(alive.current&&isSessionCurrent(generationAtOpen)&&features.questionBank){
          setBankEnabled(true);setBankIndexed(features.questionBankIndexed===true)
          if(preferBankAtOpen)setPracticeMode('bank')
        }
      }
    }catch(e){if(alive.current&&isSessionCurrent(generationAtOpen))setError(message(e))}finally{if(alive.current&&isSessionCurrent(generationAtOpen))setLoading(false)}})()
    const stop=subscribeSession(()=>{if(alive.current)closeRef.current()})
    return()=>{alive.current=false;stop()}
  },[roomId,sessionAtOpen,preferBankAtOpen])
  useEffect(()=>{
    if(job?.status!=='pending')return
    let cancelled=false,timer:ReturnType<typeof setTimeout>|undefined
    const poll=async()=>{if(cancelled||!alive.current)return;if(operation.current){timer=setTimeout(()=>void poll(),350);return}try{
      const result=await resumePractice(roomId);if(cancelled||!alive.current||!isSessionCurrent(sessionAtOpen))return
      setJob(result?.status==='cancelled'?null:result);setDeadline(result?Date.now()+result.expires_in_ms:0);setMutationUncertain(Boolean(practiceMutation(roomId)))
      if(result?.status==='pending')timer=setTimeout(()=>void poll(),350)
    }catch(e){if(!cancelled&&alive.current&&isSessionCurrent(sessionAtOpen)){if(e instanceof ApiError&&[401,403,404,503].includes(e.status)){setJob(null);setDeadline(0)}setError(message(e))}}}
    timer=setTimeout(()=>void poll(),350);return()=>{cancelled=true;clearTimeout(timer)}
  },[job?.status,roomId,pollTick,sessionAtOpen])
  useEffect(()=>{
    if(!deadline)return
    const expire=()=>{if(Date.now()>=deadline){setJob(null);setDeadline(0);setEditingId(null);setMutationUncertain(false);studentRef.current=null;setStudent(null);setError('This private practice set expired. Generate a new one.')}}
    const timer=setTimeout(expire,Math.max(0,deadline-Date.now()));document.addEventListener('visibilitychange',expire);window.addEventListener('focus',expire)
    return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',expire);window.removeEventListener('focus',expire)}
  },[deadline])
  const add=(value:SourceReview)=>{setSources(prev=>prev.length<8?[...prev,value]:prev);setConfirmed(false)}
  const changeSource=(i:number,patch:Partial<SourceReview>)=>{setSources(prev=>prev.map((v,j)=>j===i?{...v,...patch}:v));setConfirmed(false)}
  const sourceCurrent=()=>{const l=liveRef.current;return !l||sourceStillCurrent(l.capture,l.api,l.readEquations())}
  const loadSaved=async()=>{setBusy(true);setError('');try{const value=await fetchRoomLesson(roomId);if(current()){if(!value)throw new Error('Saved lesson unavailable.');setSavedCopy(value)}}catch(e){if(current())setError(message(e))}finally{if(current())setBusy(false)}}
  const sectionCompatible=Boolean(sourceSection&&choice.length===1&&choice[0]===sourceSection.family&&(sourceSection.tiers as readonly Tier[]).includes(tier))
  const changeTier=(value:Tier)=>{setTier(value);if(sourceSection&&!(sourceSection.tiers as readonly Tier[]).includes(value))setSourceSection(null);setConfirmed(false)}
  const validSeed=!seed.trim()||/^\d{1,10}$/.test(seed)&&Number(seed)<=2**32-1
  const generate=async()=>{
    if(operation.current||!confirmed||!choice.length||choice.length>count||!validSeed||sources.some(s=>!s.expression.trim()||s.expression.length>512||sampleOperationMismatch(s,choice)))return
    operation.current=true;setBusy(true);setError('')
    try{
      if(sources.some(s=>s.origin==='live'||s.origin==='ink')&&!sourceCurrent())throw new Error('The live selection changed. Close and review the current selection again.')
      if(sources.some(s=>s.origin==='saved')){const fresh=await fetchRoomLesson(roomId);if(!fresh||!savedCopy||fresh.id!==savedCopy.id||fresh.revision!==savedCopy.revision)throw new Error('The saved lesson changed. Load and review the new copy.')}
      if(!current())return
      const value=await startPractice(roomId,{count,tier,families:choice,seed:seed.trim()?Number(seed):null,examples:sources.map(s=>({operation:s.operation,expression:s.expression.trim()})),confirmed:true,...(sectionCompatible&&sourceSection?{source_section_id:sourceSection.id}:{})})
      receive(value);if(current()){resetSteps();setMutationUncertain(false);setSources([]);setSavedCopy(null);setConfirmed(false)}
    }catch(e){if(current())setError(message(e))}finally{operation.current=false;if(current())setBusy(false)}
  }
  const fallbackFromBank=(request?:BankHandoffRequest)=>{
    const reviewed=bankHandoff(request),prior=bankRecall.current
    const choice:CurriculumChoice=!request&&prior?{...reviewed.choice,tier:prior.tier,count:prior.count===5||prior.count===10?prior.count:''}:reviewed.choice
    setQuickChoice(choice);setHandoff(reviewed);setPracticeMode('topic')
  }
  const generateTopic=async()=>{
    const selected=curriculumSelection(quickChoice)
    if(operation.current||!selected)return
    operation.current=true;setBusy(true);setError('')
    try{
      const value=await startPractice(roomId,{count:selected.count,tier:quickChoice.tier,families:[selected.family],seed:null,examples:[],confirmed:true,curriculum_topic_id:selected.topic.id})
      receive(value);if(current()){resetSteps();setMutationUncertain(false);setConfirmed(false)}
    }catch(e){if(current())setError(message(e))}finally{operation.current=false;if(current())setBusy(false)}
  }
  const amend=async(item:PracticeItem,action:ItemAction)=>{
    if(!job||operation.current||job.status==='pending')return false
    const wire=JSON.stringify(action),prior=practiceMutation(roomId)
    if(prior&&(prior.item!==item.item_id||prior.revision!==item.revision||prior.wire!==wire)){setError('Refresh the current private set before making another change.');return false}
    const id=prior?.id??createPrivateTabScope().slice(0,32)
    operation.current=true;setBusy(true);setMutationUncertain(true);setError('')
    try{const value=await amendPractice(roomId,job,item,action,id);if(current()){setMutationUncertain(Boolean(practiceMutation(roomId)));receive(value)}return true}
    catch(e){if(current()){setMutationUncertain(Boolean(practiceMutation(roomId)));setError(message(e))}return false}finally{operation.current=false;if(current())setBusy(false)}
  }
  const refresh=async()=>{if(operation.current)return;operation.current=true;setBusy(true);setError('');try{const value=await resumePractice(roomId);receive(value);setPollTick(v=>v+1);if(current()){setMutationUncertain(Boolean(practiceMutation(roomId)));if(value&&!practiceMutation(roomId))setEditingId(null)}}catch(e){if(current()){if(e instanceof ApiError&&[401,403,404,503].includes(e.status))receive(null);setError(message(e))}}finally{operation.current=false;if(current())setBusy(false)}}
  const discard=async()=>{if(operation.current)return;operation.current=true;setBusy(true);setError('');try{await discardPractice(roomId);receive(null);if(current()){resetSteps();setMutationUncertain(false);setEditingId(null)}}catch(e){if(current())setError(message(e))}finally{operation.current=false;if(current())setBusy(false)}}
  const publicationCurrent=usePublicationCurrent(deadline,sessionAtOpen)
  const authoritySnapshot=useCallback(()=>practiceSnapshotCurrent(roomId,job),[roomId,job])
  const snapshotAuthoritative=useSyncExternalStore(subscribePracticeReceipt,authoritySnapshot,()=>false)
  const publicationBlocked=mutationUncertain||!snapshotAuthoritative
  const canPublish=Boolean(job&&publicationCurrent&&!busy&&!editingId&&!publicationBlocked&&job.status==='ready'&&job.verified_count===job.requested_count)
  const previewStudent=()=>{if(!job||!canPublish||operation.current||!practiceSnapshotCurrent(roomId,job))return;try{const projection=projectStudentWorksheet(job);studentRef.current=projection;setStudent(projection);setError('')}catch(e){setError(message(e))}}
  const downloadStudent=async()=>{const projection=studentRef.current;if(!projection||operation.current||!current()||Date.now()>=deadline||!practiceSnapshotCurrent(roomId,job))return;operation.current=true;setBusy(true);setError('');try{await downloadStudentWorksheet(projection,()=>current()&&Date.now()<deadline&&studentRef.current===projection&&practiceSnapshotCurrent(roomId,job))}catch(e){if(current()&&studentRef.current===projection)setError(message(e))}finally{operation.current=false;if(current())setBusy(false)}}
  const download=async()=>{if(!job||!deadline||Date.now()>=deadline||!job.verified_count||operation.current||editingId||publicationBlocked||!practiceSnapshotCurrent(roomId,job)||job.status==='pending'||!current())return;operation.current=true;setBusy(true);setError('');try{const projection=projectTeacherKey(job,selectedSteps);await downloadTeacherKey(projection,()=>current()&&Date.now()<deadline&&practiceSnapshotCurrent(roomId,job))}catch(e){if(current())setError(message(e))}finally{operation.current=false;if(current())setBusy(false)}}
  const visibleJob=job&&publicationCurrent?job:null
  const jobSection=visibleJob?.source_section_id?sectionById(visibleJob.source_section_id):undefined
  // The teacher review is not hidden behind the student preview: its entire
  // answer-bearing DOM is unmounted. The preview receives only safe questions.
  if(student&&visibleJob&&!publicationBlocked)return <dialog ref={dialog} className="classroom-dialog practice-dialog" aria-labelledby={title} onCancel={e=>{e.preventDefault();closeStudent()}}><div className="dialog-surface"><header className="practice-header"><div><h2 id={title}>Student worksheet preview</h2><p className="muted-copy">Questions only · Local download</p></div><button type="button" className="btn btn-secondary" onClick={onClose}>Close</button></header><StudentWorksheetPreview projection={student} busy={busy} error={error} onBack={closeStudent} onExport={()=>void downloadStudent()}/></div></dialog>
  return <dialog ref={dialog} className="classroom-dialog practice-dialog" aria-labelledby={title} onCancel={e=>{e.preventDefault();onClose()}}><div className="dialog-surface"><header className="practice-header"><div><h2 id={title}>{bankEnabled?'Practice questions':'Similar practice questions'}</h2><p className="muted-copy">Private teacher review · No classroom changes</p></div><button type="button" className="btn btn-secondary" onClick={onClose}>Close</button></header>
    <div className="practice-content">
      <p className="muted-copy">{privateSharingGuidance}</p>
      {loading?<p role="status">Opening private practice…</p>:null}
      {error?<p role="alert" className="error-banner">{error}</p>:null}
      {!loading&&!visibleJob?<>
        <div className={bankEnabled?"practice-mode bank-enabled":"practice-mode"} role="group" aria-label="Practice creation mode">{bankEnabled?<button type="button" aria-pressed={practiceMode==='bank'} disabled={busy} onClick={()=>setPracticeMode('bank')}>From books</button>:null}<button type="button" aria-pressed={practiceMode==='topic'} disabled={busy} onClick={()=>practiceMode==='bank'?fallbackFromBank():setPracticeMode('topic')}>{bankEnabled?'Generate similar':'By topic'}</button><button type="button" aria-pressed={practiceMode==='custom'} disabled={busy} onClick={()=>setPracticeMode('custom')}>Advanced options</button></div>
        {practiceMode==='bank'&&bankEnabled?<QuestionBankPanel key={`${roomId}:${bankIndexed?2:1}`} roomId={roomId} indexed={bankIndexed} getRecall={getBankRecall} onRecall={rememberBankRecall} onFallback={fallbackFromBank}/>:practiceMode==='topic'?<>{handoff?<section className="practice-curriculum-skill" aria-label="Reviewed library handoff"><strong>{handoff.kind==='exact'?'Exact reviewed skill':handoff.kind==='related'?'Related skill requires your choice':'Generated variants unavailable for this bank selection'}</strong><small>{handoff.request?`${handoff.request.title} · ${handoff.request.tier} · ${handoff.request.count} requested from books. `:''}{handoff.reason} {handoff.request&&![5,10].includes(handoff.request.count)?'Choose a fresh 5 or 10 question count. ':''}Original generated variants remain separate from stored textbook exercises.</small>{handoff.related?<button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>{setQuickChoice(handoff.related!);setHandoff(null)}}>Use related skill: {handoff.skill}</button>:null}{bankEnabled?<button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>{setHandoff(null);setPracticeMode('bank')}}>Return to stored library</button>:null}</section>:null}<PracticeCurriculumPicker choice={quickChoice} onChange={v=>{setQuickChoice(v);setHandoff(null)}} busy={busy} onGenerate={()=>void generateTopic()}/>{sources.length?<p className="muted-copy">Your reviewed examples remain in Advanced options; topic-only generation does not send them.</p>:null}</>:<>
        <p>Choose the skill or review specific examples. Supported exact real scalar maths and structured 2×2/3×3 linear systems, bounded polynomial integrals, counting, finite probability and elementary number theory; English templates, no external model. Only reviewed mathematical text is submitted, never a board or an image.</p>
        <div className="practice-config"><label>Questions<select value={count} onChange={e=>{setCount(Number(e.target.value) as 5|10);setConfirmed(false)}}><option value={5}>5</option><option value={10}>10</option></select></label><label>Difficulty<select value={tier} onChange={e=>changeTier(e.target.value as Tier)}>{tiers.map(t=><option key={t}>{t}</option>)}</select></label><label>Seed (optional)<input type="text" inputMode="numeric" maxLength={10} value={seed} onChange={e=>{setSeed(e.target.value);setConfirmed(false)}} placeholder="Random"/></label></div>
        <p className="muted-copy">{description[tier]} Designed difficulty, not calibrated by human trials.</p>
        <fieldset className="practice-families"><legend>Topic mix</legend>{families.map(f=><label key={f}><input type="checkbox" checked={choice.includes(f)} disabled={busy||!choice.includes(f)&&choice.length>=count} onChange={e=>{setChoice(v=>e.target.checked?[...v,f]:v.filter(x=>x!==f));setSourceSection(null);setConfirmed(false)}}/>{familyLabel[f]}</label>)}</fieldset>
        <p className="assist-note">Choose up to {count} topics for {count} questions. {choice.length>count?'Remove topics or increase the question count.':'Each selected topic receives at least one question.'}</p>
        <PracticeTopicBrowser disabled={busy} onChoose={plan=>{setChoice([plan.family]);setTier(plan.tier);setSourceSection(null);setConfirmed(false)}} onChooseSection={(section,difficulty)=>{setChoice([section.family]);setTier(difficulty);setSourceSection(section);setConfirmed(false)}}/>
        {sectionCompatible&&sourceSection?<section className="practice-source-selected" aria-label="Selected textbook section"><div><strong>Source-guided practice · {sourceSection.concept}</strong><p>{sourceSection.author} · {sourceSection.section}</p><small>Original questions from the reviewed rule; each answer checked independently. Any optional examples must match this family. Structured systems, polynomial integrals, finite mathematics, elementary number theory, descriptive statistics, finite sequences and finite-point limits can be edited in typed inputs.</small></div><button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={()=>{setSourceSection(null);setConfirmed(false)}}>Use standard generator</button></section>:null}
        <section className="practice-source-list" aria-label="Review examples"><h3>Review examples (optional)</h3><p className="assist-note">The chosen topic, difficulty and any selected textbook rule drive generation. Reviewed examples exclude equivalent questions; they do not change the recipe. Remove personal details and correct notation before confirming. A topic alone is enough.</p>
          {sources.map((source,i)=><div className="practice-source" key={source.id}><small>{source.origin==='saved'?'Saved selection':source.origin==='ink'?'Reviewed ink crop':source.origin==='live'?'Selected live object':'Typed sample'}</small>{source.original?<p className="practice-original">{source.original}</p>:null}<label>Reviewed formula {i+1}<textarea maxLength={512} rows={2} spellCheck={false} value={source.expression} onChange={e=>changeSource(i,{expression:e.target.value})}/></label><div className="practice-actions"><label>Operation<select value={source.operation} onChange={e=>changeSource(i,{operation:e.target.value as Example['operation']})}><option value="solve">Solve equation</option><option value="differentiate">Differentiate</option><option value="critical_points">Find stationary points</option></select></label><button type="button" className="btn btn-secondary" onClick={()=>{setSources(v=>v.filter((_,j)=>j!==i));setConfirmed(false)}}>Remove example</button></div>{sampleOperationMismatch(source,choice)?<small role="status" className="assist-note">This sample needs {sampleFamilies[source.operation].map(f=>familyLabel[f]).join(' or ')}. Select a matching topic, change its operation or remove the example.</small>:null}</div>)}
          <div className="practice-actions"><button type="button" className="btn btn-secondary" disabled={sources.length>=8||busy} onClick={()=>add(review(createPrivateTabScope().slice(0,32),'','','manual'))}>Add typed sample</button>{saved&&!savedCopy?<button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void loadSaved()}>Choose from saved board</button>:null}{live?.capture.visual?.kind==='ink'&&!visual?<button type="button" className="btn btn-secondary" disabled={sources.length>=8||busy} onClick={()=>setVisual(true)}>Review selected ink crop</button>:null}</div>
          {savedCopy?<SavedChoices saved={savedCopy} chosen={sources} onChoose={add}/>:null}
          {visual&&live?.capture.visual?.kind==='ink'?<PrivateVisualEditor roomId={roomId} scope={scope} api={live.api} source={live.capture.visual} isCurrent={()=>current()&&sourceCurrent()} onClose={()=>setVisual(false)} onAccept={text=>{add(review(createPrivateTabScope().slice(0,32),'',text,'ink'));setVisual(false)}}/>:null}
          <label className="assist-check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I reviewed the selected examples and removed personal details. Use only these formulas and chosen topics.</label>
        </section>
        <button type="button" className="btn btn-primary" disabled={busy||!confirmed||!choice.length||choice.length>count||!validSeed||sources.some(s=>!s.expression.trim()||s.expression.length>512||sampleOperationMismatch(s,choice))} onClick={()=>void generate()}><Icon name="practiceStudy"/><span>Generate private questions</span></button>
        </>}
        {error?<button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void refresh()}>Resume previous request</button>:null}
      </>:null}
      {visibleJob?<><div className="practice-summary"><strong role="status">{publicationBlocked?'Awaiting confirmation of the previous change':`${visibleJob.verified_count} of ${visibleJob.requested_count} independently checked`}</strong><span>{visibleJob.curriculum_topic_id?`${curriculumTopicById(visibleJob.curriculum_topic_id)?.title??'Selected topic'} · ${visibleJob.tier}`:`${visibleJob.tier} · Seed ${visibleJob.seed}`}</span></div><p className="assist-note">{publicationBlocked?'A previous change is not confirmed. Refresh or retry the same action before viewing or exporting keys.':visibleJob.status==='pending'?'Checking asynchronously. You can close this review and end the classroom normally. Reopen from this tab on the saved board.':visibleJob.status==='partial'?'Some slots are unchecked. Retry an individual slot, or discard this set and choose a broader topic. No unchecked key will be included.':'Review similarity, difficulty and wording before use. Answers and steps are private.'}</p>
        {jobSection?visibleJob.curriculum_topic_id?<details className="practice-library practice-curriculum-provenance"><summary><Icon name="practiceStudy"/><span>Library source &amp; details</span></summary><section className="practice-source-selected" aria-label="Practice source provenance"><div><strong>{jobSection.concept}</strong><p>{jobSection.title} · {jobSection.author} · {jobSection.edition}</p><small>{jobSection.section} · {jobSection.rights}. Original questions independently checked; teacher edits checked separately.</small></div><a href={jobSection.source_url} target="_blank" rel="noopener noreferrer">Read source</a></section></details>:<section className="practice-source-selected" aria-label="Practice source provenance"><div><strong>Source-guided practice · {jobSection.concept}</strong><p>{jobSection.title} · {jobSection.author} · {jobSection.edition}</p><small>{jobSection.section} · Independent keys. Teacher edits are separately checked.</small></div><a href={jobSection.source_url} target="_blank" rel="noopener noreferrer">Read source</a></section>:null}
        <div className="practice-items">{visibleJob.items.map(item=><ItemCard key={item.item_id+':'+item.revision} item={item} tier={visibleJob.tier} busy={busy||visibleJob.status==='pending'||Boolean(editingId&&editingId!==item.item_id)} edit={editingId===item.item_id} onEdit={v=>setEditingId(v?item.item_id:null)} onAction={a=>amend(item,a)} keysAllowed={!publicationBlocked} includeSteps={selectedSteps.has(item.index+1)} onIncludeSteps={value=>setSelectedSteps(previous=>{const next=new Set(previous);if(value)next.add(item.index+1);else next.delete(item.index+1);return next})}/>)}</div>
        <div className="practice-actions"><button type="button" className="btn btn-primary" disabled={!canPublish} onClick={previewStudent}>Preview student worksheet</button><button type="button" className="btn btn-secondary" disabled={busy||Boolean(editingId)||publicationBlocked||visibleJob.status==='pending'||!visibleJob.verified_count} onClick={()=>void download()}>Export private teacher review PDF</button><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void refresh()}>Refresh</button><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void discard()}>{visibleJob.status==='pending'?'Cancel generation':'Discard private set'}</button></div>
      </>:null}
    </div></div></dialog>
}
