// Run with Node 22.18+ from any directory. Failing cases exit nonzero.
import { evaluate, parseExpression } from '../../frontend/src/graph/expr.ts'
import { sampleGraph } from '../../frontend/src/graph/sampler.ts'
import { compileExpression, planeGeometry, sampleCurve, sampleSurface } from '../../frontend/src/graph3d/evaluate.ts'
import { sliceAtY, sliceAtZ } from '../../frontend/src/graph3d/crossSection.ts'

let failures = 0
function check(label, condition, observed) {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${label} — ${JSON.stringify(observed)}`)
  if (!condition) failures += 1
}

function plot(expression, xMin, xMax, yMin = -1, yMax = 1) {
  const definition = {
    domain: { min: -10, max: 10 },
    parameters: [],
    curves: [{ id: 'audit', expression, visible: true }],
  }
  return sampleGraph({ definition, view: { xMin, xMax, yMin, yMax } }, 440).curves[0]
}

// Whether any sampled run reaches from one side of `coordinate` to the other.
//
// A sample that lands exactly on the coordinate is not a gap: a line through
// the origin that happens to be sampled at x = 0 is still one continuous run,
// and asking for a strictly-below sample *immediately* followed by a
// strictly-above one failed it (an odd sample count puts a point on zero).
// Such a sample neither proves nor forbids a crossing, so it is skipped; a run
// that reaches both sides through it still counts, which is what keeps a
// bridged singularity detected rather than excused.
function crosses(runs, coordinate) {
  return runs.some(({ points }) => {
    let below = false
    for (const { x } of points) {
      if (x < coordinate) below = true
      else if (x > coordinate && below) return true
    }
    return false
  })
}

const near = plot('sin(x)', 0, 1)
const far = plot('sin(x)', 1000, 1001)
check('2D sampling follows both visible windows',
  near.samples === far.samples && near.runs[0].points[0].x === 0 &&
  far.runs[0].points[0].x === 1000 && far.runs[0].points.at(-1).x === 1001,
  { near: near.samples, far: far.samples, range: [far.runs[0].points[0].x, far.runs[0].points.at(-1).x] })

const steep = plot('10000*x', -1, 1)
check('2D steep line is continuous through zero', crosses(steep.runs, 0), { runs: steep.runs.length })
const high = plot('2000', -1, 1, 1999, 2000)
check('2D finite in-view line is retained', high.runs.length === 1, { dropped: high.dropped })

for (const [expression, pole, left, right] of [
  ['1/x', 0, -1, 1],
  ['tan(x)', Math.PI / 2, 1, 2],
  ['0.000001/(x-0.12345)', 0.12345, -1, 1],
  ['(x-0.12345)/(x-0.12345)', 0.12345, -1, 1],
]) {
  const sampled = plot(expression, left, right)
  check(`2D ${expression} has a break at ${pole}`, !crosses(sampled.runs, pole), { runs: sampled.runs.length })
}

const island = plot('sqrt(0.00000001-(x-0.12345)^2)', -1, 1)
check('2D narrow valid interval is detected', island.runs.length > 0, { runs: island.runs.length })

// Each expression's own intrinsic domain. sqrt(0) is zero, so x = 0 is in
// domain; ln(0) is not, so x = 0 is out. Requiring x > 0 for both rejected a
// correct sqrt sample sitting on its endpoint.
const intrinsicDomain = {
  'sqrt(x)': (x) => x >= 0,
  'ln(x)': (x) => x > 0,
}
for (const expression of ['sqrt(x)', 'ln(x)']) {
  const sampled = plot(expression, -1, 1)
  const points = sampled.runs.flatMap((run) => run.points)
  check(`2D ${expression} stays in its intrinsic domain`,
    points.length > 0 && points.every((point) => intrinsicDomain[expression](point.x)), { first: points[0] })
}

// The two predicates above must reject what they exist to reject: a run that
// bridges a singularity, and a sample outside each expression's domain. Without
// these, a later edit could leave them always true and every check above would
// still pass.
const bridged = [{ points: [-1, -0.5, 0, 0.5, 1].map((x) => ({ x, y: 1 / x })) }]
check('the continuity check rejects a run that bridges a singularity', crosses(bridged, 0), { points: 5 })
const touching = [{ points: [0, 0.5, 1].map((x) => ({ x, y: x })) }]
check('the continuity check does not read a run that only leaves the line as a crossing',
  !crosses(touching, 0), { points: 3 })
check('the sqrt domain rejects a sample left of zero', !intrinsicDomain['sqrt(x)'](-0.25), { x: -0.25 })
check('the ln domain rejects a sample at zero', !intrinsicDomain['ln(x)'](0), { x: 0 })

const frequency = (near.samples - 1) * 2
const oscillation = plot(`sin(${frequency}*pi*x)`, 0, 1)
const peak = evaluate(parseExpression(`sin(${frequency}*pi*x)`, []).ast, 1 / (2 * frequency), {})
const sampledPeak = Math.max(...oscillation.runs.flatMap(({ points }) => points.map(({ y }) => Math.abs(y))))
check('2D unresolved oscillation must not appear as a flat line', sampledPeak >= 0.5,
  { expressionPeak: peak, sampledPeak, samples: near.samples })

const interval = { min: -1, max: 1 }
const curve = sampleCurve(['t', '1/t', 't'].map((expression) => compileExpression(expression, 'curve').ast),
  { t: interval, samples: 64 })
check('3D reciprocal parametric curve splits between samples', curve.runs.length === 2,
  { runs: curve.runs.length, undefinedSamples: curve.undefinedSamples })
const largeCurve = sampleCurve(['t', '10^40', 't'].map((expression) => compileExpression(expression, 'curve').ast),
  { t: interval, samples: 64 })
check('3D Float32 geometry contains no Infinity',
  largeCurve.runs.every((run) => run.every(Number.isFinite)),
  { firstY: String(largeCurve.runs[0]?.[1]) })

function surface(expression, zSpan = 2) {
  return sampleSurface(compileExpression(expression, 'surface').ast,
    { x: interval, y: interval, resolution: 16, zSpan })
}
const poleSurface = surface('1/x')
let crossingTriangles = 0
for (let i = 0; i < poleSurface.indices.length; i += 3) {
  const x = Array.from(poleSurface.indices.subarray(i, i + 3), (index) => poleSurface.positions[3 * index])
  if (Math.min(...x) < 0 && Math.max(...x) > 0) crossingTriangles += 1
}
check('3D reciprocal surface has no triangles crossing x=0', crossingTriangles === 0, { crossingTriangles })
const continuous = surface('100000*x', 1)
check('3D steep continuous surface retains visible geometry', continuous.triangles > 0,
  { triangles: continuous.triangles, undefinedVertices: continuous.undefinedVertices })

const reciprocal = compileExpression('1/x', 'surface').ast
const sliceOptions = { domain: { x: interval, y: interval }, value: 0, resolution: 16 }
const slice = sliceAtY(reciprocal, 'audit', sliceOptions)
check('3D reciprocal y=0 section has a split', slice.runs.length === 2, { runs: slice.runs.length })
const phantomContour = sliceAtZ(reciprocal, 'audit', sliceOptions)
check('3D reciprocal has no z=0 level set', phantomContour.runs.length === 0,
  { runs: phantomContour.runs.length })
const parabola = sliceAtY(compileExpression('x^2+y^2', 'surface').ast, 'audit', { ...sliceOptions, value: 1 })
const parabolaError = Math.max(...parabola.runs.flatMap((run) =>
  Array.from({ length: run.length / 3 }, (_, i) => Math.abs(run[3 * i + 2] - (run[3 * i] ** 2 + 1))),
))
check('3D paraboloid section matches z=x²+1 at sampled points', parabolaError < 0.000001,
  { error: parabolaError })
const nonlinear = planeGeometry(compileExpression('x^2', 'plane').ast, { x: interval, y: interval })
check('3D plane rejects nonlinear x^2', nonlinear === null,
  { cornerHeights: nonlinear ? [2, 5, 8, 11].map((offset) => nonlinear.positions[offset]) : [] })

process.exitCode = failures ? 1 : 0
