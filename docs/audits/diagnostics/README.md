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

Several probes **assert the correct behaviour and therefore fail**. That is the finding,
not a broken probe: each failure is a confirmed defect in the renderer.

They live outside `frontend/src/**` so `npm test` and CI never collect them. An audit
batch must not turn the build red, and it must not weaken an assertion to get green — so
the probes stay here, excluded, and become the acceptance tests for the fix batches.

| File | Failing assertions | Finding |
| --- | --- | --- |
| `sampler.diag.ts` | 5 | P1-01, P1-02, P1-03, P2-01 |
| `graph3d.diag.ts` | 4 | P1-04, P1-05 |
| `edgeCases.diag.ts` | 8 | P1-01, P1-02, P1-06, P2-01, P2-02, P2-03 |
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
