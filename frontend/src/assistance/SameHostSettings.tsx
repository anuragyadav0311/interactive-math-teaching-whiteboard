import {useEffect,useRef,useState} from 'react'
import {discoverSameHost,type SameHostReader} from './hostedVisual.ts'
export interface SameHostState{readers:SameHostReader[];selected:SameHostReader|null}
interface Props{roomId:string;state:SameHostState|null;onChange:(value:SameHostState|null)=>void;isCurrent:()=>boolean}
const status={configured:'Not checked',ready:'Ready',offline:'Offline',not_installed:'Not installed',ineligible:'Ineligible',unavailable:'Accounting unavailable'}
export default function SameHostSettings({roomId,state,onChange,isCurrent}:Props){
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState('')
  const active=useRef<AbortController|null>(null),alive=useRef(false)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;active.current?.abort()}},[])
  const discover=async()=>{
    if(busy||!isCurrent())return
    const controller=new AbortController();active.current=controller;setBusy(true);setNotice('')
    try{
      const readers=await discoverSameHost(roomId,controller.signal)
      if(!alive.current||controller.signal.aborted||!isCurrent())return
      const selected=readers.find(r=>r.state==='ready'&&r.id===state?.selected?.id&&r.revision===state.selected.revision)??null
      onChange({readers,selected})
      if(!readers.some(r=>r.state==='ready'))setNotice('No approved server-local model is ready. You can use the device companion instead.')
    }catch{if(alive.current&&!controller.signal.aborted){onChange(null);setNotice('Server-local discovery unavailable. Check the existing Ollama runtime on the server.')}}
    finally{if(alive.current&&active.current===controller){active.current=null;setBusy(false)}}
  }
  return <section className="assist-settings-card" aria-label="InkPlot server local reader">
    <h3>Server-local reader <span className="assist-reader-tag">Self-host only</span></h3>
    <p className="workspace-inspector-note">Uses Ollama on the InkPlot server, not your own computer.</p>
    {!state?<p role="status" className="workspace-inspector-note">Connection not checked.</p>:<label>Approved server model<select aria-label="Approved server local model" value={state.selected?.id??''} disabled={busy} onChange={e=>onChange({...state,selected:state.readers.find(r=>r.id===e.target.value&&r.state==='ready')??null})}>
      <option value="">Choose a ready reader</option>{state.readers.map(r=><option key={r.id} value={r.id} disabled={r.state!=='ready'}>{r.label}{r.state==='ready'?'':' · '+status[r.state]}</option>)}</select></label>}
    {state?.selected?<p className="assist-reader-ready" role="status">Ready · local to server · {(state.selected.size_bytes/1e9).toFixed(2)} GB</p>:null}
    <button type="button" className={'workspace-inspector-action'+(!state?' is-primary':'')} disabled={busy} onClick={()=>void discover()}>{busy?'Checking…':state?'Refresh server models':'Check server models'}</button>
    {notice?<p role="status" className="assist-note">{notice}</p>:null}
    <details className="assist-reader-details"><summary>When this mode works</summary><p>For developers or self-hosted deployments only. The operator must approve an existing non-cloud model and confirm Ollama shares the backend network namespace. It will not connect to your computer if InkPlot is hosted elsewhere, start a daemon, download models, or change global settings.</p><p>For remote InkPlot, use the teacher-device companion. A ready model is not permission to send a crop or question.</p></details>
  </section>
}
