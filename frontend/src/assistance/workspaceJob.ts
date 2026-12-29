import { sameConfirmedReading } from './workspaceIntent.ts'
import { privateDraftRequest,privateInterpretRequest,privateVerifyRequest,privatePreviewRequest,privateRecheckRequest } from './client.ts'
import type { DraftSnapshot, DraftRef, InterpretRequest, VerifyRequest, PreviewRequest, RecheckRequest, StatusRequest, CancelRequest } from './contracts.ts'

type Work=InterpretRequest|VerifyRequest|PreviewRequest|RecheckRequest
export interface WorkspaceTransport {
  interpret:(request:InterpretRequest)=>Promise<DraftSnapshot>
  verify:(request:VerifyRequest)=>Promise<DraftSnapshot>
  preview:(request:PreviewRequest)=>Promise<DraftSnapshot>
  recheck?:(request:RecheckRequest)=>Promise<DraftSnapshot>
  draft:(request:StatusRequest|CancelRequest,signal?:AbortSignal)=>Promise<DraftSnapshot>
}
export function workspaceTransport(room:string):WorkspaceTransport {
  return {
    interpret:r=>privateInterpretRequest(room,r),verify:r=>privateVerifyRequest(room,r),
    preview:r=>privatePreviewRequest(room,r),recheck:r=>privateRecheckRequest(room,r),draft:(r,signal)=>privateDraftRequest(room,r,signal),
  }
}
export const draftRef=(d:DraftSnapshot):DraftRef=>({request_id:d.request_id,job_id:d.job_id,input_revision:d.input_revision})
const wait=(signal:AbortSignal)=>new Promise<void>(resolve=>{
  const clear=()=>{clearTimeout(timer);signal.removeEventListener('abort',clear);resolve()}
  const timer=setTimeout(clear,200)
  signal.addEventListener('abort',clear,{once:true})
  if(signal.aborted)clear()
})

/** Volatile per-workspace job ownership. A submit may complete after the
 * editor closes: keep its response path solely to retire the matched job.
 * Never attach it to a successor or send a cancellation using another login.
 */
export class PrivateWorkspaceJobs {
  private generation=0
  private running:number|null=null
  private poll=new AbortController()
  private readonly refs=new Map<string,DraftRef>()
  private readonly scope:string
  private readonly currentSession:()=>boolean
  private readonly transport:WorkspaceTransport
  private readonly pause:(signal:AbortSignal)=>Promise<void>
  constructor(scope:string,currentSession:()=>boolean,transport:WorkspaceTransport,pause:(signal:AbortSignal)=>Promise<void>=wait){
    this.scope=scope;this.currentSession=currentSession;this.transport=transport;this.pause=pause
  }
  /** Advance an idle reviewed draft to its next explicit revision. Preserve
   * the known previous private authority until the server atomically retires
   * it at admission; ordinary edit/cancel/close still retires every ref. */
  advance() {
    ++this.generation;this.running=null;this.poll.abort();this.poll=new AbortController()
  }
  retire() {
    this.advance()
    for(const ref of this.refs.values())this.cancel(ref)
    this.refs.clear()
  }
  private cancel(ref:DraftRef) {
    if(!this.currentSession())return
    void this.transport.draft({schema_version:1,kind:'cancel',tab_scope:this.scope,...ref},undefined).catch(()=>{})
  }
  async run(request:Work,sourceCurrent:()=>boolean):Promise<DraftSnapshot|null>{
    const generation=this.generation,signal=this.poll.signal
    const active=()=>generation===this.generation&&this.currentSession()&&sourceCurrent()&&!signal.aborted
    if(!active())return null
    if(this.running===generation)throw new Error('A private operation is already running.')
    if(request.tab_scope!==this.scope)throw new Error('Private workspace mismatch.')
    this.running=generation
    const deadline=performance.now()+25000
    let ref:DraftRef|null=null
    const matches=(snapshot:DraftSnapshot)=>snapshot.request_id===request.request_id&&snapshot.input_revision===request.input_revision&&
      snapshot.source_kind===request.source.kind&&snapshot.source_version===request.source.source_version&&snapshot.operation===request.operation&&
      (!ref||snapshot.job_id===ref.job_id)&&
      (request.kind!=='preview'||snapshot.outcome.status!=='plot_only'||sameConfirmedReading(snapshot.outcome.reading,request.confirmed_reading))&&
      (request.kind!=='recheck'||snapshot.revision?.reason===request.reason&&
        snapshot.revision.previous.request_id===request.target.request_id&&snapshot.revision.previous.job_id===request.target.job_id&&
        snapshot.revision.previous.input_revision===request.target.input_revision)
    try{
      // Do not abort the first POST merely because the local editor closed:
      // the server may already have allocated a job. Its matched response is
      // the only safe retirement handle. Normal session changes still abort.
      let snapshot=request.kind==='interpret'?await this.transport.interpret(request):
        request.kind==='verify'?await this.transport.verify(request):request.kind==='preview'?await this.transport.preview(request):
        await (this.transport.recheck?.(request)??Promise.reject(new Error('Private recheck unavailable.')))
      if(!matches(snapshot))throw new Error('Private draft response does not match the request.')
      ref=draftRef(snapshot)
      if(!active()){this.cancel(ref);return null}
      this.refs.set(ref.job_id,ref)
      while(snapshot.outcome.status==='pending'){
        if(performance.now()>deadline)throw new Error('Private operation timed out.')
        if(Date.parse(snapshot.expires_at)<=Date.now())throw new Error('Private draft expired.')
        await this.pause(signal)
        if(!active()){this.cancel(ref);return null}
        snapshot=await this.transport.draft({schema_version:1,kind:'status',tab_scope:this.scope,...ref},signal)
        if(!matches(snapshot))throw new Error('Private draft response does not match the request.')
      }
      if(!active()){this.cancel(ref);return null}
      if(Date.parse(snapshot.expires_at)<=Date.now())throw new Error('Private draft expired.')
      return snapshot
    }catch(error){
      if(ref){this.refs.delete(ref.job_id);this.cancel(ref)}
      if(!active())return null
      throw error
    }finally{
      if(this.running===generation)this.running=null
    }
  }
}
