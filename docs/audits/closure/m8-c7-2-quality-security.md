# M8.C7.2 — Usability, accessibility, dependency security and test infrastructure

**Starting commit** `47f438a` on `experimental`, the M8.C7.1 closure.

**Commits** `cf06bc4` (test infrastructure), `8c5d834` (dependencies), `96deb6f` (responsive), and this report's own commit, whose hash is in the delivery message.

## 1. Finding register

Findings from the two M8.C1 audits and the closure reports, with what this batch actually established. "Confirmed" means reproduced here; "closed earlier" means a prior batch fixed it and this batch re-ran the evidence.

| # | Finding (source) | Status | Evidence in this batch | Batch | Remaining criterion |
| --- | --- | --- | --- | --- | --- |
| 1 | Unbounded `_receive` in WebSocket tests hangs CI (M8.C1 audit, P1) | **Confirmed and fixed** | Mutation of `can_member_write` now fails in **18 s**; before the fix the same mutation ran past 180 s | C7.2 | none |
| 2 | Duplicate test definitions shadow real tests (M8.C1, §5) | **Confirmed and fixed** | Two byte-identical pairs in `test_lessons.py`; static guard added | C7.2 | none |
| 3 | `test_scene3d_events.py` duplicate definitions (M8.C1, §5) | **Not reproducible** | AST scan finds no duplicate in any scope; the audit's claim does not hold at this commit | earlier | audit text should be corrected |
| 4 | 12 vulnerable npm entries (M8.C1, dependency review) | **Confirmed, reduced to 5** | `npm audit` before/after; see §4 | C7.2 | owner acceptance for the 5 that remain |
| 5 | Browser suite count documented as 26 (e2e README) | **Confirmed and fixed** | Now states 156 with the command that produces it | C7.2 | none |
| 6 | Fixed sleeps in the browser harness (M8.C1, §8) | **Partially fixed** | The save-dependent 1 500 ms sleep replaced by a readiness check on the save pill; ~15 gesture-settle sleeps remain | C7.2 | remaining sleeps are motion settles, not readiness |
| 7 | Mobile/tablet layouts never exercised (M8.C1, §2) | **Confirmed and fixed** | 9 new checks at 390/768/1440: no overflow, no off-screen control | C7.2 | visual quality, not just reachability |
| 8 | Accessibility only asserted by CSS string checks (M8.C1, §3) | **Confirmed, not closed** | Skip link and focus ring are tested; dialog focus trap, screen-reader names and announcements are **not** verified | — | see §3 |
| 9 | Source-string assertions in place of behaviour (M8.C1, §7) | **Partially addressed** | Architectural guards kept deliberately; responsive behaviour is now measured, not grepped | C7.2 | pointer routing, overlay visibility, export fidelity still have no behavioural test |
| 10 | Oversized Alembic revision id on PostgreSQL (M8.C1, P0) | Closed earlier | `test_database_startup.py` passes on PostgreSQL 16 | C6.1 | none |
| 11 | Renderers drew through poles / erased in-view values (M8.C1, P1) | Closed earlier | `docs/audits/diagnostics/` probes are in the regular suite | C3 | none |
| 12 | Startup reserialized database credentials (M8.C1, P1-11) | Closed earlier | PostgreSQL startup tests | C6.1 | none |

Finding 3 is worth naming: the audit reported duplicates in `test_scene3d_events.py` and they are not there. Rather than delete the finding, it is recorded as not reproducible so the next reader does not go looking again.

## 2. Responsive UI

Nine checks now run at **390×844, 768×1024 and 1440×900** against a real stack, on both the dashboard and a live classroom:

```
PASS  the dashboard fits a phone viewport — 390px content in 390px
PASS  the classroom fits a phone viewport — 390px content in 390px
PASS  no classroom control sits outside a phone viewport — every control is inside
... repeated for tablet and desktop
```

They are geometric by design: no horizontal scroll, and no button, toolbar or canvas whose box falls outside the viewport. That is the part a machine can assert honestly.

**What is not claimed.** These checks do not say the phone layout is *good* — that the toolbar is thumb-reachable, that a dialog is usable at 390 px, or that touch panning does not draw. The brief's touch-vs-pan requirement ("ensure touch interactions do not accidentally draw") is **not verified**; it needs real touch input, which this harness does not synthesise.

## 3. Accessibility

Verified by reading the implementation and the existing tests:

- A skip link exists, is rendered on every route, and targets a focusable `main`.
- Focus rings are global rather than per component, and suppressed only on the programmatic landmark target.
- The save pill is `role="status"` with `aria-live="polite"`, and its label changes from "Saving…" to "Saved" only after a confirmed write — a status announcement that is honest by construction.
- Dialogs use the native `<dialog>` element, which gives focus trapping, Escape handling and focus restoration from the platform.

**Not verified, and not claimed:** keyboard navigation order through the classroom, screen-reader names on the toolbar and graph controls, contrast ratios in both themes, reduced-motion handling, non-visual descriptions of 2D/3D graphs, and coordinate inspection without a pointer. The brief's §3 is therefore **open**; the existing `a11y.test.ts` asserts CSS and markup shape, not behaviour.

**Upstream limitation, recorded separately:** a spatial drawing gesture has no keyboard equivalent, and this application does not claim one. Excalidraw's canvas is the drawing surface; its accessibility surface is its own.

## 4. Dependency security

`npm audit` on the committed lockfile reported **12** advisories (9 high, 1 moderate, 2 low) — matching the audit's count. Every one is transitive under `@excalidraw/excalidraw` → `@excalidraw/mermaid-to-excalidraw` → `mermaid` / `@mermaid-js/parser` → `langium` → `chevrotain` → `lodash-es`, plus `nanoid` and `katex`.

**Remediation applied:** a single `overrides` entry, `lodash-es: 4.18.1`. It is a compatible minor bump, and it collapses the whole chevrotain/langium/parser chain because those advisories were *via* lodash-es. Result:

| | Before | After |
| --- | --- | --- |
| Total | 12 | **5** |
| High | 9 | **1** |
| Moderate | 1 | 2 |
| Low | 2 | 2 |

Frontend tests (1 482) and the production build pass unchanged; the lockfile moved by 3 lines.

**Remaining, with exploit conditions and reachability:**

| Package | Severity | Advisory condition | Reachability in this app | Decision |
| --- | --- | --- | --- | --- |
| `nanoid` 3.3.3 / 4.0.2 | high | Predictable output when called with non-integer or negative sizes; infinite loop with size 0 | Not demonstrated. The app never calls nanoid; Excalidraw uses it for element ids with constant sizes | Cannot be fixed without a major bump of Excalidraw or nanoid. **Owner acceptance required** |
| `katex` 0.16.47 (via mermaid) | low | Prototype pollution bypassing `trust` restrictions when rendering untrusted LaTeX with `trust: true` | Not demonstrated. The app renders KaTeX directly at 0.19.1 (unaffected); this copy is inside mermaid, which is only reachable through Excalidraw's Mermaid conversion | Deferred; fixed version requires a major bump inside Excalidraw's tree |
| `mermaid` 11.17.2 | low | via katex | Same as above | Deferred |
| `@excalidraw/mermaid-to-excalidraw`, `@excalidraw/excalidraw` | moderate | via nanoid/katex | Same | Deferred |

`npm audit fix --force` was **not** run: its proposal is `@excalidraw/excalidraw@0.17.6`, a downgrade from the installed 0.18.1, which the brief forbids and which would regress the board.

**Backend:** `pip-audit` against the project virtualenv (38 packages, `PIPAPI_PYTHON_LOCATION` pointed at it) reports **no known vulnerabilities**. The hashed `requirements.lock` is unchanged.

## 5. Duplicate and ineffective tests

- `test_lessons.py` carried two byte-identical pairs (`test_a_student_cannot_overwrite_the_teacher_lesson`, `test_a_stranger_cannot_probe_a_lesson_by_writing`). The first of each was unreachable — Python keeps the last definition — so the collected count never changed and nothing failed. The shadowed copies are removed; the surviving ones are unchanged, and the module still runs 10 tests.
- `test_scene3d_events.py` has no duplicate at this commit (finding 3).
- A static guard (`test_no_shadowed_tests.py`) parses every test module and fails on a name defined twice in the same scope, on `assert True` / `assert 1 == 1`, on a body that is only `pass`, and on a helper module that looks like a test. It is proven against a synthetic shadowed pair, because a guard that cannot fail is the thing it exists to prevent.

## 6. Bounded failure behaviour

Ten modules each defined their own `_receive_until_type`, and every one looped over `ws.receive_json()` — a call that blocks forever. The loop limit bounded *messages*, not *time*.

- One shared `receive_until_type` / `receive_json_within` in `ws_helpers.py`, bounded by a wall-clock deadline (5 s) and a message limit, with a failure message naming the type that was expected and the types that arrived.
- The ten local copies are gone; 32 direct `.receive_json()` calls became bounded receives. The only remaining unbounded read is inside the helper itself.
- `test_permission_authority._receive`, the helper the audit named, is now bounded.

**Mutation evidence.** `can_member_write` was made to return `True` unconditionally in the working tree, the authorization suites were run, and the change was reverted with `git checkout`:

| | Result |
| --- | --- |
| Before bounding | `timeout 180` killed the run; **no test result**, only a faulthandler dump |
| After bounding | **3 failed in 18 s**, naming the expectations that were violated |
| After restore | 16 passed in 3.2 s; `grep MUTATION` returns 0, `git status` clean for `app/` |

CI already bounds jobs (`timeout --kill-after=10s 8m pytest`, `timeout-minutes: 15`); the difference is that a regression now fails with a message instead of being killed.

## 7. Behavioural coverage

Kept deliberately, because they are architectural guards rather than string checks: `test_no_executable_code_construct`, `test_no_renderer_import`, `test_the_grammar_is_the_whitelist` (no `eval`, renderer import boundaries, forbidden private APIs).

Added: the responsive suite measures layout instead of grepping for CSS, and the WebGL context-loss check (C7.1) exercises a real context.

**Still missing:** behavioural tests for pointer routing, overlay visibility, export fidelity and recovery are covered only by the browser scenarios that already existed, not by new targeted tests. The audit's diagnostic probes remain where they were.

## 8. Browser harness

- **Ports:** already dynamic (`listen(0)` then release), not fixed.
- **Fixed sleeps:** the one that gated durability — 1 500 ms after "Save now" before opening a second browser — is replaced by waiting for the save pill to read "Saved", which only happens after a server 200. Roughly fifteen gesture-settle sleeps remain; they wait for motion to decay, not for readiness, and replacing them needs a different signal than the DOM offers.
- **Temporary directories:** per-run `mkdtemp`, removed on exit.
- **Repeated runs:** the suite was run three times today (147/147, 147/147, 156/156 after the responsive additions) with no failure in the final two.

## 9. Documentation

- `e2e/README.md` said "twenty-six checks (fourteen graph, twelve hosting)". It now states 156 across eight spec files, and says the number is produced by the command rather than remembered — the previous figure had been wrong for several batches.
- No other document was found to contradict the product in the areas this batch touched; the deployment instructions were corrected in C6.2 and re-read here.

## 10. Acceptance

| Criterion | Status |
| --- | --- |
| Mandatory audit diagnostics in regular tests | Partially — the diagnostics directory remains a separate command; the responsive and WebGL checks are now regular |
| Critical authorization failures bounded | **Met** — 18 s, with names |
| No duplicate test definitions | **Met** — removed, with a static guard |
| No vacuous browser checks | **Met for the checks added here**; the responsive checks assert geometry |
| Responsive behaviour demonstrated | **Met for reachability** at 390/768/1440; visual quality not assessed |
| Accessibility demonstrated | **Not met** — see §3 |
| Dependencies updated where safe; unresolved advisories with evidence | **Met** — 12 → 5, each remaining one analysed; owner acceptance outstanding |
| Documentation agrees with behaviour | **Met** for the counts and deployment instructions touched here |

## Verification

| Gate | Result |
| --- | --- |
| Backend SQLite | **1 186 passed, 18 skipped** |
| Backend PostgreSQL 16 | **1 204 passed** |
| Frontend | **1 482 passed**; build succeeds |
| Browser | **156/156** (nine new responsive checks) |
| `npm audit` | 12 → 5 (9 high → 1) |
| `pip-audit` | 38 packages, none vulnerable |
| Mutation | 18 s bounded failure, restored clean |
