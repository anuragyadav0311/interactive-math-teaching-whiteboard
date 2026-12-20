# M8.S9 repair 06 — volume of revolution

Scope: Ultra findings S9-U-01 through S9-U-03, based on parent `ed964e9ca966d342f4b88f27c6d1d965d3a232da`. No changes to the S9-U-04 between-surfaces wording, PDF, branding or M9.

## Requirement to evidence

| Case | Before | Verified on the repair |
| --- | --- | --- |
| The same radial shell is swept from both sides of the y-axis | `x=t,y=1,z=0, t=-1…1` gave **2π** instead of **π**. | Product compiler/scene gives **π** for the symmetric unit cylinder and the one-sided cylinder. Each radius uses the union of vertical bands between `y=0` and the two available heights. Same-sign bands overlap and use the larger height; opposite-sign parts contribute on opposite sides of zero. An asymmetric interval can have a one-sided annulus beyond the overlap. |
| Correct y-axis mesh | One-sided unit cylinder read π, but every rendered vertex lay at **y=1**. | Actual emitted mesh spans **y=0…1**. A directed-triangle volume check and paired indexed edges verify outward orientation and closure on the cylinder, an offset annulus, wholly below-zero height, unequal bands, opposite-sign cone halves, and the radial step of `y=4−t, t=−1…2`. The x-axis cylinder also has opposite outward cap orientations while decreasing x retains the oriented sign. |
| Independently check smooth, high-frequency aliases | On `x=t, z=0, t=0…1`, `sin(192πt)` gave **2.270e-27** rather than **π/2**; `1+0.5cos(384πt)` gave **7.0686** rather than **9π/8**. Both claimed convergence. | Both return **Insufficient resolution** with no numeric estimate or misleading solid. The ordinary x-cylinder remains **π**, line control **π/3**, and moderate `sin(πt)` **π/2** within tolerance. |
| Preserve semantics and performance | Signed orientation, supported bounds and distinct numerical statuses are part of the earlier contract. | Tests cover reversed integration and decreasing x; geometric volume never takes the oriented sign. Planarity, folds, true zero, numerical overflow, partial domain, evidence-backed divergence, and budget exhaustion retain distinct results. Drawing-range and mesh-budget refusal does not relabel a valid numeric volume. |

The numeric method integrates each sampled piecewise-linear disk/radial section exactly, but the input curve between samples is still an approximation. A nested pair and a non-nested coprime grid must agree at relative tolerance `5e-6`; the firm cap is 1,536 grid cells (1,537 for the adjacent grid). This is not a proof of shape or accuracy for arbitrary functions. The renderer uses the same accepted sections, preserves steps and gaps, and reduces almost-linear runs within a small display tolerance. It cannot allocate over the existing scene budget or the narrower per-solid caps (30,000 vertices and 60,000 triangles). Approximate disjoint radial pieces or partial functions are not interpolated through unsampled/undefined gaps.

On the local Mac (Apple Silicon, Node v26.7.0), representative measurements including mesh assembly: symmetric cylinder 484 profile evaluations, 578 vertices and 1,152 triangles (~0.5 ms); smooth x sine 4,519 evaluations (~1.3 ms); audited waves 2,981 and 3,945 evaluations before refusal (~0.4–0.6 ms). Timings are illustrative, not full browser frame timing.

## Separate browser observation

While exercising the ordinary controls, tabbing through an unchanged 3D maths
bound produced a no-op write. The server correctly acknowledged its current
revision with `applied=false`, but the next real edit used the optimistic
revision and the server refused it as stale. This is a 3D edit acknowledgement
issue, not a revolution calculation change, and remains separate. The browser
cases use Enter to commit only the bound they change, then verify genuine
profile edits and their new readouts.

## Verification

- Nine focused scene cases deliberately failed before the implementation. Focused graph3d math/scene suite passed **105/105** afterwards; full frontend passed **1,866/1,866**, audited diagnostics **55/55**, real-module math probes **23/23**. Type-check passed and 88 existing lint warnings remained, with no lint errors.
- Standalone Chromium passed both revolution cases. Built Vite/FastAPI Chromium/WebGL exited 0 with **25/25** logged groups. Real editor/Math tools show π for both y-axis cylinders and the ordinary x-axis cylinder, and no number for each unresolved wave after actual profile edits. The top-view green framebuffer change after showing the symmetric solid covered 91,866 pixels with a 501-by-182-pixel footprint on the local Mac. The suite also rechecks earlier graph mark/restart, cached pages/CSP, double integrations, Board menu, and two-tab Clear.
- No push or hosted CI on this revision. Actual Safari and owner acceptance were not in this focused repair; overall S9 is still **NO-GO**. Backdrop unchanged.
