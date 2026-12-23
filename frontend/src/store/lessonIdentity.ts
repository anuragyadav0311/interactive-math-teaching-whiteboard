import { equationContent } from './equationContent.ts'
/** Exact equality for stored editable content, independent of transport revisions. */
import {
  isGraphSpec, isScene3DSpec, type AnyGraphSpec, type AnyGraphAnnotation,
} from '../types/graph.ts'
import type { EquationObject } from '../types/board.ts'

type Bag = Record<string, unknown>
interface LessonContent {
  elements: readonly unknown[]
  equations: readonly EquationObject[]
  graphs: readonly AnyGraphSpec[]
  graphAnnotations: readonly AnyGraphAnnotation[]
}

function without(value: object, names: readonly string[]): Bag {
  const result = { ...value } as Bag
  for (const key of names) delete result[key]
  return result
}

export function canonicalData(value: unknown): string {
  if (Array.isArray(value)) return ordered(value.map(canonicalData))
  if (value !== null && typeof value === 'object') {
    const fields = value as Bag
    const entries = Object.keys(fields).filter(key => fields[key] !== undefined).sort()
    return '{' + entries.map(key => JSON.stringify(key) + ':' + canonicalData(fields[key])).join(',') + '}'
  }
  return JSON.stringify(value) ?? 'null'
}

/** Keys are already encoded JSON values. Preserve meaningful layer/list order. */
export function ordered(keys: readonly string[]): string {
  return '[' + keys.join(',') + ']'
}

export function graphIdentity(graph: AnyGraphSpec, editableOnly = false): string {
  // No assumption about the meaning of a field inside a future schema.
  if (!isGraphSpec(graph) && !isScene3DSpec(graph)) return canonicalData(graph)
  const content = { ...graph } as Bag
  delete content.presentationRevision
  if (editableOnly) {
    delete content.presentationView
    delete content.presentationCamera
  }
  if (content.meta && typeof content.meta === 'object') {
    const rest = without(content.meta, ['createdBy', 'createdAt', 'updatedBy', 'updatedAt', 'revision'])
    if (Object.keys(rest).length) content.meta = rest
    else delete content.meta
  } else if (content.meta == null) {
    delete content.meta
  }
  return canonicalData(content)
}

export function markIdentity(mark: AnyGraphAnnotation): string {
  return canonicalData(without(mark, ['revision', 'createdAt', 'authorId', 'authorName']))
}

function nativeIdentity(element: unknown): string {
  return canonicalData(element !== null && typeof element === 'object'
    ? without(element, ['version', 'versionNonce', 'updated'])
    : element)
}

interface Entry { version: unknown; nonce: unknown; text: string }
type Key = Entry | string

// Shared graphs, equations and annotations are replaced on edit. Excalidraw can
// mutate in place, in which case its version/nonce invalidates the cached value.
// Without a version we recompute defensively. A pointer-only callback scans
// references, not 90,000 points, and reuses the previous encoded sequence.
function layer<T>(project: (value: T) => string, native = false) {
  const cache = new WeakMap<object, Entry>()
  let previous: Key[] = []
  let result = '[]'
  return (items: readonly T[]): string => {
    let changed: Key[] | undefined = items.length === previous.length ? undefined : []
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      let key: Key
      if (item !== null && typeof item === 'object') {
        const obj = item as Bag
        const version = native ? obj.version : undefined
        const nonce = native ? obj.versionNonce : undefined
        let entry = cache.get(item)
        if (!entry || entry.version !== version || entry.nonce !== nonce || (native && version === undefined)) {
          entry = { version, nonce, text: project(item) }
          cache.set(item, entry)
        }
        key = entry
      } else {
        key = project(item)
      }
      if (!changed && key !== previous[i]) changed = previous.slice(0, i)
      changed?.push(key)
    }
    if (changed) {
      result = ordered(changed.map(key => typeof key === 'string' ? key : key.text))
      previous = changed
    }
    return result
  }
}

export function createLessonIdentity() {
  const elements = layer(nativeIdentity, true)
  const equations = layer<EquationObject>((equation) => canonicalData(equationContent(equation)))
  const graphs = layer((graph: AnyGraphSpec) => graphIdentity(graph))
  const marks = layer(markIdentity)
  let previous: string[] = []
  let result = ''
  return (scene: LessonContent): string => {
    const parts = [elements(scene.elements), equations(scene.equations), graphs(scene.graphs), marks(scene.graphAnnotations)]
    if (parts.some((key, i) => key !== previous[i])) {
      previous = parts
      result = ordered(parts)
    }
    return result
  }
}
