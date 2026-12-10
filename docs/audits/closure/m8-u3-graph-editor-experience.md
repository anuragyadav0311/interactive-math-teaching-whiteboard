# M8.U3 — Redesign graph creation and editing for an intuitive mathematics workspace

**Starting commit** `e8fa28e41a590b688661347386b0c1f0f64ac58b` on `experimental`. The M8.U3 batch is committed as one change on top of it; this report describes the tree that batch produces.

This report is written after the fact from measured runs, not from intent. Where
something could not be measured, it says so.

## What the milestone asked for

A first-time user adds a mathematical graph without meeting internal scene
architecture, camera settings or sampling configuration. Both the 2D and 3D
editors get a basic-first layout with the engineering in collapsed sections, one
shared entry point, object management, a live preview inside the editor, and
keyboard, touch and screen-reader operation. No capability is removed.

## The shape of the result

### One entry point

The board used to carry two buttons, `+ Graph` and `+ 3D`. The toolbar now has a
single **Add graph** button (`aria-label="Add graph"`, tooltip *Add a 2D graph or
a 3D scene*) whose count is a hint and never part of the name. It opens
`AddGraphDialog` (`frontend/src/components/Graph/AddGraphDialog.tsx`), a native
modal that offers two illustrated choices — *2D graph* and *3D scene* — with one
line each on what they are for. Nothing is created until a choice is made.

### The 2D editor

`frontend/src/components/Graph/GraphEditor.tsx` is now a two-column layout above
1024 px (form + live preview) and a stacked layout below it. The basic column
holds the functions themselves; the preview column holds the plot with pan, zoom
and fit controls. Everything else lives in `EditorSection`
(`frontend/src/components/Graph/EditorSection.tsx`), a collapsed-by-default
`<details>` group: *Domain and range*, *Parameters and sliders*, *Appearance*.

Each function is an object card: name, colour, expression, and four controls —
hide, duplicate, move up/down, remove — from the pure operations in
`frontend/src/graph/editorModel.ts`. Validation is per field and appears under
the input that produced it (`graph-field-error`, `role="alert"`, linked by
`aria-describedby`); nothing is announced before the user has typed anything.

### The 3D editor

`frontend/src/components/Graph3D/Graph3DEditor.tsx` opens on a picker of four
object kinds — *Surface*, *Parametric curve*, *Point*, *Plane* — each with a
worked example and a formula. Object templates
(`frontend/src/graph3d/templates.ts`) give one-click starting points:
*Paraboloid*, *Wave surface*, *Helix*, *Plane*. A scene holds up to eight
objects, and each object card offers the same hide, duplicate, move, remove
vocabulary as the 2D editor, through `frontend/src/graph3d/editorModel.ts`.

Changing an object's kind replaces its expression, domain and sampling, so it
asks first, in place, and focus goes to *Keep current type* rather than to the
destructive button. Creating a ninth object is refused with the limit stated.

## Findings fixed in this pass

| Finding | Evidence | Result |
| --- | --- | --- |
| The 2D editor dead-ended a new graph at "Other graph types are not available yet", with no way back to the picker that offers a 3D scene | Reading `GraphEditor.tsx`, then the rendered dialog at 1280 px | A **← Change graph type** control beside the heading returns to the picker; exactly one capture path follows it |
| Switching type threw the draft away silently | Same control, with an expression typed first | An inline confirmation ("Changing the type opens the picker again and discards this graph"), with focus on *Keep editing*; an untouched draft switches with no prompt, compared by value so the preview's own view write-back does not count as an edit |
| The 3D preview announced "Preview paused — fix the highlighted field" 220 ms after a valid template was chosen, because validity was computed from the *debounced* definition | Clicking *Paraboloid* and reading the status line immediately | The pending state is reported first and the pause message is only shown once the delay has elapsed; the empty-scene text is no longer claimed while the draft has objects |
| A point's fields were labelled `x(t)`, `y(t)`, `z(t)` although a point is three constants | *Point* object card in the 3D editor | `x`, `y`, `z` for a point; a parametric curve keeps `x(t)`; the card hint for a point no longer ends "— edit these under Domain and range", which pointed at a section that does not apply |
| The toolbar button's tooltip still said "Add a 2D function graph" after the entry point became 2D-or-3D, and its name changed with the card count | `BoardToolbar.tsx` | Tooltip names both kinds; `aria-label` is constant |
| The 3D editor's submit read "Add graph", the same exact text as the toolbar's button when the board is empty, so a text-driven click could hit the wrong one | `Graph3DEditor.tsx` | The 3D submit is **Add to board**, matching the 2D editor |

## The seven first-use scenarios, measured

Measured by driving the running app at 1280 × 900 with the browser tool, from the
board to a saved card. "Actions" counts clicks, typing and section toggles
between the board and the saved graph; the two entry clicks (Add graph, then the
kind) are included. Only inputs the user actually types are counted.

| # | Scenario | Actions | Typed inputs | Path |
| --- | --- | --- | --- | --- |
| 1 | A basic 2D line | 4 | 1 | Add graph → 2D graph → `2x + 3` → Add to board |
| 2 | Two curves on the same axes | 6 | 2 | …, Add another function → `cos(x)` → Add to board |
| 3 | A 3D paraboloid | 4 | 0 | Add graph → 3D scene → Paraboloid → Add to board |
| 4 | A helix | 4 | 0 | Add graph → 3D scene → Helix → Add to board |
| 5 | A point and a surface in one scene | 6 | 0 | …, Paraboloid, Add another object → Point → Add to board |
| 6 | A graph with an explicit domain | 6 | 1 | …, `1/x`, Domain, restrict → Add to board (bounds default to a usable interval) |
| 7 | A graph with a parameter slider | 6 | 1 | …, Parameters and sliders → Add a parameter → `a*x^2` → Add to board |

None of the seven needs an advanced section for the graph to be valid; 6 and 7
open one to set the thing the scenario is about.

## Accessibility

- Both editors are native `<dialog>` elements opened with `showModal()`, so focus
  is trapped in the dialog, the page behind is inert, Escape closes, and focus
  returns to the button that opened it.
- Every field has a visible `<label>` bound by `for`/`id`; field errors carry
  `role="alert"` and are connected to their input with `aria-describedby`.
- The two destructive confirmations are `role="status"` and move focus to the
  non-destructive choice. This is implemented; it is **not** covered by an
  automated test — the repository has no DOM test environment, and the browser
  tool cannot assert focus position. It was reviewed by reading the rendered DOM
  wiring, not observed.
- The preview canvas is `role="application"` with a label naming the keys
  (arrows rotate, `+`/`-` zoom, `0` resets, `i` inspects). Cards on the board
  describe their contents in a visually hidden paragraph referenced by
  `aria-describedby`, e.g. *"Paraboloid: z = x^2 + y^2. x ∈ [-3, 3], y ∈ [-3, 3],
  z ∈ [-2, 10]"*.
- Every control is a real `<button>`/`<input>`; the section toggles are native
  `<details>`/`<summary>`, so they are keyboard-operable and announced expanded
  or collapsed by the platform.

## Responsive and touch

- Split layout at 1024 px and wider, stacked below it; the preview is capped in
  height on phones so the form stays reachable.
- Checked at 390 × 844, 768 × 1000 and 1280 × 900: no horizontal overflow and no
  clipped text. Every primary action (`Save changes`, `Add to board`, the picker
  tiles, `+ Add another function`, the number fields, the parameter sliders) is
  at least 44 px in one dimension. Secondary inline buttons use `.btn-xs`
  (`frontend/src/App.css:485`, `min-block-size: 32px`): *← Change graph type*,
  the preview zoom/fit trio, *Add a point* and the close buttons. 32 px clears
  WCAG 2.2 SC 2.5.8 (24 px minimum) but not the 44 px AAA target, and they were
  tapped successfully at 390 px; this is recorded as a limitation rather than
  silently claimed as passed.
- The picker, both editors and both confirmations were opened and driven at
  390 px, where the confirm buttons wrap onto their own line rather than
  overflowing.

## Known limitations

- No capture of the pre-redesign editor exists in the repository, so there is no
  pixel-level before/after pair. The "before" is `git show e8fa28e:frontend/src/components/Graph/GraphEditor.tsx`,
  which is the old single-column form with two buttons on the board.
- A saved graph keeps its kind: the 2D editor offers no conversion to a 3D
  scene, and the type control is therefore shown only for a graph that has never
  been saved.
- Graphical constructions are not offered as 2D object kinds; a 2D graph is a
  set of functions of x, as its heading says.
- Roles and permissions are unchanged by this milestone: a reader still cannot
  open the editors, and the toolbar button is disabled with its reason stated.
