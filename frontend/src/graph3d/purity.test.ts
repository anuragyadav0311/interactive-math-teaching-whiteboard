import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The math path contains no executable code generation, and no renderer.
 *
 * Two claims that are easy to state and easy to lose, so both are asserted against
 * the *source* rather than trusted:
 *
 * 1. **No `eval`, no `new Function`, no `Function(...)`, no dynamic import** in the
 *    parser, the evaluator or the geometry. The CSP would refuse `eval` at runtime
 *    anyway; this test is about the code not depending on that.
 * 2. **`graph3d/` does not import Three.js or MathBox.** That is the M8.1 boundary:
 *    geometry is ours and renderer-free, so the renderer receives triangles and can
 *    be swapped. A stray `import * as THREE` in the evaluator would quietly move the
 *    mathematics into a drawing dependency.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const GRAPH_DIR = resolve(HERE, '../graph')
const GRAPH3D_DIR = resolve(HERE)

function sources(directory: string): Array<{ file: string; text: string }> {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => ({ file: name, text: readFileSync(join(directory, name), 'utf8') }))
}

const MATH_FILES = [
  ...sources(GRAPH_DIR).filter((entry) =>
    ['expr.ts', 'errors.ts', 'limits.ts', 'sampler.ts'].includes(entry.file),
  ),
  ...sources(GRAPH3D_DIR),
]

const FORBIDDEN = [
  { pattern: /\beval\s*\(/, label: 'eval(' },
  { pattern: /new\s+Function\s*\(/, label: 'new Function(' },
  { pattern: /\bFunction\s*\(\s*['"`]/, label: 'Function("...")' },
  { pattern: /\bimport\s*\(/, label: 'dynamic import(' },
  { pattern: /setTimeout\s*\(\s*['"`]/, label: 'setTimeout("...")' },
  { pattern: /setInterval\s*\(\s*['"`]/, label: 'setInterval("...")' },
]

describe('the math path is not code generation', () => {
  it('has files to check', () => {
    expect(MATH_FILES.length).toBeGreaterThanOrEqual(6)
  })

  for (const entry of MATH_FILES) {
    it(`${entry.file} contains no executable-code construct`, () => {
      for (const rule of FORBIDDEN) {
        // Strip line comments so an explanatory comment about `eval` does not fail
        // the test; the rule is about code.
        const code = entry.text
          .split('\n')
          .filter((line) => !line.trimStart().startsWith('*') && !line.trimStart().startsWith('//'))
          .join('\n')
        expect(rule.pattern.test(code), `${entry.file} contains ${rule.label}`).toBe(false)
      }
    })
  }
})

describe('geometry does not depend on a renderer', () => {
  for (const entry of sources(GRAPH3D_DIR)) {
    it(`${entry.file} imports no renderer`, () => {
      expect(entry.text).not.toMatch(/from\s+['"]three['"]/)
      expect(entry.text).not.toMatch(/from\s+['"]mathbox['"]/)
      expect(entry.text).not.toMatch(/from\s+['"]three\//)
    })
  }
})
