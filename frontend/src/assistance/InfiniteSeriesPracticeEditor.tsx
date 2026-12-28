import type {SeriesDraft} from './infiniteSeriesPractice.ts'

export default function InfiniteSeriesPracticeEditor({draft,onChange,busy}:{draft:SeriesDraft;onChange:(value:SeriesDraft)=>void;busy:boolean}){
  return <section aria-label="Infinite series inputs">
    <p className="assist-note">Use exact integers or fractions, for example -1/2. The selected difficulty still applies.</p>
    <div className="practice-integral-grid">
      {draft.kind==='p_series'?null:<label>First term<input maxLength={16} inputMode="text" spellCheck={false} disabled={busy} value={draft.first} onChange={e=>onChange({...draft,first:e.target.value})}/></label>}
      <label>{draft.kind==='p_series'?'Exponent p':'Common ratio'}<input maxLength={16} inputMode="text" spellCheck={false} disabled={busy} value={draft.parameter} onChange={e=>onChange({...draft,parameter:e.target.value})}/></label>
    </div>
  </section>
}
