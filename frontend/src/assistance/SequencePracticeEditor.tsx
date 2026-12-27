import type {Tier} from './practiceClient.ts'
import type {SequenceDraft,SequenceKind} from './finiteSequencePractice.ts'
export default function SequencePracticeEditor({draft,onChange,busy,tier}:{draft:SequenceDraft;onChange:(v:SequenceDraft)=>void;busy:boolean;tier:Tier}){
  return <section className="practice-system-editor" aria-label="Edit finite sequence question">
    <p className="assist-note">Enter the first term, the rule and an index. Find that term and the finite sum up to it.</p>
    {tier==='Challenge'?<label>Sequence type<select value={draft.kind} disabled={busy} onChange={e=>onChange({...draft,kind:e.target.value as SequenceKind})}><option value="arithmetic">Arithmetic sequence</option><option value="geometric">Geometric sequence</option></select></label>:null}
    <div className="practice-integral-grid">
      <label>First term<input type="text" maxLength={16} spellCheck={false} disabled={busy} value={draft.first} onChange={e=>onChange({...draft,first:e.target.value})}/></label>
      <label>{draft.kind==='arithmetic'?'Common difference':'Common multiplier'}<input type="text" maxLength={16} spellCheck={false} disabled={busy} value={draft.step} onChange={e=>onChange({...draft,step:e.target.value})}/></label>
      <label>Number of terms<input type="text" inputMode="numeric" maxLength={2} disabled={busy} value={draft.n} onChange={e=>onChange({...draft,n:e.target.value})}/></label>
    </div>
    <small className="assist-note">{tier==='Easy'?'Whole numbers only.':tier==='Standard'?'Whole-number first term; multiplier 0 to 4.':'Signed whole numbers or exact fractions.'} 1–24 terms. Numerators −4096 to 4096, denominators 1–256; reduced geometric multiplier numerator −32 to 32 and denominator 1–16. Zero, one and negative multipliers have explicit recurrence meaning. No unknown-rule inference or infinite sums.</small>
  </section>
}
