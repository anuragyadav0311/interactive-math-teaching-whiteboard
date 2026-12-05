/**
 * Runner for the M8.C1 audit diagnostics.
 *
 * These files are **not** part of the product test suite. They are reproducible
 * probes that import the real `frontend/src` modules and print measured numbers,
 * so a reviewer can re-run any claim in `docs/audits/m8-closure-audit.md` rather
 * than trusting a table in prose.
 *
 *   cd frontend && npx vitest run --config ../docs/audits/diagnostics/vitest.audit.config.ts
 *
 * They are deliberately excluded from `frontend/src/**` so `npm test` never
 * collects them: a probe that *demonstrates* a defect would otherwise turn CI
 * red, and an audit batch must not change product behaviour.
 *
 * A plain object is exported rather than `defineConfig(...)` because this file
 * lives outside `frontend/`, where `vitest/config` is not resolvable. Vitest
 * accepts a default-exported config object directly.
 */

import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const frontend = resolve(here, '../../../frontend')

export default {
  root: frontend,
  test: {
    include: [resolve(here, '*.diag.ts')],
    environment: 'node',
    reporters: ['verbose'],
    // Probes measure real work; a few deliberately build large scenes.
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
}
