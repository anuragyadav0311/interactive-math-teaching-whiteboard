import type { LaserTrailPoint } from './laserTrail.ts'

export type LaserLocation =
  | { space: 'board' }
  | { space: 'graph-data' | 'scene-view'; graphId: string }

export type LaserGestureBatch = LaserLocation & {
  gestureId: string
  points: [number, number][]
  ended: boolean
}

export type RemoteLaserTrail = LaserLocation & { key: string; points: LaserTrailPoint[] }

const SURFACE = '[data-laser-space][data-laser-graph-id]'

export function laserSurface(target: Element | null): Element | null {
  return target?.closest(SURFACE) ?? null
}

export function surfaceLocation(surface: Element): LaserLocation | null {
  const space = surface.getAttribute('data-laser-space')
  const graphId = surface.getAttribute('data-laser-graph-id')
  return graphId && (space === 'graph-data' || space === 'scene-view') ? { space, graphId } : null
}

function dataWindow(surface: Element): number[] | null {
  const values = (surface.getAttribute('data-laser-view') ?? '').split(',').map(Number)
  return values.length === 4 && values.every(Number.isFinite) && values[0] < values[1] && values[2] < values[3]
    ? values : null
}

export function surfacePoint(surface: Element, clientX: number, clientY: number): { x: number; y: number } | null {
  const rect = surface.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
  const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height))
  if (surface.getAttribute('data-laser-space') === 'scene-view') return { x, y }
  const view = dataWindow(surface)
  if (!view) return null
  const [xMin, xMax, yMin, yMax] = view
  return { x: xMin + x * (xMax - xMin), y: yMax - y * (yMax - yMin) }
}

export function findLaserSurface(host: Element, location: LaserLocation, dialog: boolean): Element | null {
  if (location.space === 'board') return null
  return Array.from(host.querySelectorAll(SURFACE)).find((surface) =>
    surface.getAttribute('data-laser-graph-id') === location.graphId &&
    surface.getAttribute('data-laser-space') === location.space &&
    Boolean(surface.closest('.expanded-view')) === dialog,
  ) ?? null
}

export function projectLaserPoint(surface: Element, x: number, y: number, host: Element): { x: number; y: number } | null {
  const rect = surface.getBoundingClientRect()
  const origin = host.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  if (surface.getAttribute('data-laser-space') === 'graph-data') {
    const view = dataWindow(surface)
    if (!view) return null
    const [xMin, xMax, yMin, yMax] = view
    x = (x - xMin) / (xMax - xMin)
    y = (yMax - y) / (yMax - yMin)
  }
  return { x: rect.left - origin.left + x * rect.width, y: rect.top - origin.top + y * rect.height }
}
