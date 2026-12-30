/**
 * Structured graph validation errors — the same vocabulary as
 * `backend/app/graphs/grammar.py`, so a message from the server can be rendered
 * by the same component that renders a local one.
 */

export type GraphErrorCode =
  | 'EMPTY_EXPRESSION'
  | 'EXPRESSION_TOO_LONG'
  | 'UNEXPECTED_CHARACTER'
  | 'UNEXPECTED_TOKEN'
  | 'UNBALANCED_PARENTHESIS'
  | 'UNKNOWN_IDENTIFIER'
  | 'UNKNOWN_FUNCTION'
  | 'WRONG_ARITY'
  | 'AMBIGUOUS_IMPLICIT_MULTIPLICATION'
  | 'AMBIGUOUS_NOTATION'
  | 'AST_TOO_LARGE'
  | 'AST_TOO_DEEP'
  | 'NUMBER_OUT_OF_RANGE'
  | 'UNDECLARED_PARAMETER'
  | 'RESERVED_IDENTIFIER'
  | 'DUPLICATE_PARAMETER'
  | 'TOO_MANY_PARAMETERS'
  | 'TOO_MANY_CURVES'
  | 'DUPLICATE_CURVE_ID'
  | 'DUPLICATE_GRAPH_ID'
  | 'DUPLICATE_CONSTRUCTION_ID'
  | 'TOO_MANY_CONSTRUCTIONS'
  | 'UNKNOWN_CURVE_REFERENCE'
  | 'INVALID_CONSTRUCTION'
  | 'INVALID_DOMAIN'
  | 'INVALID_COLOR'
  | 'INVALID_GRAPH_ID'
  | 'INVALID_PARAMETER_NAME'
  | 'INVALID_TYPE'
  | 'INVALID_VALUE'
  | 'NOT_FINITE'
  | 'OUT_OF_RANGE'
  | 'MISSING_FIELD'
  | 'UNEXPECTED_FIELD'
  | 'UNSUPPORTED_GRAPH_KIND'
  | 'UNSUPPORTED_SCHEMA_VERSION'
  | 'GRAPH_LIMIT_EXCEEDED'
  | 'GRAPH_NOT_FOUND'
  | 'STALE_GRAPH'
  | 'INVALID_GRAPH'

export interface GraphError {
  code: GraphErrorCode
  message: string
  /** 0-based offset into the normalised expression, for underlining. */
  position?: number
  length?: number
  /** Which field the error belongs to, e.g. `definition.curves.0.expression`. */
  path?: string
}

export class ExpressionError extends Error {
  readonly detail: GraphError

  constructor(detail: GraphError) {
    super(detail.message)
    this.name = 'ExpressionError'
    this.detail = detail
  }
}

/** Server error payloads carry the same shape; accept both spellings. */
export function isGraphErrorList(value: unknown): value is GraphError[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as GraphError).code === 'string' &&
        typeof (item as GraphError).message === 'string',
    )
  )
}

/** The first error for a given path prefix, for inline field messages. */
export function firstErrorFor(errors: readonly GraphError[], path: string): GraphError | null {
  return errors.find((error) => error.path === path) ?? null
}
