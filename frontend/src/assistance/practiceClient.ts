/** S11 private API adapter; no storage, sockets, provider, or public board writer. */
import { apiRequest,ApiError } from '../services/api.ts'
import { getSessionGeneration,isSessionCurrent,subscribeSession } from '../services/session.ts'
import { createPrivateTabScope,decodeExactChecked,type ExactChecked } from './contracts.ts'
import { sectionById,practiceSectionRevision } from './practiceSections.ts'
import {curriculumTopicById,curriculumRevision} from './practiceCurriculum.ts'
import { decodeSystemInput,decodeSystemProof,type SystemInput,type SystemProof } from './linearSystemPractice.ts'
import { decodeIntegralInput,decodeIntegralProof,integralTierSuitable,type IntegralInput,type IntegralProof } from './polynomialIntegralPractice.ts'
import {decodeFiniteInput,decodeFiniteProof,finiteTierSuitable,type FiniteInput,type FiniteProof} from './finiteMathPractice.ts'
import {decodeNumberInput,decodeNumberProof,numberTierSuitable,type NumberInput,type NumberProof} from './numberTheoryPractice.ts'
import {decodeStatsInput,decodeStatsProof,statsTierSuitable,type StatsInput,type StatsProof} from './descriptiveStatsPractice.ts'
import {decodeLogicInput,decodeLogicProof,logicTierSuitable,type LogicInput,type LogicProof} from './propositionalLogicPractice.ts'
import {decodePartitionInput,decodePartitionProof,partitionTierSuitable,type PartitionInput,type PartitionProof} from './partitionProbabilityPractice.ts'
import {decodeMatrixTaskInput,decodeMatrixTaskProof,matrixTaskTierSuitable,type MatrixTaskInput,type MatrixTaskProof} from './matrixBasicsPractice.ts'
import {decodeGeometryInput,decodeGeometryProof,geometryTierSuitable,type GeometryInput,type GeometryProof} from './vectorGeometryPractice.ts'
import {decodeInequalityInput,decodeInequalityProof,inequalityTierSuitable,type InequalityInput,type InequalityProof} from './inequalityPractice.ts'
import {decodeUnitCircleInput,decodeUnitCircleProof,unitCircleTierSuitable,type UnitCircleInput,type UnitCircleProof} from './unitCirclePractice.ts'
import {decodeSurfaceInput,decodeSurfaceProof,surfaceTierSuitable,type SurfaceInput,type SurfaceProof} from './quadraticSurfacePractice.ts'
import {decodeSeriesInput,decodeSeriesProof,seriesTierSuitable,type SeriesInput,type SeriesProof} from './infiniteSeriesPractice.ts'
import {decodeAreaInput,decodeAreaProof,areaTierSuitable,type AreaInput,type AreaProof} from './areaPractice.ts'
import {decodeTangentInput,decodeTangentProof,tangentTierSuitable,type TangentInput,type TangentProof} from './tangentPractice.ts'
import {decodeLimitInput,decodeLimitProof,limitTierSuitable,type LimitInput,type LimitProof} from './finiteLimitPractice.ts'
import {decodeSequenceInput,decodeSequenceProof,sequenceTierSuitable,type SequenceInput,type SequenceProof} from './finiteSequencePractice.ts'
export const families=['linear','quadratic','derivative','critical','system','integral','counting','probability','number-theory','descriptive-statistics','finite-sequences','finite-limits','tangent-lines','polynomial-area','infinite-series','quadratic-surfaces','unit-circle','linear-inequalities','vector-geometry','matrix-basics','partition-probability','propositional-logic'] as const
export const tiers=['Easy','Standard','Challenge'] as const
export type Family=typeof families[number]
export type Tier=typeof tiers[number]
export type Example={operation:'solve'|'differentiate'|'critical_points';expression:string}
export type ScalarProblem={operation:Example['operation'];expressions:string[];mode:'ordinary'|'discriminant'|'parameter';parameter_base:number[];parameter_values:number[];wording:string}
export type SystemProblem={operation:'solve_system';expressions:[];mode:'system';parameter_base:[];parameter_values:[];wording:string;system:SystemInput}
export type IntegralProblem={operation:'integrate_polynomial';expressions:[];mode:'integral';parameter_base:[];parameter_values:[];wording:string;integral:IntegralInput}
export type FiniteProblem={operation:'finite_math';expressions:[];mode:'finite';parameter_base:[];parameter_values:[];wording:string;finite:FiniteInput}
export type NumberProblem={operation:'number_theory';expressions:[];mode:'number';parameter_base:[];parameter_values:[];wording:string;number:NumberInput}
export type StatsProblem={operation:'descriptive_stats';expressions:[];mode:'stats';parameter_base:[];parameter_values:[];wording:string;stats:StatsInput}
export type SequenceProblem={operation:'finite_sequence';expressions:[];mode:'sequence';parameter_base:[];parameter_values:[];wording:string;sequence:SequenceInput}
export type LogicProblem={operation:'propositional_logic';expressions:[];mode:'logic';parameter_base:[];parameter_values:[];wording:string;logic:LogicInput}
export type PartitionProblem={operation:'partition_probability';expressions:[];mode:'partition';parameter_base:[];parameter_values:[];wording:string;partition:PartitionInput}
export type MatrixProblem={operation:'matrix_basics';expressions:[];mode:'matrix_task';parameter_base:[];parameter_values:[];wording:string;matrix_task:MatrixTaskInput}
export type GeometryProblem={operation:'vector_geometry';expressions:[];mode:'geometry';parameter_base:[];parameter_values:[];wording:string;geometry:GeometryInput}
export type InequalityProblem={operation:'linear_inequality';expressions:[];mode:'inequality';parameter_base:[];parameter_values:[];wording:string;inequality:InequalityInput}
export type UnitCircleProblem={operation:'unit_circle';expressions:[];mode:'unit_circle';parameter_base:[];parameter_values:[];wording:string;unit_circle:UnitCircleInput}
export type SurfaceProblem={operation:'quadratic_surface';expressions:[];mode:'surface';parameter_base:[];parameter_values:[];wording:string;surface:SurfaceInput}
export type SeriesProblem={operation:'infinite_series';expressions:[];mode:'series';parameter_base:[];parameter_values:[];wording:string;series:SeriesInput}
export type AreaProblem={operation:'polynomial_area';expressions:[];mode:'area';parameter_base:[];parameter_values:[];wording:string;area:AreaInput}
export type TangentProblem={operation:'tangent_lines';expressions:[];mode:'tangent';parameter_base:[];parameter_values:[];wording:string;tangent:TangentInput}
export type LimitProblem={operation:'finite_limit';expressions:[];mode:'limit';parameter_base:[];parameter_values:[];wording:string;limit:LimitInput}
export type Problem=ScalarProblem|SystemProblem|IntegralProblem|FiniteProblem|NumberProblem|StatsProblem|SequenceProblem|LimitProblem|TangentProblem|AreaProblem|SeriesProblem|SurfaceProblem|UnitCircleProblem|InequalityProblem|GeometryProblem|MatrixProblem|PartitionProblem|LogicProblem
export type PracticeKey={checked:ExactChecked;discriminant:string|null}|{system_checked:SystemProof;discriminant:null}|{integral_checked:IntegralProof;discriminant:null}|{finite_checked:FiniteProof;discriminant:null}|{number_checked:NumberProof;discriminant:null}|{stats_checked:StatsProof;discriminant:null}|{sequence_checked:SequenceProof;discriminant:null}|{limit_checked:LimitProof;discriminant:null}|{tangent_checked:TangentProof;discriminant:null}|{area_checked:AreaProof;discriminant:null}|{series_checked:SeriesProof;discriminant:null}|{surface_checked:SurfaceProof;discriminant:null}|{unit_circle_checked:UnitCircleProof;discriminant:null}|{inequality_checked:InequalityProof;discriminant:null}|{geometry_checked:GeometryProof;discriminant:null}|{matrix_task_checked:MatrixTaskProof;discriminant:null}|{partition_checked:PartitionProof;discriminant:null}|{logic_checked:LogicProof;discriminant:null}
export type PracticeItem={item_id:string;index:number;family:Family;revision:number;locked:boolean;status:'pending'|'verified'|'unverified'|'cancelled';reason:string|null;problem:Problem|null;keys:PracticeKey[]}
export type PracticeSnapshot={schema_version:1;job_id:string;start_id:string;seed:number;tier:Tier;requested_count:5|10;verified_count:number;status:'pending'|'ready'|'partial'|'cancelled';reason:string|null;expires_in_ms:number;items:PracticeItem[];source_section_id?:string;source_section_revision?:string;curriculum_topic_id?:string;curriculum_revision?:string}
export type PracticeStart={count:5|10;tier:Tier;families:Family[];seed:number|null;examples:Example[];confirmed:true;source_section_id?:string;curriculum_topic_id?:string}
export type ItemEdit={expression:string}|{parameter_base:number[];parameter_values:number[]}|{system:SystemInput}|{integral:IntegralInput}|{finite:FiniteInput}|{number:NumberInput}|{stats:StatsInput}|{sequence:SequenceInput}|{limit:LimitInput}|{tangent:TangentInput}|{area:AreaInput}|{series:SeriesInput}|{surface:SurfaceInput}|{unit_circle:UnitCircleInput}|{inequality:InequalityInput}|{geometry:GeometryInput}|{matrix_task:MatrixTaskInput}|{partition:PartitionInput}|{logic:LogicInput}
export type ItemAction={kind:'lock';locked:boolean}|{kind:'regenerate'}|({kind:'edit'}&ItemEdit)
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{16,64}$/.test(v)
const integer=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max
const string=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&Array.from(v).length<=max
const nullable=(v:unknown,max:number)=>v===null||string(v,max)
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const fail=()=>{throw new Error('Private practice response is unavailable or invalid.')}
export function decodePractice(value:unknown):PracticeSnapshot{
  if(!obj(value))return fail()
  const sourceKeys=Object.hasOwn(value,'source_section_id')||Object.hasOwn(value,'source_section_revision')?['source_section_id','source_section_revision']:[]
  const curriculumKeys=Object.hasOwn(value,'curriculum_topic_id')||Object.hasOwn(value,'curriculum_revision')?['curriculum_topic_id','curriculum_revision']:[]
  if(!exact(value,['schema_version','job_id','start_id','seed','tier','requested_count','verified_count','status','reason','expires_in_ms','items',...sourceKeys,...curriculumKeys])||value.schema_version!==1||!id(value.job_id)||!id(value.start_id)||!integer(value.seed,0,2**32-1)||!tiers.includes(value.tier as Tier)||value.requested_count!==5&&value.requested_count!==10||!integer(value.verified_count,0,value.requested_count)||!['pending','ready','partial','cancelled'].includes(String(value.status))||!nullable(value.reason,160)||!integer(value.expires_in_ms,0,900_000)||!Array.isArray(value.items)||value.items.length!==value.requested_count||new TextEncoder().encode(JSON.stringify(value)).length>192*1024)return fail()
  const source=sourceKeys.length&&typeof value.source_section_id==='string'?sectionById(value.source_section_id):undefined
  if(sourceKeys.length&&(!source||value.source_section_revision!==practiceSectionRevision||!(source.tiers as readonly string[]).includes(String(value.tier))))return fail()
  const curriculum=curriculumKeys.length&&typeof value.curriculum_topic_id==='string'?curriculumTopicById(value.curriculum_topic_id):undefined
  if(curriculumKeys.length&&(!curriculum||!source||value.curriculum_revision!==curriculumRevision||curriculum.family!==source.family||curriculum.tiers[value.tier as Tier]?.section_id!==source.id))return fail()
  const ids=new Set<string>();let count=0
  for(let index=0;index<value.items.length;index++){
    const item:unknown=value.items[index]
    if(!obj(item)||!exact(item,['item_id','index','family','revision','locked','status','reason','problem','keys'])||!id(item.item_id)||ids.has(item.item_id)||item.index!==index||!families.includes(item.family as Family)||!integer(item.revision,1,101)||typeof item.locked!=='boolean'||!['pending','verified','unverified','cancelled'].includes(String(item.status))||!nullable(item.reason,160)||!Array.isArray(item.keys)||item.keys.length>3)return fail()
    if(source&&item.family!==source.family)return fail()
    ids.add(item.item_id)
    if(item.problem!==null){
      const p=item.problem
      if(!obj(p))return fail()
      if(item.family==='propositional-logic'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','logic'])||p.operation!=='propositional_logic'||p.mode!=='logic'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const logic=decodeLogicInput(p.logic)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['logic_checked','discriminant'])||key.discriminant!==null||!logicTierSuitable(logic,value.tier as Tier))return fail()
          decodeLogicProof(key.logic_checked,logic);count++
        }
      }else if(item.family==='partition-probability'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','partition'])||p.operation!=='partition_probability'||p.mode!=='partition'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const partition=decodePartitionInput(p.partition)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['partition_checked','discriminant'])||key.discriminant!==null||!partitionTierSuitable(partition,value.tier as Tier))return fail()
          decodePartitionProof(key.partition_checked,partition);count++
        }
      }else if(item.family==='matrix-basics'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','matrix_task'])||p.operation!=='matrix_basics'||p.mode!=='matrix_task'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const matrix_task=decodeMatrixTaskInput(p.matrix_task)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['matrix_task_checked','discriminant'])||key.discriminant!==null||!matrixTaskTierSuitable(matrix_task,value.tier as Tier))return fail()
          decodeMatrixTaskProof(key.matrix_task_checked,matrix_task);count++
        }
      }else if(item.family==='vector-geometry'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','geometry'])||p.operation!=='vector_geometry'||p.mode!=='geometry'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const geometry=decodeGeometryInput(p.geometry)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['geometry_checked','discriminant'])||key.discriminant!==null||!geometryTierSuitable(geometry,value.tier as Tier))return fail()
          decodeGeometryProof(key.geometry_checked,geometry);count++
        }
      }else if(item.family==='linear-inequalities'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','inequality'])||p.operation!=='linear_inequality'||p.mode!=='inequality'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const inequality=decodeInequalityInput(p.inequality)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['inequality_checked','discriminant'])||key.discriminant!==null||!inequalityTierSuitable(inequality,value.tier as Tier))return fail()
          decodeInequalityProof(key.inequality_checked,inequality);count++
        }
      }else if(item.family==='unit-circle'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','unit_circle'])||p.operation!=='unit_circle'||p.mode!=='unit_circle'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const unit_circle=decodeUnitCircleInput(p.unit_circle)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['unit_circle_checked','discriminant'])||key.discriminant!==null||!unitCircleTierSuitable(unit_circle,value.tier as Tier))return fail()
          decodeUnitCircleProof(key.unit_circle_checked,unit_circle);count++
        }
      }else if(item.family==='quadratic-surfaces'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','surface'])||p.operation!=='quadratic_surface'||p.mode!=='surface'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const surface=decodeSurfaceInput(p.surface)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['surface_checked','discriminant'])||key.discriminant!==null||!surfaceTierSuitable(surface,value.tier as Tier))return fail()
          decodeSurfaceProof(key.surface_checked,surface);count++
        }
      }else if(item.family==='infinite-series'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','series'])||p.operation!=='infinite_series'||p.mode!=='series'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const series=decodeSeriesInput(p.series)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['series_checked','discriminant'])||key.discriminant!==null||!seriesTierSuitable(series,value.tier as Tier))return fail()
          decodeSeriesProof(key.series_checked,series);count++
        }
      }else if(item.family==='polynomial-area'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','area'])||p.operation!=='polynomial_area'||p.mode!=='area'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const area=decodeAreaInput(p.area)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['area_checked','discriminant'])||key.discriminant!==null||!areaTierSuitable(area,value.tier as Tier))return fail()
          decodeAreaProof(key.area_checked,area);count++
        }
      }else if(item.family==='tangent-lines'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','tangent'])||p.operation!=='tangent_lines'||p.mode!=='tangent'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const tangent=decodeTangentInput(p.tangent)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['tangent_checked','discriminant'])||key.discriminant!==null||!tangentTierSuitable(tangent,value.tier as Tier))return fail()
          decodeTangentProof(key.tangent_checked,tangent);count++
        }
      }else if(item.family==='finite-limits'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','limit'])||p.operation!=='finite_limit'||p.mode!=='limit'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const limit=decodeLimitInput(p.limit)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['limit_checked','discriminant'])||key.discriminant!==null||!limitTierSuitable(limit,value.tier as Tier))return fail()
          decodeLimitProof(key.limit_checked,limit);count++
        }
      }else if(item.family==='finite-sequences'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','sequence'])||p.operation!=='finite_sequence'||p.mode!=='sequence'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const sequence=decodeSequenceInput(p.sequence)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['sequence_checked','discriminant'])||key.discriminant!==null||!sequenceTierSuitable(sequence,value.tier as Tier))return fail()
          decodeSequenceProof(key.sequence_checked,sequence);count++
        }
      }else if(item.family==='descriptive-statistics'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','stats'])||p.operation!=='descriptive_stats'||p.mode!=='stats'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const stats=decodeStatsInput(p.stats)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['stats_checked','discriminant'])||key.discriminant!==null||!statsTierSuitable(stats,value.tier as Tier))return fail()
          decodeStatsProof(key.stats_checked,stats);count++
        }
      }else if(item.family==='number-theory'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','number'])||p.operation!=='number_theory'||p.mode!=='number'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const number=decodeNumberInput(p.number)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['number_checked','discriminant'])||key.discriminant!==null||!numberTierSuitable(number,value.tier as Tier))return fail()
          decodeNumberProof(key.number_checked,number);count++
        }
      }else if(item.family==='counting'||item.family==='probability'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','finite'])||p.operation!=='finite_math'||p.mode!=='finite'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const finite=decodeFiniteInput(p.finite)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['finite_checked','discriminant'])||key.discriminant!==null||!finiteTierSuitable(finite,item.family,value.tier as Tier))return fail()
          decodeFiniteProof(key.finite_checked,finite);count++
        }
      }else if(item.family==='integral'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','integral'])||p.operation!=='integrate_polynomial'||p.mode!=='integral'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const integral=decodeIntegralInput(p.integral)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['integral_checked','discriminant'])||key.discriminant!==null||!integralTierSuitable(integral,value.tier as Tier))return fail()
          decodeIntegralProof(key.integral_checked,integral);count++
        }
      }else if(item.family==='system'){
        if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording','system'])||p.operation!=='solve_system'||p.mode!=='system'||!Array.isArray(p.expressions)||p.expressions.length||!Array.isArray(p.parameter_base)||p.parameter_base.length||!Array.isArray(p.parameter_values)||p.parameter_values.length||!string(p.wording,3000))return fail()
        const system=decodeSystemInput(p.system)
        if(item.status==='verified'){
          const key:unknown=item.keys[0]
          if(item.keys.length!==1||!obj(key)||!exact(key,['system_checked','discriminant'])||key.discriminant!==null)return fail()
          const proof=decodeSystemProof(key.system_checked,system)
          if(value.tier==='Easy'&&(system.constants.length!==2||proof.classification!=='unique'||system.coefficients.flat().concat(system.constants).some(v=>v.includes('/'))||proof.particular?.some(v=>v.includes('/'))))return fail()
          if(value.tier==='Standard'&&(system.constants.length!==3||proof.classification!=='unique'||system.coefficients.flat().some(v=>v.includes('/'))||!proof.particular?.some(v=>v.includes('/'))))return fail()
          count++
        }
      }else{
      if(!exact(p,['operation','expressions','mode','parameter_base','parameter_values','wording'])||p.operation!==(item.family==='critical'?'critical_points':item.family==='derivative'?'differentiate':'solve')||item.family==='critical'&&p.mode!=='ordinary'||!['ordinary','discriminant','parameter'].includes(String(p.mode))||!Array.isArray(p.expressions)||p.expressions.length!==(p.mode==='parameter'?3:1)||!p.expressions.every(x=>string(x,512))||!Array.isArray(p.parameter_base)||!Array.isArray(p.parameter_values)||p.parameter_base.length!==(p.mode==='parameter'?2:0)||p.parameter_values.length!==(p.mode==='parameter'?3:0)||![...p.parameter_base,...p.parameter_values].every(x=>integer(x,-512,512))||!string(p.wording,3000))return fail()
      if(item.status==='verified'){
        if(item.keys.length!==p.expressions.length)return fail()
        for(let k=0;k<item.keys.length;k++){
          const key:unknown=item.keys[k]
          if(!obj(key)||!exact(key,['checked','discriminant'])||!nullable(key.discriminant,128))return fail()
          const checked=decodeExactChecked(key.checked)
          if(checked.reading.operation!==p.operation||checked.reading.expressions.length!==1||checked.reading.expressions[0]!==p.expressions[k]||checked.reading.domain.kind!=='reals'||checked.reading.variables.length!==1||checked.reading.variables[0]!=='x'||checked.plot||checked.reading.units.length||checked.reading.assumptions.length)return fail()
          if((item.family==='quadratic')!==(key.discriminant!==null))return fail()
          if(item.family==='critical'){
            const [rootSet,...points]=checked.claims
            if(rootSet?.kind!=='exact_set'||rootSet.set_kind==='all_allowed_reals'||rootSet.roots.length!==points.length||points.some((point,i)=>point.kind!=='critical_point'||point.classification==='endpoint'||point.endpoint_included!=null||point.bounded_extremum!=null||point.x!==rootSet.roots[i].value))return fail()
          }
        }
        count++
      }
      }
    }
    if(item.status==='verified'&&!item.problem||item.status!=='verified'&&item.keys.length||item.locked&&item.status!=='verified'&&item.status!=='cancelled')return fail()
  }
  if(count!==value.verified_count||value.status==='ready'&&count!==value.requested_count||value.status==='cancelled'&&value.items.some(i=>i.status!=='cancelled'||i.problem!==null))return fail()
  return value as unknown as PracticeSnapshot
}
const path=(room:string)=>{
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(room))throw new Error('Invalid private practice room.')
  return `/rooms/${encodeURIComponent(room)}/assistance/v1/practice`
}
let accountProbe:Promise<boolean>|null=null,scope='',generation=-1
export type PracticeMutationReceipt={readonly id:string;readonly item:string;readonly revision:number;readonly wire:string}
type PracticeHandle={startId:string;jobId:string|null;body:PracticeStart|null;sourceSectionId:string|undefined;curriculumTopicId:string|undefined;deadline:number;mutation:PracticeMutationReceipt|null;latest:Map<string,{revision:number;status:PracticeItem['status']}>|null}
const handles=new Map<string,PracticeHandle>()
const receiptListeners=new Set<()=>void>()
const notifyPractice=()=>{for(const listener of receiptListeners)listener()}
export function subscribePracticeReceipt(listener:()=>void):()=>void{receiptListeners.add(listener);return()=>{receiptListeners.delete(listener)}}
/** A late status response from an older revision cannot resurrect an old
 * checked key after another in-flight request has confirmed a new revision. */
function rememberSnapshot(handle:PracticeHandle,value:PracticeSnapshot){
  if(value.source_section_id!==handle.sourceSectionId||value.curriculum_topic_id!==handle.curriculumTopicId){handle.latest=null;notifyPractice();throw new Error('The reviewed practice section changed. Refresh before publishing.')}
  const previous=handle.latest
  if(previous&&(previous.size!==value.items.length||value.items.some(item=>{
    const old=previous.get(item.item_id)
    return !old||item.revision<old.revision||item.revision===old.revision&&old.status!=='pending'&&item.status!==old.status&&item.status!=='cancelled'
  })))throw new Error('A newer private revision was already observed. Refresh before publishing.')
  handle.latest=new Map(value.items.map(item=>[item.item_id,{revision:item.revision,status:item.status}]))
}
function reset(){const hadHandles=handles.size>0;handles.clear();scope='';accountProbe=null;generation=-1;if(hadHandles)notifyPractice()}
function tab(){const current=getSessionGeneration();if(generation!==current){reset();scope=createPrivateTabScope();generation=current}return {scope,generation}}
subscribeSession(()=>reset())
const key=(room:string)=>room.toUpperCase()
function capability(value:unknown){return obj(value)&&(exact(value,['schema_version','practice'])||exact(value,['schema_version','practice','question_bank'])&&value.question_bank===true||exact(value,['schema_version','practice','question_bank','question_bank_indexed'])&&value.question_bank===true&&value.question_bank_indexed===true)&&value.schema_version===1&&value.practice===true}
export async function practiceFeatures(room:string):Promise<{practice:boolean;questionBank:boolean;questionBankIndexed?:boolean}>{
  const t=tab(),value=await apiRequest<unknown>(path(room),{cache:'no-store'})
  const practice=capability(value)&&isSessionCurrent(t.generation)
  return {practice,questionBank:practice&&obj(value)&&value.question_bank===true,...(practice&&obj(value)&&value.question_bank_indexed===true?{questionBankIndexed:true}:{})}
}
export async function practiceCapability(room?:string):Promise<boolean>{
  const t=tab()
  if(room)return (await practiceFeatures(room)).practice
  if(!accountProbe)accountProbe=apiRequest<unknown>('/assistance/v1/practice-capability',{cache:'no-store'}).then(v=>capability(v)&&isSessionCurrent(t.generation),()=>false)
  return accountProbe
}
export function practiceScope(){return tab().scope}
export function hasPractice(room:string){tab();const h=handles.get(key(room));if(h&&h.deadline>Date.now())return true;if(h){handles.delete(key(room));notifyPractice()}return false}
/** Same-tab volatile receipt guard survives closing/reopening the private dialog.
 * A status response at the old revision does not prove a held request failed. */
export function practiceMutation(room:string):PracticeMutationReceipt|null{
  const h=handles.get(key(room))
  return generation===getSessionGeneration()&&h&&h.deadline>Date.now()?h.mutation:null
}
/** Read-only external snapshot. Never hydrate/render an old ready projection
 * just because a delayed React update arrives after a newer receipt. */
export function practiceSnapshotCurrent(room:string,value:PracticeSnapshot|null):boolean{
  if(!value||generation!==getSessionGeneration())return false
  const h=handles.get(key(room)),latest=h?.latest
  return Boolean(h&&h.deadline>Date.now()&&h.jobId===value.job_id&&h.startId===value.start_id&&h.sourceSectionId===value.source_section_id&&h.curriculumTopicId===value.curriculum_topic_id&&(!h.sourceSectionId||value.source_section_revision===practiceSectionRevision)&&(!h.curriculumTopicId||value.curriculum_revision===curriculumRevision)&&!h.mutation&&latest&&latest.size===value.items.length&&value.items.every(item=>{const previous=latest.get(item.item_id);return previous?.revision===item.revision&&previous.status===item.status}))
}
async function send(room:string,body:Record<string,unknown>,t=tab()):Promise<PracticeSnapshot>{
  const started=Date.now()
  const value=decodePractice(await apiRequest<unknown>(path(room),{method:'POST',cache:'no-store',body:JSON.stringify({schema_version:1,request_id:createPrivateTabScope().slice(0,32),tab_scope:t.scope,...body})}))
  if(!isSessionCurrent(t.generation)||scope!==t.scope)throw new Error('Private access changed.')
  return {...value,expires_in_ms:Math.max(0,value.expires_in_ms-(Date.now()-started))}
}
export async function startPractice(room:string,body:PracticeStart):Promise<PracticeSnapshot>{
  const curriculum=body.curriculum_topic_id?curriculumTopicById(body.curriculum_topic_id):undefined
  if(body.curriculum_topic_id&&(!curriculum||body.source_section_id||body.examples.length||body.families.length!==1||body.families[0]!==curriculum.family||!curriculum.tiers[body.tier]))throw new Error('Choose a supported topic and difficulty.')
  const t=tab(),k=key(room);let h=handles.get(k)
  if(h&&h.deadline<=Date.now()){handles.delete(k);h=undefined}
  if(h&&h.jobId)throw new Error('Discard the current private practice set before starting another.')
  if(h&&JSON.stringify(h.body)!==JSON.stringify(body))throw new Error('Retry the same request first, or discard the unconfirmed request.')
  if(!h){if(handles.size>=4)throw new Error('Too many private sets. Discard an existing one.');h={startId:createPrivateTabScope().slice(0,32),jobId:null,body,sourceSectionId:curriculum?.tiers[body.tier].section_id??body.source_section_id,curriculumTopicId:body.curriculum_topic_id,deadline:Date.now()+900_000,mutation:null,latest:null};handles.set(k,h)}
  try{
    const value=await send(room,{kind:'start',request_id:h.startId,...body},t)
    if(handles.get(k)!==h||value.start_id!==h.startId)throw new Error('Private request changed.')
    rememberSnapshot(h,value);h.jobId=value.job_id;h.body=null;h.deadline=Date.now()+value.expires_in_ms;notifyPractice();return value
  }catch(e){
    // A definitive 4xx refusal means no request was admitted; network loss is
    // uncertain and retains the exact start ID for idempotent retry.
    if(e instanceof ApiError&&e.status>=400&&e.status<500&&e.status!==409&&handles.get(k)===h){handles.delete(k);notifyPractice()}
    throw e
  }
}
export async function resumePractice(room:string):Promise<PracticeSnapshot|null>{
  if(!hasPractice(room))return null
  const h=handles.get(key(room))!
  if(!h.jobId&&h.body)return startPractice(room,h.body)
  let value:PracticeSnapshot
  try{value=await send(room,{kind:'status',job_id:h.jobId})}catch(e){if(e instanceof ApiError&&[401,403,404,503].includes(e.status)&&handles.get(key(room))===h){handles.delete(key(room));notifyPractice()}throw e}
  if(value.job_id!==h.jobId||value.start_id!==h.startId||handles.get(key(room))!==h)throw new Error('Private job changed.')
  rememberSnapshot(h,value)
  if(h.mutation){const actual=value.items.find(i=>i.item_id===h.mutation?.item);if(actual&&actual.revision>h.mutation.revision)h.mutation=null}
  h.deadline=Date.now()+value.expires_in_ms;notifyPractice();return value
}
export async function amendPractice(room:string,job:PracticeSnapshot,item:PracticeItem,action:ItemAction,requestId:string):Promise<PracticeSnapshot>{
  const t=tab(),k=key(room),h=handles.get(k);if(!h||h.deadline<=Date.now()||h.jobId!==job.job_id)throw new Error('Private job changed.')
  const next={id:requestId,item:item.item_id,revision:item.revision,wire:JSON.stringify(action)},prior=h.mutation
  if(prior&&(prior.id!==next.id||prior.item!==next.item||prior.revision!==next.revision||prior.wire!==next.wire))throw new Error('Refresh the current private set before making another change.')
  const receipt=prior??next;h.mutation=receipt;notifyPractice()
  const value=await send(room,{...action,request_id:receipt.id,job_id:job.job_id,item_id:item.item_id,revision:item.revision},t)
  if(value.job_id!==job.job_id||value.start_id!==job.start_id||handles.get(k)!==h)throw new Error('Private job changed.')
  const actual=value.items.find(i=>i.item_id===receipt.item)
  if(!actual||actual.revision<=receipt.revision)throw new Error('Private change was not confirmed.')
  rememberSnapshot(h,value)
  if(h.mutation===receipt)h.mutation=null
  h.deadline=Date.now()+value.expires_in_ms;notifyPractice();return value
}
export async function discardPractice(room:string):Promise<void>{
  const k=key(room),h=handles.get(k)
  if(!h)return
  if(!h.jobId&&h.body)await resumePractice(room)
  if(!h.jobId)throw new Error('Private request is not confirmed.')
  const value=await send(room,{kind:'cancel',job_id:h.jobId})
  if(value.status!=='cancelled'||value.job_id!==h.jobId||handles.get(k)!==h)throw new Error('Private discard was not confirmed.')
  handles.delete(k);notifyPractice()
}
