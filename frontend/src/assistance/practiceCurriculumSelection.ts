import type {Tier} from './practiceClient.ts'
import {curriculumTopics,curriculumTopicById} from './practiceCurriculum.ts'
import {mathTopics,type BranchId} from './mathTopicLibrary.ts'

export type CurriculumChoice={branch:BranchId;topic:string;tier:Tier;count:5|10}
export const defaultCurriculumChoice:CurriculumChoice={branch:'algebra',topic:'linear-equations',tier:'Easy',count:5}
export function topicsForBranch(branch:BranchId){
  return [...curriculumTopics.filter(topic=>topic.branch===branch).map(topic=>({id:topic.id,title:topic.title,available:true})),
    ...mathTopics.filter(topic=>topic.branch===branch&&!topic.generator).map(topic=>({id:topic.id,title:topic.title,available:false}))]
}
export function firstTopic(branch:BranchId):string{return topicsForBranch(branch)[0]?.id??''}
export function curriculumSelection(choice:CurriculumChoice){
  const topic=curriculumTopicById(choice.topic)
  if(!topic||topic.branch!==choice.branch||!topic.tiers[choice.tier]||![5,10].includes(choice.count))return null
  return {topic,family:topic.family,skill:topic.tiers[choice.tier].skill}
}
