import { useState } from 'react'
import { Icon } from '../components/ui/Icon.tsx'
import { practiceSections,type PracticeSection } from './practiceSections.ts'
import type { Tier } from './practiceClient.ts'
import { findTopics,generationPlan,mathBranches,referencesFor,rightsExplanation,type BranchId,type GenerationPlan } from './mathTopicLibrary.ts'

export default function PracticeTopicBrowser({onChoose,onChooseSection,disabled}:{onChoose:(plan:GenerationPlan)=>void;onChooseSection:(section:PracticeSection,tier:Tier)=>void;disabled:boolean}){
  const [query,setQuery]=useState(''),[branch,setBranch]=useState<BranchId|'all'>('all'),[visibleCount,setVisibleCount]=useState(7)
  const topics=findTopics(query,branch),books=referencesFor(topics),available=topics.filter(topic=>topic.generator).length
  const words=query.trim().toLowerCase().split(/\s+/u).filter(Boolean)
  const sections=practiceSections.filter(section=>{const searchable=[section.concept,section.title,section.author,section.rule,section.excerpt,section.section,section.family,section.recipe].join(' ').toLowerCase();return (branch==='all'||branch===(section.family==='system'?'linear-algebra':(section.family==='counting'||section.family==='number-theory')?'proofs':(section.family==='probability'||section.family==='descriptive-statistics')?'statistics':section.family==='derivative'||section.family==='critical'||section.family==='integral'?'calculus':'algebra'))&&words.every(word=>searchable.includes(word)||(word.length>3&&word.endsWith('s')&&searchable.includes(word.slice(0,-1))))})
  return <details className="practice-library">
    <summary><Icon name="practiceStudy"/><span>Browse maths topics and reference books</span></summary>
    <div className="practice-library-body">
      <p className="muted-copy">Find a skill and its difficulty. Choose a ready topic to configure the existing original-question generator. Choose a reviewed source section to use its mathematical rule in original question generation. Other reference books are bibliography only.</p>
      <div className="practice-library-filters">
        <label>Search maths topics<input type="search" value={query} maxLength={100} onChange={e=>{setQuery(e.target.value);setVisibleCount(7)}} placeholder="e.g. chain rule or linear systems" autoComplete="off"/></label>
        <label>Maths branch<select value={branch} onChange={e=>{const v=e.target.value;if(v==='all'||Object.hasOwn(mathBranches,v)){setBranch(v as BranchId|'all');setVisibleCount(7)}}}><option value="all">All branches</option>{Object.entries(mathBranches).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
      </div>
      <p role="status" className="muted-copy">{topics.length} topics · {available} with verified generation available</p>
      <div className="practice-topic-results" aria-label="Maths topics">
        {topics.slice(0,visibleCount).map(topic=><article key={topic.id} className="practice-topic-record">
          <div><strong>{topic.title}</strong><p>{topic.description}</p><small>{mathBranches[topic.branch]} · {topic.generator?topic.generator.tier:'Reference only — generation not implemented'}</small></div>
          {topic.generator?<button type="button" className="btn btn-secondary btn-xs" aria-label={'Choose '+topic.title} disabled={disabled} onClick={()=>{const plan=generationPlan(topic.id);if(plan)onChoose(plan)}}>Use topic</button>:<span className="practice-topic-pending">Not available</span>}
        </article>)}
        {!topics.length?<p className="muted-copy">No matching catalogue topic. Try a broader search. Unlisted topics are not sent to the generator.</p>:null}
      </div>
      {topics.length>visibleCount?<button type="button" className="btn btn-secondary" onClick={()=>setVisibleCount(n=>n+7)}>Show more topics</button>:null}
      {sections.length?<section className="practice-catalogue practice-section-corpus" aria-label="Reviewed source sections"><h3>Generate from reviewed textbook sections</h3>
        <p className="muted-copy">A small offline corpus of exact historical rules. Select a compatible difficulty. Questions are new mathematical examples, not copied book exercises. No model or book download.</p>
        {sections.map(section=><article key={section.id} className="practice-reference-record">
          <strong>{section.concept}</strong><small>{section.title} · {section.author} · {section.edition}</small>
          <p>{section.section}</p><blockquote className="practice-section-excerpt">“{section.excerpt}”<code>{section.rule}</code></blockquote>
          <div className="practice-reference-links"><a href={section.source_url} target="_blank" rel="noopener noreferrer">Exact edition section</a><a href={section.rights_url} target="_blank" rel="noopener noreferrer">Rights evidence</a></div><small>{section.rights}</small>
          <div className="practice-actions">{section.tiers.map(tier=><button key={tier} type="button" className="btn btn-secondary btn-xs" aria-label={'Use '+section.concept+' — '+tier} disabled={disabled} onClick={()=>onChooseSection(section,tier)}>Use {tier}</button>)}</div>
        </article>)}
      </section>:null}
      {books.length?<section className="practice-catalogue" aria-label="Reference bibliography"><h3>Reference bibliography · metadata only</h3>
        {books.map(book=><article key={book.id} className="practice-reference-record">
          <strong>{book.title}</strong><small>{book.author} · {book.edition}</small><p><strong>License:</strong> {book.license}</p>
          <p className="muted-copy">{rightsExplanation[book.rights]}</p>
          <div className="practice-reference-links"><a href={book.officialUrl} target="_blank" rel="noopener noreferrer">Official reference</a><a href={book.licenseUrl} target="_blank" rel="noopener noreferrer">License source</a><small>Reviewed {book.verified}</small></div>
        </article>)}
      </section>:null}
      <p className="muted-copy">Generation uses bounded original mathematical templates and independently checked answer keys, not reproduced textbook exercises. Broader topics remain unavailable until their dedicated verification passes.</p>
    </div>
  </details>
}
