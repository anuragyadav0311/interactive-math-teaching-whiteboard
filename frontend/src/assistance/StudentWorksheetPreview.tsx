import type {StudentWorksheetProjection} from './practicePublication.ts'

/** This component has no access to the private job, key, review history,
 * source IDs, seed, graph or room. It renders just the student projection. */
export default function StudentWorksheetPreview({projection,busy,error,notice,onBack,onExport}:{projection:StudentWorksheetProjection;busy:boolean;error:string;notice?:string;onBack:()=>void;onExport:()=>void}){
  return <div className="practice-content student-worksheet-preview" aria-label="Student worksheet preview">
    <p className="assist-note">Questions and space for work only. This preview does not send anything to participants. Download the PDF when you are ready to share it yourself.</p>
    {notice?<p className="assist-note" role="status">{notice}</p>:null}
    {error?<p role="alert" className="error-banner">{error}</p>:null}
    <div className="student-worksheet-paper" aria-label="Student worksheet questions">
      <h3>Student worksheet</h3><p>Name: ____________________ &nbsp; Date: ________________</p>
      {projection.questions.map(q=><article key={q.number} className="student-worksheet-question" aria-label={`Question ${q.number}`}><h4>Question {q.number}</h4>{q.lines.map((line,i)=><p key={i}>{line}</p>)}<div className="student-worksheet-work" aria-label="Space for work"><span/><span/><span/></div></article>)}
    </div>
    <div className="practice-actions"><button type="button" className="btn btn-primary" disabled={busy} onClick={onExport}>Download student worksheet PDF</button><button type="button" className="btn btn-secondary" onClick={onBack}>Back to teacher review</button></div>
  </div>
}
