import * as THREE from 'three'
import type { Graph3DDomain, Graph3DObject } from '../../types/board.ts'

export function createDefaultGraph3DObject(): Graph3DObject {
  return {
    id: 'graph_001',
    equation: '0.2 * (x^2 + y^2)',
    domain: {
      xMin: -5,
      xMax: 5,
      yMin: -5,
      yMax: 5,
    },
    scale: 1,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    visible: true,
    showAxes: true,
    showGrid: true,
    wireframe: false,
    selectedPoint: null,
    showTangentPlane: false,
    showGradient: false,
    showDoubleIntegral: false,
    showVectorField: false,
  }
}

export interface SampledSurfaceGrid {
  xs: number[]
  ys: number[]
  /** Row-major grid: zs[row][col] corresponds to ys[row], xs[col], or null when undefined/singular. */
  zs: (number | null)[][]
  zMin: number
  zMax: number
}

const Z_CLIP_LIMIT = 15

export function sampleFallbackParaboloid(
  domain: Graph3DDomain,
  steps = 40,
): SampledSurfaceGrid {
  const xs: number[] = []
  const ys: number[] = []
  const zs: (number | null)[][] = []
  let zMin = Number.POSITIVE_INFINITY
  let zMax = Number.NEGATIVE_INFINITY

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    xs.push(domain.xMin + (domain.xMax - domain.xMin) * t)
    ys.push(domain.yMin + (domain.yMax - domain.yMin) * t)
  }

  for (let r = 0; r <= steps; r += 1) {
    const y = ys[r]
    const row: (number | null)[] = []
    for (let c = 0; c <= steps; c += 1) {
      const x = xs[c]
      const z = (x * x + y * y) * 0.2
      const clamped = Math.max(-Z_CLIP_LIMIT, Math.min(Z_CLIP_LIMIT, z))
      row.push(clamped)
      if (clamped < zMin) zMin = clamped
      if (clamped > zMax) zMax = clamped
    }
    zs.push(row)
  }

  return {
    xs,
    ys,
    zs,
    zMin: Number.isFinite(zMin) ? zMin : 0,
    zMax: Number.isFinite(zMax) ? zMax : 1,
  }
}

function heightToColor(normalizedT: number): THREE.Color {
  // Smooth cool-to-warm mathematical colormap: indigo -> cyan -> emerald -> amber -> rose
  const t = Math.max(0, Math.min(1, normalizedT))
  const stops: [number, number, number][] = [
    [0.24, 0.23, 0.72], // deep indigo
    [0.06, 0.65, 0.82], // cyan
    [0.14, 0.77, 0.48], // emerald
    [0.96, 0.66, 0.14], // amber
    [0.90, 0.25, 0.34], // rose
  ]
  const scaled = t * (stops.length - 1)
  const idx = Math.min(stops.length - 2, Math.floor(scaled))
  const frac = scaled - idx
  const c0 = stops[idx]
  const c1 = stops[idx + 1]
  return new THREE.Color(
    c0[0] + (c1[0] - c0[0]) * frac,
    c0[1] + (c1[1] - c0[1]) * frac,
    c0[2] + (c1[2] - c0[2]) * frac,
  )
}

export function buildSurfaceGeometry(grid: SampledSurfaceGrid): THREE.BufferGeometry {
  const rows = grid.ys.length
  const cols = grid.xs.length
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []

  const zSpan = Math.max(1e-6, grid.zMax - grid.zMin)
  const vertexIndexGrid: number[][] = Array.from({ length: rows }, () =>
    Array<number>(cols).fill(-1),
  )

  let nextVertex = 0
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const z = grid.zs[r]?.[c]
      if (z === null || z === undefined || !Number.isFinite(z)) {
        continue
      }
      positions.push(grid.xs[c], grid.ys[r], z)
      const color = heightToColor((z - grid.zMin) / zSpan)
      colors.push(color.r, color.g, color.b)
      vertexIndexGrid[r][c] = nextVertex
      nextVertex += 1
    }
  }

  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cols - 1; c += 1) {
      const a = vertexIndexGrid[r][c]
      const b = vertexIndexGrid[r][c + 1]
      const d = vertexIndexGrid[r + 1][c]
      const e = vertexIndexGrid[r + 1][c + 1]

      if (a >= 0 && b >= 0 && d >= 0) {
        indices.push(a, b, d)
      }
      if (b >= 0 && e >= 0 && d >= 0) {
        indices.push(b, e, d)
      }
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

export function buildAxisLabelSprite(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement('canvas')
  canvas.width = 96
  canvas.height = 96
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.font = 'bold 48px ui-sans-serif, system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = color
    ctx.fillText(text, 48, 48)
  }
  const texture = new THREE.CanvasTexture(canvas)
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true })
  const sprite = new THREE.Sprite(material)
  sprite.scale.set(0.85, 0.85, 0.85)
  return sprite
}
