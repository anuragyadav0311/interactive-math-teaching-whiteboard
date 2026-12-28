import type {GeometryDraft} from './vectorGeometryPractice.ts'
const vectorLabels=['Vector a','Vector b'] as const
const linePlaneLabels=['Line start (x, y, z)','Line direction (x, y, z)','Plane normal (x, y, z)'] as const

export default function GeometryPracticeEditor({draft,onChange,busy}:{draft:GeometryDraft;onChange:(value:GeometryDraft)=>void;busy:boolean}){
  const linePlane=draft.kind==='line_plane',labels=linePlane?linePlaneLabels:vectorLabels
  return <section aria-label="Vector geometry inputs">
    <p className="assist-note">Enter {draft.kind==='dot'?'two':'three'} coordinates in order, separated by commas. Use exact {draft.kind==='dot'?'integers':'integers or fractions'}.</p>
    <div className="practice-integral-grid">
      {labels.map((label,i)=><label key={label}>{label}<input inputMode="text" maxLength={54} spellCheck={false} disabled={busy}
        value={draft.vectors[i]} onChange={e=>onChange({...draft,vectors:draft.vectors.map((v,j)=>j===i?e.target.value:v)})}/></label>)}
      {linePlane?<label>Plane constant<input inputMode="text" maxLength={16} spellCheck={false} disabled={busy}
        value={draft.offset} onChange={e=>onChange({...draft,offset:e.target.value})}/></label>:null}
    </div>
  </section>
}
