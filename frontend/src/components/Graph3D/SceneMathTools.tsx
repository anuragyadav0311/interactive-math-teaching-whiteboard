/**
 * The Math tools menu for one 3D scene (M8.U5.2).
 *
 * The 3D counterpart of `Graph/GraphMathTools`: it edits `definition.constructions`
 * through the same preview/commit path as a parameter slider, so constructions sync,
 * persist and undo like any other scene edit. Readouts come from the build (the same
 * pass that produced the geometry), so the numbers shown are the numbers drawn — a
 * panel that recomputed independently could disagree with the picture.
 */

import { useState, type ReactNode } from 'react'
import type { Scene3DSpec } from '../../graph3d/spec.ts'
import {
  SCENE_CONSTRUCTION_COLORS,
  SCENE_CONSTRUCTION_KINDS,
  createSceneConstruction,
  describeSceneConstruction,
  type SceneConstruction,
  type SceneConstructionKind,
} from '../../graph3d/constructions.ts'
import type { ConstructionReadout } from '../../graph3d/constructionGeometry.ts'

const KIND_LABELS: Record<SceneConstructionKind, string> = {
  'volume-under': 'Volume under surface',
  'volume-between': 'Volume between surfaces',
  patch: 'Highlight patch',
  revolution: 'Solid of revolution',
  'tangent-plane': 'Tangent plane',
}

/** What a kind needs before "add" can build something valid. */
function requirement(kind: SceneConstructionKind): string | null {
  if (kind === 'revolution') return 'Needs a curve in this scene.'
  if (kind === 'volume-between') return 'Needs two surfaces in this scene.'
  return 'Needs a surface in this scene.'
}

export interface SceneMathToolsProps {
  spec: Scene3DSpec
  open: boolean
  readouts: readonly ConstructionReadout[]
  canWrite: boolean
  onPreview: (constructions: SceneConstruction[]) => void
  onCommit: (constructions: SceneConstruction[]) => void
  onClose: () => void
  /** Rendered in the docked inspector, where it flows under the tabs. */
  docked?: boolean
}

function NumberField({
  label,
  value,
  onPreview,
  onCommit,
}: {
  label: string
  value: number
  onPreview: (value: number) => void
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(value))
  const [lastValue, setLastValue] = useState(value)
  if (lastValue !== value) {
    setLastValue(value)
    setDraft(String(value))
  }
  const parse = (text: string): number | null => {
    const parsed = Number(text)
    return Number.isFinite(parsed) ? parsed : null
  }
  return (
    <label className="graph-math-field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="decimal"
        step="any"
        value={draft}
        aria-label={label}
        onChange={(event) => {
          setDraft(event.target.value)
          const parsed = parse(event.target.value)
          if (parsed !== null) onPreview(parsed)
        }}
        onBlur={() => {
          const parsed = parse(draft)
          if (parsed !== null) onCommit(parsed)
          else setDraft(String(value))
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            const parsed = parse(draft)
            if (parsed !== null) onCommit(parsed)
          }
        }}
      />
    </label>
  )
}

function SourceSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: ReadonlyArray<{ id: string; label: string }>
  onChange: (id: string) => void
}) {
  return (
    <label className="graph-math-field">
      <span>{label}</span>
      <select value={value} aria-label={label} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

function shortName(spec: Scene3DSpec, id: string): string {
  const object = spec.definition.objects.find((candidate) => candidate.id === id)
  if (!object) return id
  if ('expression' in object && object.expression) return `z = ${object.expression}`
  if ('x' in object && typeof object.x === 'string') return `(${object.x}, ${object.y}, ${object.z})`
  return id
}

/** One construction's editor, keyed by kind. The row above it shows the live readout. */
function ConstructionEditor({
  spec,
  construction,
  onPreview,
  onCommit,
}: {
  spec: Scene3DSpec
  construction: SceneConstruction
  onPreview: (next: SceneConstruction) => void
  onCommit: (next: SceneConstruction) => void
}) {
  const surfaces = spec.definition.objects
    .filter((object) => object.kind === 'surface')
    .map((object) => ({ id: object.id, label: shortName(spec, object.id) }))
  const curves = spec.definition.objects
    .filter((object) => object.kind === 'curve')
    .map((object) => ({ id: object.id, label: shortName(spec, object.id) }))
  const patch = (changes: Partial<SceneConstruction>) => onPreview({ ...construction, ...changes } as SceneConstruction)
  const commit = (changes: Partial<SceneConstruction>) => onCommit({ ...construction, ...changes } as SceneConstruction)
  const intervalFields = (axis: 'x' | 'y', interval: { min: number; max: number }): ReactNode => (
    <span className="graph-math-bounds">
      <NumberField
        label={`${axis} min`}
        value={interval.min}
        onPreview={(value) => patch({ [axis]: { ...interval, min: value } })}
        onCommit={(value) => commit({ [axis]: { ...interval, min: value } })}
      />
      <NumberField
        label={`${axis} max`}
        value={interval.max}
        onPreview={(value) => patch({ [axis]: { ...interval, max: value } })}
        onCommit={(value) => commit({ [axis]: { ...interval, max: value } })}
      />
    </span>
  )

  switch (construction.kind) {
    case 'volume-under':
      return (
        <>
          <SourceSelect label="Surface" value={construction.surfaceId} options={surfaces} onChange={(id) => commit({ surfaceId: id })} />
          {intervalFields('x', construction.x)}
          {intervalFields('y', construction.y)}
          <NumberField
            label="Reference plane"
            value={construction.reference}
            onPreview={(value) => patch({ reference: value })}
            onCommit={(value) => commit({ reference: value })}
          />
        </>
      )
    case 'volume-between':
      return (
        <>
          <SourceSelect label="First surface" value={construction.surfaceId} options={surfaces} onChange={(id) => commit({ surfaceId: id })} />
          <SourceSelect
            label="Second surface"
            value={construction.compareSurfaceId}
            options={surfaces.filter((option) => option.id !== construction.surfaceId)}
            onChange={(id) => commit({ compareSurfaceId: id })}
          />
          {intervalFields('x', construction.x)}
          {intervalFields('y', construction.y)}
        </>
      )
    case 'patch':
      return (
        <>
          <SourceSelect label="Surface" value={construction.surfaceId} options={surfaces} onChange={(id) => commit({ surfaceId: id })} />
          {intervalFields('x', construction.x)}
          {intervalFields('y', construction.y)}
        </>
      )
    case 'revolution':
      return (
        <>
          <SourceSelect label="Profile curve" value={construction.curveId} options={curves} onChange={(id) => commit({ curveId: id })} />
          <span className="graph-math-bounds">
            <NumberField
              label="t min"
              value={construction.interval.min}
              onPreview={(value) => patch({ interval: { ...construction.interval, min: value } })}
              onCommit={(value) => commit({ interval: { ...construction.interval, min: value } })}
            />
            <NumberField
              label="t max"
              value={construction.interval.max}
              onPreview={(value) => patch({ interval: { ...construction.interval, max: value } })}
              onCommit={(value) => commit({ interval: { ...construction.interval, max: value } })}
            />
          </span>
          <label className="graph-math-field">
            <span>Rotate about</span>
            <select
              value={construction.axis}
              aria-label="Rotation axis"
              onChange={(event) => commit({ axis: event.target.value as 'x' | 'y' })}
            >
              <option value="x">x-axis (disks)</option>
              <option value="y">y-axis (shells)</option>
            </select>
          </label>
        </>
      )
    case 'tangent-plane':
      return (
        <>
          <SourceSelect label="Surface" value={construction.surfaceId} options={surfaces} onChange={(id) => commit({ surfaceId: id })} />
          <NumberField
            label="Point x"
            value={construction.at.x}
            onPreview={(value) => patch({ at: { ...construction.at, x: value } })}
            onCommit={(value) => commit({ at: { ...construction.at, x: value } })}
          />
          <NumberField
            label="Point y"
            value={construction.at.y}
            onPreview={(value) => patch({ at: { ...construction.at, y: value } })}
            onCommit={(value) => commit({ at: { ...construction.at, y: value } })}
          />
        </>
      )
  }
}

export function SceneMathTools({
  spec,
  open,
  readouts,
  canWrite,
  onPreview,
  onCommit,
  onClose,
  docked = false,
}: SceneMathToolsProps) {
  const [openId, setOpenId] = useState<string | null>(null)
  if (!open) return null
  const constructions = spec.definition.constructions ?? []
  const hasSurface = spec.definition.objects.some((object) => object.kind === 'surface')
  const hasCurve = spec.definition.objects.some((object) => object.kind === 'curve')
  const hasTwoSurfaces = spec.definition.objects.filter((object) => object.kind === 'surface').length >= 2

  const add = (kind: SceneConstructionKind) => {
    const created = createSceneConstruction(kind, spec.definition)
    if (!created) return
    onCommit([...constructions, created])
    setOpenId(created.id)
  }

  const update = (next: SceneConstruction) => {
    onPreview(constructions.map((item) => (item.id === next.id ? next : item)))
  }
  const commitUpdate = (next: SceneConstruction) => {
    onCommit(constructions.map((item) => (item.id === next.id ? next : item)))
  }
  const remove = (id: string) => {
    onCommit(constructions.filter((item) => item.id !== id))
  }
  const toggleVisible = (item: SceneConstruction) => {
    onCommit(constructions.map((candidate) => (candidate.id === item.id ? { ...candidate, visible: !candidate.visible } : candidate)))
  }

  return (
    <section
      className={`graph-math-tools${docked ? ' is-docked' : ''}`}
      aria-label="3D math tools"
      data-scene-math-tools
    >
      {docked ? null : (
        <header className="graph-math-header">
          <h3>Math tools</h3>
          <button type="button" className="graph-mini-btn" aria-label="Close math tools" onClick={onClose}>
            ✕
          </button>
        </header>
      )}

      {canWrite && (
        <div className="graph-math-add" role="group" aria-label="Add a construction">
          {SCENE_CONSTRUCTION_KINDS.map((kind) => {
            const blocked =
              (kind === 'revolution' && !hasCurve) ||
              (kind === 'volume-between' && !hasTwoSurfaces) ||
              ((kind === 'volume-under' || kind === 'patch' || kind === 'tangent-plane') && !hasSurface)
            return (
              <button
                key={kind}
                type="button"
                disabled={blocked}
                title={blocked ? (requirement(kind) ?? undefined) : KIND_LABELS[kind]}
                aria-label={`Add ${KIND_LABELS[kind]}`}
                onClick={() => add(kind)}
              >
                {KIND_LABELS[kind]}
              </button>
            )
          })}
        </div>
      )}

      {!canWrite && <p className="graph-math-empty">Only the host can edit constructions.</p>}

      {constructions.length === 0 ? (
        <p className="graph-math-empty">
          Add a construction to measure this scene: volumes under or between surfaces, a solid of
          revolution, a highlighted patch or a tangent plane.
        </p>
      ) : (
        <ul className="graph-math-list">
          {constructions.map((construction) => {
            const readout = readouts.find((item) => item.id === construction.id)
            const expanded = openId === construction.id
            return (
              <li key={construction.id} className={`graph-math-item${expanded ? ' is-selected' : ''}`}>
                <div className="graph-math-item-name">
                  <span
                    className="graph-math-swatch"
                    aria-hidden="true"
                    style={{ background: SCENE_CONSTRUCTION_COLORS[construction.kind] }}
                  />
                  <button
                    type="button"
                    onClick={() => setOpenId(expanded ? null : construction.id)}
                    aria-expanded={expanded}
                  >
                    {describeSceneConstruction(construction, spec.definition.objects)}
                  </button>
                  {canWrite && (
                    <>
                      <button
                        type="button"
                        className="graph-mini-btn"
                        aria-label={construction.visible ? 'Hide construction' : 'Show construction'}
                        onClick={() => toggleVisible(construction)}
                      >
                        {construction.visible ? 'Hide' : 'Show'}
                      </button>
                      <button
                        type="button"
                        className="graph-mini-btn"
                        aria-label="Delete construction"
                        onClick={() => remove(construction.id)}
                      >
                        ✕
                      </button>
                    </>
                  )}
                </div>
                {readout && (
                  <p className={`graph-math-readout${readout.tone === 'ok' ? '' : ` is-${readout.tone}`}`}>
                    {readout.text}
                  </p>
                )}
                {readout?.detail && <p className="graph-math-detail">{readout.detail}</p>}
                {expanded && canWrite && (
                  <div className="graph-math-editor">
                    <ConstructionEditor spec={spec} construction={construction} onPreview={update} onCommit={commitUpdate} />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
