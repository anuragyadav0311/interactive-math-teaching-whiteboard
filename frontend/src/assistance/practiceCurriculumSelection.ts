import type {Tier} from './practiceClient.ts'
import {curriculumTopics,curriculumTopicById,curriculumRevision} from './practiceCurriculum.ts'
import {mathTopics,type BranchId} from './mathTopicLibrary.ts'
import {reviewedBankCrosswalk} from './bankCurriculumCrosswalk.generated.ts'
import type {BankTier} from './questionBankClient.ts'

export type CurriculumChoice={branch:BranchId|'';topic:string;tier:Tier;count:5|10|''}
export const defaultCurriculumChoice:CurriculumChoice={branch:'algebra',topic:'linear-equations',tier:'Easy',count:5}
export function topicsForBranch(branch:BranchId|''){
  return [...curriculumTopics.filter(topic=>topic.branch===branch).map(topic=>({id:topic.id,title:topic.title,available:true})),
    ...mathTopics.filter(topic=>topic.branch===branch&&!topic.generator).map(topic=>({id:topic.id,title:topic.title,available:false}))]
}
export function firstTopic(branch:BranchId|''):string{return topicsForBranch(branch)[0]?.id??''}
export function curriculumSkill(choice:CurriculumChoice){
  const topic=curriculumTopicById(choice.topic)
  if(!topic||topic.branch!==choice.branch||!topic.tiers[choice.tier])return null
  return {topic,family:topic.family,skill:topic.tiers[choice.tier].skill}
}
export function curriculumSelection(choice:CurriculumChoice){
  const skill=curriculumSkill(choice)
  if(!skill||(choice.count!==5&&choice.count!==10))return null
  return {...skill,count:choice.count}
}
export type BankHandoffRequest={version:1|2;revision:string;branch:string;topic:string;title:string;tier:BankTier;count:number}
type ReviewedEntry={kind:'exact'|'related'|'unavailable';target:string|null;reason:string}
type ReviewedRow={topic:string;branch:string;tiers:Record<Tier,ReviewedEntry>}
const entries:ReadonlyMap<string,ReviewedRow>=new Map((reviewedBankCrosswalk.rows as readonly ReviewedRow[]).map(row=>[row.topic,row]))
const legacyTopics:ReadonlySet<string>=new Set(reviewedBankCrosswalk.legacy_topics)
export type BankHandoff={request:BankHandoffRequest|null;kind:ReviewedEntry['kind'];choice:CurriculumChoice;related:CurriculumChoice|null;reason:string;skill:string|null}
export function bankHandoff(request?:BankHandoffRequest):BankHandoff{
  const blank:CurriculumChoice={branch:'',topic:'',tier:request?.tier??'Easy',count:request?.count===5||request?.count===10?request.count:''}
  const unavailable=(reason:string):BankHandoff=>({request:request??null,kind:'unavailable',choice:blank,related:null,reason,skill:null})
  if(!request||reviewedBankCrosswalk.curriculum_revision!==curriculumRevision||reviewedBankCrosswalk.bank_revisions[request.version]!==request.revision||request.version===1&&!legacyTopics.has(request.topic))return unavailable('No reviewed mapping for this library revision. Choose a new generator skill or return to the stored library.')
  const row=entries.get(request.topic),entry=row?.branch===request.branch?row.tiers[request.tier]:null
  if(!entry||entry.kind==='unavailable'||!entry.target)return unavailable(entry?.reason??'No reviewed same-tier generator skill for this topic.')
  const target=curriculumTopicById(entry.target)
  if(!target||!target.tiers[request.tier])return unavailable('The reviewed generator skill is no longer available for this difficulty.')
  const proposed:CurriculumChoice={...blank,branch:target.branch,topic:target.id}
  return {request,kind:entry.kind,choice:entry.kind==='exact'?proposed:blank,related:entry.kind==='related'?proposed:null,reason:entry.reason,skill:target.tiers[request.tier].skill}
}
