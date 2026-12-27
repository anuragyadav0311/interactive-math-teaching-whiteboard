import { useEffect,useRef,useState } from 'react'
import { LocalCompanionSession,type LocalModel } from './localCompanion.ts'

export interface LocalSettingsState{session:LocalCompanionSession;models:LocalModel[];model:LocalModel|null}
interface Props{state:LocalSettingsState|null;onChange:(state:LocalSettingsState|null)=>void;isCurrent:()=>boolean}
export default function LocalCompanionSettings({state,onChange,isCurrent}:Props){
  const [code,setCode]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('')
  const request=useRef<AbortController|null>(null),alive=useRef(true)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;request.current?.abort()}},[])
  const connect=async()=>{
    if(busy||!isCurrent())return
    const input=code;setCode('');setBusy(true);setNotice('')
    const controller=new AbortController();request.current=controller
    let session:LocalCompanionSession|null=null
    try{
      session=await LocalCompanionSession.pair(input,isCurrent,controller.signal)
      const models=await session.models(controller.signal)
      if(!alive.current||controller.signal.aborted||!isCurrent()){void session.disconnect();return}
      onChange({session,models,model:null});session=null
      setNotice(models.some(m=>m.eligible)?'Paired. Choose a local reader.':'Paired, but no eligible local reader was found.')
    }catch{if(alive.current&&!controller.signal.aborted)setNotice('Pairing or model discovery failed. Start the companion, confirm the exact website origin, and allow local network access if your browser asks.')}
    finally{
      if(session)void session.disconnect()
      if(alive.current&&request.current===controller){request.current=null;setBusy(false)}
    }
  }
  const refresh=async()=>{
    if(!state||busy||!state.session.available||!isCurrent())return
    setBusy(true);setNotice('')
    const controller=new AbortController();request.current=controller
    try{
      const models=await state.session.models(controller.signal)
      if(!alive.current||controller.signal.aborted||!isCurrent())return
      const model=models.find(m=>m.eligible&&m.name===state.model?.name&&m.digest===state.model.digest)??null
      onChange({...state,models,model});setNotice('Installed models refreshed.')
    }catch{if(alive.current&&!controller.signal.aborted)setNotice('Could not refresh the companion. Disconnect and pair again if needed.')}
    finally{if(alive.current&&request.current===controller){request.current=null;setBusy(false)}}
  }
  return <section className="assist-settings-card" aria-label="Teacher-device local model">
    <h3>Local model on this device</h3>
    <p className="workspace-inspector-note">Use an installed local Ollama vision model or optional macOS text extraction. Both run on your device; no cloud or model downloads.</p>
    {state&&state.session.available?<><p role="status"><strong>Paired with local companion</strong> · this private workspace only</p>
      <label>Local reader<select aria-label="Installed local vision model" value={state.model?.name??''} disabled={busy} onChange={e=>onChange({...state,model:state.models.find(m=>m.name===e.target.value&&m.eligible)??null})}>
        <option value="">Choose a model</option>
        {state.models.map(m=><option key={m.name} value={m.name} disabled={!m.eligible}>{m.engine==='macos_text'?'macOS text extraction (not math OCR)':m.name+' · '+(m.size_bytes/1e9).toFixed(2)+' GB'}{m.eligible?'':m.vision?' · over configured size limit':' · no vision'}</option>)}
      </select></label>
      {state.model?<p className="workspace-inspector-note">{state.model.engine==='macos_text'?'System text OCR detects plain text only; it cannot reconstruct mathematical layout. Review every mark.':'The selected model revision is pinned and local file integrity and memory are checked when reading.'} Revision: {state.model.digest.slice(0,12)}…</p>:null}
      <div className="assist-actions"><button type="button" disabled={busy} className="workspace-inspector-action" onClick={()=>void refresh()}>Refresh installed models</button>
        <button type="button" className="workspace-inspector-action" onClick={()=>{request.current?.abort();onChange(null);setBusy(false);setNotice('Disconnected. Restart the companion for a new one-time code.')}}>Disconnect</button></div>
    </>:<>
      <details><summary>Set up the companion</summary><p className="workspace-inspector-note">On this device, open Terminal in your trusted InkPlot checkout. Start:</p>
        <p className="workspace-inspector-note"><code>python3 local-companion/inkplot_local_companion.py --origin {typeof window==='undefined'?'YOUR_ORIGIN':window.location.origin}</code></p>
        <p className="workspace-inspector-note">The command uses the existing Ollama model folder. On macOS, you can add <code>--macos-text-reading</code> for optional system text extraction, or <code>--macos-text-only</code> to avoid loading Ollama. Keep Terminal running and paste its one-time code below. It expires after 15 minutes. Do not share the code.</p></details>
      <form className="assist-settings-card" onSubmit={e=>{e.preventDefault();void connect()}}><label>One-time local pairing code<input type="password" autoComplete="off" spellCheck={false} inputMode="text" aria-label="Local pairing code" value={code} maxLength={43} disabled={busy} onChange={e=>setCode(e.target.value)}/></label>
        <button type="submit" className="workspace-inspector-action is-primary" disabled={busy||code.length!==43}>{busy?'Connecting…':'Pair local companion'}</button>
      </form>
    </>}
    {notice?<p role="status" className="assist-note">{notice}</p>:null}
    <p className="workspace-inspector-note">Only a separately approved cropped image or selected ink is sent to the fixed local companion. All recognized notation is unconfirmed until you compare it with the crop. Disconnecting or closing this workspace ends the session.</p>
  </section>
}
