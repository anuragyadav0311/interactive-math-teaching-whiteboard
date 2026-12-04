/**
 * Limits — the mirror of `backend/app/core/limits.py` graph section.
 *
 * The server is authoritative; these copies exist so the editor fails fast and
 * shows the same message without a round trip. If the deployment lowers a limit,
 * the client's value is advisory and the server's rejection wins.
 */

export const GRAPH_LIMITS = {
  maxGraphsPerLesson: 20,
  maxCurves: 6,
  maxExpressionChars: 512,
  maxAstNodes: 256,
  maxAstDepth: 32,
  maxParameters: 8,
  maxParameterMagnitude: 1_000_000,
  maxAbsDomain: 1_000_000,
  minDomainWidth: 0.000001,
  maxDomainWidth: 2_000_000,
  maxNumericLiteral: 1e12,
  maxLabelChars: 80,
} as const

/** Sampling budget. Client-side only: the server never samples. */
export const SAMPLING = {
  /** ~2 samples per scene unit, floored so a small card still shows shape. */
  samplesPerUnit: 2,
  minSamples: 256,
  maxSamples: 2000,
  maxTotalSamples: 8000,
  /** Soft budget: past this a re-render drops to a coarser grid once. */
  softBudgetMs: 50,
  hardBudgetMs: 250,
} as const
