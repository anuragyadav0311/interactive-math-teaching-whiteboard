# M8.S7 — Product pages and final product UX

**Scope:** follows S6, `fca1a50cc75b4f44ba4aa438d150529102e1f25a` ([green prerequisite CI](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/50528411788)). This pass changes the public pages, room-management surfaces and a small number of user-facing status messages. No backend policy, schema, invitation credential format, board persistence or drawing semantics changed. No S8 work is included.

## Home and initial load

The owner-approved direction was used for the implementation, not as a substitute for acceptance of the result. The short centered navigation retains the ∑ InkPlot wordmark, Join, Sign in and theme control. The hero separates the headline and primary/secondary actions from **Explore a function**. The drawing, mathematics and collaboration explanations use the agreed three feature headings. There is no workspace screenshot, full-page foreground veil, fabricated testimonial or registration wall for the illustration.

The SVG represents `f(x)=x²`. Tap or drag the plot, or change the labeled range with the keyboard. The plotted bound and shaded region share the same state; the readout evaluates `a³/3` for `0.2 ≤ a ≤ 2.4` in steps of `0.1`. The display uses an equality for exact displayed values and an approximation sign for repeating decimals. For example, `a=1.5 → 1.125`, `a=2 → ≈2.667` and `a=2.4 → 4.608`. The plot responds to the available width and lets touch users scroll the page vertically.

**Backdrop:** `git diff 711f538 -- frontend/src/components/Backdrop` is empty; both revisions have the same Git tree object `1305ef5e14a1e23053a6cdb3d675027dcec4e624`. The light/dark `--backdrop-*` and `--app-bg` declarations are identical. Refinements apply to the foreground only. Pixel probes behind the headline measured worst-case contrast of 14.63:1 light and 13.69:1 dark.

**Measured public Home:** each version was built from its own sources, served from a disposable loopback API/production preview and visited in a fresh Chromium page. The comparison covered 390 and 1440 CSS pixels in both themes:

| Metric | S6 | S7 |
| --- | ---: | ---: |
| JavaScript decoded body size loaded on Home | 3,005,712 bytes | 344,338 bytes |
| Local navigation load event, observed range | 235–312 ms | 36–59 ms |

The JS reduction is about **88.5%**. These four local observations per version are not an Internet latency benchmark or a rendering SLA. The S7 resource lists contain just the entry JS: the classroom, drawing providers, Excalidraw, equation and 3D renderers are not fetched to display the hero. Entering a room loads the lazily imported workspace.

## Room actions

- Active hosts and admitted participants see **Open room** on the row. A waiting participant instead sees **Waiting for host / Open waiting room**; after admission their dashboard offers **Open room**. They never gain the owner management menu. Hosts see waiting counts and the direct action independently.
- Owner-only management stays in the three-dot menu. Ended owner rooms retain a view-board action; search, status filters and the Saved boards tab are preserved.
- Permanent deletion uses a solid dark red with white text before hover; hover, pressed, keyboard focus, disabled and busy states are distinct. Light-theme destructive colors remain unchanged. The dialog still requires explicit consent for removal of the room, saved lesson and stored files. No owner checks, unsaved-work guards or delete requests were bypassed. The acceptance fixture deletes only its own disposable room.

## Invitations and journeys

Opening the invitation dialog reads S2’s existing active-link state. Copy is primary when a link is available; creating a new link and revoking one are intentional secondary actions with confirmation. Reopening does not issue or rotate a link. The dialog explains host admission, expiry and loopback/LAN reachability; historical non-retrievable links still require an explicit replacement to copy. The browser checks cover copy, clipboard fallback, repeated clicks, another host session, explicit replacement, revocation, expiry, and return to an invitation after sign-in.

Home, Sign in/Register (the same central form), Create, Join, Dashboard, Account and Verify email share one product navigation. Room authority is contextual, not an account role. Account keeps real display-name, verification, theme and sign-out operations. The copy describes clearing this browser and signing out other devices when server revocation succeeds. Room refresh/save conflict/termination copy was clarified without removing diagnostic detail. The README and [pre-M9 defect register](../pre-m9-defect-register.md) describe the shipped flows.

## Actual screenshots and acceptance

Evidence is deliberately outside Git in `docs/evidence/m8-s7/`, per repository policy.

- `InkPlot-S7-before-and-after.zip`: open `index.html` to compare 40 matched pairs (80 captures). S6 and S7 use the same Chromium browser, viewport, theme, sign-in state and disposable fixture scenario. Public Home, Dashboard, Account, Sign in, Register, Create, Join, active Invite, Delete and the waiting participant dashboard are included, at 390/1440 in light/dark. Tokens are masked; room codes/ephemeral ports can differ by run. `InkPlot-S7-Home-before-and-after.png` gives a quick desktop comparison.
- `InkPlot-S7-visual-review.zip`: an indexed 28-image overview of the seven requested product pages at 390/1440 in both themes. Raw captures include two extra widths (768/1280), the invitation dialog and WebKit Home captures.
- **Owner acceptance:** screenshots prepared for review; final owner visual sign-off has **not** been supplied. Chromium and managed WebKit checks are not a claim about a manual physical-device Safari pass.

## Verification

Scratch data and disposable databases were kept on T7. Reproduction commands assume the repository’s existing development dependencies; do not point tests at a real room.

| Check | Evidence |
| --- | --- |
| `cd frontend && npm run lint && npm test && npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts && npm run build` | Passed: lint (warnings, no errors), 72 files / 1,801 unit tests, 6 files / 55 separate diagnostics, type-check and production build. |
| `node docs/audits/m8-math-regressions.mjs`; `backend/.venv/bin/python docs/audits/m8-backend-regressions.py` | Both passed. |
| SQLite `pytest -q --db-engine=sqlite` | 1,298 passed, 18 PostgreSQL-specific checks skipped. |
| PostgreSQL 16 `pytest -q --db-engine=postgresql` | 1,316 passed, including the cases skipped on SQLite. |
| `node e2e/s7-product-pages.mjs` | 14 directed groups passed across actual Chromium and WebKit: eight public page/theme/width cases, two signed-in mobile text-size matrices, two participant transitions and two destructive-state/lifecycle checks. Includes real pointer, keyboard, normal/hover/pressed/focus-visible/disabled/busy, request completion and deletion. |
| `M8_P4_SCREENSHOTS="$PWD/docs/evidence/m8-s7" node e2e/run.mjs` | All scenario groups covered across local runs: 360 assertions passed before the combined matrix run hit the 20-minute watchdog (no failing assertion). The interrupted transform suite passed independently 31/31, followed by complete room management 29/29, durability 10/10 and responsive 15/15. The union contains 415 distinct passing assertion names; the interrupted monolithic run is not marked green. The hosted check runs the standard suite without the optional matrix capture. |
| Clean dependency install, fresh Docker Compose startup and exact-commit hosted CI | CI workflow on `main` after the S7 push. The shipped Compose stack binds the preview’s occupied port; local acceptance used isolated stacks instead. Do not infer hosted success from local checks. |

### Hosted mobile regression

[Initial S7 CI run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/50534329682) passed five of six jobs. Its Linux browser suite passed 404/409: dashboard, invite and invitation error states overflowed a 390px viewport (399px document). Its SQLite, PostgreSQL, fresh Compose startup, frontend and dependency jobs passed. The common cause was the signed-in navigation’s automatic minimum grid track combined with nonwrapping links; the theme switch could extend outside the viewport with wider system-font metrics. The same problem was measured locally at 390px/18px root text (395px document) and at 320px/default text (374px document).

The compact nav now gives the middle track a zero minimum and wraps links if necessary. No controls were clipped or hidden and no test thresholds, fonts, labels or timeouts were reduced. The original affected suites (`q1-error-paths` and `responsive`) each passed 15/15 locally. Both Chromium and WebKit now verify that the actual signed-in brand, Dashboard, Join, Account and theme buttons fit inside the capsule at widths 320, 360, 375 and 390 with 16/18/20px root text. Local Linux Docker was unavailable; the final hosted Linux result is separate from these stress checks. Phone screenshots were refreshed after this change.

Raw local outputs stay under `docs/evidence/m8-s7/scratch/`. The final GitHub run link and exact pushed SHA are reported separately so recording CI does not require a second docs-only commit.
