# M8.C1 audit diagnostics

Reproducible probes behind every number in `../m8-closure-audit.md`. They import the
**real** `frontend/src` and `backend/app` modules — no reimplementation, no fixtures
invented to make a point.

## Run them

```bash
# frontend geometry and sampling
cd frontend
npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts

# backend validation and probes
cd backend
.venv/bin/python ../docs/audits/diagnostics/graph3d_backend.py
```

## These are not part of the product suite, on purpose

Several probes **asserted the correct behaviour and therefore failed** at audit time.
That was the finding, not a broken probe: each failure was a confirmed defect in the
renderer, fixed by the M8.C3.x/M8.U batches. Every assertion is now a regression guard.

**They are mandatory CI gates** (M8.U6): the frontend job runs
`npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts` and
`node docs/audits/m8-math-regressions.mjs`; the backend job runs
`python docs/audits/m8-backend-regressions.py`. They must stay green, and an assertion
must never be weakened to get green — it must be derived from the mathematics, as with
the `tan(x)` pole count (`21` runs over `[-30, 30]`, `π/2 + kπ` for k = −10…9).

Current status — **all 55 vitest probes pass**:

| File | Failing assertions at audit time | Finding |
| --- | --- | --- |
| `sampler.diag.ts` | 5 (0 now) | P1-01, P1-02, P1-03, P2-01 |
| `graph3d.diag.ts` | 4 (0 now) | P1-04, P1-05 |
| `edgeCases.diag.ts` | 8 (0 now) | P1-01, P1-02, P1-06, P2-01, P2-02, P2-03 |
| `picking.diag.ts` | 0 | confirms picking is accurate |
| `crossSection.diag.ts` | 0 | confirms exact slices and level sets are numerically correct |
| `meshPicking.diag.ts` | 0 | measures the mesh-vs-surface gap (P2-05) |
| `graph3d_backend.py` | — | P1-07, P1-08, and the probe coverage table |

The two zero-failure files matter as much as the rest: they are how this audit
distinguishes "the renderer is wrong" from "the renderer is wrong everywhere". Coordinate
picking and cross-section arithmetic are genuinely correct, and the report says so.

## Notes

- `vitest.audit.config.ts` exports a plain object rather than `defineConfig(...)` because it
  sits outside `frontend/`, where `vitest/config` does not resolve.
- `graph3d_backend.py` opens no database and starts no server. It calls the validator's
  pure functions directly.
