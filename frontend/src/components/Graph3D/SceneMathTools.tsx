/**
 * The Math tools menu for one 3D scene (M8.U5.2).
 *
 * The 3D counterpart of `Graph/GraphMathTools`: it edits `definition.constructions`
 * through the same preview/commit path as a parameter slider, so constructions sync,
 * persist and undo like any other scene edit. Readouts come from the build (the same
 * pass that produced the geometry), so the numbers shown are the numbers drawn — a
 * panel that recomputed independently could disagree with the picture.
 */

import { useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from '../ui/Icon.tsx'
import { GRAPH3D_LIMITS } from '../../graph3d/limits.ts'
import { ConstructionColorControl } from '../Graph/ConstructionColorControl.tsx'
import { DraftNumberField } from '../Graph/EditorControls.tsx'
import { MathResultDisplay } from '../Graph/MathResultDisplay.tsx'
import type { Scene3DSpec } from '../../graph3d/spec.ts'
import {
  SCENE_CONSTRUCTION_COLORS,
  SCENE_CONSTRUCTION_KINDS,
  createSceneConstruction,
  sceneConstructionColor,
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

const COLOR_LABELS: Record<SceneConstructionKind, string> = {
  'volume-under': 'Volume color',
  'volume-between': 'Volume color',
  patch: 'Patch color',
  revolution: 'Solid color',
  'tangent-plane': 'Plane color',
}

const KIND_HELP: Record<SceneConstructionKind, string> = {
  'volume-under': 'Measure from a reference plane',
  'volume-between': 'Compare two surfaces',
  patch: 'Shade a bounded region',
  revolution: 'Rotate a curve about an axis',
  'tangent-plane': 'Approximate a surface at a point',
}

const KIND_ICONS: Record<SceneConstructionKind, IconName> = {
  'volume-under': 'viewIso', 'volume-between': 'projection',
  patch: 'highlighter', revolution: 'reset', 'tangent-plane': 'viewTop',
}

export interface SceneMathToolsProps {
  spec: Scene3DSpec
  readouts: readonly ConstructionReadout[]
  canWrite: boolean
  onPreview: (constructions: SceneConstruction[]) => void
  onCommit: (constructions: SceneConstruction[]) => void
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
  return <DraftNumberField label={label} value={value} onPreview={onPreview} onCommit={onCommit} />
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

/** Only the distinguishing settings sit under the construction's short name. */
function constructionSummary(spec: Scene3DSpec, construction: SceneConstruction): string {
  const objectName = (id: string) =>
    spec.definition.objects.find(object => object.id === id)?.label?.trim() || shortName(spec, id)
  if (construction.kind === 'revolution') {
    return objectName(construction.curveId) + ' · ' + construction.axis + '-axis'
  }
  const source = objectName(construction.surfaceId)
  if (construction.kind === 'volume-under') return source + ' · Reference z = ' + construction.reference
  if (construction.kind === 'volume-between') return source + ' / ' + objectName(construction.compareSurfaceId)
  if (construction.kind === 'tangent-plane') return source + ' · Point (' + construction.at.x + ', ' + construction.at.y + ')'
  return source + ' · Bounded region'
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

export function SceneMathTools({ spec, readouts, canWrite, onPreview, onCommit }: SceneMathToolsProps) {
  const [openId, setOpenId] = useState<string | null>(null)
  const toolPicker = useRef<HTMLDetailsElement>(null)
  const focusAdded = useRef<string | null>(null)
  const constructions = spec.definition.constructions ?? []
  const visibleSurfaces = spec.definition.objects.filter((object) => object.kind === 'surface' && object.visible && object.domain)
  const visibleCurve = spec.definition.objects.some((object) => object.kind === 'curve' && object.visible && object.tRange)
  const atLimit = constructions.length >= GRAPH3D_LIMITS.maxConstructionsPerScene
  const reason = (kind: SceneConstructionKind) => {
    if (atLimit) return 'Scene limit reached'
    if (kind === 'revolution') return visibleCurve ? null : 'Needs a visible curve'
    if (kind === 'volume-between') return visibleSurfaces.length >= 2 ? null : 'Needs two visible surfaces'
    return visibleSurfaces.length ? null : 'Needs a visible surface'
  }

  const add = (kind: SceneConstructionKind) => {
    if (!canWrite || reason(kind)) return
    const created = createSceneConstruction(kind, spec.definition)
    if (!created) return
    focusAdded.current = created.id
    setOpenId(created.id)
    if (toolPicker.current) toolPicker.current.open = false
    onCommit([...constructions, created])
  }

  const replace = (next: SceneConstruction, write: SceneMathToolsProps['onCommit']) => {
    if (canWrite) write(constructions.map((item) => item.id === next.id ? next : item))
  }
  const remove = (id: string) => {
    if (!canWrite) return
    if (openId === id) setOpenId(null)
    onCommit(constructions.filter((item) => item.id !== id))
    // The removed row owns the activated button. Return focus to the visible
    // tool picker instead of the document body.
    toolPicker.current?.querySelector('summary')?.focus()
  }

  return (
    <section className="scene-math-panel" aria-label="3D math tools" data-scene-math-tools>
      {canWrite ? (
        <details className="scene-tool-picker" ref={toolPicker} open={constructions.length === 0}>
          <summary className="workspace-detail-trigger">
            <Icon name="plus" size={15} />
            <span>Add a construction</span>
            <Icon name="chevronDown" size={15} />
          </summary>
          <ul className="scene-tool-choices" aria-label="Construction types">
            {SCENE_CONSTRUCTION_KINDS.map((kind) => {
              const unavailable = reason(kind)
              return (
                <li key={kind}>
                  <button type="button" disabled={Boolean(unavailable)}
                    aria-label={'Add ' + KIND_LABELS[kind]} onClick={() => add(kind)}>
                    <Icon name={KIND_ICONS[kind]} size={17} />
                    <span><strong>{KIND_LABELS[kind]}</strong>
                      <small>{unavailable ?? KIND_HELP[kind]}</small>
                    </span>
                    {!unavailable && <Icon name="plus" size={15} />}
                  </button>
                </li>
              )
            })}
          </ul>
        </details>
      ) : <p className="workspace-inspector-note">You can view results. A room editor can change constructions.</p>}

      {constructions.length === 0 ? (
        !canWrite && <p className="workspace-inspector-note">No constructions in this scene yet.</p>
      ) : (
        <ul className="scene-construction-list" aria-label="Scene constructions">
          {constructions.map((construction) => {
            const readout = readouts.find((item) => item.id === construction.id)
            const expanded = openId === construction.id
            const description = describeSceneConstruction(construction, spec.definition.objects)
            return (
              <li key={construction.id} className="graph-math-item scene-construction">
                <button type="button" className="scene-construction-heading" aria-label={description}
                  aria-controls={'scene-construction-' + construction.id} aria-expanded={expanded}
                  onClick={() => setOpenId(expanded ? null : construction.id)} ref={(node) => {
                    if (node && focusAdded.current === construction.id) { node.focus(); focusAdded.current = null }
                  }}>
                  <span className="workspace-mark-swatch" aria-hidden="true"
                    style={{ backgroundColor: sceneConstructionColor(construction) }} />
                  <span><strong>{KIND_LABELS[construction.kind]}</strong><small>{constructionSummary(spec, construction)}</small></span>
                  <Icon name="chevronDown" size={15} />
                </button>
                {!construction.visible ? <p className="scene-construction-hidden">Hidden on the graph</p> : readout ? (
                  <MathResultDisplay readout={readout} className="scene-construction-result" />
                ) : <p className="scene-construction-hidden">Preparing the result…</p>}
                <div id={'scene-construction-' + construction.id} className="scene-construction-body" hidden={!expanded}>
                  {expanded && <>
                    {canWrite && <details className="scene-construction-settings">
                      <summary className="workspace-detail-trigger">
                        <Icon name="pencil" size={15} /><span>Settings</span><Icon name="chevronDown" size={15} />
                      </summary>
                      <div className="scene-construction-fields">
                        <ConstructionColorControl
                          label={COLOR_LABELS[construction.kind]}
                          defaultColor={SCENE_CONSTRUCTION_COLORS[construction.kind]}
                          color={construction.color}
                          onChange={(color) => replace({ ...construction, color }, onCommit)}
                        />
                        <ConstructionEditor spec={spec} construction={construction}
                          onPreview={(next) => replace(next, onPreview)} onCommit={(next) => replace(next, onCommit)} />
                        <p className="workspace-inspector-note">Numbers preview as you type. Press Enter or leave a field to save.</p>
                      </div>
                    </details>}
                    {readout?.detail && <details>
                      <summary className="workspace-detail-trigger">
                        <Icon name="info" size={15} /><span>Calculation details</span><Icon name="chevronDown" size={15} />
                      </summary>
                      <p className="graph-math-detail">{readout.detail}</p>
                    </details>}
                    {canWrite && <div className="workspace-mark-actions">
                      <button type="button" className="btn btn-secondary btn-xs"
                        aria-label={construction.visible ? 'Hide construction' : 'Show construction'}
                        onClick={() => replace({ ...construction, visible: !construction.visible }, onCommit)}>
                        <Icon name={construction.visible ? 'eyeOff' : 'eye'} size={14} />
                        {construction.visible ? 'Hide on graph' : 'Show on graph'}
                      </button>
                      <button type="button" className="btn btn-ghost btn-xs workspace-mark-delete" aria-label="Delete construction"
                        onClick={() => remove(construction.id)}>
                        <Icon name="trash" size={14} />Delete
                      </button>
                    </div>}
                  </>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
