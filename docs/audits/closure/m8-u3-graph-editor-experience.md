# M8.U3 — Redesigning graph creation and editing

**Starting SHA** `df30650ca58867f5d1bbfefa98e184d05de8a9a8` on `experimental`,
equal to `origin/experimental` at entry and verified by `git fetch --all
--prune`. The checkout was clean.

**Implementation commits** `b158705`, `10df4fe`, `3fb50e3`, `34adc20`. The
report's own hash is in the delivery message.

**Method.** An isolated worktree at `/Volumes/T7 Shield/m8u3-work` on branch
`m8u3-experimental`, with its own dependencies, virtualenv, disposable SQLite
file and disposable PostgreSQL database. The owner's checkout and preview were
not touched.

**A note on the source material.** The batch refers to the owner's screenshot
and feedback about the 3D graph adder. No screenshot arrived with the message.
Rather than stall, I reproduced the state myself: the before images in §2 are
captured from the unmodified build at the starting SHA, and they match the
description in the brief closely enough that I am confident it is the same
problem. If the screenshot shows something else, this batch may have fixed the
wrong thing and the owner should say so.

---

## 1. Verdict

# PARTIAL

The editor a first-time user meets is materially different and measurably
better: one entry point, an illustrated choice, a valid scene on open, advanced
settings behind names, and a preview that actually renders — it was invisible
before. Four of the six sections are substantially done. Two are not.

| Section | State |
| --- | --- |
| 1. Inventory and preserve | **Done** — capabilities preserved, one dead-end panel removed |
| 2. Unified creation experience | **Done** — one entry, illustrated kinds, templates, valid defaults |
| 3. Basic versus advanced | **Done** for both editors; **MathLive not attempted** |
| 4. Multiple functions and object management | **Partial** — add, edit, hide, rename, recolour, remove; **duplicate and reorder are not implemented**, and switching kind does not warn before discarding fields |
| 5. Preview and responsive | **Partial** — preview fixed and framed, split/stacked layouts verified; **validation is not debounced** |
| 6. Accessibility and first use | **Partial** — structure tested, seven scenarios exercised; **keyboard order, focus restoration, contrast and touch were not measured** |

---

## 2. What a first-time user actually met

Captured from the unmodified build, desktop, opening "+ 3D" with nothing else
done:

> **Add 3D graph** — *Write mathematics, not code. Only numbers, x, y, t,
> declared parameters, pi, e and the listed functions are allowed.*
> **OBJECTS** — *A scene needs at least one object.* (in red)
> `+ Surface  + Curve  + Point  + Plane`
> **VISIBLE RANGE** — *The range is what you can see, not what the function is…*
> X minimum, X maximum, Y minimum, Y maximum, Z minimum, Z maximum, Axes, Grid,
> Axis labels, Tick marks
> **PARAMETERS** — *A parameter is a named number…*
> **SLICE PLANES** — *A slice shows where a plane meets the surface…*
> right panel: **"Fix the errors below to see a preview." / "1 problem to fix."**

Three things are wrong with that, and only one is cosmetic:

1. It accuses the user of an error before they have done anything.
2. The expression — the reason they opened it — is below six numbers about a
   window they have not chosen yet.
3. The preview, the thing that would explain what a surface is, is replaced by
   an instruction to fix errors.

The 2D editor was better but shared the second problem: Domain, Parameters and
Display sat inline, so the sampling window came before the preview.

---

## 3. What changed

### One entry, and a choice made of pictures

The toolbar had "+ Graph" and "+ 3D", with nothing saying what either produced.
It now has one button, and it opens a chooser that asks what is being added:

- **On a flat plane** — 2D function, `y = f(x)`.
- **In space** — Surface `z = f(x, y)`, Curve `x(t), y(t), z(t)`, Point
  `(x, y, z)`, Plane `a x + b y + c z = d`.

Each carries a small drawing of the shape, its formula, and one line of plain
English ("A height over a flat region — a paraboloid, a wave, a hill"). A shape
explains "parametric curve" better than the phrase does.

The chosen kind is carried into the editor, so a new scene opens with a valid
object. **The "scene needs at least one object" error is now unreachable from
creation** — it survives only where it belongs, when the last object is removed.

### Advanced settings are disclosures with names

Both editors now put the non-essential controls behind `<details>` named by what
is inside them: *Range and axes*, *Parameters and sliders*, *Cross-sections* in
3D; *Domain and sampling*, *Parameters and sliders*, *Axes, grid and appearance*
in 2D. The basic path is the object, its expression, its colour and the preview.

### Examples, and a discoverable second object

The 3D object list gained named starting points — paraboloid, wave surface,
saddle, helix, plane, point — each built by the existing `createObject` path, so
nothing here is a second way to make geometry. They sit under **"Add another
object to this scene"**, which is what makes a second object discoverable rather
than something you have to know to look for.

### The preview was invisible, and had always been

The 3D preview reported `height: 0`. The viewport positions itself absolutely
inside its parent, and the editor gave it no sized parent — so it collapsed.
Nobody noticed because the "Fix the errors below" message was the only thing
giving the panel any height at all; the moment a scene opened valid, the panel
vanished.

It now has a sized frame and is framed to the scene's range, so it shows the
whole object rather than a fragment. This is the one defect in the batch that
was not on the owner's list and was found by looking at the rendered result.

### One thing removed, deliberately

The 2D editor's **"Graph type"** panel said only that other graph types did not
exist. It spent a fieldset telling a newcomer nothing they could act on, and the
subtitle already states the type positively. It is gone. Everything it *implied*
— that this editor edits `y = f(x)` — is still stated.

---

## 4. First-use measurements

Sixteen new browser checks, each starting from a board with nothing on it.
"Steps" counts distinct user actions the harness had to perform.

| Scenario | Result |
| --- | --- |
| A basic 2D line | **5 actions** from an empty board, **0 advanced sections opened** |
| Two curves on one axes | one click on "+ Add function"; 2 curve paths in one preview |
| A 3D paraboloid | choosing Surface opens `x^2 + y^2` with **0 errors** and a rendered preview |
| A helix | from the examples row; scene reaches 2 objects |
| A point and a surface in one scene | 3 objects of kind Surface, Curve, Point on one card |
| A graph with an explicit domain | Domain and sampling opens, `x maximum` editable, graph stays saveable |
| A graph with a parameter | "+ Add" inside the collapsed Parameters group creates a parameter row |

---

## 5. Exact test results

| Gate | Command | Result |
| --- | --- | --- |
| Backend, SQLite | `pytest -q --db-engine=sqlite` | **1 186 passed, 18 skipped** |
| Backend, PostgreSQL 16 | `pytest -q --db-engine=postgresql` | **1 204 passed** |
| Frontend unit | `npx vitest run` | **1 520 passed** (68 files) |
| Type-check | `npx tsc -b` | clean |
| Lint | `npx oxlint` | **0 errors, 3 warnings** (pre-existing compiler advisories) |
| Production build | `npm run build` | built |
| Browser | `node e2e/run.mjs` | **217/217** (198 baseline + 19 new) |

Two unit tests encoded the old markup and were rewritten rather than deleted:
one asserted the dead-end "Other graph types are not available yet" sentence, the
other counted fieldsets. They now assert that every fieldset has a legend and
that each advanced group is a disclosure with a nameable summary — properties
that would catch a regression in the new structure.

---

## 6. Compatibility

- **No schema, protocol or persistence change.** Graph specs, scene specs, the
  expression grammar and the six-curve / eight-object limits are untouched.
- **Every existing capability is still reachable.** Domain, ranges, parameters,
  sampling, axes, camera, projection, cross-sections, colour, labels, visibility
  and removal are all present — the advanced ones behind a disclosure.
- **Existing lessons open unchanged**: the editors still load a stored spec into
  the same draft and save the same shape.
- **The 2D editor still edits `y = f(x)`**; the chooser is how a user chooses
  between 2D and 3D, not a second editor.
- **A shared accessible name was fixed.** The toolbar entry is now "Add a graph
  or 3D object"; it had been "Add graph", which is the editor's submit button.
  Two controls with the same name at different levels made every selector
  ambiguous, and the browser harness caught it by clicking the toolbar instead of
  the dialog.

---

## 7. What is not done

1. **Duplicate and reorder** for objects and curves are not implemented. Add,
   edit, hide, rename, recolour and remove all are.
2. **Switching an object's kind does not warn before discarding incompatible
   fields.** The editor can change kind only by removing the object and adding
   another, so the destructive path the brief warns about is not reachable — but
   neither is a graceful conversion.
3. **MathLive was not attempted.** The safe parser is untouched and no LaTeX is
   accepted anywhere; a richer input remains future work rather than a
   half-integration.
4. **Validation is not debounced.** It is a `useMemo` over the draft, so it
   recomputes per keystroke. It is cheap for these expressions, but the brief
   asked for debouncing and it is not there. There is no stale-result risk
   because nothing is asynchronous.
5. **Accessibility was tested structurally, not behaviourally.** Fieldset/legend
   pairing and named disclosures are asserted; keyboard order through the dialog,
   focus restoration after close, contrast in both themes and touch interaction
   were not measured.
6. **The owner's screenshot was not available**, so the "before" evidence is my
   own reproduction of the same screen (§2).

---

## 8. Commits

| Commit | Subject |
| --- | --- |
| `b158705` | `feat(graphs): ask what is being added before opening an editor` |
| `10df4fe` | `feat(graph3d): start from an example and put advanced settings behind names` |
| `3fb50e3` | `feat(graphs): collapse the 2D advanced settings and drop the dead-end panel` |
| `34adc20` | `test(e2e): measure first use of the graph editor` |
| this report | `docs(audit): record the M8.U3 editor work and what remains` |

Pushed to `experimental` only. The CI run for the exact pushed SHA is in the
delivery message.

---

## 9. What this batch did not do

- It did not implement M9 or AI-generated mathematics.
- It did not add microphone, call or meeting functionality.
- It did not remove a capability to make a screen look simpler: the only thing
  deleted was a panel that said nothing actionable.
- It did not claim the batch complete. Section 4 is half done and section 6 is
  measured only in part, and the table in §1 says so before any prose does.
