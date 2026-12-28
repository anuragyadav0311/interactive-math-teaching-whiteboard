import type {TangentDraft} from './tangentPractice.ts'

export default function TangentPracticeEditor({draft,onChange,busy}:{draft:TangentDraft;onChange:(draft:TangentDraft)=>void;busy:boolean}){
  return <section aria-label="Tangent and normal inputs">
    <p className="assist-note">Use exact integers or fractions. Enter three or four coefficients, starting with the constant term. The selected difficulty still applies.</p>
    <div className="practice-integral-grid">
      <label>Point x<input maxLength={16} inputMode="text" spellCheck={false} disabled={busy} value={draft.at} onChange={e=>onChange({...draft,at:e.target.value})}/></label>
      <label>Polynomial coefficients<input maxLength={64} inputMode="text" spellCheck={false} disabled={busy} value={draft.coefficients} onChange={e=>onChange({...draft,coefficients:e.target.value})}/></label>
    </div>
  </section>
}
