import type {Tier} from './practiceClient.ts'
import {tiers} from './practiceClient.ts'
import {mathBranches,mathTopics,type BranchId} from './mathTopicLibrary.ts'
import {Icon} from '../components/ui/Icon.tsx'
import {topicsForBranch,firstTopic,curriculumSelection,curriculumSkill,type CurriculumChoice} from './practiceCurriculumSelection.ts'

export default function PracticeCurriculumPicker({choice,onChange,busy,onGenerate}:{choice:CurriculumChoice;onChange:(v:CurriculumChoice)=>void;busy:boolean;onGenerate:()=>void}){
  const selection=curriculumSelection(choice),skill=curriculumSkill(choice),topics=topicsForBranch(choice.branch),reference=mathTopics.find(topic=>topic.id===choice.topic&&!topic.generator&&topic.branch===choice.branch)
  return <section className="practice-curriculum" aria-label="Generate by maths topic">
    <div className="practice-curriculum-head"><div><h3>Choose your practice</h3><p className="muted-copy">Choose a skill for original generated questions. Every answer is independently checked locally.</p></div><span className="practice-curriculum-badge">Local generator</span></div>
    <div className="practice-curriculum-grid">
      <label>1. Maths branch<select value={choice.branch} disabled={busy} onChange={e=>{const branch=e.target.value as BranchId;if(Object.hasOwn(mathBranches,branch))onChange({...choice,branch,topic:choice.topic?firstTopic(branch):''})}}>{choice.branch===''?<option value="">Choose a maths branch</option>:null}{Object.entries(mathBranches).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
      <label>2. Topic<select value={choice.topic} disabled={busy} onChange={e=>{if(topics.some(t=>t.id===e.target.value))onChange({...choice,topic:e.target.value})}}>{choice.topic===''?<option value="">Choose a generator topic</option>:null}{topics.map(t=><option key={t.id} value={t.id}>{t.title}{t.available?'':' · not ready'}</option>)}</select></label>
      <label>3. Difficulty<select value={choice.tier} disabled={busy||!skill} onChange={e=>{const tier=e.target.value as Tier;if(tiers.includes(tier))onChange({...choice,tier})}}>{tiers.map(tier=><option key={tier} value={tier}>{tier}</option>)}</select></label>
      <label>4. Number of questions<select value={choice.count} disabled={busy||!skill} onChange={e=>onChange({...choice,count:e.target.value==='10'?10:e.target.value==='5'?5:''})}>{choice.count===''?<option value="">Choose 5 or 10</option>:null}<option value={5}>5 questions</option><option value={10}>10 questions</option></select></label>
    </div>
    {skill?<div className="practice-curriculum-skill" role="status"><strong>{skill.skill}</strong><small>Original questions, verified independently. Difficulty is designed, not human-calibrated.{choice.count===''?' Select a fresh count of 5 or 10.':''}</small></div>:<div className="practice-curriculum-skill pending" role="status"><strong>Not yet available for generation</strong><small>{reference?.description??'Choose a supported topic to generate checked questions.'} No unchecked questions will be created.</small></div>}
    <button type="button" className="btn btn-primary practice-curriculum-generate" disabled={busy||!selection} onClick={onGenerate}><Icon name="practiceStudy"/><span>{busy?'Preparing private questions…':'Generate private questions'}</span></button>
    <p className="muted-copy practice-curriculum-privacy">Original local questions. Verification takes a few moments. No board, image or external AI request.</p>
  </section>
}
