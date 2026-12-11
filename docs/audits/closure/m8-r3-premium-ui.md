# M8.R3 — Premium, consistent and uncluttered mathematics workspace UI

**Batch:** M8.R3 (visual system, whiteboard chrome, graph cards, 2D and 3D editors, cross-page consistency).
**Branch:** `experimental`. **Base:** `07f6f41` (M8.R2.2 closure).
**Scope kept intact:** the consolidated native-style toolbar from R2.1 (Excalidraw's own toolbar plus the small maths island) is untouched; room moderation, permissions, lesson persistence and PDF export are untouched.

## Design brief

- **For:** a teacher and their students in a live lesson, on a laptop, tablet or phone.
- **Job of the board screen:** draw and plot without chrome taking the canvas; **of each editor:** write the mathematics first.
- **Mood:** precise, calm, scholarly.
- **Direction:** *technical instrument* — one indigo accent, calm neutrals, hairline borders, dense but quiet chrome, one geometry-driven icon family. This extends the existing token system rather than replacing it.
- **Memorable moment:** the graph card reads like an instrument panel — a single quiet icon rail, with the mathematics in the middle and everything occasional one click into a menu.

## 1. Visual design system

`frontend/src/App.css` now carries the full scale beside the existing colour tokens: a six-step type scale (`--text-2xs` … `--text-xl`), an 8px spacing rhythm (`--space-1` … `--space-6`), four radii, three elevations (`--shadow-popover` new), control heights (`--control-xs` … `--control-lg`), motion (`--ease-out`, `--dur-fast|base|slow`) and a **focus-ring token defined in both themes** — the light accent ring is only ~2.4:1 against the dark page, so dark mode gets `#a5b4fc`. `frontend/src/index.css` uses the same token.

States are defined once, for every icon control and every menu item: hover, active, `:focus-visible`, disabled, and selected (`[aria-pressed='true']` / `.is-selected`). Motion is 120–200ms on background/colour only, with a `prefers-reduced-motion` fallback.

One icon family, no text glyphs: `frontend/src/components/ui/Icon.tsx` (39 shapes, one 24px grid, stroke 1.75, `currentColor`). It replaces `⠿` (drag), `✕` (delete), `↶`/`↷` (undo/redo), `+`/`−` (zoom), and the `⚠` error marker in Home, Login and the classroom. No new dependency: the app had no icon package and the existing bookmarks were hand-drawn SVGs, so this unifies them.

## 2. Whiteboard layout

- `ClassroomHeader.tsx`: the header is a 56px status strip (was 64px with more padding). Save state and socket state share one bordered cluster with a hairline between them (`aria-label="Save and sync status"` — deliberately not "Session", which `productPolish.test.ts` forbids in the header). Controls are 32px on a pointer device and return to 44px under `@media (pointer: coarse)`.
- Roster toggle gains the people icon, a chevron that rotates with `aria-expanded`, and keeps its counts and request/waiting chips. The roster stays collapsible by default and by keyboard, as before.
- Raise hand, Leave, theme toggle and the access badge keep their names and behaviour; the badge uses the `--ok-border` / `--warn-border` tokens instead of two hardcoded greens and ambers.

## 3. Graph cards

The 3D header had fifteen labelled buttons on a wrapping row — the crowd in the owner's screenshot. Both cards now share one pattern:

- **Visible rail** (28×26 icon targets, 44px on touch): camera presets (top/front/side/iso), projection, zoom out/in, Fit, Reset — plus Share/Follow on the 3D card and Fit/Share/Follow/Expand/Math/Edit/Delete/Undo/Redo on the 2D card.
- **Contextual menu** (`components/ui/IconMenu.tsx`, shared): Expand, Annotate, Math tools, Edit, Delete — with icons, check marks for toggles, a separated danger item, `aria-haspopup`/`aria-expanded`, Escape to close, and arrow-key movement between items.
- The menu stays **mounted while closed** (`hidden`), so an action is still found by its accessible name — which is how the browser suites verify that a viewer is not offered Edit or Delete. Painting is suppressed; semantics are not. Every `aria-label` used by the suites is unchanged.
- The summary is a single ellipsised line with the full sentence in `title`; the projection control keeps the mode ("Ortho"/"Persp") as screen-reader text because a picture cannot say which projection is on.
- Plot surfaces follow the theme: `.graph3d-body` and `.graph-preview-frame` no longer hardcode `#ffffff`; the painted plot paper stays light so exports stay readable.

## 4. 2D graph editor

- The eight colour swatches used to flow inline in the row head and wrap into the vertical stack visible in the screenshot. They now live in `CurveColourPicker`: one chip showing the curve's colour opens a single non-wrapping row of swatches, each keeping its `Colour N` name and `aria-pressed`.
- The colour chip leads the row (it identifies the curve), then the name, then visibility/duplicate/reorder/delete.
- The expression field is the largest type in the editor (`--text-md`, monospace, 40px tall) so the mathematics reads as the subject.
- The "2D graph" explanation moved into `components/ui/HelpTip.tsx` — an information button with a popover. The copy stays in the DOM while closed (a `role="note"`), so it is still available to a screen reader and to the test that checks the editor describes the type it edits. Errors, limitations (`FUNCTION_HELP`), examples and advanced settings are unchanged and still visible.

## 5. 3D graph editor

- `KindArt` now draws the shape, not the category: a bowl (paraboloid), a rippled sheet (wave), a spring (helix), a point, a curve, a plane, and a generic surface. Four templates no longer share one generic picture.
- Picker cards use the token scale: 60px art, 700-weight name, monospace formula, 2xs hint, a 3px accent ring on `:focus-visible`, `:active` inset shadow, an `is-selected` state, and the disabled state. All sizes move with the phone/tablet widths because the grid is `auto-fit`.
- The optional "every object is editable…" paragraph became a help popover; the draft-protection note stays visible.

## 6. Broader appearance consistency

- Route title for `/login` was `Profile & Role` while the page heading is **Sign In** and the nav reads **Log in**. The tab now says `Sign In | Mathematics Classroom` (`App.tsx`); observed in the browser run below.
- Error lines on Home, Login and the classroom now lead with the warning icon from the shared family instead of a `⚠` character.
- 3D cross-control and math-field inputs had white backgrounds with theme text colour — unreadable in dark mode; they now use `--surface`/`--text` and the focus-ring token.

## 7. Evidence

| Check | Command | Result |
|---|---|---|
| Type check | `npx tsc -b` (frontend) | exit 0 |
| Unit tests | `npx vitest run` (frontend) | **1650 passed, 69 files** |
| Design-system guards (new) | `npx vitest run src/themeCoverage.test.ts` | **17 passed** (13 + 4 new) |
| Lint | `npm run lint` | 0 errors, 24 pre-existing warnings |
| Production build | `npm run build` | exit 0 (pre-existing chunk-size warning) |
| Browser suite | `node e2e/run.mjs` | every check passes except one (below) |
| Browser render | `mcp__mlai__browser` on `/` → `/login` | 390 / 768 / 1440: no page or console errors, no horizontal overflow, 0 clipped text, 0 overlaps, 0 low-contrast samples, axe serious/moderate clean |

**One browser check fails:** `graph undo and redo step the graph's own history` — "Undo edit graph / no redo control". The undo applies (parameter 3 → 1) and the redo button is then still disabled, so the redo never replays. This batch changed only that card's markup, labels and icons (`git diff frontend/src/components/Graph/GraphCard.tsx` contains no state or history change); the same check is recorded failing in the R2.2 closure report. The history plumbing that decides `canRedo` after an undo is unresolved and needs its own investigation — it is not claimed fixed here.

**Screenshots:** the browser run above produced light-theme renders of the public screens at phone (390), tablet (768) and desktop (1440) — the accepted artefact is in `.mlai/browser/`. A full before/after matrix (1440 + 1280 + 768 + 390 × light + dark, including the signed-in classroom and both editors) was **not** produced: each browser call starts a fresh profile, so the classroom and editor screens cannot be held signed-in across calls, and no before-state capture was taken before the first edit. That matrix remains open.

## Open

1. The undo/redo check above (history state, not styling).
2. Push: the branch is ahead of `origin/experimental`; no GitHub credential is available in this session, so the commits are local.
3. The full screenshot matrix in both themes.
