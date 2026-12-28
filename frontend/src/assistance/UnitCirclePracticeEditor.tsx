import {trigFunctions,trigTargets,type TrigFunction,type UnitCircleDraft} from './unitCirclePractice.ts'

export default function UnitCirclePracticeEditor({draft,onChange,busy}:{draft:UnitCircleDraft;onChange:(value:UnitCircleDraft)=>void;busy:boolean}){
  return <section aria-label="Unit-circle exercise inputs">
    <p className="assist-note">{draft.kind==='one_turn'?'Choose an exact target, then find the angles in one turn.':'Use a supported integer angle in degrees. Signed questions are shown as exact radians.'}</p>
    <div className="practice-integral-grid">
      <label>Function<select disabled={busy} value={draft.function} onChange={e=>{
        const fn=e.target.value as TrigFunction
        onChange({...draft,function:fn,target:trigTargets[fn].includes(draft.target)?draft.target:trigTargets[fn][0]})
      }}>{trigFunctions.map(fn=><option key={fn} value={fn}>{fn}</option>)}</select></label>
      {draft.kind==='one_turn'?<label>Exact target<select disabled={busy} value={draft.target} onChange={e=>onChange({...draft,target:e.target.value})}>
        {trigTargets[draft.function].map(v=><option key={v} value={v}>{v}</option>)}
      </select></label>:<label>Angle in degrees<input maxLength={5} inputMode={draft.kind==='signed_angle'?'text':'numeric'} spellCheck={false} disabled={busy} value={draft.angle} onChange={e=>onChange({...draft,angle:e.target.value})}/></label>}
    </div>
  </section>
}
