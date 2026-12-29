import {useEffect,useEffectEvent,useRef,useState} from 'react'
import {Icon} from '../components/ui/Icon.tsx'
import {getSessionGeneration,isSessionCurrent} from '../services/session.ts'
import {bankAccessInvalidated,questionBankCatalogue,questionBankCurrentRevision,indexedSourceSummary,retrieveBank,availableBank,matchLocalExcerpt,matchIndexedLocalExcerpt,bankTiers,type BankCatalogue,type BankSelection,type BankTier} from './questionBankClient.ts'
import {downloadStudentWorksheet,downloadTeacherKey} from './practicePublicationPdf.ts'
import {bankStudentProjection,bankTeacherProjection} from './questionBankPublication.ts'
import {PPTX_FILE_LIMIT,readLocalPptx} from './localPptx.ts'
import StudentWorksheetPreview from './StudentWorksheetPreview.tsx'
import type {BankHandoffRequest} from './practiceCurriculumSelection.ts'
import {engineeringReferences} from './engineeringReferences.ts'

const msg=(e:unknown)=>e instanceof Error?e.message:'The reviewed library is unavailable.'
const chooseTier=(t:BankCatalogue['topics'][number]|undefined):BankTier=>bankTiers.find(k=>(t?.counts[k]??0)>0)??'Easy'
export type BankRecall={revision:string;branch:string;topic:string;tier:BankTier;count:number;seen:ReadonlySet<string>;matching:{ids:string[];topics:string[]}|null}
export default function QuestionBankPanel({roomId,indexed=false,onFallback,getRecall,onRecall}:{roomId:string;indexed?:boolean;onFallback:(request?:BankHandoffRequest)=>void;getRecall?:()=>BankRecall|null;onRecall?:(value:BankRecall|null)=>void}){
  const generation=useRef(getSessionGeneration()),alive=useRef(true),run=useRef(0),operation=useRef(false)
  const resultRef=useRef<BankSelection|null>(null)
  const [catalogue,setCatalogue]=useState<BankCatalogue|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [branch,setBranch]=useState('calculus'),[topic,setTopic]=useState(''),[tier,setTier]=useState<BankTier>('Easy'),[n,setN]=useState(5)
  const [result,setResult]=useState<BankSelection|null>(null),[seen,setSeen]=useState<ReadonlySet<string>>(()=>new Set())
  const [eligibility,setEligibility]=useState<{key:string;count:number}|null>(null)
  const [showAnswers,setShowAnswers]=useState(false),[student,setStudent]=useState(false)
  const [slides,setSlides]=useState<File|null>(null),[slideStatus,setSlideStatus]=useState(''),slideInput=useRef<HTMLInputElement|null>(null)
  const [excerpt,setExcerpt]=useState(''),[matching,setMatching]=useState<{ids:string[];topics:string[]}|null>(null)
  const matchAbort=useRef<AbortController|null>(null),sourceAbort=useRef<AbortController|null>(null)
  const [matchStatus,setMatchStatus]=useState(''),[scanning,setScanning]=useState(false),[sourceStatus,setSourceStatus]=useState('')
  const current=()=>alive.current&&isSessionCurrent(generation.current)
  const remember=(patch:Partial<Omit<BankRecall,'revision'>>={})=>{
    if(catalogue)onRecall?.({revision:catalogue.revision,branch,topic,tier,count:n,seen,matching,...patch})
  }
  const clear=()=>{run.current++;resultRef.current=null;setResult(null);setShowAnswers(false);setStudent(false)}
  const invalidate=()=>{
    clear();onRecall?.(null);matchAbort.current?.abort();sourceAbort.current?.abort();setCatalogue(null);setMatching(null);setSeen(new Set());setSourceStatus('');setMatchStatus('');setScanning(false);setBusy(false)
    setError('Question bank access changed or the requested revision is unavailable. Reopen the library.')
  }
  useEffect(()=>{
    alive.current=true;const ctrl=new AbortController()
    void questionBankCatalogue(roomId,ctrl.signal,indexed).then(value=>{
      if(!alive.current||ctrl.signal.aborted||!isSessionCurrent(generation.current))return
      const prior=getRecall?.(),restored=prior?.revision===value.revision&&value.topics.some(t=>t.id===prior.topic&&t.branch===prior.branch)?prior:null
      const first=value.topics.find(t=>t.branch==='calculus')??value.topics[0]
      const next:BankRecall=restored??{revision:value.revision,branch:first?.branch??'calculus',topic:first?.id??'',tier:chooseTier(first),count:5,seen:new Set(),matching:null}
      setCatalogue(value);setBranch(next.branch);setTopic(next.topic);setTier(next.tier);setN(next.count);setSeen(next.seen);setMatching(next.matching)
      onRecall?.(next)
    }).catch(e=>{if(alive.current&&!ctrl.signal.aborted&&isSessionCurrent(generation.current))setError(msg(e))})
    const retire=()=>{alive.current=false;run.current++;resultRef.current=null}
    return()=>{ctrl.abort();matchAbort.current?.abort();sourceAbort.current?.abort();retire()}
  },[roomId,indexed,getRecall,onRecall])
  const selected=catalogue?.topics.find(t=>t.id===topic)
  const excluded=new Set([...seen,...(matching?.ids??[])])
  const stored=selected?.counts[tier]??0
  const key=JSON.stringify([catalogue?.revision,topic,tier,[...excluded].sort()])
  const eligible=excluded.size===0||stored===0?stored:eligibility?.key===key?eligibility.count:null
  const checkEligibility=useEffectEvent((captured:string,signal:AbortSignal)=>{
    if(!catalogue||!selected||!stored||!excluded.size||excluded.size>256||!current()||captured!==key)return
    void availableBank(roomId,catalogue,topic,tier,n,[...excluded],signal).then(count=>{
      if(current()&&!signal.aborted)setEligibility({key:captured,count})
    }).catch(e=>{if(current()&&!signal.aborted){if(bankAccessInvalidated(e))invalidate();else setError(msg(e))}})
  })
  useEffect(()=>{
    const ctrl=new AbortController();checkEligibility(key,ctrl.signal)
    return()=>ctrl.abort()
    // The key binds the exact immutable revision, topic, tier and exclusion set.
  },[roomId,key])
  const fetchSet=async()=>{
    if(!catalogue||!selected||operation.current||!current()||excluded.size>256)return
    operation.current=true;clear();const marker=run.current;setBusy(true);setError('')
    try{
      const v=await retrieveBank(roomId,catalogue,topic,tier,n,[...excluded])
      if(!current()||marker!==run.current)return
      resultRef.current=v;setResult(v);const nextSeen=new Set([...seen,...v.questions.map(q=>q.id)]);setSeen(nextSeen);remember({seen:nextSeen})
    }catch(e){if(current()&&marker===run.current){if(bankAccessInvalidated(e))invalidate();else setError(msg(e))}}
    finally{operation.current=false;if(current()&&marker===run.current)setBusy(false)}
  }
  const file=async(teacher:boolean)=>{
    const value=resultRef.current
    if(!value?.questions.length||operation.current||!current())return
    operation.current=true;setBusy(true);setError('')
    const marker=run.current,isCurrent=()=>current()&&run.current===marker&&resultRef.current===value
    try{
      const freshRevision=await questionBankCurrentRevision(roomId,indexed)
      if(!isCurrent())return
      if(freshRevision!==value.revision){invalidate();return}
      if(teacher)await downloadTeacherKey(bankTeacherProjection(value),isCurrent)
      else await downloadStudentWorksheet(bankStudentProjection(value),isCurrent)
    }catch(e){if(isCurrent()){if(bankAccessInvalidated(e))invalidate();else setError(msg(e))}}
    finally{operation.current=false;if(isCurrent())setBusy(false)}
  }
  const readSlides=async()=>{
    if(!slides||operation.current||!current())return
    operation.current=true;clear();const marker=run.current;setBusy(true);setError('');setSlideStatus('')
    try{
      const v=await readLocalPptx(slides)
      if(!current()||marker!==run.current)return
      setExcerpt(v.excerpt);setMatching(null);remember({matching:null});setSlides(null);setMatchStatus('')
      if(slideInput.current)slideInput.current.value=''
      setSlideStatus(`Read ${v.slides} slide part${v.slides===1?'':'s'} locally. Review the extracted text below before excluding matches.`+(v.truncated?' The excerpt limit was reached; review or paste the remaining examples separately.':''))
    }catch(e){if(current()&&marker===run.current)setSlideStatus('Unable to read this file locally. '+msg(e))}
    finally{operation.current=false;if(current()&&marker===run.current)setBusy(false)}
  }
  const loadSources=async()=>{
    const value=catalogue
    if(!indexed||!value||value.source_summary||sourceAbort.current||!current())return
    const ctrl=new AbortController();sourceAbort.current=ctrl;setSourceStatus('Loading reviewed source books…')
    try{
      const sources=await indexedSourceSummary(roomId,value,ctrl.signal)
      if(!current()||ctrl.signal.aborted)return
      setCatalogue(old=>old?.revision===value.revision?{...old,source_summary:sources}:old)
      setSourceStatus('')
    }catch(e){if(current()&&!ctrl.signal.aborted){if(bankAccessInvalidated(e))invalidate();else setSourceStatus(msg(e))}}
    finally{if(sourceAbort.current===ctrl)sourceAbort.current=null}
  }
  const reviewExcerpt=async()=>{
    if(!catalogue||!excerpt.trim()||operation.current||!current())return
    clear();setMatching(null);remember({matching:null});setMatchStatus('')
    if(!indexed){const match=matchLocalExcerpt(catalogue,excerpt);setMatching(match);remember({matching:match});return}
    const ctrl=new AbortController(),marker=run.current;matchAbort.current=ctrl;operation.current=true;setBusy(true);setScanning(true)
    try{
      const result=await matchIndexedLocalExcerpt(roomId,catalogue,excerpt,ctrl.signal,(seen,total)=>{
        if(current()&&!ctrl.signal.aborted&&marker===run.current)setMatchStatus(`Reviewing ${seen} of ${total} stored exercises locally…`)
      })
      if(!current()||ctrl.signal.aborted||marker!==run.current)return
      setMatching(result);remember({matching:result});setMatchStatus('')
    }catch(e){if(current()&&marker===run.current){if(!ctrl.signal.aborted&&bankAccessInvalidated(e))invalidate();else setMatchStatus(ctrl.signal.aborted?'Matching cancelled. No partial exclusions applied.':msg(e))}}
    finally{if(matchAbort.current===ctrl){matchAbort.current=null;operation.current=false;if(current()&&marker===run.current){setBusy(false);setScanning(false)}}}
  }
  const clearExcerpt=()=>{setExcerpt('');setMatching(null);remember({matching:null});setSlides(null);setSlideStatus('');setMatchStatus('');if(slideInput.current)slideInput.current.value='';clear()}
  const changeBranch=(value:string)=>{clear();setBranch(value);const first=catalogue?.topics.find(t=>t.branch===value);setTopic(first?.id??'');setTier(chooseTier(first));remember({branch:value,topic:first?.id??'',tier:chooseTier(first)})}
  const changeTopic=(value:string)=>{clear();setTopic(value);const nextTier=chooseTier(catalogue?.topics.find(t=>t.id===value));setTier(nextTier);remember({topic:value,tier:nextTier})}
  const toGenerator=async()=>{
    if(!catalogue||!selected){onFallback();return}
    if(operation.current||!current())return
    operation.current=true;const marker=run.current;setBusy(true);setError('')
    try{
      const revision=await questionBankCurrentRevision(roomId,indexed)
      if(!current()||marker!==run.current)return
      if(revision!==catalogue.revision){invalidate();return}
      onFallback({version:catalogue.schema_version,revision:catalogue.revision,branch:selected.branch,topic:selected.id,title:selected.title,tier,count:n})
    }catch(e){if(current()&&marker===run.current){if(bankAccessInvalidated(e))invalidate();else setError(msg(e))}}
    finally{operation.current=false;if(current()&&marker===run.current)setBusy(false)}
  }
  if(student&&result?.questions.length)return <StudentWorksheetPreview projection={bankStudentProjection(result)} busy={busy} error={error} notice={result.questions.length<result.requested?`Partial stored worksheet: ${result.questions.length} of ${result.requested} requested questions. No replacement tier or generated variants were added.`:undefined} onBack={()=>{setStudent(false);setShowAnswers(false)}} onExport={()=>void file(false)}/>
  const available=stored
  return <section className="practice-curriculum bank-panel" aria-label="Source question bank">
    <div className="practice-curriculum-head"><div><h3>Question library</h3><p className="muted-copy">Retrieve real, rights-reviewed textbook exercises with stored, independently checked answers. No AI generation or model needed.</p></div><span className="practice-curriculum-badge">{catalogue?catalogue.count+' stored':'Local bank'}</span></div>
    {error?<p role="alert" className="assist-note">{error}</p>:null}
    {!catalogue?<><p role="status">{error?'Unable to load the reviewed catalogue.':'Loading the local question library…'}</p><button type="button" className="btn btn-secondary" onClick={()=>onFallback()}>Use existing original-question generator</button></>:<>
    <div className="practice-curriculum-grid" aria-label="Filter stored exercises">
      <label>Math branch<select aria-label="Question bank maths branch" value={branch} disabled={busy} onChange={e=>changeBranch(e.target.value)}>{catalogue.branches.map(b=><option key={b.id} value={b.id}>{b.title} ({b.count})</option>)}</select></label>
      <label>Topic<select aria-label="Question bank topic" value={topic} disabled={busy||!topic} onChange={e=>changeTopic(e.target.value)}>{!topic?<option value="">No imported topics yet</option>:catalogue.topics.filter(t=>t.branch===branch).map(t=><option key={t.id} value={t.id}>{t.title} ({bankTiers.reduce((s,k)=>s+t.counts[k],0)})</option>)}</select></label>
      <label>Difficulty<select aria-label="Question bank difficulty" value={tier} disabled={busy||!topic} onChange={e=>{clear();setTier(e.target.value as BankTier);remember({tier:e.target.value as BankTier})}}>{bankTiers.map(k=><option key={k}>{k}</option>)}</select></label>
      <label>Number of questions<select aria-label="Question bank count" value={n} disabled={busy} onChange={e=>{clear();setN(Number(e.target.value));remember({count:Number(e.target.value)})}}>{[1,3,5,10].map(k=><option key={k}>{k}</option>)}</select></label>
    </div>
    <div className={'practice-curriculum-skill'+(available?'':' pending')} role="status"><strong>{available} stored exercise{available===1?'':'s'} at this difficulty</strong><small>{selected?.description??'No direct exercises have been imported for this branch yet.'} Levels are reviewed skill tiers, not student-calibrated.</small><small>{eligible===null?'Checking eligible remaining exercises…':`${eligible} eligible remaining after exclusions${eligible<n?` · Shortage: ${n-eligible} of ${n} requested`:''}`}</small></div>
    {catalogue.source_summary||indexed?<details className="practice-library bank-sources" onToggle={e=>{if(e.currentTarget.open)void loadSources()}}><summary>Browse source library</summary>
      <p className="muted-copy">Only rights-reviewed imported exercises count toward retrieval. Source counts describe this selected maths branch, not every question in each book.</p>
      {sourceStatus?<p role="status">{sourceStatus}</p>:null}<section className="bank-source-list" aria-label="Imported source books">{(catalogue.source_summary??[]).filter(r=>r.branches[branch]>0).map(r=><article key={r.id} className="practice-reference-record"><div className="bank-source-title"><strong>{r.source.title}</strong><span>{r.branches[branch]} stored</span></div><small>{r.source.author} · {r.source.edition}</small><p>{r.source.rights}</p><a href={r.source.url} target="_blank" rel="noopener noreferrer">Read original source</a></article>)}</section>
      {branch==='engineering'?<details className="bank-reference-only"><summary>Reference books (metadata only)</summary><p className="muted-copy">Metadata only; these titles have not supplied stored exercises. Commercial books require explicit reuse permission. New open sources still need exercise-level verification.</p><section className="bank-source-list" aria-label="Engineering reference books">{engineeringReferences.map(r=><article key={r.title+r.author+r.edition} className="practice-reference-record"><strong>{r.title}</strong><small>{r.author} · {r.edition}</small><p>{r.status}</p><a href={r.url} target="_blank" rel="noopener noreferrer">Book reference</a></article>)}</section></details>:null}
    </details>:null}
    <details className="practice-library bank-match"><summary>Exclude examples you already taught (optional)</summary>
      <p className="muted-copy">Choose a PowerPoint file or paste complete formulas, one per line. Everything stays in this tab; only selected stored-question IDs are sent. Review the text before excluding any matches. The reader does not recognize images, math graphics or equivalent formulas.</p>
      <div className="bank-slide-picker"><label>Optional PowerPoint (.pptx)
        <input ref={slideInput} aria-label="Choose PowerPoint locally" type="file" accept=".pptx" disabled={busy} onChange={e=>{
          const chosen=e.currentTarget.files?.[0]??null
          setSlides(null);setSlideStatus('')
          if(chosen){if(!/\.pptx$/i.test(chosen.name)||chosen.size<=0||chosen.size>PPTX_FILE_LIMIT){setSlideStatus('Choose a .pptx file up to 12 MiB.');e.currentTarget.value=''}else setSlides(chosen)}
        }}/>
      </label><button type="button" className="btn btn-secondary" disabled={busy||!slides} onClick={()=>void readSlides()}>Read slide text on this device</button>
      <small className="muted-copy">12 MiB maximum. Selectable text only; hidden slide parts may be included. This replaces the local excerpt, never uploads the file or follows links.</small></div>
      {slideStatus?<p role="status">{slideStatus}</p>:null}
      <label>Local slide text<textarea value={excerpt} maxLength={16000} rows={3} disabled={busy} onChange={e=>{setExcerpt(e.target.value);setMatching(null);remember({matching:null});setMatchStatus('');clear()}} placeholder="e.g. x^2 - 12*x + 27 = 0"/></label>
      <div className="practice-actions"><button type="button" className="btn btn-secondary" disabled={busy||!excerpt.trim()} onClick={()=>void reviewExcerpt()}>Review and exclude literal matches</button>{scanning?<button type="button" className="btn btn-secondary" onClick={()=>matchAbort.current?.abort()}>Cancel matching</button>:null}<button type="button" className="btn btn-secondary" disabled={busy||(!excerpt&&!slides&&!slideStatus&&!matching)} onClick={clearExcerpt}>Clear excerpt</button></div>
      {matchStatus?<p role="status">{matchStatus}</p>:null}{matching?<><p role="status">{matching.ids.length} exact exercise match{matching.ids.length===1?'':'es'} excluded locally.</p>
      {matching.topics.length?<div className="bank-topic-suggestions"><small>Possible matching topics (teacher review required)</small>
      {matching.topics.map(id=>{const t=catalogue.topics.find(row=>row.id===id);return t?<button type="button" className="btn btn-secondary" key={id} disabled={busy} onClick={()=>{clear();setBranch(t.branch);setTopic(t.id);setTier(chooseTier(t));remember({branch:t.branch,topic:t.id,tier:chooseTier(t)})}}>Use {t.title}</button>:null})}</div>:null}</>:null}
    </details>
    <button type="button" className="btn btn-primary practice-curriculum-generate" disabled={busy||!selected||!available||eligible===0||excluded.size>256} onClick={()=>void fetchSet()}><Icon name="practiceStudy"/><span>{busy?'Retrieving private questions…':'Retrieve stored questions'}</span></button>
    <div className="practice-actions"><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void toGenerator()}>Generate original variants instead</button>{seen.size?<button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>{setSeen(new Set());remember({seen:new Set()});clear()}}>Allow previously retrieved exercises</button>:null}</div>
    <p className="muted-copy">Stored and generated worksheets are separate. No other tier is substituted and the generator is never used automatically. Repeated retrieval skips exercises already retrieved in this private practice session.</p>
    {excluded.size>256?<p role="alert">This session reached the exclusion cap. Clear prior retrieval history before selecting more.</p>:null}
    {result?<section aria-label="Private retrieved exercises" className="bank-results"><div className="practice-summary"><strong role="status">{result.questions.length} of {result.requested} stored exercises retrieved</strong><span>{result.available} eligible before retrieval</span></div>
      {result.questions.length<result.requested?<p className="assist-note">Fewer distinct stored exercises are available at this selection. Try another difficulty or choose the existing original-question generator explicitly.</p>:null}
      {result.questions.length?<><div className="practice-actions"><button type="button" className="btn btn-secondary" onClick={()=>setShowAnswers(v=>!v)}>{showAnswers?'Hide private answer key':'Show private answer key'}</button><button type="button" className="btn btn-primary" onClick={()=>{setShowAnswers(false);setStudent(true)}}>Preview student worksheet</button><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void file(true)}>Export private teacher review PDF</button></div>
        {result.questions.map((q,i)=><article className="bank-exercise" key={q.id}><div className="bank-exercise-top"><strong>Question {i+1}</strong><span>{tier}</span></div>{q.question.map((line,num)=><p className={num===1?'bank-formula':undefined} key={num}>{line}</p>)}<details><summary>Textbook source and rights</summary><p>{q.source.title} · {q.source.author} · {q.source.edition}</p><p>{q.locator} · {q.source.rights}</p><a href={q.source.url} target="_blank" rel="noopener noreferrer">Read original edition</a></details>{showAnswers?<div className="bank-answer" aria-label="Private checked answer">{q.answer.map((a,i)=><p key={i}>{a}</p>)}<small>{q.verification}</small>{q.review_note?<p>{q.review_note}</p>:null}</div>:null}</article>)}</>:null}
    </section>:null}
    </>}
  </section>
}
