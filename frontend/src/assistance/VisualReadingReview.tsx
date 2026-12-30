import { useState,useRef } from 'react'
import { EquationRenderer } from '../components/Equation/EquationRenderer.tsx'
import { decodeVisualReading,visualDraftLatex,applyUncertaintyChoices,type VisualReadingProposal } from './visualReading.ts'
import {ambiguousMathSpan,notationMessage} from '../graph/notation.ts'
import {validPlainVisualNotation} from './visualNotation.ts'

/** A visual reading is unconfirmed source text, never a checked result. The
 * local companion may propose a reading; it is never automatically accepted. */
export function VisualReadingReview({proposal,onAccept,onAcceptQuestion,readerAttempted=null,handwriting=false,allowLiteralCopy=false}:{proposal:VisualReadingProposal|null;onAccept:(text:string)=>void;onAcceptQuestion?:(text:string)=>void;readerAttempted?:'local'|'hosted'|'same_host'|null;handwriting?:boolean;allowLiteralCopy?:boolean}){
  let reading:VisualReadingProposal|null=null,invalid=false
  try{if(proposal)reading=decodeVisualReading(proposal)}catch{invalid=true}
  // A changed candidate never retains old text/confirmation. Invalid proposals
  // fall back to an empty manual review, with no trust in their fields.
  return <VisualReadingInput key={reading?JSON.stringify(reading):invalid?'invalid':'manual'} reading={reading} invalid={invalid} readerAttempted={readerAttempted} handwriting={handwriting} allowLiteralCopy={allowLiteralCopy} onAccept={onAccept} onAcceptQuestion={onAcceptQuestion}/>
}
function VisualReadingInput({reading,invalid,onAccept,onAcceptQuestion,readerAttempted,handwriting,allowLiteralCopy}:{reading:VisualReadingProposal|null;invalid:boolean;onAccept:(text:string)=>void;onAcceptQuestion?:(text:string)=>void;readerAttempted:'local'|'hosted'|'same_host'|null;handwriting:boolean;allowLiteralCopy:boolean}){
  const [formula,setFormula]=useState(()=>reading?.disposition==='review_required'?reading.notation:'')
  const [confirmed,setConfirmed]=useState(false)
  const editor=useRef<HTMLTextAreaElement>(null)
  const [manualEdit,setManualEdit]=useState(false),[choices,setChoices]=useState<Record<number,string>>({})
  const notationIssue=ambiguousMathSpan(formula)
  const latex=visualDraftLatex(formula),textValid=Boolean(formula.trim())&&Array.from(formula).length<=2000&&!notationIssue&&!/[\\\r\n\0]|<\s*[A-Za-z!/][^>]*>/.test(formula)
  const formulaValid=textValid&&validPlainVisualNotation(formula.replace(/π/g,'pi').replace(/²/g,'^2').replace(/³/g,'^3'))
  const proseValid=textValid&&(formula.match(/\b[A-Za-z]{2,}\b/g)?.length??0)>=3
  const valid=formulaValid||allowLiteralCopy&&proseValid,questionValid=Boolean(onAcceptQuestion)&&proseValid
  const uncertain=reading?.uncertain??[],resolved=!uncertain.length||uncertain.every((_,i)=>Object.hasOwn(choices,i))||manualEdit&&formula.trim()!==reading?.notation.trim()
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
        <p className="workspace-inspector-note">Positions refer to this original proposal, before your edits.</p>
        <code aria-label="Original proposal with uncertain ranges">{(()=>{const chars=Array.from(reading.notation);let offset=0;return <>{reading.uncertain.map(u=>{const prefix=chars.slice(offset,u.start).join('');offset=u.end;return <span key={u.start}>{prefix}<mark>{chars.slice(u.start,u.end).join('')}</mark></span>})}{chars.slice(offset).join('')}</>})()}</code>
        {reading.uncertain.map((u,i)=>{const original=Array.from(reading.notation).slice(u.start,u.end).join('');const options=[...new Set([original,...u.alternatives])];return <label key={u.start}>Symbol {i+1} (character{u.end-u.start!==1?'s':''} {u.start+1}{u.end-u.start!==1?'–'+u.end:''}): <code>{original}</code><select aria-label={'Resolve symbol '+(i+1)} value={choices[i]??''} onChange={e=>choose(i,e.target.value)}><option value="">Choose a reading</option>{options.map(v=><option key={v} value={v}>{v===original?'Keep '+v:v}</option>)}</select></label>})}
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
    <label className="assist-check"><input type="checkbox" checked={confirmed} disabled={!(valid||questionValid)||!resolved} onChange={e=>setConfirmed(e.target.checked)}/>
      I compared the crop and resolved uncertain symbols for one problem.</label>
    <button type="button" className="workspace-inspector-action is-primary" disabled={!valid||!confirmed||!resolved} onClick={()=>{if(valid&&confirmed&&resolved)onAccept(formula)}}>{allowLiteralCopy&&!formulaValid?'Use reviewed transcription':'Use reviewed formula'}</button>
    {onAcceptQuestion?<button type="button" className="workspace-inspector-action" disabled={!questionValid||!confirmed||!resolved} onClick={()=>{if(questionValid&&confirmed&&resolved)onAcceptQuestion(formula)}}>Interpret reviewed question</button>:null}
    <p className="workspace-inspector-note">{!valid&&!notationIssue&&formula.trim()?'Correct the reading with explicit operators and grouping, or review a complete prose question separately. ':''}Only the reviewed text goes to the private mathematical checker. You will still confirm its operation and domain before solving or graphing.</p>
  </div>
}
