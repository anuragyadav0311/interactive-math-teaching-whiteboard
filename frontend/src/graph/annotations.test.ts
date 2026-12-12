import { describe, expect, it } from 'vitest'
import {
  annotationPath,
  annotationsForGraph,
  arrowHead,
  canProject,
  clampAnnotationPoints,
  decimate,
  draftFromGesture,
  findAnnotationAt,
  isAnnotationId,
  newAnnotationId,
  removeAnnotation,
  removeAnnotationsForGraph,
  toData,
  toLocal,
  totalAnnotationPoints,
  upsertAnnotation,
} from './annotations.ts'
import { DEFAULT_VIEW } from './spec.ts'
import { annotationHalo, annotationSvg, inkRelativeLuminance } from '../services/annotationRaster.ts'
import type { GraphAnnotation, GraphView } from '../types/graph.ts'

/**
 * Annotations are only useful if they stay where they were drawn. These tests pin
 * the coordinate round trip, the geometry the eraser measures, and the bounds that
 * keep a stroke storable.
 */

const SIZE = { width: 400, height: 300 }

function view(overrides: Partial<GraphView> = {}): GraphView {
  return { ...DEFAULT_VIEW, ...overrides }
}

function annotation(overrides: Partial<GraphAnnotation> = {}): GraphAnnotation {
  return {
    id: newAnnotationId(),
    schemaVersion: 1,
    graphId: 'grf_123e4567-e89b-42d3-a456-426614174000',
    kind: 'pen',
    authorId: 'usr_a',
    authorName: 'Hana',
    color: '#2563eb',
    width: 2,
    points: [
      [0, 0],
      [1, 1],
    ],
    createdAt: '2026-12-05T00:00:00Z',
    ...overrides,
  }
}

describe('coordinate round trip', () => {
  it('maps the window corners to the plot corners', () => {
    const v = view({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 })
    expect(toLocal({ x: -10, y: 10 }, v, SIZE)).toEqual({ x: 0, y: 0 })
    expect(toLocal({ x: 10, y: -10 }, v, SIZE)).toEqual({ x: 400, y: 300 })
    expect(toLocal({ x: 0, y: 0 }, v, SIZE)).toEqual({ x: 200, y: 150 })
  })

  it('inverts exactly', () => {
    const v = view({ xMin: -3, xMax: 7, yMin: 2, yMax: 12 })
    for (const point of [
      { x: -3, y: 2 },
      { x: 7, y: 12 },
      { x: 1.25, y: 6.5 },
    ]) {
      const back = toData(toLocal(point, v, SIZE), v, SIZE)
      expect(back.x).toBeCloseTo(point.x, 9)
      expect(back.y).toBeCloseTo(point.y, 9)
    }
  })

  it('keeps a mark on the same data point after a pan and a zoom', () => {
    // This is the property the whole design exists for: a stroke drawn at
    // (2, 4) must still be at (2, 4) after the window moves.
    const before = view({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 })
    const after = view({ xMin: 0, xMax: 20, yMin: 0, yMax: 20 })
    const stored = [2, 4] as [number, number]

    const localBefore = toLocal({ x: stored[0], y: stored[1] }, before, SIZE)
    const localAfter = toLocal({ x: stored[0], y: stored[1] }, after, SIZE)
    expect(localBefore).not.toEqual(localAfter)
    // Same data point either way, which is what the annotation stores.
    expect(toData(localBefore, before, SIZE).x).toBeCloseTo(2, 9)
    expect(toData(localAfter, after, SIZE).x).toBeCloseTo(2, 9)
  })
})

describe('ids', () => {
  it('mints a prefixed uuid4 the server accepts', () => {
    const id = newAnnotationId()
    expect(id.startsWith('ann_')).toBe(true)
    expect(isAnnotationId(id)).toBe(true)
    expect(isAnnotationId(newAnnotationId())).toBe(true)
    // Distinct, not derived from a counter.
    expect(newAnnotationId()).not.toBe(newAnnotationId())
  })

  it('rejects ids that are not the documented shape', () => {
    expect(isAnnotationId('ann_not-a-uuid')).toBe(false)
    expect(isAnnotationId('123e4567-e89b-42d3-a456-426614174000')).toBe(false)
    // Version nibble must be 4.
    expect(isAnnotationId('ann_123e4567-e89b-52d3-a456-426614174000')).toBe(false)
  })
})

describe('decimation', () => {
  it('keeps the endpoints and drops points closer than the threshold', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.5, y: 0 },
      { x: 1, y: 0 },
      { x: 10, y: 0 },
    ]
    const kept = decimate(points, 2)
    expect(kept[0]).toEqual({ x: 0, y: 0 })
    expect(kept[kept.length - 1]).toEqual({ x: 10, y: 0 })
    expect(kept).toHaveLength(2)
  })

  it('leaves a two-point stroke alone', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.1, y: 0 },
    ]
    expect(decimate(points, 2)).toHaveLength(2)
  })

  it('never exceeds the point budget the server enforces', () => {
    const many = Array.from({ length: 5000 }, (_, index) => ({ x: index * 10, y: 0 }))
    const clamped = clampAnnotationPoints(many)
    expect(clamped).toHaveLength(500)
    // The last point survives, so the stroke still ends where the pointer lifted.
    expect(clamped[clamped.length - 1]).toEqual(many[many.length - 1])
  })
})

describe('building a draft from a gesture', () => {
  const base = {
    graphId: 'grf_123e4567-e89b-42d3-a456-426614174000',
    color: '#2563eb',
    width: 2,
    view: view({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 }),
    size: SIZE,
  }

  it('stores data coordinates, not pixels', () => {
    const draft = draftFromGesture({
      ...base,
      kind: 'pen',
      points: [
        { x: 0, y: 0 },
        { x: 200, y: 150 },
        { x: 400, y: 300 },
      ],
    })
    expect(draft).not.toBeNull()
    expect(draft!.points[0]).toEqual([-10, 10])
    expect(draft!.points[draft!.points.length - 1]).toEqual([10, -10])
  })

  it('refuses a click with no drag as a shape', () => {
    const draft = draftFromGesture({
      ...base,
      kind: 'rectangle',
      points: [
        { x: 50, y: 50 },
        { x: 50, y: 50 },
      ],
    })
    expect(draft).toBeNull()
  })

  it('refuses a single-point pen stroke', () => {
    const draft = draftFromGesture({ ...base, kind: 'pen', points: [{ x: 10, y: 10 }] })
    expect(draft).toBeNull()
  })

  it('requires text for a text annotation', () => {
    const withText = draftFromGesture({
      ...base,
      kind: 'text',
      points: [{ x: 10, y: 10 }],
      text: '  asymptote  ',
    })
    expect(withText?.text).toBe('asymptote')
    const without = draftFromGesture({
      ...base,
      kind: 'text',
      points: [{ x: 10, y: 10 }],
      text: '   ',
    })
    expect(without).toBeNull()
  })

  it('clamps width into the range the server accepts', () => {
    const thin = draftFromGesture({ ...base, kind: 'line', width: 0.1, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] })
    expect(thin!.width).toBe(0.5)
    const thick = draftFromGesture({ ...base, kind: 'line', width: 900, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] })
    expect(thick!.width).toBe(40)
  })

  it('clamps a coordinate the pointer dragged outside the reachable range', () => {
    // A very wide window means a drag past the plot edge projects beyond the bound
    // an annotation may occupy, and one pinned out there could never be panned into
    // view.
    const wide = view({ xMin: -1_000_000, xMax: 1_000_000, yMin: -1_000_000, yMax: 1_000_000 })
    const draft = draftFromGesture({
      ...base,
      view: wide,
      kind: 'line',
      points: [
        { x: 0, y: 0 },
        { x: 4_000, y: 3_000 },
      ],
    })
    expect(draft).not.toBeNull()
    for (const point of draft!.points) {
      for (const coordinate of point) {
        expect(Math.abs(coordinate)).toBeLessThanOrEqual(1_000_000)
      }
    }
  })

  it('keeps enough precision at a deep zoom', () => {
    // A fixed four decimals collapsed a stroke drawn in a 0.001-unit window to a
    // dot, because 1e-4 of a data unit is 40 px there.
    const zoomed = view({ xMin: 0, xMax: 0.001, yMin: 0, yMax: 0.001 })
    const draft = draftFromGesture({
      ...base,
      view: zoomed,
      kind: 'line',
      points: [
        { x: 0, y: 0 },
        { x: 400, y: 300 },
      ],
    })
    expect(draft).not.toBeNull()
    expect(draft!.points[0]).toEqual([0, 0.001])
    expect(draft!.points[1]).toEqual([0.001, 0])
  })
})

describe('paths', () => {
  const v = view({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 })

  it('draws a polyline for a pen stroke', () => {
    const path = annotationPath(annotation(), v, SIZE)
    expect(path.startsWith('M')).toBe(true)
    expect(path).toContain('L')
  })

  it('draws a closed rectangle outline', () => {
    const path = annotationPath(
      annotation({ kind: 'rectangle', points: [[-5, 5], [5, -5]] }),
      v,
      SIZE,
    )
    expect(path.endsWith('Z')).toBe(true)
    expect(path).not.toContain('NaN')
  })

  it('draws an ellipse with two arcs', () => {
    const path = annotationPath(
      annotation({ kind: 'ellipse', points: [[-5, 5], [5, -5]] }),
      v,
      SIZE,
    )
    expect((path.match(/a /g) ?? []).length).toBe(2)
    expect(path).not.toContain('NaN')
  })

  it('gives an arrow a head that scales with its width', () => {
    const thin = arrowHead(annotation({ kind: 'arrow', width: 1 }), v, SIZE)
    const thick = arrowHead(annotation({ kind: 'arrow', width: 8 }), v, SIZE)
    expect(thin).not.toBe('')
    expect(thick).not.toBe('')
    expect(thin).not.toBe(thick)
    // A line has no head.
    expect(arrowHead(annotation({ kind: 'line' }), v, SIZE)).toBe('')
  })

  it('never emits NaN for a degenerate window', () => {
    const degenerate = view({ xMin: 5, xMax: 5 })
    expect(annotationPath(annotation(), degenerate, SIZE)).not.toContain('NaN')
  })
})

describe('the eraser', () => {
  const v = view({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 })

  it('hits a stroke the pointer is on', () => {
    // A horizontal stroke at y = 0 spans the plot; its local y is the middle.
    const stroke = annotation({ points: [[-8, 0], [8, 0]] })
    expect(findAnnotationAt([stroke], { x: 200, y: 150 }, v, SIZE)?.id).toBe(stroke.id)
  })

  it('misses a stroke the pointer is far from', () => {
    const stroke = annotation({ points: [[-8, 0], [8, 0]] })
    expect(findAnnotationAt([stroke], { x: 200, y: 20 }, v, SIZE)).toBeNull()
  })

  it('measures the outline of a rectangle, not its diagonal', () => {
    const box = annotation({ kind: 'rectangle', points: [[-5, 5], [5, -5]] })
    // Centre of the box: on the diagonal but not on the drawn outline.
    expect(findAnnotationAt([box], { x: 200, y: 150 }, v, SIZE)).toBeNull()
    // On the top edge.
    expect(findAnnotationAt([box], { x: 200, y: 75 }, v, SIZE)?.id).toBe(box.id)
  })

  it('picks the nearest of two overlapping strokes', () => {
    const near = annotation({ id: newAnnotationId(), points: [[-8, 0], [8, 0]] })
    const far = annotation({
      id: newAnnotationId(),
      points: [[-8, 1], [8, 1]],
    })
    const hit = findAnnotationAt([far, near], { x: 200, y: 150 }, v, SIZE)
    expect(hit?.id).toBe(near.id)
  })

  it('hits a text annotation on its label box', () => {
    const label = annotation({ kind: 'text', points: [[0, 0]], text: 'asymptote' })
    const anchor = toLocal({ x: 0, y: 0 }, v, SIZE)
    expect(findAnnotationAt([label], { x: anchor.x + 20, y: anchor.y - 5 }, v, SIZE)?.id).toBe(
      label.id,
    )
    expect(findAnnotationAt([label], { x: anchor.x + 400, y: anchor.y - 5 }, v, SIZE)).toBeNull()
  })

  it('picks the label painted on top when two labels overlap', () => {
    // Marks render in array order, so the later label is the one the reader
    // sees; a press must select it, not the hidden one underneath.
    const under = annotation({ kind: 'text', points: [[0, 0]], text: 'underneath' })
    const over = annotation({ kind: 'text', points: [[0, 0]], text: 'on top' })
    const anchor = toLocal({ x: 0, y: 0 }, v, SIZE)
    const hit = findAnnotationAt([under, over], { x: anchor.x + 20, y: anchor.y - 5 }, v, SIZE)
    expect(hit?.id).toBe(over.id)
  })

  it('gives a thick stroke a wider target than a thin one', () => {
    const thin = annotation({ kind: 'pen', width: 1, points: [[-8, 0], [8, 0]] })
    const thick = annotation({ kind: 'highlight', width: 40, points: [[-8, 0], [8, 0]] })
    // 25 px above the stroke: outside a thin pen, inside a 40 px highlighter.
    expect(findAnnotationAt([thin], { x: 200, y: 125 }, v, SIZE)).toBeNull()
    expect(findAnnotationAt([thick], { x: 200, y: 125 }, v, SIZE)?.id).toBe(thick.id)
  })
})

describe('collection helpers', () => {
  it('filters by graph', () => {
    const a = annotation({ graphId: 'grf_a' })
    const b = annotation({ graphId: 'grf_b' })
    expect(annotationsForGraph([a, b], 'grf_a')).toEqual([a])
  })

  it('replaces by id rather than duplicating a retried frame', () => {
    const first = annotation({ id: 'ann_x' })
    const replaced = annotation({ id: 'ann_x', color: '#ef4444' })
    const list = upsertAnnotation([first], replaced)
    expect(list).toHaveLength(1)
    expect(list[0].color).toBe('#ef4444')
  })

  it('removes by id and by graph', () => {
    const a = annotation({ id: 'ann_a', graphId: 'grf_a' })
    const b = annotation({ id: 'ann_b', graphId: 'grf_b' })
    expect(removeAnnotation([a, b], 'ann_a')).toEqual([b])
    expect(removeAnnotationsForGraph([a, b], 'grf_a')).toEqual([b])
  })

  it('counts stored points', () => {
    expect(totalAnnotationPoints([annotation(), annotation()])).toBe(4)
  })

  it('refuses to project an unusable window', () => {
    expect(canProject(view())).toBe(true)
    expect(canProject(view({ xMin: 5, xMax: 5 }))).toBe(false)
    expect(canProject(view({ xMin: Number.NaN }))).toBe(false)
  })
})

describe('exported callout contrast', () => {
  const contrast = (ink: string, halo: string) => {
    const a = inkRelativeLuminance(ink) ?? 0
    const b = inkRelativeLuminance(halo) ?? 0
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  }

  // The fidelity fixture draws "Surface anchor" in #6ad055. Rendered at 200 dpi
  // that callout measured 1.91:1 against its white halo, so the halo must flip.
  it('gives a light pen colour a dark halo', () => {
    expect(contrast('#6ad055', '#ffffff')).toBeLessThan(3)
    expect(annotationHalo('#6ad055')).toBe('#0b1220')
    expect(contrast('#6ad055', annotationHalo('#6ad055'))).toBeGreaterThan(4.5)
  })

  it('keeps a white halo for dark ink', () => {
    expect(annotationHalo('#1e293b')).toBe('#ffffff')
    expect(contrast('#1e293b', annotationHalo('#1e293b'))).toBeGreaterThan(4.5)
  })

  it('writes the halo it chose into the exported text mark', () => {
    const svg = annotationSvg({ kind: 'text', color: '#6ad055', width: 14, text: 'Surface anchor' }, [{ x: 10, y: 20 }])
    expect(svg).toContain('stroke="#0b1220"')
    expect(svg).toContain('fill="#6ad055"')
    expect(svg).toContain('paint-order="stroke"')
  })

  it('falls back to a white halo for a colour it cannot parse', () => {
    expect(annotationHalo('currentColor')).toBe('#ffffff')
  })
})
