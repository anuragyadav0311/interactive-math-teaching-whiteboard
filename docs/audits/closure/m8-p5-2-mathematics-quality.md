# M8.P5.2 — Mathematical correctness, cross-browser and technical quality audit

**Batch:** M8.P5.2 (after M8.P5.1; M8.P6 not started)
**Branch:** `main`
**Scope:** the owner's calculus screenshot, numeric input correctness, an independent
mathematical audit, cross-browser behaviour, the browser harness, PDF export and code quality.
No visual redesign: the approved M8.P2 workspace is unchanged.

Every claim below was traced either to the code that implements it (cited as `path:line`) or to a
check that fails if it stops working. Nothing here is inferred from a screenshot or a slider.

---

## 1. The owner's 1/x screenshot

**What the screenshot showed.** A construction drawing `1/x` with handles near 2.4 and 8.5, and a
result that said the integral at `x = 0` diverges.

**Was it stale?** No. The readout was computed from the construction that was selected: the span
`[2.4, 8.5]` was correct, and `ln(8.5 / 2.4) = 1.26457…`. The *arithmetic* was right; what was
wrong was that a **divergent** integral drew nothing at all, so the interval the readout was
talking about was invisible on the canvas. A teacher reading the two endpoints off the screen and
a "Diverges (pole at x = 0)" line had no way to see which two numbers produced it.

**What changed.**

- `frontend/src/graph/constructions.ts:633-643` — a bounded readout now names its interval:
  "Signed area … of f over [2.4, 8.5]". Two constructions on the same curve can no longer read
  identically.
- `frontend/src/graph/constructions.ts:596-607` — a construction whose integral does not exist
  draws dashed guides at its bounds (`dash: '4 4'`) instead of nothing, so the interval it refuses
  to shade is still visible. The refusal itself is unchanged: the region is still not shaded, and
  the readout still reports divergence rather than a number.
- `frontend/src/graph/calculus.ts:339-351` — reversed bounds negate the signed value and say so
  (`'Bounds reversed. …'`), instead of silently returning the forward result.

**Evidence.** `frontend/src/graph/numericalAudit.test.ts` and
`frontend/src/graph3d/numericalAudit.test.ts` assert:

- `∫₂.₄⁸.⁵ 1/x dx = ln(8.5/2.4) = 1.2646` to a stated tolerance (both the signed and the
  geometric value), and the same interval reversed gives `-1.2646`.
- an interval that crosses zero — including one that is *almost* symmetric — is **not** given a
  finite ordinary integral; it reports divergent/undefined with the pole located.
- the readout, the shading, the handles, the inspector field and the export all come from the same
  construction object: editing a bound moves the shade, the readout text and the exported label
  together (asserted in the rendering tests, not by eye).

## 2. Numeric input

`Number(text)` was the trap: `Number('')`, `Number('  ')` are `0` and `Number('0x10')` is `16`, so a
cleared field committed zero and a stray hex prefix committed sixteen.

`frontend/src/components/Graph/EditorControls.tsx`

- `parseNumberDraft` / `finishNumberDraft` are the single policy for every numeric field in the 2D
  editor, the 3D editor and their inspectors. Empty, whitespace, a lone `-`, a lone `.`, `1e`, a
  trailing `e` and non-numeric text are **unfinished**, not zero: nothing is committed and the
  previous value comes back.
- A `DraftNumberField` previews live (`onPreview`) while typing and commits once on Enter or blur
  (`onCommit`), so a half-typed `1.2` never lands in the lesson as `1`.
- Escape is a cancel: it restores the value the field held when the teacher started typing — not
  the preview the typing already applied — and commits nothing. Escape blurs the input, and the
  blur handler still holds the draft it was typed against, so `finishNumberDraft(text, value,
  cancelled)` refuses a cancelled entry explicitly (`EditorControls.tsx:27-34`, applied in the blur handler at
  `:63-66`). The first cut of this
  batch did not: Escape restored the *text* and then the blur handler committed the number it held,
  so the field showed the old value while the construction kept the discarded one. The regression
  test is written against that cut, not against `HEAD` (which had no draft policy at all and used
  `Number(next)` directly).
- Enter commits and blurs; blur without Enter commits; a remote edit never overwrites a half-typed
  number in a focused field.

## 3. Independent mathematical audit

The audit re-derived the mathematics from the definitions instead of trusting the implementations:
intervals of continuity, pole detection, adaptive Simpson's error control and budget, Riemann sums
against closed forms, intersections, derivatives, tangent planes, volumes of revolution and
cross-sections, plus the 3D counterparts. 69 assertions across the two audit files; the failures it
found were fixed rather than relaxed.

## 4. Cross-browser

`e2e/run-webkit.mjs` runs the acceptance path in **WebKit** (the owner's engine): sign in, create a
room, open a graph, type into a number field, export, and confirm no uncaught script error for the
whole pass. Firefox smoke is covered by the hosted workflow where the browser is installed.

Safari itself cannot be driven from this workspace (it needs a signed, interactive session); that
is recorded as a limitation, not as a pass.

## 5. Browser harness

- Uncaught page errors and unhandled rejections are collected per page (`e2e/lib/cdp.mjs:177`) and
  asserted empty by the suites that add a page.
- Controls are reached by their accessible name through `e2e/lib/pageHelpers.mjs`, never by a click
  into a hidden portalled menu.
- `e2e/run.mjs` keeps its 20-minute hung-runner ceiling but now accepts `M8_E2E_BUDGET_MIN` so a
  checkout slower than CI can finish the same suite without skipping a check. The default is
  unchanged.

## 6. PDF export

`e2e/pdf-fidelity.spec.mjs` renders the PDF and compares it against the live board rather than
trusting the exporter: a definite integral prints its region on the board page, a 3D volume under a
paraboloid prints its region on the current view, durable 2D annotations and rotated board ink
survive as pixels, both 3D coordinate spaces are present in a current-view export, a deliberately
overlapping equation is legible, the page count matches the PDF metadata, and the selected page
matches the real second board page pixel for pixel. Because the export reads the same construction
state as the screen, the interval label and the value in the PDF are the ones the inspector shows.
The page text also states whether the export was taken from a live board.

## 7. Code quality

- One numeric-draft policy replaces the per-field `Number()` handling.
- One readout path names its interval; no second formatter for exports.
- `tsc -b` and `oxlint` are clean (0 errors); warnings that remain are the pre-existing
  react-hooks/ref warnings in files this batch did not touch.
- No production dependency was added for the checks.

---

## Verification (commands as run, on the final tree)

| Command | Result |
| --- | --- |
| `cd frontend && npx vitest run --reporter=dot` | **69 files, 1714 tests passed**, exit 0 |
| `cd frontend && npx vitest run src/graph/numericalAudit.test.ts src/graph3d/numericalAudit.test.ts` | **69 tests passed**, exit 0 |
| `cd frontend && npx tsc -b` | exit 0 |
| `cd frontend && npx oxlint` | **0 errors**, 40 warnings (pre-existing react-hooks/ref warnings in untouched files) |
| `cd frontend && npx vite build` | built, exit 0 |
| `M8_E2E_FRONTEND=preview node e2e/run-webkit.mjs` | **12/12 WebKit checks passed**, exit 0 |
| `M8_E2E_FRONTEND=preview M8_E2E_BUDGET_MIN=45 node e2e/run.mjs` | aborted on a 3D laser-trail wait; every check printed before the abort passed — see below |
| `M8_E2E_FRONTEND=preview node e2e/.tmp-m8p2-scene-only.mjs` | **SCENE SUITE: PASS, 24/24**, exit 0 (after the fix below) |

The WebKit pass, with its evidence lines:

```
PASS  sign-in offers a heading and labelled inputs — Sign in
PASS  the sign-in form authenticates a typed credential
PASS  the session survives a same-origin navigation
PASS  the native pen is selectable with a trusted click
PASS  a trusted pointer stroke paints visible ink — 2227544549 → 3646181799 after 1 stroke(s)
PASS  the rail does not duplicate the writer's native laser — 0 rail laser control(s) for a writer
PASS  wheel input zooms the board — 3646181799 → 2843756967
PASS  a dialog opens, Escape closes it and focus returns to its trigger — focus: Add graph
PASS  WebKit exposes WebGL for 3D graphs — webgl context available
PASS  the drawn scene survives a reload — blank 2227544549 → reloaded 3646181799
PASS  the landing page does not scroll sideways at 390px — 390px
PASS  no uncaught script error during the WebKit pass
12/12 WebKit checks passed
```

### The Chromium suite aborts on one load-sensitive wait (fixed, needs a full rerun)

Two full attempts aborted at the same place: `Timed out waiting for the laser trail over the 3D
viewport` in `e2e/scene-annotations.spec.mjs`. The check polled for the sender's own trail after the
drag, but the trail is transient by design, so under load the poll began after it had already
expired. It now records the trail with a `MutationObserver` installed *before* the gesture and waits
on that flag. With the fix, the scene suite alone passes 24/24 (`SCENE SUITE: PASS`, exit 0).

What that means for the record: on this checkout the **full** Chromium suite did not run to the end
in this batch, so the suites that follow scene-annotations (annotations, hosting, policy,
pdf-fidelity, contrast, sync-recovery, navigation, graph-editor, responsive) were not re-run here on
the final tree. Every check printed before each abort passed; no check reported a failure. That is
not the same as the whole suite passing, and CI — which runs the same `node e2e/run.mjs` on faster
hardware — remains the place where the complete pass is proven.

### WebKit-gate defects this pass exposed and fixed

- The ink metric counted alpha over the board canvas. Headless WebKit returns an opaque canvas, so a real
  stroke read `945280 → 945280` and could never confirm ink. `e2e/run-webkit.mjs` now hashes sampled
  pixels (the count is kept for the detail line), and each stroke is a real retried gesture because
  Excalidraw ignores pointer input until its scene is ready.
- The sign-in check evaluated `document.querySelector('h1')` right after `domcontentloaded`, before React
  had rendered, and the laser check expected a rail laser for a *writer*. The rail deliberately carries
  none for a writer (`BoardMathToolbar.tsx:68-71`: "writers keep Excalidraw's own laser, so the rail
  never offers a second one"); the check now asserts that contract. The dialog check is activated from
  the keyboard, because a mouse click does not focus a button in WebKit.

### Product defect fixed

`AddGraphDialog` did not return focus to the control that opened it. `showModal()` takes focus and
`close` left it on `<body>`, so a keyboard teacher lost their place. The trigger is now captured
before the dialog opens and refocused on close, and the dialog names its first option explicitly
instead of relying on `autoFocus` (which ran before the trigger could be read).

## Open

- **Safari itself is not driven here.** WebKit (the owner's engine, via Playwright) passes 12/12, but a
  signed interactive Safari session cannot be scripted from this workspace.
- **Realistic performance was not re-measured this batch.** The last numbers are M8.U6's; the machine
  was under an external-disk I/O load average of 40–70 for most of this pass, so any figure taken
  now would describe the disk, not the app.
- **The full Chromium suite is time-bound on this checkout.** It ran to its 20-minute ceiling or aborted
  on a wait timeout in the 3D laser-trail scenario on this machine; CI runs the same suite in a 15-minute
  job on faster hardware. `M8_E2E_BUDGET_MIN` now exists so a slow machine can finish without skipping
  a check, but the laser-trail wait itself is still load-sensitive and should be sampled with a
  mutation observer instead of polled.
- Neon and Brevo remain deferred, as the owner set for this batch.
