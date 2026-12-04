"""Versioned graph contracts, the restricted expression grammar, and validation.

The canonical graph is a :class:`~app.graphs.schemas.GraphSpec`: mathematical
definition, workspace placement, display view and server metadata. Rendered
pixels, sampled points and ASTs are derived data and are never stored.

See ``docs/graphs.md`` and ``docs/adr/007-graph-renderer.md``.
"""

from app.graphs.grammar import GraphError
from app.graphs.parser import ExpressionError, ParsedExpression, parse_expression, to_sexpr
from app.graphs.schemas import (
    CARTESIAN_2D_KIND,
    GRAPH_SCHEMA_VERSION,
    SUPPORTED_GRAPH_KINDS,
    GraphSpec,
)
from app.graphs.validate import (
    build_meta,
    canonical_json,
    canonical_spec,
    clamp_view,
    spec_matches,
    utc_now_iso,
    validate_graph_collection,
    validate_graph_spec,
)

__all__ = [
    "CARTESIAN_2D_KIND",
    "ExpressionError",
    "GRAPH_SCHEMA_VERSION",
    "GraphError",
    "GraphSpec",
    "ParsedExpression",
    "SUPPORTED_GRAPH_KINDS",
    "build_meta",
    "canonical_json",
    "canonical_spec",
    "clamp_view",
    "parse_expression",
    "spec_matches",
    "to_sexpr",
    "utc_now_iso",
    "validate_graph_collection",
    "validate_graph_spec",
]
