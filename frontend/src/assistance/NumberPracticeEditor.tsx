import type {NumberDraft} from './numberTheoryPractice.ts'
export default function NumberPracticeEditor({draft,onChange,busy}:{draft:NumberDraft;onChange:(v:NumberDraft)=>void;busy:boolean}){
  const k=draft.kind,field=(label:string,key:'first'|'second'|'dividend'|'modulus'|'base'|'exponent',maxLength:number,signed=false)=><label key={key}>{label}<input aria-label={label} maxLength={maxLength} inputMode={signed?'text':'numeric'} spellCheck={false} disabled={busy} value={draft[key]} onChange={e=>onChange({...draft,[key]:e.target.value})}/></label>
  return <section className="practice-system-editor" aria-label="Edit elementary number theory question">
    <p className="assist-note">{k==='gcd_lcm'?'Enter two positive integers from 1 to 512. Find both GCD and LCM.':k==='euclidean_remainder'?'Enter a signed integer from −9999 to 9999 and a positive modulus from 2 to 97. The remainder is nonnegative.':'Enter a signed integer base from −9999 to 9999, exponent 2 to 1000000000, and positive modulus 2 to 97. No exponent towers.'}</p>
    <div className="practice-integral-grid">{k==='gcd_lcm'?<>{field('First integer','first',3)}{field('Second integer','second',3)}</>:k==='euclidean_remainder'?<>{field('Dividend','dividend',5,true)}{field('Modulus','modulus',2)}</>:<>{field('Base','base',5,true)}{field('Exponent','exponent',10)}{field('Modulus','modulus',2)}</>}</div>
    <small className="assist-note">{k==='gcd_lcm'?'Canonical integer pair, order does not change the result.':k==='euclidean_remainder'?'Dividend = modulus × quotient + remainder, with 0 ≤ remainder < modulus.':'Exact residue cycles include non-coprime bases and composite moduli; a transient before the first repeating residue is valid.'}</small>
  </section>
}
