/**
 * The one way into graph creation.
 *
 * The board used to offer two buttons — "+ Graph" and "+ 3D" — with no hint of
 * what either produced, and the 3D one opened onto a scene that complained it
 * had no objects before the user had touched anything. This asks the only
 * question that matters first — *what are you adding?* — and shows the answer
 * as a picture, because "parametric curve x(t), y(t), z(t)" means nothing to
 * someone who has not met the term.
 *
 * The templates are ordinary starting values, not a second code path: each one
 * becomes a normal object the existing parser, sampler and renderer handle.
 */

import type { Object3DKind } from '../../graph3d/limits.ts'

export type AddChoice =
  | { mode: '2d'; template: string | null }
  | { mode: '3d'; kind: Object3DKind; template: string | null }

interface AddChooserProps {
  open: boolean
  onChoose: (choice: AddChoice) => void
  onClose: () => void
}

interface KindCard {
  kind: Object3DKind
  title: string
  formula: string
  description: string
  /** A small drawing of the object, not an icon: a shape is the explanation. */
  art: string
}

const KIND_CARDS: readonly KindCard[] = [
  {
    kind: 'surface',
    title: 'Surface',
    formula: 'z = f(x, y)',
    description: 'A height over a flat region — a paraboloid, a wave, a hill.',
    art: 'M6 30 C14 22, 20 12, 28 10 C36 8, 44 16, 52 14 C60 12, 66 20, 74 26 M6 36 C14 30, 22 24, 30 22 C38 20, 46 26, 54 24 C62 22, 68 28, 74 32',
  },
  {
    kind: 'curve',
    title: 'Curve',
    formula: 'x(t), y(t), z(t)',
    description: 'A path through space traced by a parameter — a helix, a spiral.',
    art: 'M10 32 C14 12, 22 12, 26 32 C30 52, 38 52, 42 32 C46 12, 54 12, 58 32 C62 52, 70 52, 74 32',
  },
  {
    kind: 'point',
    title: 'Point',
    formula: '(x, y, z)',
    description: 'One place in space, marked and labelled.',
    art: 'M40 20 L62 30 L40 40 L18 30 Z M40 20 L40 4 M62 30 L62 14 M18 30 L18 14 M40 40 L40 24',
  },
  {
    kind: 'plane',
    title: 'Plane',
    formula: 'a x + b y + c z = d',
    description: 'A flat sheet at any angle — a tangent plane, a slice.',
    art: 'M8 34 L44 12 L74 24 L38 46 Z M8 34 L8 40 L38 52 L74 30 L74 24',
  },
]

const TWO_D_ART =
  'M8 40 L74 40 M14 8 L14 52 M8 30 C20 30, 24 12, 34 12 C44 12, 46 34, 56 34 C64 34, 68 24, 74 18'

export function AddChooser({ open, onChoose, onClose }: AddChooserProps) {
  if (!open) return null

  return (
    <dialog open className="classroom-dialog graph-add-chooser" aria-labelledby="add-graph-title">
      <div className="dialog-surface">
        <header className="dialog-header">
          <h2 id="add-graph-title">What would you like to add?</h2>
          <p className="muted-copy">
            Pick the kind of graph first. Everything else can stay at its default — you can
            change any of it later.
          </p>
        </header>

        <div className="dialog-body">
          <section className="add-chooser-section" aria-labelledby="add-2d-heading">
            <h3 id="add-2d-heading">On a flat plane</h3>
            <button
              type="button"
              className="add-choice add-choice-wide"
              onClick={() => onChoose({ mode: '2d', template: null })}
            >
              <svg viewBox="0 0 82 60" aria-hidden="true" className="add-choice-art">
                <path d={TWO_D_ART} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <span className="add-choice-copy">
                <strong>2D function</strong>
                <span className="add-choice-formula">y = f(x)</span>
                <span className="add-choice-note">
                  A curve on axes. Up to six curves share one set of axes.
                </span>
              </span>
            </button>
          </section>

          <section className="add-chooser-section" aria-labelledby="add-3d-heading">
            <h3 id="add-3d-heading">In space</h3>
            <ul className="add-choice-grid">
              {KIND_CARDS.map((card) => (
                <li key={card.kind}>
                  <button
                    type="button"
                    className="add-choice"
                    onClick={() => onChoose({ mode: '3d', kind: card.kind, template: null })}
                  >
                    <svg viewBox="0 0 82 60" aria-hidden="true" className="add-choice-art">
                      <path d={card.art} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span className="add-choice-copy">
                      <strong>{card.title}</strong>
                      <span className="add-choice-formula">{card.formula}</span>
                      <span className="add-choice-note">{card.description}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="dialog-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </dialog>
  )
}
