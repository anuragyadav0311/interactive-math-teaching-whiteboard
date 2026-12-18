/**
 * The one tool vocabulary shared by the board, 2D graphs and 3D scenes (M8.U4).
 *
 * Before this module the board had Excalidraw's own tool state, each 2D card had
 * a nine-button strip, and each 3D scene had a Navigate/View/Surface switch. A
 * user who wanted to draw on all three had to pick the pen three times.
 *
 * Now a single `PrimaryTool` is selected once in the toolbar and each surface
 * maps it through `toolDefinition`. The mapping also records where a tool is
 * *meaningful*: a rectangle has no unambiguous surface-space meaning on a curved
 * surface, so `surface3d` is false and the toolbar says so instead of inventing
 * one. Nothing here reads Excalidraw's internal renderer state; the board side
 * goes through the documented `setActiveTool` API and its `onChange` report, so
 * the native toolbar and this vocabulary stay one selection (M8.R2.1).
 */

export type PrimaryTool =
  | 'select'
  | 'hand'
  | 'pen'
  | 'highlighter'
  | 'laser'
  | 'line'
  | 'arrow'
  | 'rectangle'
  | 'diamond'
  | 'ellipse'
  | 'text'
  | 'eraser'
  | 'image'
  | 'frame'
  | 'magicframe'
  | 'embeddable'

/** The 2D annotation layer's stored tool vocabulary. */
export type GraphAnnotationTool =
  | 'select'
  | 'pen'
  | 'highlight'
  | 'laser'
  | 'line'
  | 'arrow'
  | 'rectangle'
  | 'ellipse'
  | 'text'
  | 'eraser'

/** The 3D annotation layer's stored tool vocabulary. */
export type SceneAnnotationTool = GraphAnnotationTool

/** Excalidraw's documented tool names, the subset this app offers. */
export type BoardTool =
  | 'selection'
  | 'hand'
  | 'freedraw'
  | 'laser'
  | 'line'
  | 'arrow'
  | 'rectangle'
  | 'diamond'
  | 'ellipse'
  | 'text'
  | 'eraser'
  | 'image'
  | 'frame'
  | 'magicframe'
  | 'embeddable'

/**
 * Where a gesture that starts on a 2D graph should land.
 *
 * `graph` stores the mark in the graph's data coordinates, so it follows the
 * curve through pan, zoom and resize. `board` is the deliberate opt-out: the
 * cards become click-through and the stroke is an ordinary board stroke in
 * Excalidraw scene coordinates.
 */
export type Attachment2D = 'graph' | 'board'

/**
 * Where a gesture that starts on a 3D scene should land.
 *
 * `view` stores normalized screen coordinates for the camera it was drawn on.
 * `surface` stores (u, v) on the picked surface, so it follows the model; it is
 * only offered for tools that have a well-defined shape on a surface.
 */
export type Attachment3D = 'view' | 'surface'

export type DrawingTarget =
  | { kind: 'board' }
  | { kind: 'graph2d'; id: string }
  | { kind: 'graph3d'; id: string }

export interface ToolDefinition {
  id: PrimaryTool
  label: string
  glyph: string
  /** Excalidraw tool to activate, or null when the board handles it itself. */
  board: BoardTool | null
  graph: GraphAnnotationTool | null
  view3d: boolean
  surface3d: boolean
  /** True when this tool stores a durable mark a viewer must not commit. */
  durable: boolean
}

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  { id: 'select', label: 'Selection', glyph: '▣', board: 'selection', graph: 'select', view3d: true, surface3d: true, durable: false },
  { id: 'hand', label: 'Hand (pan and orbit)', glyph: '✋', board: 'hand', graph: null, view3d: false, surface3d: false, durable: false },
  { id: 'pen', label: 'Pen', glyph: '✏️', board: 'freedraw', graph: 'pen', view3d: true, surface3d: true, durable: true },
  { id: 'highlighter', label: 'Highlighter', glyph: '🖍️', board: null, graph: 'highlight', view3d: true, surface3d: false, durable: false },
  { id: 'laser', label: 'Laser pointer', glyph: '🔴', board: 'laser', graph: 'laser', view3d: true, surface3d: false, durable: false },
  { id: 'line', label: 'Line', glyph: '╱', board: 'line', graph: 'line', view3d: true, surface3d: false, durable: true },
  { id: 'arrow', label: 'Arrow', glyph: '↗', board: 'arrow', graph: 'arrow', view3d: true, surface3d: false, durable: true },
  { id: 'rectangle', label: 'Rectangle', glyph: '▭', board: 'rectangle', graph: 'rectangle', view3d: true, surface3d: false, durable: true },
  // Diamond is Excalidraw's own shape. It has no graph-space or surface meaning,
  // so those layers ignore it instead of drawing something else in its place.
  { id: 'diamond', label: 'Diamond', glyph: '◇', board: 'diamond', graph: null, view3d: false, surface3d: false, durable: true },
  { id: 'ellipse', label: 'Ellipse', glyph: '◯', board: 'ellipse', graph: 'ellipse', view3d: true, surface3d: false, durable: true },
  { id: 'text', label: 'Text', glyph: 'T', board: 'text', graph: 'text', view3d: true, surface3d: true, durable: true },
  { id: 'eraser', label: 'Eraser', glyph: '🧽', board: 'eraser', graph: 'eraser', view3d: true, surface3d: true, durable: false },
  { id: 'image', label: 'Image', glyph: '▧', board: 'image', graph: null, view3d: false, surface3d: false, durable: true },
  { id: 'frame', label: 'Frame', glyph: '▣', board: 'frame', graph: null, view3d: false, surface3d: false, durable: true },
  { id: 'magicframe', label: 'Magic frame', glyph: '▣', board: 'magicframe', graph: null, view3d: false, surface3d: false, durable: true },
  { id: 'embeddable', label: 'Embed', glyph: '▣', board: 'embeddable', graph: null, view3d: false, surface3d: false, durable: true },
]

const BY_ID = new Map(TOOL_DEFINITIONS.map((definition) => [definition.id, definition]))

export function toolDefinition(tool: PrimaryTool): ToolDefinition {
  return BY_ID.get(tool) ?? TOOL_DEFINITIONS[0]
}

/** Select and Hand navigate; every other tool draws. */
export function isDrawingTool(tool: PrimaryTool): boolean {
  return tool !== 'select' && tool !== 'hand'
}

/** True when the tool leaves something durable someone could undo. */
export function isDurableTool(tool: PrimaryTool): boolean {
  return toolDefinition(tool).durable
}

/** The 2D annotation tool, or null when this tool does not draw on a graph. */
export function annotationToolFor(tool: PrimaryTool): GraphAnnotationTool | null {
  return toolDefinition(tool).graph
}

interface SceneLikeForSurface {
  definition?: {
    objects?: readonly { kind: string; visible?: boolean }[]
  }
}

/** True when the scene contains at least one visible surface or plane to draw on. */
export function sceneHasVisibleSurface(scene: SceneLikeForSurface | null | undefined): boolean {
  const objects = scene?.definition?.objects ?? []
  return objects.some((object) =>
    object.visible !== false && (object.kind === 'surface' || object.kind === 'plane'),
  )
}

/**
 * The attachment actually used for a gesture. Laser and highlighter are
 * transient and always stay in screen space; a stored surface preference is
 * kept for the next compatible durable tool instead of being rewritten.
 */
export function effectiveAttachment3D(
  attachment: Attachment3D,
  tool: PrimaryTool,
  hasVisibleSurface = true,
): Attachment3D {
  if (tool === 'laser' || tool === 'highlighter') return 'view'
  if (attachment !== 'surface') return attachment
  if (!supportsSurface(tool) || !hasVisibleSurface) return 'view'
  return 'surface'
}

/** True when the selected scene can offer a surface attachment for this tool. */
export function canAttachToSurface(
  tool: PrimaryTool,
  hasVisibleSurface: boolean,
): boolean {
  return hasVisibleSurface && supportsSurface(tool)
}

/** The 3D scene tool, or null when this tool does not draw on a scene. */
export function sceneToolFor(
  tool: PrimaryTool,
  attachment: Attachment3D,
  hasVisibleSurface = true,
): SceneAnnotationTool | null {
  const definition = toolDefinition(tool)
  if (effectiveAttachment3D(attachment, tool, hasVisibleSurface) === 'surface') {
    return definition.surface3d ? definition.graph : null
  }
  return definition.view3d ? definition.graph : null
}

/** True when the tool has a defined mark on a 3D surface. */
export function supportsSurface(tool: PrimaryTool): boolean {
  return toolDefinition(tool).surface3d
}

/**
 * The contextual availability message for a tool/attachment pair, or null when
 * the pair is supported. The toolbar shows this next to the attachment control,
 * and the 3D layer refuses the gesture rather than inventing coordinates.
 */
export function attachmentNotice(tool: PrimaryTool, attachment3D: Attachment3D): string | null {
  if (attachment3D !== 'surface' || supportsSurface(tool)) return null
  return `${toolDefinition(tool).label} has no surface form, so marks stay over the graph. Pen and Text can attach to a surface.`
}

/**
 * A conservative fallback for a tool Excalidraw cannot activate (the
 * highlighter is this app's own overlay, not an Excalidraw tool).
 */
export function boardToolFor(tool: PrimaryTool): BoardTool {
  return toolDefinition(tool).board ?? 'hand'
}

/** Excalidraw tool → shared tool, for the tools this app knows about. */
const FROM_BOARD: Partial<Record<BoardTool, PrimaryTool>> = {
  selection: 'select',
  hand: 'hand',
  freedraw: 'pen',
  laser: 'laser',
  line: 'line',
  arrow: 'arrow',
  rectangle: 'rectangle',
  diamond: 'diamond',
  ellipse: 'ellipse',
  text: 'text',
  eraser: 'eraser',
  image: 'image',
  frame: 'frame',
  magicframe: 'magicframe',
  embeddable: 'embeddable',
}

/**
 * The shared mode for a native tool. The pinned editor’s built-in tools,
 * including those limited to board-space gestures, all have a mode.
 */
export function primaryToolForBoardTool(native: string): PrimaryTool | null {
  return FROM_BOARD[native as BoardTool] ?? null
}

/**
 * The tool the shared state should adopt after Excalidraw reports `native` as
 * its active tool — or null when the report is our own echo and adopting it
 * would either change nothing or fight the selection.
 *
 * Two cases are echoes rather than user choices:
 *
 * 1. The native tool already means the shared tool (nothing to adopt).
 * 2. The native tool is the fallback this app itself pushed for a tool the
 *    board cannot express — the highlighter, which runs on the hand tool so a
 *    highlight drag never edits the scene.
 *
 * Adopting case 2 would silently turn the highlighter into the hand tool on
 * every render, and pushing it back would loop; returning null for both is what
 * keeps one authoritative selection without a sync cycle.
 */
export function mirroredTool(tool: PrimaryTool, native: string): PrimaryTool | null {
  const mapped = primaryToolForBoardTool(native)
  if (!mapped || mapped === tool) return null
  if (boardToolFor(tool) === native) return null
  // The highlighter owns the board's pointer through its overlay and parks the
  // native board on `hand`; that hand report is our own echo. A native `laser`
  // report is an explicit selection (toolbar or K shortcut), so it must become
  // the one active tool rather than leaving highlighting active underneath.
  if (tool === 'highlighter' && native === 'hand') return null
  return mapped
}

export type PlotInputOwner = 'annotation' | 'canvas' | 'none'

/**
 * One explicit pointer contract for a 2D graph card.
 *
 * `owner` decides only who receives gestures on the drawable plot: the
 * annotation layer, the graph/canvas interaction itself, or nobody (the board
 * underneath). Controls on the card are never governed by this value, so a
 * drawing tool can never make a graph header, menu, slider or handle inert.
 */
export interface GraphInteractionContract {
  owner: PlotInputOwner
  annotationTool: GraphAnnotationTool | null
  effectiveAttachment: Attachment2D | Attachment3D
}

export function graph2DInteraction({
  tool,
  attachment2D,
  canWrite,
  canHighlight,
}: {
  tool: PrimaryTool
  attachment2D: Attachment2D
  canWrite: boolean
  canHighlight: boolean
}): GraphInteractionContract {
  if (tool === 'laser') {
    return canHighlight
      ? { owner: 'annotation', annotationTool: 'laser', effectiveAttachment: attachment2D }
      : { owner: 'none', annotationTool: null, effectiveAttachment: attachment2D }
  }
  if (tool === 'eraser') {
    return canWrite || canHighlight
      ? { owner: 'annotation', annotationTool: 'eraser', effectiveAttachment: attachment2D }
      : { owner: 'none', annotationTool: null, effectiveAttachment: attachment2D }
  }
  if (tool === 'highlighter') {
    if (!canHighlight) return { owner: 'none', annotationTool: null, effectiveAttachment: attachment2D }
    return attachment2D === 'graph'
      ? { owner: 'annotation', annotationTool: 'highlight', effectiveAttachment: attachment2D }
      : { owner: 'none', annotationTool: null, effectiveAttachment: attachment2D }
  }
  const matching = annotationToolFor(tool)
  if (matching && isDrawingTool(tool)) {
    if (!canWrite) return { owner: 'none', annotationTool: null, effectiveAttachment: attachment2D }
    return attachment2D === 'graph'
      ? { owner: 'annotation', annotationTool: matching, effectiveAttachment: attachment2D }
      : { owner: 'none', annotationTool: null, effectiveAttachment: attachment2D }
  }
  if (isDrawingTool(tool)) return { owner: 'none', annotationTool: null, effectiveAttachment: attachment2D }
  return { owner: 'canvas', annotationTool: null, effectiveAttachment: attachment2D }
}

export interface Graph3DInteractionContract extends Omit<GraphInteractionContract, 'effectiveAttachment'> {
  effectiveAttachment: Attachment3D
}

export function graph3DInteraction({
  tool,
  attachment3D,
  canWrite,
  canHighlight,
  hasVisibleSurface,
}: {
  tool: PrimaryTool
  attachment3D: Attachment3D
  canWrite: boolean
  canHighlight: boolean
  hasVisibleSurface: boolean
}): Graph3DInteractionContract {
  const effectiveAttachment = effectiveAttachment3D(attachment3D, tool, hasVisibleSurface)
  if (tool === 'laser') {
    return canHighlight
      ? { owner: 'annotation', annotationTool: 'laser', effectiveAttachment }
      : { owner: 'none', annotationTool: null, effectiveAttachment }
  }
  if (tool === 'eraser') {
    return canWrite || canHighlight
      ? { owner: 'annotation', annotationTool: 'eraser', effectiveAttachment }
      : { owner: 'none', annotationTool: null, effectiveAttachment }
  }
  if (tool === 'highlighter') {
    return canHighlight
      ? { owner: 'annotation', annotationTool: 'highlight', effectiveAttachment }
      : { owner: 'none', annotationTool: null, effectiveAttachment }
  }
  const matching = sceneToolFor(tool, effectiveAttachment, hasVisibleSurface)
  if (matching && isDrawingTool(tool)) {
    if (!canWrite) return { owner: 'none', annotationTool: null, effectiveAttachment }
    return { owner: 'annotation', annotationTool: matching, effectiveAttachment }
  }
  if (isDrawingTool(tool)) return { owner: 'none', annotationTool: null, effectiveAttachment }
  return { owner: 'canvas', annotationTool: null, effectiveAttachment }
}

