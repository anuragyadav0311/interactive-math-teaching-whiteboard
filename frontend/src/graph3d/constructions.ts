/**
 * 3D mathematical constructions — the typed, persisted descriptions (M8.U5.2).
 *
 * A construction is a statement about objects that already exist in the scene: it
 * references them by stable id and carries the mathematical parameters (bounds,
 * reference plane, revolution interval, tangent point). Like the 2D constructions of
 * M8.U5.1 it is part of the lesson spec, so it synchronises, persists and exports
 * with everything else — and it is deliberately separate from annotations, which are
 * freehand marks, not mathematics.
 *
 * Supported families (the documented scope of this batch — anything outside them is
 * rejected or warned about, never silently approximated):
 *
 * - `volume-under`    — the region between one height field and a horizontal
 *                       reference plane over a rectangle; signed double integral
 *                       and nonnegative geometric volume.
 * - `volume-between`  — the region between two height fields over a common
 *                       rectangle, including where they exchange order.
 * - `patch`           — a highlighted bounded patch of one surface.
 * - `revolution`      — the solid from rotating a planar profile curve about the
 *                       x- or y-axis (disks, or shells for the y-axis).
 * - `tangent-plane`   — the approximate tangent plane at one point of a surface,
 *                       shown only where the partial derivatives resolve reliably.
 */

import type { SceneInterval, SceneValidationError } from './spec.ts'
import { GRAPH3D_LIMITS } from './limits.ts'

export type SceneConstructionKind =
  | 'volume-under'
  | 'volume-between'
  | 'patch'
  | 'revolution'
  | 'tangent-plane'

interface ConstructionBase {
  id: string
  visible: boolean
  /** Optional sRGB ink; an absent value retains this kind's original palette. */
  color?: string
}

export interface VolumeUnderConstruction extends ConstructionBase {
  kind: 'volume-under'
  surfaceId: string
  x: SceneInterval
  y: SceneInterval
  /** The horizontal plane the region is measured down to. Default 0. */
  reference: number
}

export interface VolumeBetweenConstruction extends ConstructionBase {
  kind: 'volume-between'
  surfaceId: string
  compareSurfaceId: string
  x: SceneInterval
  y: SceneInterval
}

export interface PatchConstruction extends ConstructionBase {
  kind: 'patch'
  surfaceId: string
  x: SceneInterval
  y: SceneInterval
}

export interface RevolutionConstruction extends ConstructionBase {
  kind: 'revolution'
  curveId: string
  /** The curve's own t interval that is swept, as every other interval in the contract. */
  interval: SceneInterval
  axis: 'x' | 'y'
}

export interface TangentPlaneConstruction extends ConstructionBase {
  kind: 'tangent-plane'
  surfaceId: string
  at: { x: number; y: number }
}

export type SceneConstruction =
  | VolumeUnderConstruction
  | VolumeBetweenConstruction
  | PatchConstruction
  | RevolutionConstruction
  | TangentPlaneConstruction

export const SCENE_CONSTRUCTION_KINDS: readonly SceneConstructionKind[] = [
  'volume-under',
  'volume-between',
  'patch',
  'revolution',
  'tangent-plane',
]

export const SCENE_CONSTRUCTION_COLORS: Record<SceneConstructionKind, string> = {
  'volume-under': '#0ea5e9',
  'volume-between': '#8b5cf6',
  patch: '#f59e0b',
  revolution: '#10b981',
  'tangent-plane': '#ef4444',
}

export function sceneConstructionColor(construction: SceneConstruction): string {
  return construction.color ?? SCENE_CONSTRUCTION_COLORS[construction.kind]
}

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/

export const SCENE_CONSTRUCTION_ID_PATTERN = /^con_[A-Za-z0-9_-]{1,32}$/

/** The kind of scene object each construction kind may reference. */
function requiredSourceKind(construction: SceneConstruction): 'surface' | 'curve' | null {
  switch (construction.kind) {
    case 'volume-under':
    case 'volume-between':
    case 'patch':
    case 'tangent-plane':
      return 'surface'
    case 'revolution':
      return 'curve'
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function intervalProblem(
  interval: SceneInterval | undefined,
  label: string,
  path: string,
): SceneValidationError | null {
  if (
    !interval ||
    !isFiniteNumber(interval.min) ||
    !isFiniteNumber(interval.max) ||
    !(interval.min < interval.max)
  ) {
    return { code: 'INVALID_INTERVAL', message: `${label} needs min < max.`, path }
  }
  const limit = GRAPH3D_LIMITS.maxAbsCoordinate
  if (Math.abs(interval.min) > limit || Math.abs(interval.max) > limit) {
    return { code: 'OUT_OF_RANGE', message: `${label} is outside the supported range.`, path }
  }
  return null
}

/**
 * The client mirror of the server's construction checks. Reports every problem, not
 * just the first, so a teacher fixes a form in one pass.
 */
export function validateSceneConstructions(
  objects: ReadonlyArray<{ id: string; kind: string }>,
  constructions: readonly SceneConstruction[],
  base: string,
): SceneValidationError[] {
  const errors: SceneValidationError[] = []
  const limit = GRAPH3D_LIMITS.maxConstructionsPerScene
  if (constructions.length > limit) {
    errors.push({
      code: 'TOO_MANY_CONSTRUCTIONS',
      message: `A scene supports at most ${limit} constructions.`,
      path: base,
    })
  }
  const seen = new Set<string>()
  const byId = new Map(objects.map((object) => [object.id, object]))
  for (const [index, construction] of constructions.entries()) {
    const path = `${base}.${index}`
    if (!SCENE_CONSTRUCTION_KINDS.includes(construction.kind as SceneConstructionKind)) {
      errors.push({
        code: 'UNKNOWN_KIND',
        message: 'This construction kind is not supported.',
        path: `${path}.kind`,
      })
      continue
    }
    if (!SCENE_CONSTRUCTION_ID_PATTERN.test(construction.id)) {
      errors.push({ code: 'INVALID_ID', message: 'Construction id is not a con_ id.', path: `${path}.id` })
    }
    if (seen.has(construction.id)) {
      errors.push({ code: 'DUPLICATE_ID', message: 'Construction id is used twice.', path: `${path}.id` })
    }
    seen.add(construction.id)
    if (construction.color != null && !COLOR_PATTERN.test(construction.color)) {
      errors.push({ code: 'INVALID_FIELD', message: 'Colour must be #rrggbb.', path: `${path}.color` })
    }

    const kind = requiredSourceKind(construction)
    if (kind) {
      const sourceId = construction.kind === 'revolution' ? construction.curveId : construction.surfaceId
      const source = byId.get(sourceId)
      if (!source || source.kind !== kind) {
        errors.push({
          code: 'MISSING_SOURCE',
          message:
            kind === 'curve'
              ? 'This construction needs a curve from this scene.'
              : 'This construction needs a surface from this scene.',
          path: `${path}.${kind === 'curve' ? 'curveId' : 'surfaceId'}`,
        })
      }
    }
    if (construction.kind === 'volume-between' && construction.surfaceId === construction.compareSurfaceId) {
      errors.push({
        code: 'SAME_SOURCE',
        message: 'Pick two different surfaces.',
        path: `${path}.compareSurfaceId`,
      })
    }

    if (
      construction.kind === 'volume-under' ||
      construction.kind === 'volume-between' ||
      construction.kind === 'patch'
    ) {
      const x = intervalProblem(construction.x, 'The x bounds', `${path}.x`)
      if (x) errors.push(x)
      const y = intervalProblem(construction.y, 'The y bounds', `${path}.y`)
      if (y) errors.push(y)
    }
    if (construction.kind === 'volume-under' && !isFiniteNumber(construction.reference)) {
      errors.push({ code: 'NOT_FINITE', message: 'The reference plane needs a finite height.', path: `${path}.reference` })
    }
    if (construction.kind === 'revolution') {
      const interval = construction.interval
      if (
        !interval ||
        !isFiniteNumber(interval.min) ||
        !isFiniteNumber(interval.max) ||
        !(interval.min < interval.max)
      ) {
        errors.push({ code: 'INVALID_INTERVAL', message: 'The revolution interval needs min < max.', path: `${path}.interval` })
      } else {
        const curve = byId.get(construction.curveId)
        if (curve && curve.kind === 'curve') {
          const tRange = (curve as { tRange?: SceneInterval }).tRange
          if (!tRange || interval.min < tRange.min || interval.max > tRange.max) {
            errors.push({
              code: 'OUT_OF_CURVE',
              message: 'The revolution interval must lie inside the curve’s own interval.',
              path: `${path}.interval`,
            })
          }
        }
      }
      if (construction.axis !== 'x' && construction.axis !== 'y') {
        errors.push({ code: 'INVALID_AXIS', message: 'Revolution rotates about the x-axis or the y-axis.', path: `${path}.axis` })
      }
    }
    if (
      construction.kind === 'tangent-plane' &&
      (!isFiniteNumber(construction.at?.x) || !isFiniteNumber(construction.at?.y))
    ) {
      errors.push({ code: 'NOT_FINITE', message: 'The tangent point needs finite coordinates.', path: `${path}.at` })
    }
  }
  return errors
}

/** A new id for a construction minted on the client, with the same crypto fallback as scenes. */
export function newSceneConstructionId(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
  let id = 'con_'
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(8))
    for (const byte of bytes) id += alphabet[byte % alphabet.length]
  } else {
    for (let index = 0; index < 8; index += 1) {
      id += alphabet[Math.floor(Math.random() * alphabet.length)]
    }
  }
  return id
}

/**
 * A sensible first construction of a kind: the first visible source object and
 * bounds taken from that object's own domain, so "add" produces something correct
 * immediately and the teacher adjusts from there.
 */
export function createSceneConstruction(
  kind: SceneConstructionKind,
  definition: {
    objects: ReadonlyArray<{
      id: string
      kind: string
      visible: boolean
      domain?: { x: SceneInterval; y: SceneInterval }
      tRange?: SceneInterval
    }>
  },
): SceneConstruction | null {
  const base = { id: newSceneConstructionId(), visible: true }
  const surfaces = definition.objects.filter(
    (object) => object.kind === 'surface' && object.visible && object.domain,
  )
  const firstSurface = surfaces[0]
  const firstCurve = definition.objects.find(
    (object) => object.kind === 'curve' && object.visible && object.tRange,
  )

  switch (kind) {
    case 'volume-under': {
      if (!firstSurface?.domain) return null
      return {
        ...base,
        kind,
        surfaceId: firstSurface.id,
        x: { ...firstSurface.domain.x },
        y: { ...firstSurface.domain.y },
        reference: 0,
      }
    }
    case 'volume-between': {
      const second = surfaces[1]
      if (!firstSurface?.domain || !second?.domain) return null
      return {
        ...base,
        kind,
        surfaceId: firstSurface.id,
        compareSurfaceId: second.id,
        x: { ...firstSurface.domain.x },
        y: { ...firstSurface.domain.y },
      }
    }
    case 'patch': {
      if (!firstSurface?.domain) return null
      return {
        ...base,
        kind,
        surfaceId: firstSurface.id,
        x: { ...firstSurface.domain.x },
        y: { ...firstSurface.domain.y },
      }
    }
    case 'revolution': {
      if (!firstCurve?.tRange) return null
      return {
        ...base,
        kind,
        curveId: firstCurve.id,
        interval: { ...firstCurve.tRange },
        axis: 'x',
      }
    }
    case 'tangent-plane': {
      if (!firstSurface?.domain) return null
      return {
        ...base,
        kind,
        surfaceId: firstSurface.id,
        at: {
          x: (firstSurface.domain.x.min + firstSurface.domain.x.max) / 2,
          y: (firstSurface.domain.y.min + firstSurface.domain.y.max) / 2,
        },
      }
    }
  }
}

/**
 * Constructions that survive deleting a scene object: none that reference it.
 * Called wherever a definition is committed, so a deleted surface never leaves a
 * construction pointing at an id that no longer exists.
 */
export function withoutSceneObject(
  constructions: readonly SceneConstruction[],
  objectId: string,
): SceneConstruction[] {
  return constructions.filter(
    (construction) =>
      !(
        (construction.kind !== 'revolution' && construction.surfaceId === objectId) ||
        (construction.kind === 'volume-between' && construction.compareSurfaceId === objectId) ||
        (construction.kind === 'revolution' && construction.curveId === objectId)
      ),
  )
}

/** A short human description for captions and panel rows. */
export function describeSceneConstruction(
  construction: SceneConstruction,
  objects: ReadonlyArray<{ id: string; label?: string; kind: string; expression?: string; x?: string; y?: string; z?: string }>,
): string {
  const nameOf = (id: string) => {
    const object = objects.find((candidate) => candidate.id === id)
    if (!object) return id
    if (object.label) return object.label
    if (object.kind === 'surface' || object.kind === 'plane') return `z = ${object.expression ?? '?'}`
    if (object.kind === 'curve') return `(${object.x}, ${object.y}, ${object.z})`
    return id
  }
  switch (construction.kind) {
    case 'volume-under':
      return `Volume under ${nameOf(construction.surfaceId)} above z = ${construction.reference}`
    case 'volume-between':
      return `Volume between ${nameOf(construction.surfaceId)} and ${nameOf(construction.compareSurfaceId)}`
    case 'patch':
      return `Highlighted patch of ${nameOf(construction.surfaceId)}`
    case 'revolution':
      return `Revolution of ${nameOf(construction.curveId)} about the ${construction.axis}-axis`
    case 'tangent-plane':
      return `Tangent plane to ${nameOf(construction.surfaceId)} at (${construction.at.x}, ${construction.at.y})`
  }
}
