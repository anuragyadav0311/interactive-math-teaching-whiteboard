import {useEffect,useEffectEvent,useRef,useState} from 'react'
import {Icon} from '../components/ui/Icon.tsx'
import {getSessionGeneration,isSessionCurrent} from '../services/session.ts'
import {BankContractError,bankAccessInvalidated,questionBankCatalogue,questionBankCurrentRevision,indexedSourceSummary,retrieveBank,availableBank,bankTiers,type BankCatalogue,type BankSelection,type BankTier} from './questionBankClient.ts'
import {downloadStudentWorksheet,downloadTeacherKey} from './practicePublicationPdf.ts'
import {bankStudentProjection,bankTeacherProjection} from './questionBankPublication.ts'
import {PPTX_FILE_LIMIT,readLocalPptx,type HeldSlideText} from './localPptx.ts'
import StudentWorksheetPreview from './StudentWorksheetPreview.tsx'
import type {BankHandoffRequest} from './practiceCurriculumSelection.ts'
import {engineeringReferences} from './engineeringReferences.ts'
import {reviewBankExamples,type BankExampleReview} from './bankExampleClient.ts'
import {MAX_POOL_EXCLUSIONS,poolIds,poolFreshCount,poolExclusions,recordPool,replacePool,reviewedPools,sameBankIdentity,type PoolHistory,type BankIdentity} from './bankExclusions.ts'

const msg=(e:unknown)=>e instanceof Error?e.message:'The reviewed library is unavailable.'
const chooseTier=(t:BankCatalogue['topics'][number]|undefined):BankTier=>bankTiers.find(k=>(t?.counts[k]??0)>0)??'Easy'
export type BankRecall={identity:BankIdentity;branch:string;topic:string;tier:BankTier;count:number;seen:PoolHistory;matched:PoolHistory}
export default function QuestionBankPanel({roomId,indexed=false,onFallback,getRecall,onRecall}:{roomId:string;indexed?:boolean;onFallback:(request?:BankHandoffRequest)=>void;getRecall?:()=>BankRecall|null;onRecall?:(value:BankRecall|null)=>void}){
  const [generation]=useState(getSessionGeneration),alive=useRef(true),run=useRef(0),operation=useRef(false)
  const resultRef=useRef<BankSelection|null>(null)
  const [catalogue,setCatalogue]=useState<BankCatalogue|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [branch,setBranch]=useState('calculus'),[topic,setTopic]=useState(''),[tier,setTier]=useState<BankTier>('Easy'),[n,setN]=useState(5)
  const [result,setResult]=useState<BankSelection|null>(null),[seen,setSeen]=useState<PoolHistory>(()=>new Map()),[matched,setMatched]=useState<PoolHistory>(()=>new Map())
  const [eligibility,setEligibility]=useState<{key:string;count:number|null;failed?:boolean}|null>(null),[retry,setRetry]=useState(0),[retrieving,setRetrieving]=useState(false)
  const [showAnswers,setShowAnswers]=useState(false),[student,setStudent]=useState(false)
  const [slides,setSlides]=useState<File|null>(null),[slideStatus,setSlideStatus]=useState(''),slideInput=useRef<HTMLInputElement|null>(null)
  const [excerpt,setExcerpt]=useState(''),[review,setReview]=useState<BankExampleReview|null>(null),[chosen,setChosen]=useState<ReadonlySet<string>>(()=>new Set())
  const matchAbort=useRef<AbortController|null>(null),sourceAbort=useRef<AbortController|null>(null),retrievalAbort=useRef<AbortController|null>(null)
  const [heldSlides,setHeldSlides]=useState<HeldSlideText[]>([]),[manualSlide,setManualSlide]=useState<number|null>(null),[manualText,setManualText]=useState(''),[manualConfirmed,setManualConfirmed]=useState(false)
  const [matchStatus,setMatchStatus]=useState(''),[scanning,setScanning]=useState(false),[sourceStatus,setSourceStatus]=useState('')
  const current=()=>alive.current&&isSessionCurrent(generation)
  const remember=(patch:Partial<Omit<BankRecall,'identity'>>={})=>{
    if(catalogue)onRecall?.({identity:{roomId,generation:generation,version:catalogue.schema_version,revision:catalogue.revision},branch,topic,tier,count:n,seen,matched,...patch})
  }
  const resetMatches=()=>{setEligibility(null);setRetry(x=>x+1);setReview(null);setChosen(new Set());setMatched(new Map());remember({matched:new Map()});setMatchStatus('')}
  const clear=()=>{run.current++;if(retrievalAbort.current){retrievalAbort.current.abort();retrievalAbort.current=null;operation.current=false;setRetrieving(false);setBusy(false)}resultRef.current=null;setResult(null);setShowAnswers(false);setStudent(false)}
  const clearHeld=()=>{setHeldSlides([]);setManualSlide(null);setManualText('');setManualConfirmed(false)}
  const invalidate=(cause?:unknown)=>{
    clear();onRecall?.(null);matchAbort.current?.abort();sourceAbort.current?.abort();setCatalogue(null);setReview(null);setChosen(new Set());setSeen(new Map());setMatched(new Map());setSourceStatus('');setMatchStatus('');setScanning(false);setBusy(false);setEligibility(null);setRetry(x=>x+1);setExcerpt('');clearHeld()
    setError(cause instanceof BankContractError?'Invalid or unavailable reviewed question bank. Reopen the library.':'Question bank access changed or the requested revision is unavailable. Reopen the library.')
  }
  useEffect(()=>{
    alive.current=true;const ctrl=new AbortController()
    void questionBankCatalogue(roomId,ctrl.signal,indexed).then(value=>{
      if(!alive.current||ctrl.signal.aborted||!isSessionCurrent(generation))return
      const identity={roomId,generation:generation,version:value.schema_version,revision:value.revision},prior=getRecall?.(),restored=prior&&sameBankIdentity(prior.identity,identity)&&value.topics.some(t=>t.id===prior.topic&&t.branch===prior.branch)?prior:null
      const first=value.topics.find(t=>t.branch==='calculus')??value.topics[0]
      const next:BankRecall=restored??{identity,branch:first?.branch??'calculus',topic:first?.id??'',tier:chooseTier(first),count:5,seen:new Map(),matched:new Map()}
      setCatalogue(value);setBranch(next.branch);setTopic(next.topic);setTier(next.tier);setN(next.count);setSeen(next.seen);setMatched(next.matched)
      onRecall?.(next)
    }).catch(e=>{if(alive.current&&!ctrl.signal.aborted&&isSessionCurrent(generation))setError(msg(e))})
    const retire=()=>{alive.current=false;run.current++;resultRef.current=null}
    return()=>{ctrl.abort();matchAbort.current?.abort();sourceAbort.current?.abort();retrievalAbort.current?.abort();retrievalAbort.current=null;retire()}
  },[roomId,indexed,getRecall,onRecall,generation])
  const selected=catalogue?.topics.find(t=>t.id===topic)
  const seenHere=poolIds(seen,topic,tier),matchedHere=poolIds(matched,topic,tier),excluded=poolExclusions(seen,matched,topic,tier)
  const stored=selected?.counts[tier]??0
  const key=JSON.stringify([roomId,generation,catalogue?.schema_version,catalogue?.revision,'books',topic,tier,[...excluded].sort()])
  const expected=poolFreshCount(stored,excluded),availabilityFailed=eligibility?.key===key&&eligibility.failed===true
  const eligible=expected===null?null:excluded.size===0?stored:eligibility?.key===key?eligibility.count:null
  const filtersBusy=busy&&!retrieving
  const checkEligibility=useEffectEvent((captured:string,signal:AbortSignal)=>{
    if(!catalogue||!selected||!excluded.size||expected===null||!current()||captured!==key)return
    void availableBank(roomId,catalogue,topic,tier,n,[...excluded],signal).then(count=>{
      if(current()&&!signal.aborted){if(count!==expected){invalidate();return}setEligibility({key:captured,count})}
    }).catch(e=>{if(current()&&!signal.aborted){if(bankAccessInvalidated(e))invalidate(e);else setEligibility({key:captured,count:null,failed:true})}})
  })
  useEffect(()=>{
    const ctrl=new AbortController();checkEligibility(key,ctrl.signal)
    return()=>ctrl.abort()
    // The key binds the exact immutable revision, topic, tier and exclusion set.
  },[roomId,key,retry])
  const fetchSet=async()=>{
    if(!catalogue||!selected||operation.current||!current()||eligible===null||eligible===0||expected===null)return
    clear();const marker=run.current,ctrl=new AbortController();retrievalAbort.current=ctrl;operation.current=true;setRetrieving(true);setBusy(true);setError('')
    try{
      const v=await retrieveBank(roomId,catalogue,topic,tier,n,[...excluded],ctrl.signal)
      if(!current()||marker!==run.current||ctrl.signal.aborted||retrievalAbort.current!==ctrl)return
      if(v.available!==eligible)throw new BankContractError('Question bank availability changed.')
      resultRef.current=v;setResult(v);const nextSeen=recordPool(seen,topic,tier,v.questions.map(q=>q.id));setEligibility(null);setRetry(x=>x+1);setSeen(nextSeen);remember({seen:nextSeen})
    }catch(e){if(current()&&marker===run.current&&!ctrl.signal.aborted){if(bankAccessInvalidated(e))invalidate(e);else setError(msg(e))}}
    finally{if(retrievalAbort.current===ctrl){retrievalAbort.current=null;operation.current=false;if(current()&&marker===run.current){setRetrieving(false);setBusy(false)}}}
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
    }catch(e){if(isCurrent()){if(bankAccessInvalidated(e))invalidate(e);else setError(msg(e))}}
    finally{operation.current=false;if(isCurrent())setBusy(false)}
  }
  const readSlides=async()=>{
    if(!slides||operation.current||!current())return
    operation.current=true;clear();const marker=run.current;setBusy(true);setError('');setSlideStatus('')
    try{
      const v=await readLocalPptx(slides)
      if(!current()||marker!==run.current)return
      setExcerpt(v.excerpt);resetMatches();clearHeld();setHeldSlides(v.heldSlides);setSlides(null)
      if(slideInput.current)slideInput.current.value=''
      setSlideStatus(`Read ${v.slides} slide part${v.slides===1?'':'s'} locally. ${v.paragraphs} text paragraphs from complete readable blocks. ${v.pictures} pictures; ${v.mathObjects} mathematical PowerPoint objects; ${v.slidesWithoutText} slides without readable text; ${v.omittedTextSlides} text slides omitted. `+(v.excerpt?'Review extracted text and confirm selected matches.':'No complete selectable example text was retained. Paste complete examples manually.')+(v.truncated?' The excerpt limit was reached; paste omitted complete examples separately.':'')+(v.unsafeLines?' Unsafe text was omitted with its complete slide.':'')+(v.ambiguousLayouts?` ${v.ambiguousLayouts} uncertain-layout slide(s) held for manual splitting.`:''))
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
    }catch(e){if(current()&&!ctrl.signal.aborted){if(bankAccessInvalidated(e))invalidate(e);else setSourceStatus(msg(e))}}
    finally{if(sourceAbort.current===ctrl)sourceAbort.current=null}
  }
  const reviewExcerpt=async()=>{
    if(!catalogue||!excerpt.trim()||operation.current||!current())return
    clear();resetMatches()
    const ctrl=new AbortController(),marker=run.current;matchAbort.current=ctrl;operation.current=true;setBusy(true);setScanning(true)
    try{
      const result=await reviewBankExamples(roomId,catalogue,excerpt,ctrl.signal,(seen,total)=>{
        if(current()&&!ctrl.signal.aborted&&marker===run.current)setMatchStatus(`Reviewing ${seen} of ${total} stored exercises locally…`)
      })
      if(!current()||ctrl.signal.aborted||marker!==run.current)return
      setReview(result);setChosen(new Set());setMatchStatus('Review complete. No examples are excluded until you explicitly apply selected matches.')
    }catch(e){if(current()&&marker===run.current){if(!ctrl.signal.aborted&&bankAccessInvalidated(e))invalidate(e);else setMatchStatus(ctrl.signal.aborted?'Matching cancelled. No partial exclusions applied.':msg(e))}}
    finally{if(matchAbort.current===ctrl){matchAbort.current=null;operation.current=false;if(current()&&marker===run.current){setBusy(false);setScanning(false)}}}
  }
  const applyMatches=()=>{
    if(!review||busy||!current())return
    const next=reviewedPools(review.candidates,chosen);setEligibility(null);setRetry(x=>x+1);setMatched(next);remember({matched:next});clear()
    setMatchStatus(`${chosen.size} selected exact example${chosen.size===1?'':'s'} excluded in their own topic and difficulty pools.`)
  }
  const clearMatchedPool=()=>{setEligibility(null);setRetry(x=>x+1);const next=replacePool(matched,topic,tier,new Set());setMatched(next);remember({matched:next});setChosen(old=>new Set([...old].filter(id=>!matchedHere.has(id)&&!review?.candidates.some(c=>c.id===id&&c.topic===topic&&c.tier===tier))));clear()}
  const clearExcerpt=()=>{setExcerpt('');clearHeld();resetMatches();setSlides(null);setSlideStatus('');if(slideInput.current)slideInput.current.value='';clear()}
  const changeBranch=(value:string)=>{clear();setEligibility(null);setRetry(x=>x+1);setBranch(value);const first=catalogue?.topics.find(t=>t.branch===value);setTopic(first?.id??'');remember({branch:value,topic:first?.id??''})}
  const changeTopic=(value:string)=>{clear();setEligibility(null);setRetry(x=>x+1);setTopic(value);remember({topic:value})}
  const appendManual=()=>{
    if(!manualConfirmed||manualSlide===null||!manualText.trim()||busy)return
    const next=[excerpt.trim(),manualText.trim()].filter(Boolean).join('\n\n')
    if(next.length>16000){setMatchStatus('Manual blocks exceed the local excerpt limit. Use shorter complete examples.');return}
    setExcerpt(next);resetMatches();clear();setHeldSlides(old=>old.filter(slide=>slide.index!==manualSlide));setManualSlide(null);setManualText('');setManualConfirmed(false)
  }
  const toGenerator=async()=>{
    if(!catalogue||!selected){onFallback();return}
    if(operation.current||!current())return
    operation.current=true;const marker=run.current;setBusy(true);setError('')
    try{
      const revision=await questionBankCurrentRevision(roomId,indexed)
      if(!current()||marker!==run.current)return
      if(revision!==catalogue.revision){invalidate();return}
      onFallback({version:catalogue.schema_version,revision:catalogue.revision,branch:selected.branch,topic:selected.id,title:selected.title,tier,count:n})
    }catch(e){if(current()&&marker===run.current){if(bankAccessInvalidated(e))invalidate(e);else setError(msg(e))}}
    finally{operation.current=false;if(current()&&marker===run.current)setBusy(false)}
  }
  if(student&&result?.questions.length)return <StudentWorksheetPreview projection={bankStudentProjection(result)} busy={busy} error={error} notice={result.questions.length<result.requested?`Partial stored worksheet: ${result.questions.length} of ${result.requested} requested questions. No replacement tier or generated variants were added.`:undefined} onBack={()=>{setStudent(false);setShowAnswers(false)}} onExport={()=>void file(false)}/>
  const available=stored
  return <section className="practice-curriculum bank-panel" aria-label="Source question bank">
    <div className="practice-curriculum-head"><div><h3>Question library</h3><p className="muted-copy">Retrieve real, rights-reviewed textbook exercises with stored, independently checked answers. No AI generation or model needed.</p></div><span className="practice-curriculum-badge">{catalogue?catalogue.count+' stored':'Local bank'}</span></div>
    {error?<p role="alert" className="assist-note">{error}</p>:null}
    {!catalogue?<><p role="status">{error?'Unable to load the reviewed catalogue.':'Loading the local question library…'}</p><button type="button" className="btn btn-secondary" onClick={()=>onFallback()}>Use existing original-question generator</button></>:<>
    <div className="practice-curriculum-grid" aria-label="Filter stored exercises">
      <label>Math branch<select aria-label="Question bank maths branch" value={branch} disabled={filtersBusy} onChange={e=>changeBranch(e.target.value)}>{catalogue.branches.map(b=><option key={b.id} value={b.id}>{b.title} ({b.count})</option>)}</select></label>
      <label>Topic<select aria-label="Question bank topic" value={topic} disabled={filtersBusy||!topic} onChange={e=>changeTopic(e.target.value)}>{!topic?<option value="">No imported topics yet</option>:catalogue.topics.filter(t=>t.branch===branch).map(t=><option key={t.id} value={t.id}>{t.title} ({bankTiers.reduce((s,k)=>s+t.counts[k],0)})</option>)}</select></label>
      <label>Difficulty<select aria-label="Question bank difficulty" value={tier} disabled={filtersBusy||!topic} onChange={e=>{clear();setEligibility(null);setRetry(x=>x+1);setTier(e.target.value as BankTier);remember({tier:e.target.value as BankTier})}}>{bankTiers.map(k=><option key={k}>{k}</option>)}</select></label>
      <label>Number of questions<select aria-label="Question bank count" value={n} disabled={filtersBusy} onChange={e=>{clear();setN(Number(e.target.value));remember({count:Number(e.target.value)})}}>{[...new Set([1,3,5,10,n,...(eligible&&eligible<10?[eligible]:[])])].sort((a,b)=>a-b).map(k=><option key={k}>{k}</option>)}</select></label>
    </div>
    <div className={'practice-curriculum-skill'+(available?'':' pending')} role="status"><strong>{available} stored exercise{available===1?'':'s'} at this difficulty</strong><small>{selected?.description??'No direct exercises have been imported for this branch yet.'} Levels are reviewed skill tiers, not student-calibrated.</small><small>{expected===null?'Fresh availability cannot be established for this history.':availabilityFailed?'Fresh availability could not be checked.':eligible===null?'Checking fresh availability…':`${eligible} fresh question${eligible===1?'':'s'} available${eligible<n?` · Shortage: ${n-eligible} of ${n} requested`:''}`}</small>{availabilityFailed?<button type="button" className="btn btn-secondary" onClick={()=>{setEligibility(null);setRetry(x=>x+1)}}>Retry fresh availability</button>:null}{eligible!==null&&eligible>0&&eligible<n?<button type="button" className="btn btn-secondary" disabled={filtersBusy} onClick={()=>{clear();setN(eligible);remember({count:eligible})}}>Use {eligible} available</button>:null}</div>
    {catalogue.source_summary||indexed?<details className="practice-library bank-sources" onToggle={e=>{if(e.currentTarget.open)void loadSources()}}><summary>Browse source library</summary>
      <p className="muted-copy">Only rights-reviewed imported exercises count toward retrieval. Source counts describe this selected maths branch, not every question in each book.</p>
      {sourceStatus?<p role="status">{sourceStatus}</p>:null}<section className="bank-source-list" aria-label="Imported source books">{(catalogue.source_summary??[]).filter(r=>r.branches[branch]>0).map(r=><article key={r.id} className="practice-reference-record"><div className="bank-source-title"><strong>{r.source.title}</strong><span>{r.branches[branch]} stored</span></div><small>{r.source.author} · {r.source.edition}</small><p>{r.source.rights}</p><a href={r.source.url} target="_blank" rel="noopener noreferrer">Read original source</a></article>)}</section>
      {branch==='engineering'?<details className="bank-reference-only"><summary>Reference books (metadata only)</summary><p className="muted-copy">Metadata only; these titles have not supplied stored exercises. Commercial books require explicit reuse permission. New open sources still need exercise-level verification.</p><section className="bank-source-list" aria-label="Engineering reference books">{engineeringReferences.map(r=><article key={r.title+r.author+r.edition} className="practice-reference-record"><strong>{r.title}</strong><small>{r.author} · {r.edition}</small><p>{r.status}</p><a href={r.url} target="_blank" rel="noopener noreferrer">Book reference</a></article>)}</section></details>:null}
    </details>:null}
    <details className="practice-library bank-match"><summary>Exclude examples you already taught (optional)</summary>
      <p className="muted-copy">Choose a PowerPoint file or paste complete examples. Separate examples with a blank line; include all ordered equations, bounds and conditions. Everything stays in this tab; only explicitly selected question IDs for the current topic and difficulty are sent. Exact literal text is not a mathematical equivalence search.</p>
      <div className="bank-slide-picker"><label>Optional PowerPoint (.pptx)
        <input ref={slideInput} aria-label="Choose PowerPoint locally" type="file" accept=".pptx" disabled={busy} onChange={e=>{
          const chosen=e.currentTarget.files?.[0]??null
          setSlides(null);setSlideStatus('');clearHeld();resetMatches();clear()
          if(chosen){if(!/\.pptx$/i.test(chosen.name)||chosen.size<=0||chosen.size>PPTX_FILE_LIMIT){setSlideStatus('Choose a .pptx file up to 12 MiB.');e.currentTarget.value=''}else setSlides(chosen)}
        }}/>
      </label><button type="button" className="btn btn-secondary" disabled={busy||!slides} onClick={()=>void readSlides()}>Read slide text on this device</button>
      <small className="muted-copy">12 MiB maximum. Selectable text only; picture/math-object slides are not read and are reported separately. Hidden slide parts may be included. No upload, file name transmission or links followed.</small></div>
      {slideStatus?<p role="status">{slideStatus}</p>:null}
      {heldSlides.length?<section aria-label="Slides requiring manual review"><p className="muted-copy">Uncertain visual order is never treated as complete questions. Compare the original slide, then explicitly split and include every relevant condition and equation. Held text remains local.</p>{heldSlides.map(slide=><details key={slide.index}><summary>Slide {slide.index}: manual split needed</summary><p>{slide.reason}</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{slide.text}</pre><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>{setManualSlide(slide.index);setManualText('');setManualConfirmed(false)}}>Split slide {slide.index} manually</button></details>)}</section>:null}
      {manualSlide!==null?<section aria-label="Manual complete question blocks"><label>Complete questions from slide {manualSlide}<textarea aria-label="Manual complete questions" value={manualText} rows={3} maxLength={16000} disabled={busy} onPaste={e=>{const target=e.currentTarget,text=e.clipboardData.getData('text/plain');if(target.value.length-(target.selectionEnd-target.selectionStart)+text.length>16000){e.preventDefault();setManualConfirmed(false);setMatchStatus('Pasted text exceeds the local excerpt limit. Paste shorter complete examples.')}}} onChange={e=>{setManualText(e.target.value);setManualConfirmed(false)}} placeholder="Separate independent complete questions with a blank line"/></label><label><input type="checkbox" checked={manualConfirmed} disabled={busy} onChange={e=>setManualConfirmed(e.target.checked)}/>I compared the original slide and included every condition, equation role and relevant context.</label><button type="button" className="btn btn-secondary" disabled={busy||!manualConfirmed||!manualText.trim()} onClick={appendManual}>Add manually reviewed blocks</button></section>:null}
      <label>Local slide text<textarea value={excerpt} maxLength={16000} rows={3} disabled={busy} onPaste={e=>{const target=e.currentTarget,text=e.clipboardData.getData('text/plain');if(target.value.length-(target.selectionEnd-target.selectionStart)+text.length>16000){e.preventDefault();resetMatches();clear();setMatchStatus('Pasted text exceeds the local excerpt limit. Paste shorter complete examples; no exclusions were applied.')}}} onChange={e=>{setExcerpt(e.target.value);resetMatches();clear()}} placeholder="e.g. x^2 - 12*x + 27 = 0"/></label>
      <div className="practice-actions"><button type="button" className="btn btn-secondary" disabled={busy||!excerpt.trim()} onClick={()=>void reviewExcerpt()}>Review exact example matches</button>{scanning?<button type="button" className="btn btn-secondary" onClick={()=>matchAbort.current?.abort()}>Cancel matching</button>:null}<button type="button" className="btn btn-secondary" disabled={busy||(!excerpt&&!slides&&!slideStatus&&!review&&!matched.size)} onClick={clearExcerpt}>Clear excerpt</button></div>
      {matchStatus?<p role="status">{matchStatus}</p>:null}{review?<><p role="status">{review.candidates.length} exact text candidate{review.candidates.length===1?'':'s'} for inspection. Related topics are suggestions only.</p>
      {review.uncertainBlocks.length?<p role="status">Uncertain excerpt block{review.uncertainBlocks.length===1?'':'s'} {review.uncertainBlocks.join(', ')}: no shorthand match was made. Review the original text and split independent complete questions with blank lines.</p>:null}
      {review.candidates.length?<section className="bank-source-list" aria-label="Inspect exact example candidates">{review.candidates.map(candidate=><article className="practice-reference-record" key={candidate.id}><label><input type="checkbox" aria-label={'Exclude example '+candidate.id} disabled={busy} checked={chosen.has(candidate.id)} onChange={e=>{const checked=e.target.checked;setChosen(old=>{const next=new Set(old);if(checked)next.add(candidate.id);else next.delete(candidate.id);return next})}}/><strong>{catalogue.topics.find(t=>t.id===candidate.topic)?.title} · {candidate.tier}</strong></label><small>{candidate.kind==='complete-context'?'Complete premise match':candidate.kind==='ordered-system'?'Complete ordered system match':'Exact formula match'} · {candidate.id}</small><details><summary>Inspect complete question before excluding</summary>{candidate.source?<small>{candidate.source.title} · {candidate.source.author} · {candidate.source.edition} · {candidate.source.locator}</small>:null}{candidate.question.map((line,i)=><p key={i}>{line}</p>)}</details></article>)}</section>:null}
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={applyMatches}>Apply selected exclusions ({chosen.size})</button>
      {review.topics.length?<div className="bank-topic-suggestions"><small>Possible related topics (teacher review required, never excluded automatically)</small>
      {review.topics.map(id=>{const t=catalogue.topics.find(row=>row.id===id);return t?<button type="button" className="btn btn-secondary" key={id} disabled={busy} onClick={()=>{clear();setEligibility(null);setRetry(x=>x+1);setBranch(t.branch);setTopic(t.id);remember({branch:t.branch,topic:t.id})}}>Use {t.title}</button>:null})}</div>:null}</>:null}
    </details>
    <button type="button" className="btn btn-primary practice-curriculum-generate" disabled={busy||!selected||!available||eligible===null||eligible===0||expected===null} onClick={()=>void fetchSet()}><Icon name="practiceStudy"/><span>{busy?'Retrieving private questions…':'Retrieve stored questions'}</span></button>
    <div className="practice-actions"><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void toGenerator()}>Generate original variants instead</button>{seenHere.size?<button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>{setEligibility(null);setRetry(x=>x+1);const next=replacePool(seen,topic,tier,new Set());setSeen(next);remember({seen:next});clear()}}>Allow previously retrieved exercises</button>:null}{matchedHere.size?<button type="button" className="btn btn-secondary" disabled={busy} onClick={clearMatchedPool}>Clear taught exclusions for this topic and difficulty</button>:null}</div>
    <p className="muted-copy">Stored and generated worksheets are separate. No other tier is substituted and the generator is never used automatically. Repeated retrieval skips exercises already retrieved in this selected topic and difficulty. {seenHere.size} retrieved; {matchedHere.size} taught examples excluded in this pool.</p>
    {excluded.size>MAX_POOL_EXCLUSIONS?<p role="alert">This topic and difficulty exceeds the 256-item per-request exclusion limit. Clear only relevant retrieval history or taught exclusions, or choose another topic. Nothing was silently omitted.</p>:null}
    {result?<section aria-label="Private retrieved exercises" className="bank-results"><div className="practice-summary"><strong role="status">{result.questions.length} of {result.requested} stored exercises retrieved</strong><span>{result.available} eligible before retrieval</span></div>
      {result.questions.length<result.requested?<p className="assist-note">Fewer distinct stored exercises are available at this selection. Try another difficulty or choose the existing original-question generator explicitly.</p>:null}
      {result.questions.length?<><div className="practice-actions"><button type="button" className="btn btn-secondary" onClick={()=>setShowAnswers(v=>!v)}>{showAnswers?'Hide private answer key':'Show private answer key'}</button><button type="button" className="btn btn-primary" onClick={()=>{setShowAnswers(false);setStudent(true)}}>Preview student worksheet</button><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>void file(true)}>Export private teacher review PDF</button></div>
        {result.questions.map((q,i)=><article className="bank-exercise" key={q.id}><div className="bank-exercise-top"><strong>Question {i+1}</strong><span>{tier}</span></div>{q.question.map((line,num)=><p className={num===1?'bank-formula':undefined} key={num}>{line}</p>)}<details><summary>Textbook source and rights</summary><p>{q.source.title} · {q.source.author} · {q.source.edition}</p><p>{q.locator} · {q.source.rights}</p><a href={q.source.url} target="_blank" rel="noopener noreferrer">Read original edition</a></details>{showAnswers?<div className="bank-answer" aria-label="Private checked answer">{q.answer.map((a,i)=><p key={i}>{a}</p>)}<small>{q.verification}</small>{q.review_note?<p>{q.review_note}</p>:null}</div>:null}</article>)}</>:null}
    </section>:null}
    </>}
  </section>
}
