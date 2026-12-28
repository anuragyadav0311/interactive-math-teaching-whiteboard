import type {AreaDraft} from './areaPractice.ts'

export default function AreaPracticeEditor({draft,onChange,busy}:{draft:AreaDraft;onChange:(draft:AreaDraft)=>void;busy:boolean}){
  const input=(field:Exclude<keyof AreaDraft,'kind'>,label:string,maxLength:number)=><label>{label}<input maxLength={maxLength} inputMode="text" spellCheck={false} disabled={busy} value={draft[field]} onChange={e=>onChange({...draft,[field]:e.target.value})}/></label>
  return <section aria-label="Geometric area inputs">
    <p className="assist-note">Use exact integers or fractions. Enter coefficients from the constant term upward. The interval and number of crossings must match the selected difficulty.</p>
    <div className="practice-integral-grid">
      {input('first','f(x) coefficients',48)}{input('second','g(x) coefficients',48)}
      {input('lower','Left endpoint',16)}{input('upper','Right endpoint',16)}
    </div>
  </section>
}
