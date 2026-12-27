import { useState } from 'react'
import { EquationRenderer } from '../components/Equation/EquationRenderer.tsx'
import { decodeVisualReading,visualDraftLatex,type VisualReadingProposal } from './visualReading.ts'

/** A visual reading is unconfirmed source text, never a checked result. The
 * local companion may propose a reading; it is never automatically accepted. */
export function VisualReadingReview({proposal,onAccept,onAcceptQuestion,readerAttempted=null}:{proposal:VisualReadingProposal|null;onAccept:(text:string)=>void;onAcceptQuestion?:(text:string)=>void;readerAttempted?:'local'|'hosted'|'same_host'|null}){
  let reading:VisualReadingProposal|null=null,invalid=false
  try{if(proposal)reading=decodeVisualReading(proposal)}catch{invalid=true}
  // A changed candidate never retains old text/confirmation. Invalid proposals
  // fall back to an empty manual review, with no trust in their fields.
  return <VisualReadingInput key={reading?JSON.stringify(reading):invalid?'invalid':'manual'} reading={reading} invalid={invalid} readerAttempted={readerAttempted} onAccept={onAccept} onAcceptQuestion={onAcceptQuestion}/>
}
function VisualReadingInput({reading,invalid,onAccept,onAcceptQuestion,readerAttempted}:{reading:VisualReadingProposal|null;invalid:boolean;onAccept:(text:string)=>void;onAcceptQuestion?:(text:string)=>void;readerAttempted:'local'|'hosted'|'same_host'|null}){
  const [formula,setFormula]=useState(()=>reading?.disposition==='review_required'?reading.notation:'')
  const [confirmed,setConfirmed]=useState(false)
  const [resolving,setResolving]=useState(()=>reading?.disposition!=='review_required')
  const latex=visualDraftLatex(formula),valid=Boolean(formula.trim())&&Array.from(formula).length<=2000
  return <div className="assist-visual-reading" aria-label="Review visual transcription">
    <h3>Read the cropped problem</h3>
    {reading?<><p className="workspace-inspector-note">Check every symbol against the crop. This is a draft, not a checked answer.</p>
      {reading.disposition!=='review_required'?<p role="status"><strong>Select one problem or clarify its structure.</strong></p>:null}
      {reading.clarification.length?<ul>{reading.clarification.map((v,i)=><li key={i}>{v}</li>)}</ul>:null}
      {reading.uncertain.length?<div className="assist-source" aria-label="Uncertain notation">
        <strong>Uncertain symbols</strong>
        {reading.uncertain.map(u=><p key={u.start}><code>{Array.from(reading.notation).slice(u.start,u.end).join('')}</code> — {u.alternatives.join(' or ')}</p>)}
        <button type="button" className="workspace-inspector-action" onClick={()=>{setResolving(true);setConfirmed(false)}}>Resolve symbols manually</button>
      </div>:null}</>:<p className="workspace-inspector-note">{invalid?'The proposed reading was not usable.':readerAttempted?'Automatic reading was unavailable or not selected again.':'Automatic image reading is not configured.'} Type one problem from the crop yourself. {readerAttempted?'No further image is sent.':'No image leaves this tab.'}</p>}
    <label>Editable visual reading<textarea aria-label="Editable visual reading" value={formula} maxLength={2000} rows={3} spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off"
      onChange={e=>{setFormula(e.target.value);setConfirmed(false);setResolving(true)}} placeholder="e.g. x^2 - 5*x + 6 = 0"/></label>
    <div className="assist-visual-typeset" aria-label="Typeset draft">
      <strong>Typeset draft</strong>
      {latex?<EquationRenderer latex={latex}/>:formula.trim()?<><code>{formula}</code><small>This notation cannot be safely typeset yet. Review its explicit mathematical form.</small></>:<small>Enter a reading to preview it here.</small>}
    </div>
    <label className="assist-check"><input type="checkbox" checked={confirmed} disabled={!valid||Boolean(reading?.uncertain.length&&!resolving)} onChange={e=>setConfirmed(e.target.checked)}/>
      I compared the crop and resolved uncertain symbols for one problem.</label>
    <button type="button" className="workspace-inspector-action is-primary" disabled={!valid||!confirmed||Boolean(reading?.uncertain.length&&!resolving)} onClick={()=>{if(valid&&confirmed&&(!reading?.uncertain.length||resolving))onAccept(formula)}}>Use reviewed formula</button>
    {onAcceptQuestion?<button type="button" className="workspace-inspector-action" disabled={!valid||!confirmed||Boolean(reading?.uncertain.length&&!resolving)} onClick={()=>{if(valid&&confirmed&&(!reading?.uncertain.length||resolving))onAcceptQuestion(formula)}}>Interpret reviewed question</button>:null}
    <p className="workspace-inspector-note">Only the reviewed text goes to the private mathematical checker. You will still confirm its operation and domain before solving or graphing.</p>
  </div>
}
