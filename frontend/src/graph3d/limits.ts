/**
 * 3D limits — the mirror of the `3D scenes` section of
 * `backend/app/core/limits.py`.
 *
 * Same rule as the 2D file: the server is authoritative and these copies exist so
 * the editor fails fast with the same message instead of a round trip. If the
 * deployment lowers a limit, the client's value is advisory and the server's
 * rejection wins.
 *
 * The expression-shape limits are **imported from the 2D section rather than
 * restated**, because it is one grammar. A separate `maxAstNodes` for 3D would be
 * the first step to two grammars.
 */

import { GRAPH_LIMITS } from '../graph/limits.ts'

export const GRAPH3D_LIMITS = {
  // --- expression shape: shared with 2D, quoted here so callers need one import
  maxExpressionChars: GRAPH_LIMITS.maxExpressionChars,
  maxAstNodes: GRAPH_LIMITS.maxAstNodes,
  maxAstDepth: GRAPH_LIMITS.maxAstDepth,
  maxParameters: GRAPH_LIMITS.maxParameters,
  maxParameterMagnitude: GRAPH_LIMITS.maxParameterMagnitude,
  maxNumericLiteral: GRAPH_LIMITS.maxNumericLiteral,
  maxLabelChars: GRAPH_LIMITS.maxLabelChars,

  // --- scene composition
  maxObjectsPerScene: 8,
  maxSurfacesPerScene: 3,

  // --- sampling
  minResolution: 8,
  maxResolution: 192,
  defaultResolution: 64,
  minImplicitResolution: 8,
  maxImplicitResolution: 40,
  defaultImplicitResolution: 24,
  minCurveSamples: 8,
  maxCurveSamples: 2000,

  // --- aggregate geometry
  //
  // The vertex ceiling is the one that binds: three surfaces at the maximum
  // resolution of 192 is 110 592 vertices and is refused, while three at 128 is
  // 49 152 and passes. The triangle ceiling matches the M8.1 architecture document
  // and is not reachable through grids alone — it is defence in depth for a future
  // object kind, not a number that fires today.
  maxTotalVertices: 100_000,
  maxTotalTriangles: 200_000,

  // --- coordinates
  maxAbsCoordinate: 1_000_000,
  minRangeWidth: 0.000001,
  maxRangeWidth: 2_000_000,

  // --- evaluation budget (client: the render budget; server: the probe)
  probeGrid: 9,
  probeMaxEvaluations: 2000,

  // --- constructions (M8.U5.2)
  //
  // Every construction is a small numerical claim (a double integral, a solid of
  // revolution, a plane fit), so the caps are on the *work* as well as the count:
  // the integration grids and the refinement pass count bound the evaluations one
  // construction may spend, and the revolution sample count bounds the mesh.
  maxConstructionsPerScene: 6,
  constructionGrid: 36,
  constructionIntegralStart: 12,
  constructionIntegralPasses: 4,
  constructionTolerance: 1e-6,
  constructionRevolutionSamples: 96,
  constructionRevolutionTheta: 48,
  constructionTangentHalfWidth: 0.15,
} as const

/**
 * The variable set each 3D object kind is parsed against.
 *
 * A surface is `z = f(x, y)`, a parametric curve is `(x(t), y(t), z(t))`, a point
 * is a fixed coordinate with no variable, and a plane is `z = f(x, y)` too — a
 * plane that could depend on `t` would be a parametric surface, which is deferred.
 */
export const OBJECT_VARIABLES = {
  surface: ['x', 'y'],
  'implicit-surface': ['x', 'y', 'z'],
  curve: ['t'],
  point: [],
  plane: ['x', 'y'],
} as const

export type Object3DKind = keyof typeof OBJECT_VARIABLES
