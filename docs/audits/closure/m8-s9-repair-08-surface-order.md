# M8.S9 repair 08 — interpreting volume between surfaces

Scope: S9-U-04 from the [Ultra audit](m8-s9-ultra-audit.md), applied on `62983094a185e0774e92334eeae209f01f4db5fb`. Volume computation, solver/account logic, mesh construction, styling and other mathematical tools are unchanged.

## Requirement to evidence

| Comparison on the unit square | Verified readout |
| --- | --- |
| First surface 1, second 3 (red on baseline) | **2 geometric / −2 signed**, and “The second surface is higher on average in the samples.” The previous claim that the surfaces exchange order is gone. Reversed height order produces **2 / +2** and names the first surface. |
| `2x` versus 1 (true order change) | **0.5 geometric / 0 signed**, with a note that sampled height differences have both signs and the signed contributions cancel. A discontinuous step versus zero gives **1 / 0** and the same qualified wording: reversal in samples alone does not establish an intersection of the two surfaces. An equivalent small-magnitude case gives **5e−7 / 0**. |
| Tangential `(2x−1)²` versus 0; coincident constants 1 versus 1 | Approximate net **1/3** without claiming disjointness or tangency in the first case; **0 / 0** with no assertion of exact coincidence in the second. Comparing identical nonconstant `x+y` expressions can still be unresolved because the existing bounds do not eliminate interval dependence. No symbolic-cancellation capability is added here. |
| Partial, undefined, and unresolved domains | For partial coverage both estimates describe defined samples only, without ordering/crossing commentary. Undefined height differences or unresolved estimates display no volume number or geometric claim. A large finite pair beyond the drawing limit still reports the computed values and separate drawing-range warning. |

Both numeric estimates now appear whenever meaningful. With positive quadrature weights, the difference between the geometric estimate and **absolute** signed estimate represents cancellation, not the sign of the net value. The caption uses the existing relative tolerance to avoid treating floating-point noise as mixed-sign evidence. The change adds no evaluations, interval inspections, or geometry work.

## Verification

- Baseline: 7 new scene assertions failed red and, independently, a real InkPlot browser readout for parallel planes showed the false order-change claim. The green focused math and scene suite passed **114/114**.
- Full frontend **1,884/1,884**; independent numerical diagnostics **55/55**; existing real-module regression probes **23/23**. Type-check passed; lint has the same 88 warnings and no errors.
- Standalone Chromium passed **2/2** comparison groups using real editor and Math tools controls in a disposable classroom, including partial, undefined and unresolved inputs.
- Built Vite bundle on production-mode FastAPI/Chromium WebGL: **28/28** logged groups, exit 0. Included both comparison groups, both earlier revolutions, revision-safe 3D edits, double integrals, confirmed mark Undo/Redo and restart, warm document CSP and two-tab Clear.
- No push or hosted CI on this revision. Actual Safari and owner sign-off remain separate. No M9 or unrelated repair was started.
