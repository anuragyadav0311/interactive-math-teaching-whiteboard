import type {LimitDraft} from './finiteLimitPractice.ts'

export default function LimitPracticeEditor({draft,onChange,busy}:{draft:LimitDraft;onChange:(draft:LimitDraft)=>void;busy:boolean}){
  const input=(field:Exclude<keyof LimitDraft,'kind'>,label:string,maxLength:number)=><label>{label}
    <input aria-label={label} maxLength={maxLength} inputMode="text" spellCheck={false} disabled={busy}
      value={draft[field]} onChange={e=>onChange({...draft,[field]:e.target.value})}/>
  </label>
  return <section aria-label="Finite-point limit inputs">
    <p className="assist-note">Use exact integers or fractions. Separate coefficients by commas, starting with the constant term. The selected difficulty still applies.</p>
    <div className="practice-integral-grid">
      {input('at','Approach point',16)}
      {input('first',draft.kind==='piecewise'?'Left polynomial coefficients':'Polynomial coefficients',64)}
      {draft.kind==='removable'?input('scale','Denominator scale',16):null}
      {draft.kind==='piecewise'?<>
        {input('second','Right polynomial coefficients',64)}
        {input('value','Function value (blank if undefined)',16)}
      </>:null}
    </div>
  </section>
}
