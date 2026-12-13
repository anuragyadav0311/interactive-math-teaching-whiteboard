# M8.P3 — Expression-first graph and equation creation experience

Batch built on `d7c591a` (the M8.P4 head on `main`, after the M8.P2 workspace work).
Selected design direction: **Precision workspace** (Excalidraw rail, Linear hierarchy,
Desmos restraint), reusing the M8.R3 token system in `frontend/src/App.css`.

## What changed

### 1. Unified creation flow

- The single `Add graph` entry (`components/Graph/AddGraphDialog.tsx`) asks 2D or 3D
  before any editor opens; both choices lead to editors that share one type-switch
  contract.
- `Graph3DEditor` now accepts `onChangeType` (`components/Graph3D/Graph3DEditor.tsx`),
  rendering `← Change graph type` in the picker and creation editor headers, exactly as
  `GraphEditor` does. `ClassroomPage` wires it back to the type picker (both editors
  close and `AddGraphDialog` reopens).
- Both editors compare the live draft with the scene/graph as opened and, when it has
  changed, show an inline confirm (`editor-inline-confirm`, "Keep editing" focused)
  before discarding on a type switch. Persisted graphs never see the type switch at all
  (`!initialSpec` gate in both editors), so a saved 2D graph cannot silently become a
  3D scene; per-3D-object kind changes keep their existing separate confirm.

### 2. 2D editor

- The example collection is now a closed-by-default `Examples` disclosure ("8 functions
  to start from") instead of a permanent chip row; labels stay in the markup so the
  static-rendering tests still cover them.
- Each function row keeps colour, name, visibility and the expression on one line;
  duplicate, move up, move down and remove moved into the shared portalled `IconMenu`
  overflow trigger (`More actions for …`), disabled states preserved.
- Removed paragraphs that restated UI behaviour (functions intro trimmed to one line,
  domain/view explanation and "You can also use the buttons above" dropped). Field
  hints, syntax help, validation errors and domain restrictions are unchanged.
- The quadratic example is labelled "Parabola" (like "Linear") so the picker names
  shapes rather than only categories.

### 3. 3D editor

- Trimmed redundant descriptions (picker note, domain/range, parameters, resolution)
  while keeping the mathematical explanations.
- Thumbnails (`KindArt`), per-kind fields, appearance disclosure for surfaces, sampling
  only where meaningful, and the picker → editor flow were already in place from
  M8.P2 and are unchanged.

### 4. Equation editor

- Dialog title is an `h2` like every other editor dialog; labels are now `Equation` and
  `LaTeX`; MathLive/KaTeX preview, palette and validation untouched.
- Cancelling with typed LaTeX — via the Cancel button, Escape or a backdrop tap — now
  asks "Discard this equation…?" with "Keep editing" focused, instead of throwing the
  expression away. The same dialog-level `cancel` listener guards every close path.

### 5. Product rename

The product is now **InkPlot**: browser title (`frontend/index.html`), page title base
(`App.tsx`), `SiteHeader` brand, `ClassroomHeader` compact brand, and the Home preview
alt/caption. E2E title assertions in `e2e/product-pages.spec.mjs` were updated with the
rename. Feature labels such as the "Mathematics tools" toolbar `aria-label` are not the
product name and were left alone.

## Verification (run on this exact tree)

- `npx tsc -b` — clean.
- `npx vitest run` — 69 files, **1683/1683 passed** (new: two 3D type-navigation tests in
  `components/Graph/graphRendering.test.ts`).
- `npm run lint` — 0 errors (32 pre-existing warnings).
- `npm run build` — production build succeeds.
- Browser, signed-in dev stack (frontend :3005, API job `m8p2-api`):
  - 1280px: sign in → dashboard → create room `MATH-9697` → `Add graph` → `3D scene`
    → "Add a 3D graph" → `← Change graph type` → back at the 2D/3D picker. Title
    "M8P3 creation checks | InkPlot". No page errors, no horizontal overflow, 0 clipped
    text, 0 low-contrast text.
  - 390px: sign in → room → `Add graph` → `2D graph` → open `Examples` → apply
    `Parabola` → "Parabola" and the live preview visible. No horizontal overflow,
    0 clipped text, 0 low-contrast text.
  - Every linked route opened directly, no 404: `/create` ("Create a room"), `/join`
    ("Join a room"), `/login` ("Sign in"), `/dashboard` (signed out: "Sign in to see
    your work"; signed in: the room list). Titles carry the ` | InkPlot` suffix.
- Backend untouched in this batch; no backend tests rerun.

## Open items / notes

- The browser tool reports two geometry "overlaps" (header buttons, canvas caption) and
  chips at phone width; no clipped text and no low-contrast text were reported, and the
  screenshots are in the chat evidence. Not manually inspected at pixel level.
- A 404 for `GET /rooms/MATH-9697/lesson` appears right after creating a brand-new room
  and does not reproduce on existing rooms; it predates this batch (no API change here)
  and is recorded for the backend batch that owns lesson bootstrap.
- Push: the GitHub credentials are not available in this workspace, so the commit is
  local on `main`. It needs a push with a valid `GITHUB_TOKEN` / Connections key.
