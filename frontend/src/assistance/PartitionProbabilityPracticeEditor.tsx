import {partitionBoxes,type PartitionInput} from './partitionProbabilityPractice.ts'

export default function PartitionProbabilityPracticeEditor({draft,onChange,busy}:{draft:PartitionInput;onChange:(v:PartitionInput)=>void;busy:boolean}){
  return <section aria-label="Conditional probability inputs">
    <p className="assist-note">Use exact fractions. Box choice probabilities must be positive and sum to one. The marked-token probability in each box can range from 0 to 1.</p>
    <div className="practice-integral-grid">
      {draft.priors.map((p,i)=><fieldset className="practice-inequality-clause" key={partitionBoxes[i]}><legend>Box {partitionBoxes[i]}</legend>
        <label>Choice probability<input aria-label={`Box ${partitionBoxes[i]} choice probability`} inputMode="text" maxLength={16} spellCheck={false} disabled={busy} value={p}
          onChange={e=>onChange({...draft,priors:draft.priors.map((v,j)=>j===i?e.target.value:v)})}/></label>
        <label>Marked given box<input aria-label={`Box ${partitionBoxes[i]} marked probability`} inputMode="text" maxLength={16} spellCheck={false} disabled={busy} value={draft.rates[i]}
          onChange={e=>onChange({...draft,rates:draft.rates.map((v,j)=>j===i?e.target.value:v)})}/></label>
      </fieldset>)}
    </div>
    {draft.kind!=='total'?<label>Target box<select className="practice-probability-target" disabled={busy} value={draft.target??0}
      onChange={e=>onChange({...draft,target:Number(e.target.value)})}>
      {draft.priors.map((_,i)=><option key={partitionBoxes[i]} value={i}>{partitionBoxes[i]}</option>)}
    </select></label>:null}
    {draft.kind==='posterior'?<p className="assist-note">An inverse probability requires at least one box where seeing a marked token is possible.</p>:null}
  </section>
}
