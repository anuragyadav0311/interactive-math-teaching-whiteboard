import { useClassInspection, useClassPresentation } from '../../store/classInspection.ts'
import { blendCamera, usePresentedValue } from '../../store/presentationMotion.ts'
import type { AnnotationEditing } from '../../graph/annotationHistory.ts'
import type { ScenePointer } from '../../graph3d/annotations3d.ts'
import type { SceneAnnotation, SceneAnnotationDraft } from '../../types/graph.ts'
import type { SceneStats } from '../../graph3d/renderTypes.ts'
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { clampCardSize, useCardDrag } from '../../graph/cardPlacement.ts'
import { classifyView, type NamedView } from '../../graph3d/camera.ts'
import type { SliceCurve } from '../../graph3d/crossSection.ts'
import { normalizeSceneTitle, type Scene3DSpec, type SceneCamera } from '../../graph3d/spec.ts'
import { summariseScene } from '../../graph3d/summary.ts'
import { sceneCaptionLines } from '../../services/scene3dRaster.ts'
import type { Graph3DControls } from './Graph3DCanvas.tsx'
import { Graph3DCanvas } from './Graph3DCanvas.tsx'
import { Graph3DAnnotationLayer } from './Graph3DAnnotationLayer.tsx'
import { createPortal } from 'react-dom'
import { InspectorFrame } from '../Inspector/InspectorFrame.tsx'
import { GraphMarkEditor, GraphMarksPanel } from '../Graph/GraphMarksPanel.tsx'
import { MathResultStrip } from '../Graph/MathResultDisplay.tsx'
import { sceneConstructionColor, type SceneConstruction } from '../../graph3d/constructions.ts'
import { useInspector } from '../Inspector/inspectorContext.tsx'
import { CrossSectionPanel } from './CrossSectionPanel.tsx'
import { SceneMathTools } from './SceneMathTools.tsx'
import { ExpandedView } from '../ExpandedView.tsx'
import { Icon } from '../ui/Icon.tsx'
import { IconMenu } from '../ui/IconMenu.tsx'
import type { ConstructionReadout } from '../../graph3d/constructionGeometry.ts'
import type { Attachment3D, PlotInputOwner, SceneAnnotationTool } from '../../tools/drawingTools.ts'
import type { HighlightStroke, StrokeGraphPlacement } from '../../types/board.ts'
import type { BoardProjection, BoardStroke } from '../../graph/boardStrokes.ts'

/**
 * A 3D scene as a board object.
 *
 * Deliberately the same shape as `GraphCard`: a header with a drag handle, a body,
 * a resize corner, and `onPreviewPlacement` / `onCommitPlacement` for the drag. That
 * is not laziness — the placement path is what feeds the store, the socket and undo,
 * and a second implementation of it would be a second set of bugs.
 *
 * What is *not* shared with the 2D card, on purpose:
 *
 * - **The camera is local state.** It is per-client by contract: two people looking
 *   at the same surface from different angles are looking at the same mathematics.
 *   Writing it to the spec on every orbit frame would spam the socket and rewrite the
 *   shared scene, so it stays here and `Reset` returns to the stored camera.
 * - **The drag handle is a separate element from the canvas.** A camera drag and a
 *   card drag are different gestures, and the only reliable way to keep them apart is
 *   for them to be different targets.
 */

const MIN_WIDTH = 240
const MIN_HEIGHT = 180

const CAMERA_PRESETS = [
  { id: 'top', name: 'Top', short: 'Top', axes: 'x–y plane', detail: 'Look down from +z', icon: 'viewTop' },
  { id: 'front', name: 'Front', short: 'Front', axes: 'x–z plane', detail: 'Look from −y', icon: 'viewFront' },
  { id: 'side', name: 'Side', short: 'Side', axes: 'y–z plane', detail: 'Look from +x', icon: 'viewSide' },
  { id: 'isometric', name: 'Isometric', short: 'Iso', axes: 'all three axes', detail: 'Equal viewing angles to x, y and z', icon: 'viewIso' },
] as const

interface Graph3DCardProps {
  spec: Scene3DSpec
  selected: boolean
  canWrite: boolean
  canHighlight: boolean
  annotations: readonly SceneAnnotation[]
  scenePointers: readonly ScenePointer[]
  highlights: readonly { ownerId: string; stroke: HighlightStroke }[]
  boardStrokes: readonly BoardStroke[]
  graphPlacements: readonly StrokeGraphPlacement[]
  boardProjection?: BoardProjection
  currentUserId: string
  canEraseOthers: boolean
  onAddHighlight?: (stroke: HighlightStroke) => void
  onEraseHighlight?: (ownerId: string, strokeId: string) => void
  annotationEditing: AnnotationEditing
  onAddAnnotation: (draft: SceneAnnotationDraft) => void
  onEraseAnnotation: (id: string) => void
  onScenePointer: (pointer: ScenePointer) => void
  zoom: number
  onSelect: (id: string) => void
  onEdit: (id: string) => void
  onRename: (id: string, title: string | undefined, expected: string | undefined) => void
  onDelete: (id: string) => void
  onPreviewParameter: (id: string, name: string, value: number) => void
  onCommitParameter: (id: string, name: string, value: number) => void
  /** A camera the host shared, with a nonce so a repeat of the same pose still applies. */
  remoteCamera?: { camera: SceneCamera; nonce: number; preview?: boolean } | null
  /** True for the host, who is the only one allowed to share a camera. */
  canShareView?: boolean
  onShareView?: (id: string, camera: SceneCamera) => void
  /** Publishes the live camera, for the PDF export. */
  onCameraChange?: (id: string, camera: SceneCamera, userGesture: boolean) => void
  onPreviewPlacement: (id: string, placement: Partial<Scene3DSpec['placement']> | null) => void
  onCommitPlacement: (id: string, placement: Partial<Scene3DSpec['placement']>) => void
  /** The tool the shared toolbar holds, already resolved to its scene form (M8.U4). */
  tool: SceneAnnotationTool | null
  /** Which layer owns plot pointer input, resolved by the shared interaction contract. */
  plotInputOwner?: PlotInputOwner
  /** Draw over graph or attach to surface, chosen once in the toolbar. */
  attachment3D: Attachment3D
  annotationColor?: string
  annotationWidth?: number
  /** Reports the scene as the last surface a gesture touched, so Undo targets it. */
  onNoteTarget?: () => void
  /** Edits `definition.constructions`: live values while a field is being typed. */
  onPreviewConstructions: (id: string, constructions: SceneConstruction[]) => void
  /** The same, committed: revision bump, sync, persistence, export. */
  onCommitConstructions: (id: string, constructions: SceneConstruction[]) => void
  /** Move a slice plane: live while typing, committed on release. */
  onPreviewSliceValue?: (id: string, sliceId: string, value: number) => void
  onCommitSliceValue?: (id: string, sliceId: string, value: number) => void
}

/** Separate the editable title from the grip so a rename never begins a drag.
 * Mount only for writers; permission revocation discards an unsaved draft. */
function SceneNameEditor({summary,title,onRename}:{
  summary:string
  title?:string|null
  onRename:(value:string|undefined,expected:string|undefined)=>void
}) {
  const [draft,setDraft]=useState<{value:string;initial:string;expected:string|undefined}|null>(null)
  const [invalid,setInvalid]=useState(false)
  const closing=useRef(false)
  const errorId=useId()
  const finish=()=>{
    if(!draft||closing.current)return
    const value=normalizeSceneTitle(draft.value)
    if(!value.valid){setInvalid(true);return}
    closing.current=true
    if(draft.value!==draft.initial)onRename(value.title,draft.expected)
    setDraft(null)
  }
  const cancel=()=>{closing.current=true;setDraft(null);setInvalid(false)}
  if(draft)return <form className="graph3d-name-form" onSubmit={event=>{event.preventDefault();finish()}}
    onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>{
      event.stopPropagation()
      if(event.key==='Escape'){event.preventDefault();cancel()}
    }}>
    <input className="graph3d-name-input" aria-label="3D graph name" aria-invalid={invalid}
      aria-describedby={invalid?errorId:undefined} value={draft.value}
      maxLength={160} autoFocus onFocus={event=>event.currentTarget.select()}
      onChange={event=>{setDraft({...draft,value:event.target.value});setInvalid(false)}}
      onBlur={finish} title="Enter to save · Escape to cancel"/>
    {invalid&&<span className="graph3d-name-error" id={errorId} role="alert">Use one line, up to 80 characters.</span>}
  </form>
  return <button type="button" className="graph3d-name graph-card-summary"
    aria-label={'Edit 3D graph name: '+summary} title={summary+' · Click to rename'}
    onPointerDown={event=>event.stopPropagation()}
    onClick={()=>{closing.current=false;setInvalid(false);setDraft({value:summary,initial:summary,expected:title??undefined})}}>
    {summary}
  </button>
}

function clampSize(value: number, minimum: number): number {
  return clampCardSize(value, minimum)
}
export function Graph3DCard({
  spec,
  selected,
  canWrite, canHighlight, annotations, scenePointers, annotationEditing,
  highlights, boardStrokes, graphPlacements, boardProjection, currentUserId, canEraseOthers, onAddHighlight, onEraseHighlight,
  onAddAnnotation, onEraseAnnotation, onScenePointer,
  zoom,
  onSelect,
  onEdit,
  onRename,
  onDelete,
  onPreviewParameter,
  onCommitParameter,
  remoteCamera,
  canShareView,
  onShareView,
  onCameraChange,
  onPreviewPlacement,
  onCommitPlacement,
  tool,
  plotInputOwner,
  attachment3D,
  annotationColor = '#2563eb',
  annotationWidth = 3,
  onNoteTarget,
  onPreviewConstructions,
  onCommitConstructions,
  onPreviewSliceValue,
  onCommitSliceValue,
}: Graph3DCardProps) {
  const controls = useRef<Graph3DControls | null>(null)
  const drag = useCardDrag({
    id: spec.id,
    placement: spec.placement,
    zoom,
    canWrite,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    onSelect,
    onPreview: onPreviewPlacement,
    onCommit: onCommitPlacement,
  })

  const [localCamera, setLocalCamera] = useState<SceneCamera>(spec.presentationCamera ?? spec.definition.camera)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [sceneStats, setSceneStats] = useState<SceneStats>()
  const geometryMessage = sceneStats?.errors[0]?.message ??
    (sceneStats?.budgetExceeded ? 'Drawing limit reached. Reduce the scene resolution or remove a slice.'
      : sceneStats?.issues.includes('resolution') ? 'Some detail could not be resolved at this resolution.'
      : sceneStats?.issues.includes('numeric-range') ? 'Some coordinates exceed the drawing range.'
      : sceneStats?.emptyObjectIds.length ? 'No drawable samples found for an object in this scene.' : null)
  const [slices, setSlices] = useState<SliceCurve[]>([])
  /*
    The scene's maths and cross-section settings live in the one workspace
    inspector, so the card keeps its plot, camera and playback, and a teacher's
    controls never sit on top of the surface they are studying.
  */
  const inspector = useInspector()
  const [inspectorTab, setInspectorTab] = useState<'math' | 'view' | 'marks'>('math')
  const [selectedMarkId, setSelectedMarkId] = useState<string | null>(null)
  const [markStatusHost, setMarkStatusHost] = useState<HTMLDivElement | null>(null)
  const selectedMark = annotations.find(mark => mark.id === selectedMarkId)
  const sceneKey = `scene:${spec.id}`
  const inspectorOpen = inspector.request?.key === sceneKey
  const mathOpen = inspectorOpen && inspectorTab === 'math'
  const marksOpen = inspectorOpen && inspectorTab === 'marks'
  const setMathOpen = (next: boolean | ((open: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(mathOpen) : next
    if (value) {
      setInspectorTab('math')
      inspector.open({ key: sceneKey, kind: 'graph-3d', title: summary, reveal: true })
    } else if (inspectorOpen) {
      inspector.close()
    }
  }
  const [selectedSliceId, setSelectedSliceId] = useState<string | null>(null)
  const [constructionReadouts, setConstructionReadouts] = useState<readonly ConstructionReadout[]>([])
  const stripEntries = constructionReadouts.flatMap(readout => {
    const construction = spec.definition.constructions?.find(item => item.id === readout.id && item.visible)
    return construction ? [{ readout, color: sceneConstructionColor(construction) }] : []
  })
  const [parameterPreview, setParameterPreview] = useState(false)
  /**
   * Whether the viewer has taken manual control of their own camera.
   *
   * A shared camera applies only while this is false. The moment someone orbits,
   * pans, zooms or picks a preset they have expressed an intent that outranks the
   * host's, and silently snapping them back would make the card unusable during a
   * demonstration. "Follow" re-attaches.
   */
  const classInspection=useClassInspection()
  const [detachedAt,setDetachedAt]=useState<number|null>(null)
  const detached=detachedAt===classInspection.epoch
  const setDetached=(value:boolean)=>setDetachedAt(value?classInspection.epoch:null)

  const summary = summariseScene(spec)
  const previousSelection = useRef(false)
  useEffect(() => {
    if (selected && !previousSelection.current && inspector.request?.key !== sceneKey) {
      setInspectorTab('view')
      inspector.open({ key: sceneKey, kind: 'graph-3d', title: summary })
    }
    previousSelection.current = selected
  }, [selected, sceneKey, summary, inspector.open, inspector.request?.key])

  /**
   * A description of the mathematics, for anyone who cannot see the canvas.
   *
   * The same strings the PDF prints, so the accessible description and the printed
   * caption cannot disagree. This is the non-3D fallback the brief asks for: a
   * canvas is opaque to a screen reader, and an equation is not.
   */
  const descriptionId = `${spec.id}-description`
  const description = sceneCaptionLines(spec).join('. ')

  /**
   * Which camera to draw from, derived rather than synchronised.
   *
   * A shared camera wins while the viewer has not taken control. Deriving it here
   * instead of copying it into state in an effect avoids a second render per shared
   * frame — and avoids the subtle bug where a fast sequence of shared poses races
   * the effect that applies them.
   */
  const teacherView = remoteCamera?.camera ?? spec.presentationCamera
  const targetCamera = !detached && teacherView ? teacherView : localCamera
  const camera = usePresentedValue(targetCamera, !canShareView && !detached && remoteCamera?.preview === true, blendCamera, !canShareView && !detached && Boolean(onShareView))
  const followingClass = !canShareView && !detached && Boolean(onShareView)
  const explore = () => { setLocalCamera(camera); setDetached(true) }
  const follow = () => { setLocalCamera(teacherView ?? spec.definition.camera); setDetached(false) }
  const privateView = detached && !canShareView
  // PDF and overlays use the same presented camera even when it came from the host.
  useEffect(() => { onCameraChange?.(spec.id, camera, false) }, [camera, spec.id, onCameraChange])

  const nudge = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!canWrite) return
    const step = event.shiftKey ? 24 : 8
    let dx = 0
    let dy = 0
    if (event.key === 'ArrowLeft') dx = -step
    else if (event.key === 'ArrowRight') dx = step
    else if (event.key === 'ArrowUp') dy = -step
    else if (event.key === 'ArrowDown') dy = step
    else return
    event.preventDefault()
    const placement = {
      x: Math.round(spec.placement.x + dx),
      y: Math.round(spec.placement.y + dy),
    }
    onPreviewPlacement(spec.id, placement)
    onCommitPlacement(spec.id, placement)
  }

  const resizeByKeys = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!canWrite) return
    const step = event.shiftKey ? 24 : 8
    let dw = 0
    let dh = 0
    if (event.key === 'ArrowLeft') dw = -step
    else if (event.key === 'ArrowRight') dw = step
    else if (event.key === 'ArrowUp') dh = -step
    else if (event.key === 'ArrowDown') dh = step
    else return
    event.preventDefault()
    const placement = {
      width: clampSize(spec.placement.width + dw, MIN_WIDTH),
      height: clampSize(spec.placement.height + dh, MIN_HEIGHT),
    }
    onPreviewPlacement(spec.id, placement)
    onCommitPlacement(spec.id, placement)
  }

  const view = (name: NamedView) => { if(!followingClass)controls.current?.setNamedView(name) }
  const namedView = classifyView(camera)
  const fit = () => { if(!followingClass)controls.current?.fitToScene() }
  const reset = () => { if(!followingClass)controls.current?.resetCamera() }
  const projection = camera.projection
  const presentation=useClassPresentation()
  const [localExpanded,setLocalExpanded]=useState(false)
  const sharedExpansion=presentation.connected&&(canShareView || followingClass)
  const expanded=sharedExpansion ? presentation.state.expandedGraphId===spec.id : localExpanded
  const setExpanded=(value:boolean)=>{
    if(canShareView&&presentation.connected)presentation.expand(value?spec.id:null)
    else { if(followingClass)explore();setLocalExpanded(value) }
  }

  const card = (
    <article
      className={`graph-card graph3d-card${selected ? ' is-selected' : ''}${canWrite ? '' : ' is-readonly'}${expanded ? ' is-expanded' : ''}`}
      style={{
        width: spec.placement.width,
        height: spec.placement.height,
        transform: `scale(${zoom > 0 ? zoom : 1})`,
        transformOrigin: 'top left',
        zIndex: spec.placement.zIndex,
      }}
      data-graph3d-card={spec.id}
      data-graph3d-private={privateView || undefined}
      data-plot-input={plotInputOwner ?? (tool ? 'annotation' : 'canvas')}
      data-graph3d-status={status}
      data-graph3d-view={namedView ?? 'free'}
      data-graph3d-projection={camera.projection}
      aria-label={`3D graph: ${summary}`}
      aria-describedby={descriptionId}
      onPointerDown={(event) => {
        event.stopPropagation()
        onSelect(spec.id)
      }}
    >
      <p className="visually-hidden" id={descriptionId}>
        {description}
      </p>

      <header className="graph-card-header">
        <div className="graph3d-title-area">
          <button type="button" className="graph-drag-handle" disabled={!canWrite}
            aria-label={`Move 3D graph ${summary}. Use arrow keys to nudge.`}
            onPointerDown={(event) => drag.start(event, 'move')}
            onPointerMove={drag.move} onPointerUp={drag.finish}
            onPointerCancel={drag.cancel} onLostPointerCapture={drag.cancel} onKeyDown={nudge}>
            <Icon name="grip" size={13} />
          </button>
          {canWrite?<SceneNameEditor summary={summary} title={spec.title}
            onRename={(value,expected)=>onRename(spec.id,value,expected)}/>:
            <span className="graph3d-name graph-card-summary" title={summary}>{summary}</span>}
        </div>
        <div className="graph-card-actions">
          <div className="graph3d-view-presets" role="group" aria-label="Camera views">
            {CAMERA_PRESETS.map(preset => {
              const description = preset.axes + '. ' + preset.detail + '.'
              const descriptionId = spec.id + '-camera-' + preset.id
              return (
                <button key={preset.id} type="button" className="graph-mini-btn is-icon graph3d-view-button"
                  aria-label={preset.name + ' view'} aria-describedby={descriptionId}
                  aria-pressed={namedView === preset.id}
                  disabled={followingClass}
                  title={preset.name + ' view · ' + description}
                  onClick={() => view(preset.id)}>
                  <Icon name={preset.icon} size={17} />
                  <span className="graph3d-view-short" aria-hidden="true">{preset.short}</span>
                  <span className="visually-hidden" id={descriptionId}>{description}</span>
                </button>
              )
            })}
          </div>
          <div className="graph3d-compact-views">
            <IconMenu
              triggerLabel="Camera views"
              triggerIcon="viewIso"
              triggerText="Views"
              triggerClassName="graph-mini-btn is-icon graph3d-camera-trigger"
              onSelect={(id) => {
                if (id === 'fit') fit()
                else if (id === 'reset') reset()
                else {
                  const preset = CAMERA_PRESETS.find(item => item.id === id)
                  if (preset) view(preset.id)
                }
              }}
              items={[
                ...CAMERA_PRESETS.map(preset => ({
                  id: preset.id,
                  label: preset.name + ' view · ' + preset.axes,
                  icon: preset.icon,
                  checked: namedView === preset.id,
                  current: namedView === preset.id,
                  disabled: followingClass,
                })),
                { id: 'fit', label: 'Fit the 3D scene to its range', icon: 'fit', separatorBefore: true, disabled: followingClass },
                { id: 'reset', label: 'Reset the 3D camera', icon: 'reset', disabled: followingClass },
              ]}
            />
          </div>
          {/*
            Visible zoom. The wheel, the keyboard and a pinch all reach the same
            renderer method, but a control you can see is how someone discovers
            that a 3D card zooms at all — and it is the only way to zoom without
            a wheel or a second finger.
          */}
          <button
            type="button"
            className="graph-mini-btn is-icon"
            aria-label="Zoom in"
            title="Zoom in (or press +)"
            disabled={followingClass} onClick={() => controls.current?.zoomBy(1 / 1.2)}
          >
            <Icon name="zoomIn" size={15} />
          </button>
          <button
            type="button"
            className="graph-mini-btn is-icon"
            aria-label="Zoom out"
            title="Zoom out (or press −)"
            disabled={followingClass} onClick={() => controls.current?.zoomBy(1.2)}
          >
            <Icon name="zoomOut" size={15} />
          </button>
          <button
            type="button"
            className="graph-mini-btn is-icon graph3d-wide-action"
            aria-label="Fit the 3D scene to its range"
            title="Frame the whole scene"
            disabled={followingClass} onClick={fit}
          >
            <Icon name="fit" size={15} />
          </button>
          <button
            type="button"
            className="graph-mini-btn is-icon graph3d-wide-action"
            aria-label="Reset the 3D camera"
            title="Reset to the starting camera (or press 0)"
            disabled={followingClass} onClick={reset}
          >
            <Icon name="reset" size={15} />
          </button>
          <IconMenu
            triggerLabel="More 3D graph actions"
            triggerTitle="More 3D graph actions"
            triggerClassName="graph-mini-btn is-icon"
            onSelect={(id) => {
              if (id === 'expand') setExpanded(!expanded)
              else if (id === 'marks') {
                setInspectorTab('marks')
                inspector.open({ key: sceneKey, kind: 'graph-3d', title: summary, reveal: true, focusOnOpen: true })
              }
              else if (id === 'math') setMathOpen((open) => !open)
              else if (id === 'view') { setInspectorTab('view'); inspector.open({ key: sceneKey, kind: 'graph-3d', title: summary, reveal: true }) }
              else if (id === 'edit') onEdit(spec.id)
              else if (id === 'delete') onDelete(spec.id)
            }}
            items={[
              {
                id: 'expand',
                label: expanded ? 'Exit full screen' : 'Expand to full screen',
                icon: expanded ? 'collapse' : 'expand',
                checked: expanded,
              },
              { id: 'marks', label: 'Marks', icon: 'pen' as const, checked: marksOpen },
              { id: 'math', label: 'Math tools', icon: 'function' as const, checked: mathOpen },
              { id: 'view', label: 'View properties', icon: 'projection' as const, checked: inspectorOpen && inspectorTab === 'view' },
              ...(canWrite
                ? [{ id: 'edit', label: 'Edit 3D graph', icon: 'pencil' as const }]
                : []),
              ...(canWrite
                ? [
                    {
                      id: 'delete',
                      label: 'Delete 3D graph',
                      icon: 'trash' as const,
                      danger: true,
                      separatorBefore: true,
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </header>

      {followingClass ? <button type="button" className="graph-follow-teacher" onPointerDown={event=>event.stopPropagation()} onClick={explore}>Following class · Explore privately</button> : null}
      {privateView ? <button type="button" className="graph-follow-teacher" onPointerDown={event=>event.stopPropagation()} onClick={follow}>Private view · Follow class</button> : null}
      <div className={`graph3d-body${!canWrite && slices.length > 0 ? ' has-cross' : ''}`} data-graph3d-body>
        <Graph3DCanvas
          priority={expanded}
          allowAutoFit={!teacherView}
          canNavigate={!followingClass}
          classHover={followingClass && classInspection.marker?.graphId===spec.id && classInspection.marker.revision===(spec.meta?.revision??0)?classInspection.marker.point:null}
          onClassHover={classInspection.host && plotInputOwner==='canvas'?(point,pinned)=>classInspection.offer({graphId:spec.id,revision:spec.meta?.revision??0,point,...(pinned?{pinned:true}:{})}):undefined}
          classPinned={classInspection.marker?.pinned===true}
          ref={controls}
          boardZoom={zoom}
          definition={spec.definition}
          renderAnnotations={(viewport) => (
            <Graph3DAnnotationLayer sceneId={spec.id} definition={spec.definition} camera={viewport.camera??camera}
              placement={spec.placement} boardStrokes={privateView ? [] : boardStrokes} graphPlacements={graphPlacements}
              boardProjection={expanded ? undefined : boardProjection}
              viewport={viewport}
              selectedId={marksOpen ? selectedMarkId : null} statusHost={marksOpen ? markStatusHost : null}
              tool={privateView && attachment3D !== 'surface' && tool !== 'laser' && tool !== 'highlight' ? null : tool} mode={attachment3D === 'surface' ? 'surface' : 'view'}
              color={annotationColor} width={annotationWidth}
              canWrite={canWrite} canHighlight={canHighlight} marks={privateView ? annotations.filter(mark => mark.coordinateSpace === 'scene-surface') : annotations} pointers={scenePointers}
              highlights={highlights} currentUserId={currentUserId} canEraseOthers={canEraseOthers}
              onAddHighlight={onAddHighlight} onEraseHighlight={onEraseHighlight}
              editing={annotationEditing}
              onAdd={(draft) => { onNoteTarget?.(); onAddAnnotation(draft) }}
              onErase={onEraseAnnotation}
              onPointer={(pointer) => { onNoteTarget?.(); onScenePointer(pointer) }}
              onClose={() => { if (marksOpen) inspector.close() }} />
          )}
          interactive={parameterPreview}
          camera={camera}
          onPresetPreview={canShareView?next=>onCameraChange?.(spec.id,next,true):undefined}
          onCameraChange={(next, source) => {
            if(followingClass&&!source)return
            setLocalCamera(next)
            if (!source) setDetached(true)
            onCameraChange?.(spec.id, next, !source)
          }}
          onPick={() => {}}
          onStatus={setStatus}
          onBuilt={setSceneStats}
          onSlices={setSlices}
          onConstructionReadouts={setConstructionReadouts}
          emphasisSliceId={selectedSliceId}
        />
        {geometryMessage && (
          <p className="graph3d-empty" role="status">
            {geometryMessage}
          </p>
        )}
        {/*
          A viewer has no inspector (it is write-gated), but a slice is still a
          result they are meant to read: without this they would see the plane
          in the scene and nothing of the section it cuts. Writers read the same
          panel from the inspector's View category.
        */}
        {!canWrite && !inspectorOpen && slices.length > 0 ? (
          <CrossSectionPanel
            slices={slices}
            labelFor={(curve) => `${curve.axis} = ${Number(curve.value.toFixed(2))}`}
            selectedSliceId={selectedSliceId}
            onSelectSlice={(sliceId) =>
              setSelectedSliceId((current) => (current === sliceId ? null : sliceId))
            }
            range={spec.definition.range}
            canEdit={false}
          />
        ) : null}
      </div>
      <MathResultStrip entries={stripEntries} scrollable reserveSpace={spec.definition.constructions?.some(item => item.kind !== 'patch') ?? false} />

      {inspectorOpen && inspector.host
        ? createPortal(
          <InspectorFrame
            kind="3D scene"
            title={summary}
            tabs={[
              { id: 'math', label: 'Math' },
              { id: 'view', label: 'View' },
              { id: 'marks', label: 'Marks' },
            ]}
            active={inspectorTab}
            onTab={(id) => setInspectorTab(id as 'math' | 'view' | 'marks')}
            onClose={() => setMathOpen(false)}
            focusOnOpen={inspector.request?.focusOnOpen}
          >
            {inspectorTab === 'math' ? (
              <>
                <SceneMathTools
                  spec={spec}
                  readouts={constructionReadouts}
                  canWrite={canWrite}
                  onPreview={(constructions) => onPreviewConstructions(spec.id, constructions)}
                  onCommit={(constructions) => onCommitConstructions(spec.id, constructions)}
                />
                {spec.definition.parameters.length > 0 ? (
                  <div className="graph3d-parameters" role="group" aria-label="Parameters">
                    {spec.definition.parameters.map((parameter) => {
                      const minimum = parameter.min ?? -5
                      const maximum = parameter.max ?? 5
                      const step = parameter.step ?? 0.1
                      const live = parameter.value
                      return (
                        <label className="graph3d-parameter" key={parameter.name}>
                          <span className="graph3d-parameter-name">{parameter.name}</span>
                          <input
                            type="range"
                            min={minimum}
                            max={maximum}
                            step={step}
                            value={live}
                            disabled={!canWrite}
                            aria-label={`Parameter ${parameter.name}`}
                            onChange={(event) => {
                              if (!canWrite) return
                              const value = Number(event.target.value)
                              // Preview only: no revision bump, no network. A drag
                              // would otherwise emit a write per pixel.
                              setParameterPreview(true)
                              onPreviewParameter(spec.id, parameter.name, value)
                            }}
                            onPointerUp={(event) => {
                              if (!canWrite) return
                              setParameterPreview(false)
                              onCommitParameter(
                                spec.id,
                                parameter.name,
                                Number((event.target as HTMLInputElement).value),
                              )
                            }}
                            onPointerCancel={() => setParameterPreview(false)}
                            onBlur={() => setParameterPreview(false)}
                            onKeyUp={(event) => {
                              if (!canWrite) return
                              setParameterPreview(false)
                              onCommitParameter(
                                spec.id,
                                parameter.name,
                                Number((event.target as HTMLInputElement).value),
                              )
                            }}
                          />
                          <span className="graph3d-parameter-value">{live.toFixed(2)}</span>
                        </label>
                      )
                    })}
                  </div>
                ) : null}
              </>
            ) : null}
            {inspectorTab === 'view' ? (
              <>
          <button
            type="button"
            className="workspace-inspector-action"
            aria-label={
              projection === 'perspective' ? 'Switch to orthographic' : 'Switch to perspective'
            }
            aria-pressed={projection === 'orthographic'}
            disabled={followingClass}
            // The difference is not obvious from a picture, so it is stated where the
            // control is rather than left to a manual.
            title={
              projection === 'perspective'
                ? 'Perspective: nearer things look larger, as the eye sees them. Switch to orthographic to compare and measure.'
                : 'Orthographic: parallel lines stay parallel, so equal lengths look equal. Use it to compare and measure; use perspective for depth.'
            }
            aria-description={
              projection === 'perspective'
                ? 'Perspective projection: distance affects size.'
                : 'Orthographic projection: distance does not affect size, so measurements compare.'
            }
            onClick={() =>
              controls.current?.setProjection(projection === 'perspective' ? 'orthographic' : 'perspective')
            }
          >
            <Icon name="projection" size={15} />
            {/* The mode name stays in the accessible text: the icon alone cannot
                say which projection is on, and it is the state the room reads. */}
            <span>{projection === 'perspective' ? 'Perspective projection' : 'Orthographic projection'}</span>
          </button>
              {canShareView && onShareView ? <button type="button" className="workspace-inspector-action" onClick={() => onShareView(spec.id, camera)}><Icon name="share" size={14} />Sync view with everyone</button> : null}
              {followingClass ? <button type="button" className="workspace-inspector-action" onClick={explore}><Icon name="eye" size={14} />Explore privately</button> : null}
              {privateView ? <button type="button" className="workspace-inspector-action" onClick={follow}><Icon name="follow" size={14} />Follow shared view</button> : null}
              {slices.length > 0 ? (
                <CrossSectionPanel
                  slices={slices}
                  // The plane equation is the whole caption: a reader needs to know which
                  // slice they are looking at, and the axis they are *not* seeing.
                  labelFor={(curve) => `${curve.axis} = ${Number(curve.value.toFixed(2))}`}
                  selectedSliceId={selectedSliceId}
                  onSelectSlice={(sliceId) =>
                    setSelectedSliceId((current) => (current === sliceId ? null : sliceId))
                  }
                  range={spec.definition.range}
                  canEdit={canWrite}
                  onPreviewSliceValue={
                    onPreviewSliceValue ? (sliceId, value) => onPreviewSliceValue(spec.id, sliceId, value) : undefined
                  }
                  onCommitSliceValue={
                    onCommitSliceValue ? (sliceId, value) => onCommitSliceValue(spec.id, sliceId, value) : undefined
                  }
                />
              ) : (
                <p className="workspace-inspector-note">
                  No cross-sections yet. Use Edit 3D graph to add one. Its plane equation will appear here.
                </p>
              )}
              </>
            ) : null}
            {marksOpen && (
              <GraphMarksPanel marks={annotations} selected={selectedMark?.id ?? null} canWrite={canWrite}
                onSelect={(id) => { setSelectedMarkId(id); if (id) onNoteTarget?.() }}>
                {selectedMark && <GraphMarkEditor key={selectedMark.id} mark={selectedMark}
                  pending={annotationEditing.isPending(selectedMark.id)} readOnly={!annotationEditing.canManage(selectedMark)}
                  status={<div className="workspace-mark-status" ref={setMarkStatusHost} />}
                  onEdit={(before, draft) => { onNoteTarget?.(); annotationEditing.edit(before, draft) }}
                  onDelete={() => { onNoteTarget?.(); onEraseAnnotation(selectedMark.id) }} />}
              </GraphMarksPanel>
            )}
          </InspectorFrame>,
          inspector.host,
        )
        : null}

      {canWrite && (
        <button
          type="button"
          className="graph-resize-handle"
          aria-label="Resize 3D graph. Use arrow keys with Shift to resize."
          onPointerDown={(event) => drag.start(event, 'resize')}
          onPointerMove={drag.move}
          onPointerUp={drag.finish}
          onPointerCancel={drag.cancel}
          onLostPointerCapture={drag.cancel}
          onKeyDown={resizeByKeys}
        />
      )}
    </article>
  )

  // Expanded, the article is lifted out of the board's transformed layer into a
  // real dialog, so it is positioned against the window and not the board zoom.
  return expanded ? (
    <ExpandedView
      label="Expanded 3D graph"
      graphId={spec.id}
      onClose={() => setExpanded(false)}
      laser={{ active: tool === 'laser', enabled: canHighlight }}
      canWrite={canWrite}
    >
      {card}
    </ExpandedView>
  ) : card
}

