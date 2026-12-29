import { generateLessonImageId } from '../../services/lessonFiles.ts'
import type { ScenePointer } from '../../graph3d/annotations3d.ts'
import { boardStrokeFromElement, graphPlacements, type BoardStroke } from '../../graph/boardStrokes.ts'
import { BoardHighlightDraftContext, createBoardHighlightDraft } from '../../graph/boardHighlightDraft.ts'
import type { AnnotationEditing } from '../../graph/annotationHistory.ts'
import type { Scene3DSpec, SceneCamera } from '../../graph3d/spec.ts'
import type { SceneConstruction } from '../../graph3d/constructions.ts'
import { Excalidraw, MainMenu, getSceneVersion, mutateElement, sceneCoordsToViewportCoords, viewportCoordsToSceneCoords } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react'
import type {
  EquationObject,
  HighlightLayerMap,
  HighlightStroke,
} from '../../types/board.ts'
import { EquationBoardLayer } from '../Equation/EquationBoardLayer.tsx'
import { BoardWorkspaceDialog } from './BoardWorkspaceDialog.tsx'
import { useInspector } from '../Inspector/inspectorContext.tsx'
import { WorkspaceBoardMenu, type BoardMenuAction } from './WorkspaceBoardMenu.tsx'
import { GraphBoardLayer } from '../Graph/GraphBoardLayer.tsx'
import type { Notice } from '../../store/notifications.ts'
import { boardToolFor, mirroredTool } from '../../tools/drawingTools.ts'
import type { Attachment2D, Attachment3D, DrawingTarget, PrimaryTool } from '../../tools/drawingTools.ts'
import type {
  AnyAnnotationDraft,
  AnyGraphSpec,
  AnyGraphAnnotation,
  GraphConstruction,
  GraphSpec,
  GraphView,
} from '../../types/graph.ts'
import { CursorLayer } from './CursorLayer.tsx'
import type { CursorMap, CursorPointer } from '../../store/cursors.ts'
import { Icon } from '../ui/Icon.tsx'
import { BoardLaserOverlay, LaserCollaborationContext, type LaserGestureBatch, type RemoteLaserTrail } from './BoardLaserOverlay.tsx'
import { HighlightOverlay } from './HighlightOverlay.tsx'
import type { SceneElements } from './whiteboardSync.ts'

const PracticeBoardMenu=import.meta.env.VITE_INKPLOT_ASSISTANCE_UI==='1'?lazy(()=>import('../../assistance/PracticeBoardMenu.tsx')):null

interface ExcalidrawWrapperProps {
  viewModeEnabled?: boolean
  /**
   * Whether a read-only participant may point with the laser.
   *
   * The laser is the one Excalidraw tool that draws a transient trail instead of
   * an element, so it is the only interaction a non-writer gets. The teacher can
   * take it away per student; `can_highlight` is the permission that carries it.
   */
  canUseLaser?: boolean
  /**
   * Whether this participant may change the board.
   *
   * A non-writer with the laser still needs a live tool, and Excalidraw's view
   * mode swallows every drag for panning, so the board runs in "pointer mode":
   * no view mode, no editing UI, laser forced.
   */
  canEdit?: boolean
  roomCode?: string
  isCollaborating?: boolean
  notices?: readonly Notice[]
  onDismissNotice?: (id: string) => void
  desync?: {
    kind: 'lost' | 'conflict'
    serverElements: unknown[]
    serverVersion?: number
  } | null
  canRecoverDesync?: boolean
  onReloadFromServer?: () => void
  onUploadLocalBoard?: () => void
  onRetrySync?: () => void
  excalidrawAPI: ExcalidrawImperativeAPI | null
  currentUserId: string
  isHighlightActive: boolean
  canHighlight: boolean
  eraseActive?: boolean
  canEraseOthers?: boolean
  onErasePeerStroke?: (ownerId: string, strokeId: string) => void
  showClassHighlights: boolean
  activeHighlightColor: string
  activeHighlightWidth?: number
  highlightMap: HighlightLayerMap
  equations: EquationObject[]
  graphs: readonly AnyGraphSpec[]
  scenePointers: readonly ScenePointer[]
  onScenePointer: (pointer: ScenePointer) => void
  graphAnnotations: readonly AnyGraphAnnotation[]
  onAddGraphAnnotation: (draft: AnyAnnotationDraft) => void
  onEraseGraphAnnotation: (annotationId: string) => void
  annotationEditing: AnnotationEditing
  canEditGraphs: boolean
  selectedGraphId: string | null
  onSelectGraph: (id: string | null) => void
  onEditGraph: (id: string) => void
  onDeleteGraph: (id: string) => void
  onResetGraphView: (id: string) => void
  onPreviewGraphPlacement: (id: string, placement: Partial<GraphSpec['placement']> | null) => void
  onCommitScene3DPlacement: (id: string, placement: Partial<Scene3DSpec['placement']>) => void
  onPreviewScene3DPlacement: (id: string, placement: Partial<Scene3DSpec['placement']> | null) => void
  onEditScene3D: (id: string) => void
  onRenameScene3D: (id: string, title: string | undefined, expected: string | undefined) => void
  remoteCameras: Record<string, { camera: SceneCamera; nonce: number; preview?: boolean }>
  canShareScene3DView: boolean
  onShareScene3DView: (id: string, camera: SceneCamera) => void
  onScene3DCameraChange: (id: string, camera: SceneCamera, userGesture: boolean) => void
  onPreviewScene3DParameter: (id: string, name: string, value: number) => void
  onCommitScene3DParameter: (id: string, name: string, value: number) => void
  onCommitGraphPlacement: (id: string, placement: Partial<GraphSpec['placement']>) => void
  onPreviewGraphView: (id: string, view: GraphView) => void
  onCommitGraphView: (id: string, view: GraphView) => void
  /** This client's own window per graph; empty means "use the shared one". */
  localGraphViews: Record<string, GraphView>
  /** The last window the host shared, so a card can offer "Follow". */
  sharedGraphViews: Record<string, GraphView>
  canShareGraphView: boolean
  onShareGraphView: (id: string) => void
  onFollowGraphView: (id: string) => void
  onPreviewGraphParameter: (id: string, name: string, value: number) => void
  onCommitGraphParameter: (id: string, name: string, value: number) => void
  onPreviewGraphConstructions: (id: string, constructions: GraphConstruction[]) => void
  onCommitGraphConstructions: (id: string, constructions: GraphConstruction[]) => void
  onPreviewSceneConstructions: (id: string, constructions: SceneConstruction[]) => void
  onCommitSceneConstructions: (id: string, constructions: SceneConstruction[]) => void
  onPreviewScene3DSliceValue: (id: string, sliceId: string, value: number) => void
  onCommitScene3DSliceValue: (id: string, sliceId: string, value: number) => void
  /** Graph-scoped undo, kept apart from Excalidraw's own history. */
  canUndoGraph: boolean
  canRedoGraph: boolean
  undoGraphLabel: string | null
  redoGraphLabel: string | null
  onUndoGraph: () => void
  onRedoGraph: () => void
  /** Graph id → message for a write the server refused as stale. */
  graphConflicts: Record<string, string>
  onDownloadGraphDraft?: (id: string) => void
  onResolveGraphConflict: (id: string) => void
  onDismissGraphConflict: (id: string) => void
  onUpdateMyHighlights: (nextStrokes: HighlightStroke[]) => void
  /** Operation-based highlighter commit (M8.S3, race-safe). */
  onAddMyHighlightStroke?: (stroke: HighlightStroke) => void
  /** Shared transient laser batch in board-scene coordinates (owner issue 21). */
  onLaserGesture?: (gesture: LaserGestureBatch) => void
  /** Remote laser trails, in board-scene coordinates with arrival times. */
  remoteLaserTrails?: RemoteLaserTrail[]
  onPreviewEquationMove: (id: string, x: number, y: number) => void
  onCommitEquationUpdate: (
    id: string,
    patch: Partial<Omit<EquationObject, 'id' | 'type'>>,
  ) => void
  onEditEquation: (equation: EquationObject) => void
  onDeleteEquation: (id: string) => void
  onExcalidrawAPI?: (api: ExcalidrawImperativeAPI) => void
  onSceneChange?: (elements: SceneElements) => void
  /** Other participants' cursors, already filtered and idle-pruned. */
  cursors: CursorMap
  /** Scene-coordinate pointer position, for sharing this participant's cursor. */
  onPointerUpdate?: (pointer: CursorPointer) => void
  /** Board colour scheme; follows the app theme so the board is not a bright island. */
  theme?: 'light' | 'dark'
  /** The one tool chosen in the primary toolbar, shared with the graph layers (M8.U4). */
  tool: PrimaryTool
  /** Adopt a tool the participant selected in the native Excalidraw toolbar. */
  onSelectTool: (tool: PrimaryTool) => void
  /** The mathematics accessories island rendered in Excalidraw's top-right slot. */
  mathTools?: ReactNode
  attachment2D: Attachment2D
  attachment3D: Attachment3D
  annotationColor: string
  annotationWidth: number
  /** Adopt the pen colour and width chosen in Excalidraw's properties panel. */
  onNativeStyle: (color: string, width: number) => void
  /** The surface a gesture last touched, so the toolbar's Undo targets it. */
  onNoteTarget: (target: DrawingTarget) => void
  /** Opens the consolidated Export board dialog from the main menu. */
  onOpenExport?: () => void
  /** Only authorized roles see the export entry, preserving the old gate. */
  canExportBoard?: boolean
  /** Opens the confirmation dialog for clearing the complete board. */
  onRequestClearBoard?: () => void
  canClearBoard?: boolean
  isFocusMode?: boolean
  onToggleFocusMode?: () => void
  isSidebarOpen?: boolean
  onToggleSidebar?: () => void
}

export default function ExcalidrawWrapper({
  viewModeEnabled = false,
  canUseLaser = true,
  canEdit = true,
  roomCode,
  isCollaborating = false,
  notices = [],
  onDismissNotice,
  desync = null,
  canRecoverDesync = false,
  onReloadFromServer,
  onUploadLocalBoard,
  onRetrySync,
  excalidrawAPI,
  currentUserId,
  isHighlightActive,
  canHighlight,
  eraseActive = false,
  canEraseOthers = false,
  onErasePeerStroke,
  showClassHighlights,
  activeHighlightColor,
  activeHighlightWidth = 14,
  highlightMap,
  equations,
  graphs,
  scenePointers,
  onScenePointer,
  graphAnnotations,
  onAddGraphAnnotation,
  onEraseGraphAnnotation,
  annotationEditing,
  canEditGraphs,
  selectedGraphId,
  onSelectGraph,
  onEditGraph,
  onDeleteGraph,
  onResetGraphView,
  onPreviewGraphPlacement,
  onCommitScene3DPlacement,
  onPreviewScene3DPlacement,
  onEditScene3D,
  onRenameScene3D,
  remoteCameras,
  canShareScene3DView,
  onShareScene3DView,
  onScene3DCameraChange,
  onPreviewScene3DParameter,
  onCommitScene3DParameter,
  onCommitGraphPlacement,
  onPreviewGraphView,
  onCommitGraphView,
  localGraphViews,
  sharedGraphViews,
  canShareGraphView,
  onShareGraphView,
  onFollowGraphView,
  onPreviewGraphParameter,
  onCommitGraphParameter,
  onPreviewGraphConstructions,
  onCommitGraphConstructions,
  onPreviewSceneConstructions,
  onCommitSceneConstructions,
  onPreviewScene3DSliceValue,
  onCommitScene3DSliceValue,
  canUndoGraph,
  canRedoGraph,
  undoGraphLabel,
  redoGraphLabel,
  onUndoGraph,
  onRedoGraph,
  graphConflicts,
  onDownloadGraphDraft,
  onResolveGraphConflict,
  onDismissGraphConflict,
  onUpdateMyHighlights,
  onAddMyHighlightStroke,
  onLaserGesture,
  remoteLaserTrails,
  onPreviewEquationMove,
  onCommitEquationUpdate,
  onEditEquation,
  onDeleteEquation,
  onExcalidrawAPI,
  onSceneChange,
  cursors,
  onPointerUpdate,
  theme = 'light',
  tool,
  onSelectTool,
  mathTools,
  attachment2D,
  attachment3D,
  annotationColor,
  annotationWidth,
  onNativeStyle,
  onNoteTarget,
  onOpenExport,
  canExportBoard = false,
  onRequestClearBoard,
  canClearBoard = false,
  isFocusMode = false,
  onToggleFocusMode,
  isSidebarOpen = false,
  onToggleSidebar,
}: ExcalidrawWrapperProps) {
  // Discarding local work is destructive and sits next to two safe buttons, so
  // it takes a second, explicitly labelled click. Arming is keyed to the exact
  // conflict being shown, so a new banner can never inherit a stale "confirm".
  const [armedFor, setArmedFor] = useState<typeof desync>(null)
  const confirmReload = desync !== null && armedFor === desync
  // Drives the first-run hint; it disappears for good once anything is on the board.
  const [hasContent, setHasContent] = useState(false)
  const [showPermissionNotice,setShowPermissionNotice]=useState(!canEdit)
  useEffect(()=>{
    if(canEdit){setShowPermissionNotice(false);return}
    setShowPermissionNotice(true)
    const timeout=window.setTimeout(()=>setShowPermissionNotice(false),12000)
    return()=>window.clearTimeout(timeout)
  },[canEdit,canHighlight,roomCode,isCollaborating])
  const [workspaceDialog, setWorkspaceDialog] = useState<'find' | 'shortcuts' | 'settings' | null>(null)
  const [practiceMenuAction,setPracticeMenuAction]=useState<{roomId:string;action:BoardMenuAction}|null>(null)
  const onPracticeMenuAction=useCallback((roomId:string,action:BoardMenuAction|null)=>{
    setPracticeMenuAction(previous=>action?{roomId,action}:previous?.roomId===roomId?null:previous)
  },[])
  const [gridEnabled, setGridEnabled] = useState(() => {
    try { return window.localStorage.getItem('inkplot-board-grid-v1') === 'true' }
    catch { return false }
  })
  useEffect(() => {
    try { window.localStorage.setItem('inkplot-board-grid-v1', String(gridEnabled)) }
    catch { /* The local preference is optional. */ }
  }, [gridEnabled])
  const [mobileEditor, setMobileEditor] = useState(false)
  const [nativeSelected, setNativeSelected] = useState(false)
  const nativeSelectedRef = useRef(false)

  /**
   * Read-only participants get the laser *if the teacher left it on*.
   *
   * Excalidraw allows the laser while `viewModeEnabled` (it is the one tool that
   * draws a transient trail instead of an element), so a student can point at
   * the part they have a doubt about without being able to change the board.
   * The rest of the toolbar is hidden in view mode, so they cannot switch away.
   *
   * With the permission off the tool is reset to the hand: panning only, no
   * trail. Re-running on `canUseLaser` also takes the tool away the moment a
   * teacher revokes it, without waiting for a reload.
   */
  useEffect(() => {
    if (!excalidrawAPI) return
    // View mode has no tool to arm (every drag pans), and a writer keeps their
    // own tool.
    if (viewModeEnabled || canEdit) return
    const nativeTool = canUseLaser && tool === 'laser' ? 'laser' : 'hand'
    excalidrawAPI.setActiveTool({ type: nativeTool })
    // Excalidraw finishes mounting after the API callback fires, so the tool can
    // be reset to selection on the first frame; re-assert it once the board is up.
    const timer = window.setTimeout(() => {
      if (excalidrawAPI.getAppState().activeTool.type !== nativeTool) {
        excalidrawAPI.setActiveTool({ type: nativeTool })
      }
    }, 400)
    return () => window.clearTimeout(timer)
  }, [excalidrawAPI, viewModeEnabled, canEdit, canUseLaser, tool])

  // One shared laser contract: K toggles the same Laser action the rail exposes,
  // and the native Excalidraw shortcut cannot select a tool the permission does
  // not allow or compete with an active drawing mode.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || event.repeat || event.isComposing || event.key === 'Process') return
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.target instanceof Element ? event.target : null
      if (
        target?.closest(
          'input, textarea, select, math-field, [contenteditable]:not([contenteditable="false"]), [role="textbox"], dialog, [role="dialog"]',
        )
      ) {
        return
      }
      if (event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      if (viewModeEnabled || !canUseLaser) return
      onSelectTool(tool === 'laser' ? 'select' : 'laser')
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [canUseLaser, onSelectTool, tool, viewModeEnabled])

  /**
   * One tool, everywhere (M8.U4, completed in M8.R2.1).
   *
   * The native Excalidraw toolbar is the one primary drawing toolbar, so it is
   * now the source as well as the target: this effect mirrors the shared tool
   * *into* the board, and the `onChange` handler below mirrors a native
   * selection *back*. Both sides compare before writing, and `mirroredTool`
   * treats the board's own echo (and the highlighter's hand fallback) as "no
   * change", so the pair cannot cycle or re-arm a tool the user just left.
   */
  const boardHostRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const find = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'f' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, math-field, [contenteditable="true"]') || document.querySelector('dialog[open], [aria-modal="true"]')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      setWorkspaceDialog('find')
    }
    window.addEventListener('keydown', find, true)
    return () => window.removeEventListener('keydown', find, true)
  }, [])

  /** A push from the mirror effect that has not landed yet; reports of the
   * tool before it lands are stale echoes, not a new native selection. */
  const pendingToolRef = useRef<string | null>(null)
  /** The shared tool the last render described, so the marker below is set on
   * a change rather than on every unrelated re-render. */
  const lastMirroredToolRef = useRef<PrimaryTool | null>(null)
  /** Last style the properties panel reported, so a render without a style
   * change does not churn the shared provider. */
  const nativeStyleRef = useRef({ color: annotationColor, width: annotationWidth })
  const inspector = useInspector()
  const { setDockAnchor, setNativePropertiesPresent, setToolPropertiesDeferred } = inspector
  // The pinned release has no public native-properties extension slot. Keep
  // the React-owned native panel intact and append our portal to its layout
  // parent; the alternate mobile editor owns a bottom-sheet layout parent.
  useEffect(() => {
    const host = boardHostRef.current
    if (!host) return
    let anchor: HTMLElement | null = null
    const sync = () => {
      const mobile = Boolean(host.querySelector('.excalidraw--mobile'))
      setMobileEditor(mobile)
      setNativePropertiesPresent(Boolean(host.querySelector(mobile ? '.App-mobile-menu' : '.selected-shape-actions')))
      const next = host.querySelector<HTMLElement>(mobile ? '.App-bottom-bar > .Island' : '.App-menu_top__left')
      if (anchor !== next) {
        anchor?.removeAttribute('data-workspace-rail')
        anchor = next
        if (anchor) anchor.dataset.workspaceRail = mobile ? 'mobile' : 'desktop'
        setDockAnchor(anchor)
      }
    }
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
    return () => {
      observer.disconnect()
      anchor?.removeAttribute('data-workspace-rail')
      setDockAnchor(null)
      setNativePropertiesPresent(false)
    }
  }, [setDockAnchor, setNativePropertiesPresent])

  useEffect(() => {
    if (!excalidrawAPI || !mobileEditor || !canEdit || !inspector.propertiesVisible) return
    const nativeDrawing = !['select', 'hand', 'highlighter', 'laser', 'eraser'].includes(tool)
    if ((nativeDrawing || nativeSelected) && excalidrawAPI.getAppState().openMenu !== 'shape') {
      excalidrawAPI.updateScene({ appState: { openMenu: 'shape' } })
    }
    else if (!nativeDrawing && !nativeSelected && excalidrawAPI.getAppState().openMenu === 'shape') {
      excalidrawAPI.updateScene({ appState: { openMenu: null } })
    }
  }, [excalidrawAPI, mobileEditor, canEdit, tool, nativeSelected, inspector.propertiesVisible])

  // The phone's Properties sheet occupies the plot area. Selecting the
  // Highlighter is a drawing action, not a request to cover it with settings.
  // The toolbar can explicitly reopen Properties without leaving the tool.
  useEffect(() => {
    setToolPropertiesDeferred(mobileEditor && tool === 'highlighter')
  }, [mobileEditor, tool, setToolPropertiesDeferred])

  // An explicit app selection (Math tools, an equation card) wins over a native
  // one: clear the board selection so Excalidraw's own panel yields and the two
  // properties panels never compete.
  // The private workspace observes the selected native source; its own
  // inspector must not manufacture a deselection just by opening.
  const inspectorRequestKey=inspector.request?.key
  const inspectorRequestKind=inspector.request?.kind
  useEffect(() => {
    if (!inspectorRequestKey || !excalidrawAPI ||
        import.meta.env.VITE_INKPLOT_ASSISTANCE_UI === '1' && inspectorRequestKind === 'math-assistance') return
    const selected = excalidrawAPI.getAppState().selectedElementIds
    if (Object.keys(selected).length > 0) {
      excalidrawAPI.updateScene({ appState: { selectedElementIds: {} } })
    }
  }, [inspectorRequestKey, inspectorRequestKind, excalidrawAPI])

  if (lastMirroredToolRef.current !== tool) {
    lastMirroredToolRef.current = tool
    // Excalidraw reports `activeTool` during the very commit that renders the
    // new choice — before any effect of ours can run — so the marker has to be
    // recorded here, in the render that first carries it. Otherwise that echo
    // is adopted as a native selection and demotes the choice the participant
    // just made (Line and Highlighter both snapped back to Selection).
    if (!viewModeEnabled && canEdit) pendingToolRef.current = boardToolFor(tool)
  }

  useEffect(() => {
    if (!excalidrawAPI || viewModeEnabled || !canEdit) return
    const type = boardToolFor(tool)
    // Deferred one frame: pushing the tool synchronously from inside the
    // commit re-enters Excalidraw's store while React is updating, and the
    // store's external-store subscriber then re-renders in a loop. The pending
    // marker was set in the render that carried this tool, so echoes reported
    // before the frame lands cannot adopt the tool we are leaving.
    pendingToolRef.current = type
    const frame = requestAnimationFrame(() => {
      if (excalidrawAPI.getAppState().activeTool.type === type) {
        pendingToolRef.current = null
        return
      }
      excalidrawAPI.setActiveTool({ type })
    })
    return () => {
      cancelAnimationFrame(frame)
      // A cancelled push never lands, so its marker must not outlive it and
      // swallow every later native selection.
      if (pendingToolRef.current === type) pendingToolRef.current = null
    }
  }, [excalidrawAPI, tool, viewModeEnabled, canEdit])

  /**
   * Adopt a tool the participant picked in the native toolbar, by shortcut, by
   * Escape, or by the tool lock — every route ends in Excalidraw's `onChange`
   * report, which is the documented way to read `activeTool`.
   */
  const adoptNativeTool = useCallback(
    (nativeType: string) => {
      // Pointer-mode participants drive every tool from the shared toolbar and
      // overlays; the parked native hand/laser is an implementation detail, not
      // a selection to mirror back into shared state.
      if (!canEdit) return
      if (nativeType === 'laser' && !canUseLaser) {
        if (excalidrawAPI) excalidrawAPI.setActiveTool({ type: boardToolFor(tool) })
        return
      }
      const pending = pendingToolRef.current
      if (pending !== null) {
        // A push is in flight. Every report until it lands still describes the
        // tool we are leaving, so adopting one would undo the choice that
        // scheduled the push — the highlighter and line selections vanished
        // exactly this way. Only the arrival of the pushed tool ends the window.
        if (nativeType === pending) pendingToolRef.current = null
        return
      }
      const next = mirroredTool(tool, nativeType)
      if (next) onSelectTool(next)
    },
    [canEdit, canUseLaser, excalidrawAPI, tool, onSelectTool],
  )

  const showEmptyHint = !hasContent && equations.length === 0 && graphs.length === 0 && !desync

  // While the Highlighter is active Excalidraw is parked on Hand; the native
  // radio therefore produces no change report. An explicit click on that Hand
  // button is still a real user selection and must leave the Highlighter
  // instead of being swallowed as an echo (M8.S3: one authoritative mode).
  useEffect(() => {
    const host = boardHostRef.current
    if (!canEdit || tool !== 'highlighter' || !host) return
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (!target?.closest('.ToolIcon_type_hand, [data-testid="toolbar-hand"], label:has([data-testid="toolbar-hand"])')) return
      excalidrawAPI?.setActiveTool({ type: 'hand' })
      onSelectTool('hand')
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'h' || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, select, math-field, [contenteditable="true"], [role="textbox"], [role="dialog"]')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      onSelectTool('hand')
    }
    host.addEventListener('click', onClick, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      host.removeEventListener('click', onClick, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [canEdit, tool, excalidrawAPI, onSelectTool])

  const [inkFrame, setInkFrame] = useState<{ version: number; drawing: boolean; strokes: BoardStroke[] }>({
    version: -1, drawing: false, strokes: [],
  })
  const pointerMode = !canEdit && !viewModeEnabled
  const [highlightDraft] = useState(createBoardHighlightDraft)

  // Ordinary board actions always use the same disclosure mount. The optional
  // teacher extension may load later without replacing open/focused controls.
  const practiceMenuEligible=Boolean(PracticeBoardMenu&&canClearBoard&&canExportBoard&&isCollaborating&&!viewModeEnabled&&roomCode&&excalidrawAPI)
  const boardMenuActions: BoardMenuAction[] = []
  if (canExportBoard && onOpenExport) boardMenuActions.push({ key: 'export', icon: 'save', label: 'Export board…', run: onOpenExport })
  boardMenuActions.push({ key: 'find', icon: 'zoomIn', label: 'Find on canvas…', run: () => setWorkspaceDialog('find') })
  if (onToggleFocusMode) boardMenuActions.push({ key: 'fullscreen', icon: isFocusMode ? 'collapse' : 'expand',
    label: isFocusMode ? 'Exit fullscreen' : 'Enter fullscreen', run: onToggleFocusMode })
  if (isFocusMode && onToggleSidebar) boardMenuActions.push({ key: 'people', icon: 'people',
    label: isSidebarOpen ? 'Hide people' : 'Show people', run: onToggleSidebar })
  if (canEditGraphs && canUndoGraph) boardMenuActions.push({ key: 'undo', icon: 'undo',
    label: `Undo graph: ${undoGraphLabel ?? 'last change'}`, run: () => onUndoGraph?.() })
  if (canEditGraphs && canRedoGraph) boardMenuActions.push({ key: 'redo', icon: 'redo',
    label: `Redo graph: ${redoGraphLabel ?? 'last change'}`, run: () => onRedoGraph?.() })
  boardMenuActions.push(
    { key: 'shortcuts', icon: 'info', label: 'Keyboard shortcuts', run: () => setWorkspaceDialog('shortcuts') },
    { key: 'settings', icon: 'palette', label: 'Board settings', run: () => setWorkspaceDialog('settings') },
  )
  if (canClearBoard && onRequestClearBoard) boardMenuActions.push({ key: 'clear', icon: 'trash', label: 'Clear board…', run: onRequestClearBoard })
  if(practiceMenuEligible&&practiceMenuAction&&practiceMenuAction.roomId===roomCode)boardMenuActions.push(practiceMenuAction.action)

  // Observe the actual drawing surface before any native or app-owned tool
  // stops bubbling. Native Excalidraw's pointer callback alone cannot see
  // highlighter/eraser overlays, lifted graph tools, or equation drag handles.
  const sharePointer = (event: ReactPointerEvent<HTMLDivElement>, ended = false) => {
    const target = event.target instanceof Element ? event.target : null
    if (!excalidrawAPI || !onPointerUpdate || !target ||
        !event.currentTarget.contains(target) ||
        !target.closest('canvas.excalidraw__canvas.interactive, .highlight-overlay-svg.is-interactive, .graph-card, .equation-card')) return
    if (target.closest('.math-toolbar, .workspace-inspector, [role="dialog"], [role="menu"]')) return
    const point = viewportCoordsToSceneCoords({ clientX: event.clientX, clientY: event.clientY }, excalidrawAPI.getAppState())
    onPointerUpdate({ ...point, erasing: !ended && eraseActive && (canEdit || canHighlight) && Boolean(event.buttons & 1) })
  }

  return (
    <LaserCollaborationContext.Provider value={{ remoteTrails: remoteLaserTrails, onGesturePoints: onLaserGesture }}>
    <BoardHighlightDraftContext.Provider value={highlightDraft}>
    <div
      className={[
        'whiteboard',
        pointerMode ? 'is-pointer-mode' : '',
        canEdit && tool === 'highlighter' ? 'native-tool-echo' : '',
        !canEdit ? 'is-viewer-workspace' : '',
        !inspector.propertiesVisible ? 'properties-hidden' : '',
        !inspector.drawingExpanded ? 'drawing-properties-collapsed' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-active-tool={tool}
      onPointerDown={() => onNoteTarget({ kind: 'board' })}>
      {!canEdit && showPermissionNotice ? (
        <div className="board-readonly-banner">
          <span role="status">{canHighlight ? 'Can highlight and point. Ask the host to edit the board.' : 'View only. Ask the host for drawing access.'}</span>
          <button type="button" className="permission-notice-dismiss" aria-label="Dismiss permission notice"
            onClick={() => setShowPermissionNotice(false)}><Icon name="close" size={14} /></button>
        </div>
      ) : null}
      {desync ? (
        <div className="board-desync-banner" role="alert">
          <strong>
            {desync.kind === 'lost'
              ? 'The server lost this board'
              : 'This board is out of sync'}
          </strong>
          <p>
            {desync.kind === 'lost'
              ? 'The server restarted and no longer holds the live board. Your local copy is still here — nothing has been erased. Upload it, or reload from the saved lesson.'
              : 'The server has an empty board while your copy has content. Choose which one to keep.'}
          </p>
          <div className="board-desync-actions">
            {canRecoverDesync ? (
              <button type="button" className="btn btn-primary btn-xs" onClick={onUploadLocalBoard}>
                Upload my board
              </button>
            ) : null}
            <button
              type="button"
              className={confirmReload ? 'btn btn-danger btn-xs' : 'btn btn-secondary btn-xs'}
              onClick={() => {
                if (!confirmReload) {
                  setArmedFor(desync)
                  return
                }
                setArmedFor(null)
                onReloadFromServer?.()
              }}
            >
              {confirmReload ? 'Confirm: discard my board' : 'Reload from server'}
            </button>
            <button type="button" className="btn btn-ghost btn-xs" onClick={onRetrySync}>
              Retry sync
            </button>
          </div>
        </div>
      ) : null}
      {notices.length > 0 ? (
        <div className="board-notices" aria-label="Notifications">
          {notices.map((notice) => (
            <div
              key={notice.id}
              className={`board-sync-notice notice-${notice.kind}`}
              // A conflict or a possible data loss interrupts; a status line
              // does not. Announcing "Saved." assertively would talk over the
              // teacher's screen reader.
              role={notice.kind === 'conflict' || notice.kind === 'data-loss' ? 'alert' : 'status'}
              aria-live={notice.kind === 'conflict' || notice.kind === 'data-loss' ? 'assertive' : 'polite'}
              data-notice-kind={notice.kind}
            >
              <span className="board-notice-text">{notice.message}</span>
              {notice.dismissible && onDismissNotice ? (
                <button
                  type="button"
                  className="board-notice-dismiss"
                  aria-label="Dismiss notification"
                  onClick={() => onDismissNotice(notice.id)}
                >
                  ×
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      <div className="whiteboard-canvas-host" ref={boardHostRef}
        onPointerDownCapture={event => sharePointer(event)}
        onPointerMoveCapture={event => sharePointer(event)}
        onPointerUpCapture={event => sharePointer(event, true)}
        onPointerCancelCapture={event => sharePointer(event, true)}>
        <div className="whiteboard-canvas-inner">
          <Excalidraw
            key={roomCode ?? 'default'}
            theme={theme}
            gridModeEnabled={gridEnabled}
            viewModeEnabled={viewModeEnabled}
            isCollaborating={isCollaborating}
            excalidrawAPI={onExcalidrawAPI}
            generateIdForFile={generateLessonImageId}
            UIOptions={{
              canvasActions: {
                changeViewBackgroundColor: false,
                clearCanvas: false,
                export: false,
                loadScene: false,
                saveToActiveFile: false,
                toggleTheme: false,
                saveAsImage: false,
              },
            }}
            // The mathematics accessories (highlighter, equations, graphs,
            // attachment switch, graph history) live in Excalidraw's own
            // top-right slot; the drawing tools stay in its floating toolbar.
            renderTopRightUI={(): ReactElement | null => (viewModeEnabled && mobileEditor ? null : mathTools ?? null) as ReactElement | null}
            onChange={(elements, state) => {
              adoptNativeTool(state.activeTool.type)
              const nextSelected = elements.some((element) => !element.isDeleted && state.selectedElementIds[element.id])
              if (nativeSelectedRef.current !== nextSelected) {
                nativeSelectedRef.current = nextSelected
                setNativeSelected(nextSelected)
              }
              // Assign placement intent only when a native stroke is being
              // created locally. Existing/restored/received elements never
              // acquire it merely because a graph happens to overlap them.
              if (canEdit && state.newElement?.type === 'freedraw' &&
                  !Array.isArray(state.newElement.customData?.boardGraphPlacements)) {
                mutateElement(state.newElement, { customData: {
                  ...state.newElement.customData, boardGraphPlacements: graphPlacements(graphs),
                } })
              }
              // The native properties panel is the pen: its colour and width
              // become the defaults for a graph mark and a scene mark too, so
              // one choice paints the same ink on every surface. Only the tool
              // default changes here — a selected element keeps its own style.
              const style = nativeStyleRef.current
              const nextColor = state.currentItemStrokeColor
              const nextWidth = state.currentItemStrokeWidth
              if (typeof nextColor === 'string' && nextColor.length > 0 && Number.isFinite(nextWidth) && nextWidth > 0 &&
                (style.color !== nextColor || style.width !== nextWidth)) {
                nativeStyleRef.current = { color: nextColor, width: nextWidth }
                onNativeStyle(nextColor, nextWidth)
              }
              const version = getSceneVersion(elements)
              const tool = state.activeTool.type
              const drawing = !viewModeEnabled && (tool === 'freedraw' || (canEdit && canUseLaser && tool === 'laser'))
              setInkFrame((previous) => previous.version === version && previous.drawing === drawing ? previous : {
                version,
                drawing,
                strokes: elements.map(boardStrokeFromElement).filter((stroke) => stroke !== null),
              })
              if (elements.length > 0) setHasContent(true)
              // Include deleted elements: a deletion is a versioned tombstone
              // (isDeleted: true) that the server merges like any other edit.
              onSceneChange?.(excalidrawAPI?.getSceneElementsIncludingDeleted() ?? elements)
            }}
          >
            {/* An empty override suppresses the vendor's default Open/Save/Reset
                and external links. Its unused trigger is hidden by the rail
                adapter; InkPlot's menu is an independent in-flow disclosure. */}
            <MainMenu />
          </Excalidraw>
          <WorkspaceBoardMenu actions={boardMenuActions} />
          {PracticeBoardMenu && practiceMenuEligible && roomCode && excalidrawAPI ? <Suspense fallback={null}><PracticeBoardMenu key={roomCode} onAction={onPracticeMenuAction} roomId={roomCode} api={excalidrawAPI} equations={equations}/></Suspense> : null}
          {viewModeEnabled && mobileEditor ? <div className="viewer-mobile-tools">{mathTools}</div> : null}
          <BoardWorkspaceDialog mode={workspaceDialog} onClose={() => setWorkspaceDialog(null)}
            api={excalidrawAPI} equations={equations} graphs={graphs} canEdit={canEdit} canHighlight={canHighlight}
            gridEnabled={gridEnabled} onGridChange={setGridEnabled} />
        </div>

        <BoardLaserOverlay
          enabled={canUseLaser && !viewModeEnabled}
          active={canUseLaser && tool === 'laser'}
          toScene={(clientX, clientY) => {
            if (!excalidrawAPI) return null
            const appState = excalidrawAPI.getAppState()
            return viewportCoordsToSceneCoords(
              { clientX, clientY },
              {
                zoom: appState.zoom,
                offsetLeft: appState.offsetLeft,
                offsetTop: appState.offsetTop,
                scrollX: appState.scrollX,
                scrollY: appState.scrollY,
              },
            )
          }}
          toViewport={(sceneX, sceneY) => {
            if (!excalidrawAPI) return null
            const appState = excalidrawAPI.getAppState()
            const vp = sceneCoordsToViewportCoords(
              { sceneX, sceneY },
              {
                zoom: appState.zoom,
                offsetLeft: appState.offsetLeft,
                offsetTop: appState.offsetTop,
                scrollX: appState.scrollX,
                scrollY: appState.scrollY,
              },
            )
            return { x: vp.x - appState.offsetLeft, y: vp.y - appState.offsetTop }
          }}
          onGesturePoints={(gesture) => onLaserGesture?.(gesture)}
          remoteTrails={remoteLaserTrails ?? []}
        />
        <HighlightOverlay
          excalidrawAPI={excalidrawAPI}
          currentUserId={currentUserId}
          isDrawActive={isHighlightActive}
          canHighlight={canHighlight}
          showClassHighlights={showClassHighlights}
          activeColor={activeHighlightColor}
          activeWidth={activeHighlightWidth}
          highlightMap={highlightMap}
          onUpdateMyStrokes={onUpdateMyHighlights}
          onAddMyStroke={onAddMyHighlightStroke}
          graphPlacements={graphPlacements(graphs, 'highlight')}
          eraseActive={eraseActive}
          canEdit={canEdit}
          canEraseOthers={canEraseOthers}
          onErasePeerStroke={onErasePeerStroke}
        />

        {showEmptyHint ? (
          <div className="board-empty-hint" aria-hidden="true">
            <span>Draw something, or add an equation</span>
          </div>
        ) : null}

        <CursorLayer
          cursors={cursors}
          excalidrawAPI={excalidrawAPI}
          currentUserId={currentUserId}
        />

        <GraphBoardLayer
          excalidrawAPI={excalidrawAPI}
          graphs={graphs}
          selectedId={selectedGraphId}
          canWrite={canEditGraphs}
          isHighlightActive={isHighlightActive}
          canHighlight={canHighlight}
          canEraseOthers={canEraseOthers}
          onErasePeerStroke={onErasePeerStroke}
          tool={tool}
          attachment2D={attachment2D}
          attachment3D={attachment3D}
          annotationColor={tool === 'highlighter' ? activeHighlightColor : annotationColor}
          annotationWidth={tool === 'highlighter' ? activeHighlightWidth : annotationWidth}
          onNoteTarget={onNoteTarget}
          scenePointers={scenePointers}
          onScenePointer={onScenePointer}
          graphAnnotations={graphAnnotations}
          showClassHighlights={showClassHighlights}
          boardInk={inkFrame.strokes}
          boardDrawing={inkFrame.drawing}
          highlightMap={highlightMap}
          currentUserId={currentUserId}
          onAddAnnotation={onAddGraphAnnotation}
          onEraseAnnotation={onEraseGraphAnnotation}
          annotationEditing={annotationEditing}
          onUpdateMyStrokes={onUpdateMyHighlights}
          onAddMyStroke={onAddMyHighlightStroke}
          onSelect={onSelectGraph}
          onEdit={onEditGraph}
          onDelete={onDeleteGraph}
          onResetView={onResetGraphView}
          onPreviewPlacement={onPreviewGraphPlacement}
          onCommitPlacement={onCommitGraphPlacement}
          onPreviewScene3DPlacement={onPreviewScene3DPlacement}
          onCommitScene3DPlacement={onCommitScene3DPlacement}
          onEditScene3D={onEditScene3D}
          onRenameScene3D={onRenameScene3D}
          remoteCameras={remoteCameras}
          canShareScene3DView={canShareScene3DView}
          onShareScene3DView={onShareScene3DView}
          onScene3DCameraChange={onScene3DCameraChange}
          onPreviewScene3DParameter={onPreviewScene3DParameter}
          onCommitScene3DParameter={onCommitScene3DParameter}
          onPreviewView={onPreviewGraphView}
          onCommitView={onCommitGraphView}
          localViews={localGraphViews}
          sharedViews={sharedGraphViews}
          canShareView={canShareGraphView}
          onShareView={onShareGraphView}
          onFollowView={onFollowGraphView}
          onPreviewParameter={onPreviewGraphParameter}
          onCommitParameter={onCommitGraphParameter}
          onPreviewConstructions={onPreviewGraphConstructions}
          onCommitConstructions={onCommitGraphConstructions}
          onPreviewSceneConstructions={onPreviewSceneConstructions}
          onCommitSceneConstructions={onCommitSceneConstructions}
          onPreviewScene3DSliceValue={onPreviewScene3DSliceValue}
          onCommitScene3DSliceValue={onCommitScene3DSliceValue}
          canUndo={canUndoGraph}
          canRedo={canRedoGraph}
          undoLabel={undoGraphLabel}
          redoLabel={redoGraphLabel}
          onUndo={onUndoGraph}
          onRedo={onRedoGraph}
          conflicts={graphConflicts}
          onDownloadDraft={onDownloadGraphDraft}
          onResolveConflict={onResolveGraphConflict}
          onDismissConflict={onDismissGraphConflict}
        />

        {/* Highlight-only participants use native pointer mode without write
            permission; the vendor view-mode flag is not an edit grant. */}
        <EquationBoardLayer
          excalidrawAPI={excalidrawAPI}
          equations={equations}
          canWrite={canEdit && !viewModeEnabled}
          isHighlightActive={isHighlightActive}
          onPreviewMove={onPreviewEquationMove}
          onCommitUpdate={onCommitEquationUpdate}
          onEditEquation={onEditEquation}
          onDeleteEquation={onDeleteEquation}
        />
      </div>
    </div>
    </BoardHighlightDraftContext.Provider>
    </LaserCollaborationContext.Provider>
  )
}
