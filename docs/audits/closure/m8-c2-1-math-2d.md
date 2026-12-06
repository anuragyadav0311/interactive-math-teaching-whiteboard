# M8.C2.1 — Mathematically reliable 2D graph rendering

**Starting SHA** `f8cc6166f2eaca219ad28be51ce4f55439310630` on `experimental`, verified after fetch.

**Implementation and regression SHA** `0b6f4a439db81d0ace122996beb86c99499b0aac`. The report is a documentation-only follow-up. Its own commit SHA and rerun URL are recorded in the delivery message once its workflow completes.

## Findings from both audits

The prior-run audit identified false breaks in steep lines, false connections over small and shifted poles, an erased valid interval, an erased large constant, and phase-aligned samples that made a sine wave appear flat. The second audit reproduced clipping and pole failures in different viewports and measured viewport sampling and picking. The findings below are reconciled by geometry, independent of their IDs. Both original audit reports and their diagnostics were kept byte-for-byte.

| Case | Reproduction on starting code | Verified behavior after change |
| --- | --- | --- |
| Continuous steep graphs | `10000*x` lost the visible crossing. `1000*(x-0.003)` split at a transition on a narrow y range | Each has one continuous path. The crossing reaches the correct top and bottom bounds even when the sampled endpoints are outside |
| Real discontinuities | `1/x` and `tan(x)` rejoined in tall windows. A small-residue pole at 0.12345 and an off-grid removable hole could be bridged | The regression checks the x extent of every run for `1/x`, shifted large and small poles, an even pole, a translated pole, and the removable hole. No run straddles a pole. Tangent has 7 branches on [-10,10] and 21 on [-30,30] |
| Finite, in-view magnitudes | The old absolute cut erased y=2000 inside [1999,2000] and y=1.5e6 inside a large window | Both lines remain visible. Finite offscreen segments are geometrically clipped. An overflowing exponent reports a numerical limit |
| True domain boundaries and narrow valid regions | An arc only 0.0002 x-units wide fell entirely between grid points. The first sqrt/log sample could land far from its boundary | The narrow arc has points on both sides of its peak, with all x values inside the valid region. Sqrt/log sampling approaches the shifted boundary from its valid side |
| Navigation and aliasing | The intended viewport-only sampling was already present, but `sin(1758*pi*x)` on [0,1] produced height about 1.42e-12 at 880 evaluation points | Identical dimensions give 883 evaluations on both [0,1] and [1000,1001]. High frequency retains real amplitude where resolved and visibly reports omitted detail. `sin(20*pi*x)` retains peaks in both directions without a resolution warning |
| Coordinate inspection | Picking projected onto raw run segments that could include invented joins or invisible geometry | Projection uses the same clipped chords as SVG. Pins follow the current parameter spec and show an unavailable state if the location leaves the plot or becomes invalid. The display identifies coordinates as approximate. The test at x≈321.5 checks wide-view accuracy |
| Teacher-authored restriction | The authoring range could be mistaken for a mathematical boundary | Optional closed x bounds apply independently to each curve and travel through validation, synchronization, reopening and PDF export |

## Decisions and compatibility

The previous value cutoff and sign-jump rule were removed. Safe AST interval enclosures identify candidate problem spans, including denominator zeros, powers, intrinsic function boundaries, floor/ceil jumps and tangent poles. The sampler recursively narrows those spans and emits only the pieces it can resolve. Two interior probes at different phases check interpolation error. Affine sine/cosine uses a separate phase grid in wide views. The step is based on the second-derivative bound, and when its budget cannot cover the whole viewport, it plots a resolved central portion and reports omitted detail. A uniform grid and a midpoint-only check were rejected because they can repeatedly land at the same phase.

Finite raw samples remain available for Fit. Rendering and hit testing share the same geometric clipping and never use ordinate magnitude alone to decide mathematical validity. Up to 4,000 point evaluations are allowed per curve, 8,000 per graph, with at most twice that number of interval visits per graph and 16 subdivision levels. Raw points are bounded by evaluated points. Clipping contributes at most two vertices per raw segment. The operation is synchronous on the immutable graph/view captured for the current render, so an obsolete asynchronous sampling result cannot overwrite a later frame. Ordinary cards also avoid resampling when only metadata or placement changes.

`definition.domain` remains the authoring and Fit interval. `view` controls navigation. Each optional `curve.restriction` is a closed mathematical x interval. The viewport is limited to ±1e6 in x and ±2e6 in y by default, independently of allowed finite expression values. Bounds are validated on the client and server, and preserved as part of the existing v1 graph specification. Older specs default to unrestricted, omitted fields stay omitted in canonical payloads, and no database migration is needed. The shared backend dispatcher explicitly calls the 3D serializer for 3D specs. No 3D sampling or geometry changed.

## Regression and performance evidence

The first promoted numerical sweep on the starting code reported **13 failed and 5 passed**. The final ordinary frontend suite includes 21 numerical audit tests and additional DOM and export assertions. As a mutation, the current tests were run in a disposable copy with the entire original sampler restored. **15 failed and 6 passed**, including the steep crossing, shifted pole, narrow arc and high-frequency behavior. An earlier development run also caught a shared serializer name collision blocking 3D events. The corrected dispatcher passed 26 focused 2D restriction and 3D socket tests before the complete reruns.

The frozen audit diagnostics finished **46 passed and 9 failed** after the fix, compared with **38 passed and 17 failed** before. Eight remaining failures are 3D cases outside this batch. The ninth is a frozen 2D assertion that expects 19 branches of tangent on [-30,30]. There are 20 poles, at ±pi/2 through ±19*pi/2, hence 21 branches. The ordinary test checks all 20 pole locations and 21 rendered branches. The original diagnostic was preserved.

The local performance probe used Node 26.7.0 on arm64, 440×350 scene units, and 80 measured iterations following 20 warmups. Each iteration ran the production sampler and SVG scene construction. Counts are actual expression evaluations. Times are observed medians and 95th percentiles in milliseconds, not CI timing gates.

| Probe | Evaluations before → after | Median before → after | p95 before → after |
| --- | ---: | ---: | ---: |
| Normal sine | 880 → 883 | 0.18 → 0.32 | 0.30 → 0.55 |
| Far viewport | 880 → 883 | 0.15 → 0.26 | 0.27 → 0.29 |
| Steep line | 880 → 299 | 0.03 → 0.08 | 0.04 → 0.10 |
| Wide tangent | 880 → 1,243 | 0.19 → 0.48 | 0.32 → 0.61 |
| High-frequency sine | 880 → 4,000 | 0.19 → 1.26 | 0.23 → 1.65 |
| Six curves with changing parameter | 5,280 → 4,699 | 1.01 → 1.51 | 1.43 → 1.86 |

## Verification

| Local gate | Result |
| --- | --- |
| `python -m pytest --db-engine=sqlite -q` | 1,058 passed, 3 PostgreSQL-specific skips, 6 warnings |
| `python -m pytest --db-engine=postgresql -q` | 1,061 passed, 6 warnings on disposable PostgreSQL 16.15 |
| `npm test` | 1,440 passed in 63 files |
| `npm run lint` and `npm run build` | Both succeeded, including `tsc -b`. Existing lint and bundle size warnings |
| `npm ci` and `uv pip sync --offline --dry-run --require-hashes` | The clean frontend lockfile install succeeded. The backend check found 37 matching packages. Both versioned lockfiles are unchanged |
| `node e2e/run.mjs` | 97 of 97 checks passed against a real backend and frontend in Chrome |
| Editor and printed output | Inspected the open editor in Chrome at 1440×900 and 390×844. The restriction checkbox and both bound inputs were visible, and the narrow layout kept the footer actions accessible. Inspected all three downloaded PDFs with Poppler. Board, current view and paginated each produced a single page with both legend entries, `a = 2`, an unrestricted red line across the plot and a blue sine segment ending at its two restricted bounds |

The browser test used independent host and participant contexts. The first curve stopped at its own bounds while the second curve occupied the full plot. Rapid slider previews converged on the final geometry in the participant's context. The test read the exact bounds and final parameter from the saved lesson endpoint before navigation, then checked reopened SVG geometry. Existing pan, zoom, read-only inspection, pin and annotation workflows remained covered.

## Files and commits

- `5d0bcd8` `fix(graph): resolve and clip 2D curves within a bounded sampling budget` includes the sampler, interval math, shared clipping, status, view and spec contracts, editor, pin, SVG and export integration, and graph documentation.
- `0b6f4a4` `test(graph): enforce 2D audit regressions in the regular suites` adds ordinary numerical and backend restriction coverage, changes the old golden overflow assertion to check the screen geometry, counts a sampled exact zero once, and updates a pan fixture so its y range actually contains the plot. It adds independent-context browser convergence and persistence and an SVG export check.
- `docs(audit): record M8.C2.1 2D rendering closure evidence` records this report.

## Remaining limits and verdict

A bounded numerical algorithm cannot prove continuity or discover every isolated point or arbitrarily narrow valid region. Conservative enclosures of dependent expressions can omit extra spans. This is approximate plotting and picking, and the app identifies numeric and unresolved states without treating high finite magnitudes as undefined. Extremely wide harmonic windows may show only a resolved subset. Exhaustive browser/device testing and wider 3D, annotation export and other M8 closures are outside M8.C2.1.

**PASS for M8.C2.1.** The geometry regressions and old-sampler mutation, compatibility checks, bounded sampling measurements, persisted collaboration checks and PDF checks meet the batch acceptance criteria. All six jobs passed on the implementation SHA. Hosted totals matched the local runs: 1,058 SQLite tests with three PostgreSQL-specific skips, 1,061 PostgreSQL tests, 1,440 frontend tests, and 97 of 97 browser checks. The fresh PostgreSQL Compose stack returned a healthy status. [Implementation GitHub Actions run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/47665655926).
