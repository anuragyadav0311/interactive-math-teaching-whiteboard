import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { EquationObject } from '../types/board.ts'
import { useInspector } from '../components/Inspector/inspectorContext.tsx'
import { getSessionGeneration,isSessionCurrent } from '../services/session.ts'
import { privateCapabilities,type PrivateCapabilities } from './client.ts'
import type { PlacementIntent } from './PublicPlacement.tsx'
import type { PlacementPosition } from './contracts.ts'
import { captureSources,type CapturedSelection } from './workspaceSource.ts'
import { launchLivePractice,livePracticeAvailable,subscribeLivePractice } from './livePracticeLauncher.ts'

const Workspace=lazy(()=>import('./MathAssistWorkspace.tsx'))
export interface MathAssistEntryProps {
  roomId:string
  roomCode:string
  ownerId:string
  clearEpoch:number
  api:ExcalidrawImperativeAPI
  equations:readonly EquationObject[]
  readEquations:()=>readonly EquationObject[]
  placementLocation:()=>PlacementPosition
  trackPlacement:(intent:PlacementIntent)=>boolean
  inkBoardSettled:()=>boolean
  inkBoardRevision:()=>number
  forgetInkIntent:(operationId:string)=>void
}
const key='math-assistance-private'
export default function MathAssistEntry(props:MathAssistEntryProps){
  const inspector=useInspector()
  const [capabilities,setCapabilities]=useState<PrivateCapabilities|null>(null)
  const [opened,setOpened]=useState<{selection:CapturedSelection;generation:number}|null>(null)
  const practiceAvailable=useSyncExternalStore(subscribeLivePractice,()=>livePracticeAvailable(props.roomCode),()=>false)
  const currentInspector=useRef(inspector)
  useEffect(()=>{currentInspector.current=inspector},[inspector])
  useEffect(()=>{
    const controller=new AbortController(),generation=getSessionGeneration()
    void privateCapabilities(props.roomId,controller.signal).then(value=>{
      if(!controller.signal.aborted&&isSessionCurrent(generation))setCapabilities(value)
    }).catch(()=>{})
    return ()=>controller.abort()
  },[props.roomId,props.ownerId])
  const visible=inspector.request?.key===key&&inspector.propertiesVisible
  const close=()=>{
    setOpened(null)
    if(inspector.request?.key===key)inspector.close()
  }
  useEffect(()=>{
    if(!visible&&opened){
      // Normal object selection or Hide properties retires the private panel.
      // Deferred effect avoids dispatching during an unrelated board event.
      const timer=setTimeout(()=>setOpened(null),0)
      return ()=>clearTimeout(timer)
    }
  },[visible,opened])
  useEffect(()=>{
    return ()=>{if(currentInspector.current.request?.key===key)currentInspector.current.close()}
  },[])
  if(!capabilities?.exact||!capabilities.checked&&!capabilities.plot)return null
  return <>
    <button type="button" className="math-toolbar-btn" aria-label="AI tools" title="AI tools · private to you"
      aria-pressed={visible&&Boolean(opened)}
      onClick={()=>{
        if(visible&&opened){close();return}
        const selection=captureSources(props.api,props.readEquations(),inspector.request?.key??null,capabilities)
        setOpened({selection,generation:getSessionGeneration()})
        inspector.open({key,kind:'math-assistance',title:'AI tools',focusOnOpen:true,reveal:true})
      }}>
      <svg className="icon" width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" data-ai-tools-mark>
        <path d="M2.8 19 7.4 5.7 12 19M4.7 13.4h5.4M14.4 8h4.6M16.7 8v11M14.4 19H19"/>
        <path d="M20.8 2.2v4.8M18.4 4.6h4.8" strokeWidth={1.45}/>
      </svg><span className="math-toolbar-btn-label">AI tools</span>
    </button>
    {visible&&opened&&inspector.host?<Suspense fallback={createPortal(<p className="workspace-inspector-note" role="status">Opening private math workspace…</p>,inspector.host)}>
      <Workspace {...props} selection={opened.selection} sessionGeneration={opened.generation} capabilities={capabilities} host={inspector.host} onClose={close} practiceAvailable={practiceAvailable} onPractice={capture=>visible&&isSessionCurrent(opened.generation)&&launchLivePractice(props.roomCode,capture)}/>
    </Suspense>:null}
  </>
}
