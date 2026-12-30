import { useEffect,useRef,useState } from 'react'
import { LocalCompanionSession,type LocalModel } from './localCompanion.ts'

export interface LocalSettingsState{session:LocalCompanionSession;models:LocalModel[];model:LocalModel|null}
interface Props{state:LocalSettingsState|null;onChange:(state:LocalSettingsState|null)=>void;isCurrent:()=>boolean;semanticEnabled?:boolean;visualEnabled?:boolean}
export default function LocalCompanionSettings({state,onChange,isCurrent,semanticEnabled=false,visualEnabled=true}:Props){
  const eligible=(m:LocalModel)=>m.eligible&&(m.vision||semanticEnabled&&m.semantic===true)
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
      setNotice(models.some(eligible)?'Paired. Choose a local reader.':'Paired, but no eligible local reader was found.')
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
      const model=models.find(m=>eligible(m)&&m.name===state.model?.name&&m.digest===state.model.digest)??null
      onChange({...state,models,model});setNotice('Installed models refreshed.')
    }catch{if(alive.current&&!controller.signal.aborted)setNotice('Could not refresh the companion. Disconnect and pair again if needed.')}
    finally{if(alive.current&&request.current===controller){request.current=null;setBusy(false)}}
  }
  return <section className="assist-settings-card" aria-label="Teacher-device local model">
    <h3>Local reader <span className="assist-reader-tag">On this device</span></h3>
    <p className="workspace-inspector-note">No cloud. Use an installed reader.</p>
    {state&&state.session.available?<><p role="status" className="assist-reader-ready"><strong>Paired with local companion</strong> · this workspace</p>
      <label>Local reader<select aria-label={semanticEnabled?"Installed local model":"Installed local vision model"} value={state.model?.name??''} disabled={busy} onChange={e=>{onChange({...state,model:state.models.find(m=>m.name===e.target.value&&eligible(m))??null});setNotice('')}}>
        <option value="">Choose a model</option>
        {state.models.map(m=><option key={m.name} value={m.name} disabled={!eligible(m)}>{m.engine==='macos_text'?'macOS text extraction (not math OCR)':m.name+' · '+(m.size_bytes/1e9).toFixed(2)+' GB'}{eligible(m)?semanticEnabled&&m.semantic?(m.vision?' · image + text':' · text only'):'':m.vision?' · over configured size limit':' · no supported capability'}</option>)}
      </select></label>
      {state.model?<><p className="workspace-inspector-note">{state.model.vision&&!visualEnabled?(semanticEnabled&&state.model.semantic?'Ready to extract a word problem; no image or ink tool enabled.':'No enabled image or ink tool accepts this model.'):state.model.engine==='macos_text'?'Text only, not mathematical OCR. Review every mark.':state.model.vision?'Ready to request a reading.':'Ready to extract a word problem; no image recognition.'}</p><details className="assist-reader-details"><summary>Model details</summary><p>Revision: {state.model.digest.slice(0,12)}…</p><p>Local file integrity and available memory are checked before a model reads a crop. Native macOS text extraction cannot reconstruct mathematical layout.</p></details></>:null}
      <div className="assist-actions"><button type="button" disabled={busy} className="workspace-inspector-action" onClick={()=>void refresh()}>Refresh installed models</button>
        <button type="button" className="workspace-inspector-action" onClick={()=>{request.current?.abort();onChange(null);setBusy(false);setNotice('Disconnected. Restart the companion for a new one-time code.')}}>Disconnect</button></div>
    </>:<>
      <details className="assist-reader-details"><summary>How to start the companion</summary><p className="workspace-inspector-note">Open Terminal in your trusted InkPlot checkout:</p>
        <p className="workspace-inspector-note"><code>python3 local-companion/inkplot_local_companion.py --origin {typeof window==='undefined'?'YOUR_ORIGIN':window.location.origin}</code></p>
        <p className="workspace-inspector-note">Uses existing Ollama models. On macOS add <code>--macos-text-reading</code> for text extraction, or <code>--macos-text-only</code> for text only. Keep Terminal running. Paste its one-time code below (valid for 15 minutes).</p></details>
      <form className="assist-reader-form" onSubmit={e=>{e.preventDefault();void connect()}}><label>One-time local pairing code<input type="password" autoComplete="off" spellCheck={false} inputMode="text" aria-label="Local pairing code" value={code} maxLength={43} disabled={busy} onChange={e=>setCode(e.target.value)}/></label>
        <button type="submit" className="workspace-inspector-action is-primary" disabled={busy||code.length!==43}>{busy?'Connecting…':'Pair local companion'}</button>
      </form>
    </>}
    {notice?<p role="status" className="assist-note">{notice}</p>:null}
    <details className="assist-reader-details"><summary>Privacy and session</summary><p>Only an approved crop or question goes to the local companion, never the full board or account details. Review the reading. Disconnecting or closing this workspace revokes pairing. The code is private, valid for one pairing, and no model is downloaded.</p></details>
  </section>
}
