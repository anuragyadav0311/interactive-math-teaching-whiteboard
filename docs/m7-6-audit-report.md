# M7.6 — Release-readiness audit

**Verdict: M7 is ready to commit.** Every approved requirement is met, with two
defects found and fixed during the audit and no requirement failures outstanding.

Two defects were found by this audit's own tests (both fixed, both re-tested):

1. `validateGraphSpec` **threw** on a spec whose `curves` was not a list, instead
   of returning an error. The editor calls it during render, so a corrupt lesson
   would have blanked the dialog rather than explaining the problem.
2. The M7.5 browser harness could **hang on a CLI password prompt** when stdin was
   a TTY. Fixed by never inheriting stdin.

**Results:** 42 golden mathematical tests, 13 adversarial, 13 accessibility, 16
contrast, 5 backend security; 22 end-to-end browser checks, 3 restart checks and 10
accessibility checks.

> **Evidence note.** The browser harnesses and screenshots used for the verification below are local development artefacts and are not committed (they are listed in `.gitignore`). The results were produced by driving the real UI in isolated headless-Chrome contexts against a live backend.

---

## 1. Acceptance table

| # | Requirement | Evidence | Status |
| --- | --- | --- | --- |
| M7.1 | Versioned graph contract, limits, error codes | `docs/graphs.md`, `test_graph_specs.py` (27) | PASS |
| M7.2 | Renderer selected on evidence | `docs/adr/007-graph-renderer.md` | PASS |
| M7.3 | Backend validation, sync, persistence | `test_graph_*` (155 backend tests) | PASS |
| M7.4 | Editor, renderer, card, permissions | 524 frontend tests + `m7-4` evidence | PASS |
| M7.5 | Collaboration, recovery, PDF export | 22 + 3 browser checks, `m7-5` evidence | PASS |
| M7.6 | Correctness, security, performance, a11y audit | this document | PASS |
| — | No 3D, no AI, no calculus, no deployment | `git diff` scope | PASS |
| — | Nothing committed or pushed | working tree only | PASS |

## 2. Mathematical correctness

A golden collection of 12 cases (the 10 required expressions plus two parameter
sets) is verified against values computed with **Python's math module**, not by the
code under test. `frontend/src/graph/golden.test.ts` — **42 tests, all passing**.

| Expression | Verified | Notes |
| --- | --- | --- |
| `y = 2x + 3` | values at 5 points | linear |
| `y = x^2` | values at 5 points | |
| `y = x^3 - 3x` | values at 7 points, **3 sign changes** | multiple roots at −√3, 0, √3 |
| `y = 1/x` | 4 points + undefined at 0 | 2 branches, no bridging line |
| `y = sin(x)` | 6 points incl. π/6, π/2, π | radians |
| `y = cos(x)` | 5 points | |
| `y = exp(x)` | 5 points | |
| `y = log(x)` | 5 points, undefined at 0 and −1 | base 10 |
| `y = sqrt(x)` | 5 points, undefined below 0 | |
| `y = a*x^2 + b` | 2 parameter sets, 8 points | parameter update verified |

Additional checks, all passing:

- **Domain behaviour** — `sqrt` undefined below 0; `log`/`ln` undefined at and
  below 0; sampled points never leave `[domain.min, domain.max]`; endpoints are
  sampled; an entirely undefined domain yields zero points, not zeros.
- **No NaN or infinity** — for `1/x`, `tan(x)`, `ln(x)`, `sqrt(x)`, `x^1000`,
  `2^x`, `1/(x^2-1)` every path coordinate is finite and the path data contains
  neither literal.
- **No false connections** — `1/x` → 2 runs, `tan(x)` → 7, `1/(x^2-1)` → 3;
  continuous functions stay in 1 run.
- **Axis and labels** — ticks land on round values inside the window; a single
  curve is labelled `y = …`, an explicit label wins, several curves summarise by
  count.
- **Unsupported expressions** — six cases each report their specific code.

**Scope of this claim.** These are numeric checks at selected points against an
independent implementation. They are **not** a symbolic proof, and a renderer
drawing a plausible curve is not evidence of correctness — which is why the
values come from outside the code under test.

## 3. Invalid and adversarial input

`frontend/src/graph/adversarial.test.ts` (13) plus the existing corpus (63) and
spec suites (27). Nothing froze, threw unexpectedly, or produced non-finite
geometry.

| Input | Result |
| --- | --- |
| Unknown variable / function | `UNDECLARED_PARAMETER` / `UNKNOWN_FUNCTION` |
| Malformed expression | positioned syntax error, never a crash |
| Excessive nesting (40 levels) | `AST_TOO_DEEP`, refused in < 500 ms |
| Extremely long expression | `EXPRESSION_TOO_LONG` before tokenising |
| Wide expression (401 chars, 401 nodes) | `AST_TOO_LARGE` |
| Huge exponent (`x^1000`) | bounded; overflow samples dropped, no NaN |
| Literal `1e13` | `NUMBER_OUT_OF_RANGE` |
| Invalid / zero-width / oversized domain | `INVALID_DOMAIN` |
| NaN / Infinity in a spec | `NOT_FINITE` (client) and 422 (server) |
| Malformed graph JSON (string, missing, wrong types) | structured error — **was a TypeError, now fixed** |
| Forged graph id | `INVALID_GRAPH_ID` / `GRAPH_NOT_FOUND` |
| Forged room id in a frame | ignored; the socket's room wins |
| Forged sender identity | ignored; `createdBy` is the socket's user |
| Oversized WebSocket event (20 KB) | `GRAPH_LIMIT_EXCEEDED`, nothing stored |
| 6 expensive curves at 2000 px | < 2 s (measured ~2–5 ms) |

## 4. Security and permissions

Backend-enforced. `test_graph_events.py` (21), `test_graph_security.py` (5, new),
`test_graph_validate_api.py` (7).

| Actor | Create/update/delete | Read graphs | Verified |
| --- | --- | --- | --- |
| Teacher (owner) | allowed | yes (HTTP + socket) | PASS |
| Admitted read-only student | `FORBIDDEN_WRITE` | socket only | PASS |
| Admitted writer | allowed | socket only | PASS |
| Laser-only student | refused (same gate) | socket only | PASS |
| Revoked writer | refused on the next frame | socket only | PASS |
| Waiting student | `WAITING_ADMISSION` | no | PASS |
| Removed student | no access to the lesson | no | PASS |
| Unauthenticated visitor | 401 | 401 | PASS |
| Non-member | 403/404 | 403/404 | PASS |

- **Broadcast scoping** — a frame carrying another room's `roomId` is delivered to
  the socket's own room only, and the other room's snapshot stays empty.
- **No data leak over HTTP** — the lesson (which carries the graph collection) is
  owner-only, so a student's only view of a graph is the socket, which is
  membership-checked on every frame.
- **Identity** — `createdBy`/`updatedBy` come from the authenticated socket; a
  spoofed `senderId` changes nothing.

## 5. Persistence and recovery

| Scenario | Result |
| --- | --- |
| Save | lesson holds the spec (`test_lesson_graphs.py`, 14) |
| Reload | same id, definition, placement, view |
| Reopen | restored, re-drawn (browser) |
| Backend restart | restored from the lesson — 3/3 restart checks |
| Stale save conflict | 409 `STALE_LESSON`, nothing overwritten |
| Simultaneous updates | revision guard; one winner (`test_lesson_concurrency.py`) |
| Duplicate graph event | idempotent no-op; publishing deduped per epoch |
| Out-of-order event | older `baseRevision` → `STALE_GRAPH` with the current spec |
| Deleted graph recovery | stays deleted across reload and reconnect |
| Lessons without graphs | open normally |
| PDF export | see §6 |

## 6. PDF

| Requirement | Result |
| --- | --- |
| Whole-board / view / page-range include graphs | PASS |
| Legible labels and axes | PASS — re-derived from the spec at export scale |
| Not cropped | PASS — graph bounds are in the export target |
| Does not mutate the board or lesson | PASS — revision 5 → 5 |
| Does not trigger autosave | PASS |
| Missing/unsupported content reported | PASS — `graphsSkipped` / `graphsUnsupported` |

The rendered page showed the plot filling the sheet with readable axis numbers and
a legible legend.

## 7. Browser results

| Run | Result |
| --- | --- |
| `m75-browser-check.mjs` (teacher + 2 students, 17-step walkthrough) | **22/22** |
| `m75-restart-check.mjs` (after a real backend restart) | **3/3** |
| `m76-a11y.mjs` (keyboard, focus, dark theme, narrow viewport) | **10/10** |

## 8. Performance

Measured, not estimated. Method: a harness that mounts the production components
in headless Chrome 158 on the development machine, one run per scenario repeated
once. The harness is a local development artefact and is not committed.

**Backend** (SQLite, localhost):

| Scenario | p50 | p95 | max |
| --- | --- | --- | --- |
| `POST /graphs/validate`, valid, n=200 | 1.15 ms | 1.73 ms | 2.83 ms |
| `POST /graphs/validate`, invalid, n=50 | 1.10 ms | 1.47 ms | — |
| Lesson save, 20 graphs × 6 curves (22,599 B) | 6.54 ms | — | 7.04 ms |

**Browser:**

| Scenario | Run 1 | Run 2 |
| --- | --- | --- |
| Pure pipeline, 1 curve @480 px | 3.1 ms | 1.5 ms |
| Pure pipeline, 6 curves @480 px | 5.2 ms | 2.2 ms |
| Pure pipeline, 6 curves @2000 px | 2.5 ms | 2.0 ms |
| Mount, 1 graph | 1.1 ms | 10.2 ms |
| Mount, 3 graphs | 13.3 ms | 17.2 ms |
| Mount, 6 curves at max width | 16.7 ms | 16.7 ms |
| Parameter update | 16.6 ms | 16.6 ms |
| Domain change | 16.7 ms | 16.7 ms |
| Long tasks (> 50 ms) | **none** | **none** |

**Payload sizes:** one curve 758 B; six curves 1,111 B; a maximum lesson
(20 graphs × 6 curves) 22,599 B.

**Reading these numbers honestly.** The mount/update figures are measured to the
next animation frame, so they are quantised to ~16.7 ms at 60 Hz: they say "within
one frame", not "16.6 ms of work". The pure-pipeline numbers are the real CPU
cost. No long task was recorded at any size, so **no worker, throttling or
cancellation infrastructure was added** — the brief forbids introducing it without
evidence, and there is none.

## 9. UI and accessibility

| Check | Result |
| --- | --- |
| Discoverable | `+ Graph` sits beside `+ Equation` in the one board toolbar |
| Not cluttered | the card shows actions only when writable; parameters appear only when declared |
| Keyboard create | PASS — Tab to `+ Graph`, Enter, type, Tab to Save, Enter |
| Keyboard edit/delete | PASS — the card's buttons are real buttons with labels |
| Focus not trapped or lost | PASS — focus enters the dialog, stays inside, returns to the trigger on Escape |
| Labels and errors | PASS — 13 DOM assertions; errors are `role="alert"` with `aria-describedby` |
| Contrast | PASS — 16 computed ratios: ticks and axes 7.56:1 on the paper, curves 3.30:1–5.70:1 (minimum `#16a34a`) |
| Dark and light themes | PASS — `01-dark-theme.png`, `02-light-theme.png` |
| Supported screen sizes | PASS — usable at 1024×700 (`03-narrow-1024x700.png`) |

The plot is a paper surface with fixed ink in both themes, which is why the
contrast ratios do not change with the theme; the card around it follows the theme
(`rgb(17, 24, 39)` in dark).

## 10. Test integrity

**No assertions were removed.** Every change to an existing test is a contract
update, and assertion counts went up or stayed level:

| File | Before → after | Change |
| --- | --- | --- |
| `backend/tests/test_lesson_concurrency.py` | 18 → 18 | barrier wrapper accepts `*args, **kwargs` (signature only) |
| `frontend/src/services/lessons.test.ts` | 29 → 30 | `schema_version` 1→2, payload gains `graphs` |
| `frontend/src/store/lessonPersistence.test.ts` | 54 → 58 | payload key list gains `graphs`; two new graph tests |
| `frontend/src/services/exportLesson.test.ts` | 14 → 14 | inputs gain `graphs: []` |

- **No `.skip`, `.only`, `xfail` or equivalent** anywhere in `frontend/src` or
  `backend/tests` (the only `skip` hits are the `.skip-link` CSS assertions).
- **No production code branches on test mode** — no `NODE_ENV === 'test'`, no
  `VITEST`, no `isTest`.
- **No hardcoded credentials in application code.** Tests use a fixture password
  and the browser scripts pass a throwaway JWT secret through the environment;
  neither is a production secret.
- **Temporary data** — pytest uses `tmp_path`; the browser harnesses write only to
  `/tmp` and to an untracked evidence directory, never into tracked source.
- **Source-string tests, reported explicitly.** `components/Graph/graphIsolation.test.ts`
  (12 `it`s, 15 executed) asserts CSS rules and source text for pointer isolation,
  absence of `eval`, and the permission gate. Those invariants cannot be observed
  in jsdom (no hit testing), so they are pinned at the source level — the same
  convention the M5/M6 suites use for structural guards. The behavioural coverage
  for the same areas comes from `graphRendering.test.ts` (23),
  `graphA11y.test.ts` (13), `contrast.test.ts` (16) and the browser runs. This is
  the one place where a test asserts text rather than behaviour, and it is
  compensated rather than relied upon.

## 11. Defects found and fixed

| # | Defect | Impact | Fix |
| --- | --- | --- | --- |
| 1 | `validateGraphSpec` threw on a non-list `curves`/`parameters` | a corrupt lesson blanked the editor instead of explaining it | type-guarded, returns `INVALID_TYPE` |
| 2 | Harness could hang on a CLI password prompt | unattended runs stalled | `stdio: 'ignore'` |

Four earlier defects were found and fixed in M7.5 and are documented in
`docs/m7-5-integration-report.md` (empty graph list on every save, unsaved last-graph
deletion, restart wiping the lesson, export scaling).

## 12. Known limitations

- **No graph undo**; the lesson revision is the only recovery.
- **No per-graph revision history.**
- **`lockAspect` means "zoom both axes together"**, not "enforce 1:1 units".
- **Wheel zoom only** — no pinch, no keyboard zoom on the plot.
- **Two tabs on one graph** both publish; the duplicate is ignored, there is no merge.
- **A graph is a DOM overlay**, so it cannot interleave with drawn elements in z-order.
- **Performance was measured on one machine** in headless Chrome; the numbers show
  the shape of the cost, not a guarantee for every device.
- **Contrast is measured against the plot paper**, which is fixed; the surrounding
  card inherits theme colours that are covered by the app-wide theme audit.

## 13. Commands and counts

```
# backend
cd backend && .venv/bin/python -m pytest -q          → 371 passed
# frontend
cd frontend && npx vitest run                        → 608 passed (41 files)
cd frontend && npx tsc -b                            → clean
cd frontend && npx oxlint                            → 0 errors, 1 pre-existing warning
cd frontend && npm run build                         → built, 768 KB gzip entry
# browser (harnesses are local development artefacts, not committed)
end-to-end, teacher + 2 students                    → 22/22
restart recovery, after a real backend restart       → 3/3
keyboard / focus / theme / narrow viewport           → 10/10
performance measurement                              → figures in §8
```

Frontend test count moved 524 → 608 across this batch (+84: 42 golden, 13
adversarial, 13 accessibility, 16 contrast). Backend moved 366 → 371 (+5 security).

## 14. Ready to commit?

**Yes.** All M7 requirements pass, the two audit defects are fixed and re-tested,
no test was weakened, and the regression gates are green. The known limitations are
documented and none of them blocks an approved requirement.

Nothing has been committed or pushed.
