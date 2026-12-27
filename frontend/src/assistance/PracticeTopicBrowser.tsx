import { useState } from 'react'
import { Icon } from '../components/ui/Icon.tsx'
import { findTopics,generationPlan,mathBranches,referencesFor,rightsExplanation,type BranchId,type GenerationPlan } from './mathTopicLibrary.ts'

export default function PracticeTopicBrowser({onChoose,disabled}:{onChoose:(plan:GenerationPlan)=>void;disabled:boolean}){
  const [query,setQuery]=useState(''),[branch,setBranch]=useState<BranchId|'all'>('all'),[visibleCount,setVisibleCount]=useState(7)
  const topics=findTopics(query,branch),books=referencesFor(topics),available=topics.filter(topic=>topic.generator).length
  return <details className="practice-library">
    <summary><Icon name="practiceStudy"/><span>Browse maths topics and reference books</span></summary>
    <div className="practice-library-body">
      <p className="muted-copy">Find a skill and its difficulty. Choose a ready topic to configure the existing original-question generator. The bibliography below links to standard reference texts; no book content has been imported or used to write questions.</p>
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
