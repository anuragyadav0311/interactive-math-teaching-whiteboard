# M8.S5 — Professional mathematical editors and modal-aware controls

Scope is S5 only, starting at verified S4 commit `d712b6d336af0f4169079deb58f8fcf83df2b0b8`. The app's mathematical data model, collaboration protocol, persistence, PDF rendering, home-screen branding and PageBackdrop are unchanged. The authoritative workspace contract is updated in `docs/classroom-ui.md`; the S5 entries in `docs/audits/pre-m9-defect-register.md` identify the affected defects.

## 1. Reproduction

The real 2D editor was opened against a disposable classroom in Chromium and WebKit. The original three-dot menu mounted under `document.body`; the Duplicate item was visible in DOM inspection but its pointer coordinates hit the dialog's underlying `LABEL`. Both engines reported `inside: false, hit: false`. The reproducible baseline images are `docs/evidence/m8-s5/chromium-modal-menu-before.png` and `webkit-modal-menu-before.png`; the baseline log is `scratch/repro.log` in that directory. The failure is native dialog top-layer inertness, not an absent action handler.

The original equation implementation used the supported MathLive container override from Q5, but the editor was limited to a narrow width with an independently capped keyboard dock. Testing the wider editor also exposed two timing problems: the first actual keycap after raw input focus could send a command before MathLive reconnected to its field, and the native MathLive context menu could acquire focus on pointerdown then lose it during click completion. Both were exercised with actual key and pointer input.

## 2. Modal-aware control contract

`useAnchoredPopover` selects the trigger's nearest native modal (`dialog:modal`), or `document.body` for the normal page/card context. IconMenu, HelpTip and ColourPicker all share this contract. Fixed-position geometry is clamped to the dialog/viewport, including flipping above the trigger, scrolling within a large popup, reacting to window resize and scroll, and keyboard access to an off-screen board-card trigger. A menu remains mounted only while open. A scrolled-away anchor dismisses its overlay. On WebKit a touch release can momentarily focus the native dialog itself; treating that as an outside focus prematurely dismissed the menu before its synthetic click. The shared focus logic now allows that dialog focus transition, keeping real touch selection working. Escape is captured before native dialog cancellation and returns focus to the trigger. Disabled menu items are skipped during keyboard traversal; after destructive removal the nearest surviving row gets focus.

Audit of other modal controls: the graph editors' select controls are real HTML selects and remain owned by their dialogs. Help tips and both graph colour palettes use the same positioned adapter. The 3D change-kind disclosure is inline, with guarded type replacement and nested Escape. StudentRowMenu belongs to the classroom roster outside native dialogs; its existing viewport-aware portal remains intact. The Excalidraw properties and graph card inspector portals belong to the board workspace/expanded view, not to the mathematical form dialogs. No duplicate modal menu implementation is introduced. MathLive's own native popover and long-press variant panel are tested at their real hit targets; its enabled LaTeX suggestion panel and optional environment panel use the scoped containment adapter described below. The pinned vendor's environment controller policy defaults to off, and that preference is preserved.

## 3. Equation editor

The native modal grows to a maximum 1,060 CSS px on desktop with the actual keyboard open. The equation input and KaTeX preview sit alongside one another at wide widths, with a stacked arrangement on small devices. The input, preview, Cancel/Add actions and keyboard remain in the accessible dialog; nonessential symbols, raw input and confirmation content can scroll. At 390 px, the native keyboard uses its own responsive layouts and bounded keycap spacing. The fourth numeric row is checked with `elementFromPoint`, as are the preview and Add action. Desktop and mobile screenshots show the actual keyboard.

The installed MathLive interface's `container`, `layouts`, `show`, `hide`, `connect`, `executeCommand` and keyboard-toggle events retain the supported lifecycle. Numeric, symbols, alphabetic and Greek layouts are present. The Show keyboard / Hide keyboard button follows the real visibility, including the vendor's toggle. Full-width keys no longer sit under the narrow modal. Existing mathematical presets and the physical editor are retained. The first-key correction is restricted to the period immediately after refocusing: a window-capture pointer listener restores the actual field connection before the vendor handles the keycap, and the same-origin keyboard command is forwarded once with a bounded timeout. Listeners, timeout, layout and previous container are restored on close. Real numeric, fractions, roots, powers, integrals, symbols, alphabetic letters and Greek keycaps are checked, along with the preset subscript and matrix and the physical keyboard.

The native MathLive menu's own focus is restored after pointer activation, and after closing it the field regains actual keyboard-input focus. Native popover open/close and MathLive selection events are scoped to the mounted field; the shadow-root observer and window listeners are removed on unmount. The exposed keyboard-sink part provides the fallback when the vendor's scrim has suppressed focus events. Escape first dismisses the open native menu, keyboard variants or visible suggestion/environment panel; with the keyboard open and no nested overlay it hides the keyboard, and subsequent editor dismissal goes through Q5's dirty-draft guard. The pinned vendor's body-created suggestion/environment panels are adopted into the native modal while mounted and their ownership restored on cleanup. The environment controller's page-positioned coordinates are handled in the modal viewport. No vendor files or keyboard definitions are patched.

## 4. 2D and 3D editors

Each 2D function row leads with colour and the `y =` expression, followed by the optional name, visibility and working Duplicate/Move up/Move down/Remove menu. The same actions preserve per-curve identity, style and expression through reordering. A new curve is intentionally blank, and an inline error identifies the affected expression and disables saving until valid. A single shared syntax tip presents the supported grammar and the existing examples stay accessible. Domain and appearance are disclosed per curve, including the existing supported width and dash values. Axis range, labels, grid, parameters and other settings remain in separate disclosures. The six-curve cap applies to Add and Duplicate. The normal GraphCanvas preview remains sticky beside the scrolling rows on desktop, and appears above the stacked form on narrow widths.

The 3D editor uses the same colour and contextual-menu controls. Surface/plane expressions, parametric x(t)/y(t)/z(t) inputs and constant point coordinates remain distinct. Domain, range, sampling, style, parameters, cross-sections and camera/projection controls are preserved; the preview is the existing Graph3DCanvas. Added tests exercise duplicate/reorder/remove for all four object kinds, the eight-object cap, the three-surface cap, one-object removal guard, visibility and colour. A change from a modified object to another kind still requires explicit draft-discard confirmation. Equation creation remains a single equation draft rather than a row list; its applicable mathematical input, edit, cancellation and save behavior are exercised, while its existing board-level actions remain unchanged.

## 5. Permission and durable regression

Independent host and writer sessions receive the saved two graphs and equation. Revoking write permission while either graph draft is open disables submission with an explicit explanation and keeps the draft locally. Enter cannot commit it. Regrant restores save capability with the same expression. Equation revocation preserves its existing Q5 behavior of closing the editor, clearing the visible keyboard and preventing commit. The host's actual persisted graph and equation arrays are compared before and after the revoked attempts. Existing board, websocket and persistence validation remains authoritative.

## 6. Executed checks and screenshots

The browser acceptance entry point is `S5_FRONTEND=preview node e2e/s5-mathematical-editors.mjs`, using installed Chromium and WebKit and a temporary backend on T7. It opens real dialogs and performs real keyboard, mouse and touch actions, tests disabled limits, verifies row ordering and actual expression values, checks modal hit targets and returns focus, captures desktop/mobile screenshots, reopens overlays through resize/scroll, and verifies live revocation with an independently authenticated writer. Local screenshots and raw logs remain in the ignored `docs/evidence/m8-s5/` directory; they are generated from the running app.

| Local gate | Result |
| --- | --- |
| `backend/.venv/bin/python -m pytest -q --db-engine=sqlite --basetemp=docs/evidence/m8-s5/scratch/pytest -o cache_dir=docs/evidence/m8-s5/scratch/pytest-cache` | PASS — 1287 passed, 18 skipped, 12 warnings. |
| `MATHCLASS_TEST_POSTGRES_URL=<disposable UTF-8 password-authenticated loopback PostgreSQL 16 database> backend/.venv/bin/python -m pytest -q --db-engine=postgresql --basetemp=docs/evidence/m8-s5/scratch/pytest-pg -o cache_dir=docs/evidence/m8-s5/scratch/pytest-pg-cache` | PASS — 1305 passed, 12 warnings. The earlier local setup attempts failed on the macOS Unix-socket path limit, required password authentication and SQL_ASCII encoding; the final isolated UTF-8/SCRAM setup matches the test fixture's requirements and was stopped after execution. |
| `backend/.venv/bin/python docs/audits/m8-backend-regressions.py` | PASS — exit 0. |
| `cd frontend && npm test -- --reporter=dot` | PASS — 70 files, 1785 tests. |
| `cd frontend && npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts --reporter=dot` | PASS — 6 files, 55 tests. |
| `node docs/audits/m8-math-regressions.mjs` | PASS — 23 assertions. |
| `cd frontend && npm run lint` | PASS — exit 0 with existing lint warnings. |
| `cd frontend && npm run build` | PASS — type-check and production bundle; existing bundle-size warning. |
| `S5_FRONTEND=preview node e2e/s5-mathematical-editors.mjs` | PASS — exit 0, all five interaction groups in both Chromium and WebKit (10 groups). The final production run exercises the real menu actions, MathLive keycaps/variants/suggestions and nested menu focus, row limits, and permission/durable-content checks. |
| `M8_E2E_ONLY=graph-editor node e2e/run.mjs` | PASS — 21/21, including the new empty-curve inline-validation assertion and the existing real preview, types, domain, parameters and numerical integral checks. |
| `M8_E2E_ONLY=scene-annotations node e2e/run.mjs` | PASS — 23/23, including actual removal through the contextual menu, attached-surface-only deletion, screen marks remaining and durable scene deletion. |
| `node e2e/run.mjs` | INTERRUPTED — the final full local run recorded 276 passing checks and no failing checks before the execution session ended during navigation. The remaining suites were resumed individually against the same product code. |
| `M8_E2E_ONLY=navigation-2d3d node e2e/run.mjs` | PASS — 53/53, including ordinary card-menu hit tests, high-zoom movement, resize and placement. |
| `M8_E2E_ONLY=q1-error-paths node e2e/run.mjs` | PASS — 15/15. |
| `M8_E2E_ONLY=q2-board-sync node e2e/run.mjs` | PASS — 11/11. |
| `M8_E2E_ONLY=m8s1-transforms node e2e/run.mjs` | PASS — 31/31 in an isolated rerun, including real group movement, reloaded writer convergence and durable clear. The concurrent local invocation had 29/31 with two transient convergence failures; the same unchanged code passed when run alone. |
| `M8_E2E_ONLY=q7-product-refinement node e2e/run.mjs` | PASS — 26/26. |
| `M8_E2E_ONLY=q3-durability node e2e/run.mjs` | PASS — 10/10. |
| `M8_E2E_ONLY=responsive node e2e/run.mjs` | PASS — 15/15. |
| Fresh Docker Compose startup locally | NOT RUN — installed Docker CLI could not connect to its stopped daemon. The shipped Compose startup remains a hosted gate. |

The full local regression identified two actionable integration issues before any hosted job was dispatched. The first was the initial placement guard dismissing menus whose card trigger was off-screen on a participant's board. Their initial position now clamps to the actual viewport, preserving reachable keyboard navigation and ordinary board-card behavior. The next full run reached the 3D durable annotation scenario and found that its fixture still queried the pre-S5 inline `Remove Surface 1` button. The fixture now opens the object row's actual menu, verifies its pointer hit target, performs a real click, and checks draft removal before the unchanged persisted annotation assertions. The focused 23/23 rerun passed.

The interrupted final run and the focused completions together cover all 406 browser regression checks. The raw final acceptance and regression output, including the concurrent transform failure and isolated successful rerun, is retained in `docs/evidence/m8-s5/scratch/`. No hosted CI minutes were used during local remediation.

Hosted CI is intentionally limited to a single initial push, with a second run only if a real failure requires correction. The hosted result is tied to the final commit's [GitHub Actions status](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/workflows/ci.yml); there is no separate documentation-only push that would consume an extra CI run.

### Screenshots (local evidence)

- `chromium-modal-menu-before.png`, `webkit-modal-menu-before.png` — original inert body portal.
- `chromium-2d-modal-menu-desktop.png`, `webkit-2d-populated-mobile-menu.png` — working menu in the interactive modal, including disabled boundary actions.
- `chromium-2d-populated-desktop.png`, `webkit-2d-populated-mobile.png` — the six-curve editor and responsive form.
- `chromium-3d-populated-desktop.png`, `webkit-3d-populated-mobile-menu.png` — actual renderer and contextual controls for a populated scene.
- `chromium-equation-keyboard-desktop.png`, `webkit-equation-keyboard-mobile.png` — actual MathLive layouts and visible field, preview and board submission controls.
- `chromium-2d-preview-mobile.png`, `webkit-3d-preview-mobile.png` — mobile preview-first stacking.
- `chromium-equation-suggestion-popover.png`, `webkit-equation-suggestion-popover.png` — actual nested LaTeX suggestions within the modal. A total of 26 screenshots, including two before-fix captures, are retained locally.
