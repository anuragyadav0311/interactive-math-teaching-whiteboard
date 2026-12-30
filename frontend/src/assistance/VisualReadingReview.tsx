import { useState,useRef } from 'react'
import { EquationRenderer } from '../components/Equation/EquationRenderer.tsx'
import { decodeVisualReading,visualDraftLatex,applyUncertaintyChoices,type VisualReadingProposal } from './visualReading.ts'
import {ambiguousMathSpan,notationMessage} from '../graph/notation.ts'

/** A visual reading is unconfirmed source text, never a checked result. The
 * local companion may propose a reading; it is never automatically accepted. */
export function VisualReadingReview({proposal,onAccept,onAcceptQuestion,readerAttempted=null,handwriting=false}:{proposal:VisualReadingProposal|null;onAccept:(text:string)=>void;onAcceptQuestion?:(text:string)=>void;readerAttempted?:'local'|'hosted'|'same_host'|null;handwriting?:boolean}){
  let reading:VisualReadingProposal|null=null,invalid=false
  try{if(proposal)reading=decodeVisualReading(proposal)}catch{invalid=true}
  // A changed candidate never retains old text/confirmation. Invalid proposals
  // fall back to an empty manual review, with no trust in their fields.
  return <VisualReadingInput key={reading?JSON.stringify(reading):invalid?'invalid':'manual'} reading={reading} invalid={invalid} readerAttempted={readerAttempted} handwriting={handwriting} onAccept={onAccept} onAcceptQuestion={onAcceptQuestion}/>
}
function VisualReadingInput({reading,invalid,onAccept,onAcceptQuestion,readerAttempted,handwriting}:{reading:VisualReadingProposal|null;invalid:boolean;onAccept:(text:string)=>void;onAcceptQuestion?:(text:string)=>void;readerAttempted:'local'|'hosted'|'same_host'|null;handwriting:boolean}){
  const [formula,setFormula]=useState(()=>reading?.disposition==='review_required'?reading.notation:'')
  const [confirmed,setConfirmed]=useState(false)
  const editor=useRef<HTMLTextAreaElement>(null)
  const [manualEdit,setManualEdit]=useState(false),[choices,setChoices]=useState<Record<number,string>>({})
  const notationIssue=ambiguousMathSpan(formula)
  const latex=visualDraftLatex(formula),valid=Boolean(formula.trim())&&Array.from(formula).length<=2000&&!notationIssue&&!/[\\]|<\s*[A-Za-z!/][^>]*>/.test(formula)
  const uncertain=reading?.uncertain??[],resolved=!uncertain.length||uncertain.every((_,i)=>Object.hasOwn(choices,i))||manualEdit&&formula!==reading?.notation
  const choose=(i:number,value:string)=>{
    if(!reading)return
    const next={...choices};if(value)next[i]=value;else delete next[i]
    setChoices(next);setManualEdit(false);setFormula(applyUncertaintyChoices(reading,next));setConfirmed(false)
  }
  return <div className="assist-visual-reading" aria-label="Review visual transcription">
    <h3>{handwriting?'Read handwriting':'Read the cropped problem'}</h3>
    {reading?<><p className="workspace-inspector-note">Check every symbol against the crop. This is a draft, not a checked answer.</p>
      {reading.disposition!=='review_required'?<p role="status"><strong>Select one problem or clarify its structure.</strong></p>:null}
      {reading.clarification.length?<ul>{reading.clarification.map((v,i)=><li key={i}>{v}</li>)}</ul>:null}
      {reading.uncertain.length?<div className="assist-source" aria-label="Uncertain notation">
        <strong>Uncertain symbols</strong>
        {reading.uncertain.map((u,i)=>{const original=Array.from(reading.notation).slice(u.start,u.end).join('');const options=[...new Set([original,...u.alternatives])];return <label key={u.start}>Symbol {i+1}: <code>{original}</code><select aria-label={'Resolve symbol '+(i+1)} value={choices[i]??''} onChange={e=>choose(i,e.target.value)}><option value="">Choose a reading</option>{options.map(v=><option key={v} value={v}>{v===original?'Keep '+v:v}</option>)}</select></label>})}
        <button type="button" className="workspace-inspector-action" onClick={()=>{setConfirmed(false);editor.current?.focus()}}>Resolve symbols manually</button>
        {!resolved?<p className="workspace-inspector-note">Choose every uncertain symbol, or explicitly edit the reading before confirming.</p>:null}
      </div>:null}</>:<p className="workspace-inspector-note">{invalid?'The proposed reading was not usable.':readerAttempted?'Automatic reading was unavailable or not selected again.':'Automatic image reading is not configured.'} Type one problem from the crop yourself. {readerAttempted?'No further image is sent.':'No image leaves this tab.'}</p>}
    <label>Editable visual reading<textarea ref={editor} aria-label="Editable visual reading" aria-invalid={Boolean(notationIssue)} value={formula} maxLength={2000} rows={3} spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off"
      onChange={e=>{setFormula(e.target.value);setConfirmed(false);setManualEdit(true);setChoices({})}} placeholder="e.g. x^2 - 5*x + 6 = 0"/></label>
    {notationIssue?<p role="alert" className="workspace-inspector-note">{notationMessage} Review <mark>{formula.slice(notationIssue.start,notationIssue.end)}</mark> in the editable reading.</p>:null}
    <div className="assist-visual-typeset" aria-label="Typeset draft">
      <strong>Typeset draft</strong>
      {latex?<EquationRenderer latex={latex}/>:formula.trim()?<><code>{formula}</code><small>This notation cannot be safely typeset yet. Review its explicit mathematical form.</small></>:<small>Enter a reading to preview it here.</small>}
    </div>
    <label className="assist-check"><input type="checkbox" checked={confirmed} disabled={!valid||!resolved} onChange={e=>setConfirmed(e.target.checked)}/>
      I compared the crop and resolved uncertain symbols for one problem.</label>
    <button type="button" className="workspace-inspector-action is-primary" disabled={!valid||!confirmed||!resolved} onClick={()=>{if(valid&&confirmed&&resolved)onAccept(formula)}}>Use reviewed formula</button>
    {onAcceptQuestion?<button type="button" className="workspace-inspector-action" disabled={!valid||!confirmed||!resolved} onClick={()=>{if(valid&&confirmed&&resolved)onAcceptQuestion(formula)}}>Interpret reviewed question</button>:null}
    <p className="workspace-inspector-note">{!valid&&!notationIssue&&formula.trim()?'Unsupported markup must be replaced with explicit editable text. ':''}Only the reviewed text goes to the private mathematical checker. You will still confirm its operation and domain before solving or graphing.</p>
  </div>
}
