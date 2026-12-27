import type {StatsDraft} from './descriptiveStatsPractice.ts'
export default function StatsPracticeEditor({draft,onChange,busy}:{draft:StatsDraft;onChange:(v:StatsDraft)=>void;busy:boolean}){
  return <section className="practice-system-editor" aria-label="Edit descriptive statistics question">
    <p className="assist-note">{draft.kind==='center_range'?'Enter 1–12 signed whole numbers, separated by commas. Find mean, median and range.':draft.kind==='population_variance'?'Enter 1–12 signed whole numbers or exact fractions, separated by commas. Population variance divides by the data count n.':'Enter 2–12 signed whole numbers or exact fractions, separated by commas. Sample variance divides by n − 1.'}</p>
    <label>Data values<textarea aria-label="Data values" rows={3} maxLength={240} spellCheck={false} disabled={busy} value={draft.values} onChange={e=>onChange({...draft,values:e.target.value})} placeholder="1/2, -3, 0, 7/4"/></label>
    <small className="assist-note">Repeated observations count separately. Use numerators −4096 to 4096, positive denominators up to 256. No decimals, arbitrary expressions or statistical inference. All values and answers are exact.</small>
  </section>
}
