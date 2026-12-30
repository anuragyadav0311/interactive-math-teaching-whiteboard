"""Graph expression validation endpoint.

Mirrors ``POST /equations/validate``: a query, not a mutation, so a rejected
expression answers 200 with ``valid: false`` and structured errors rather than a
4xx. That lets the editor underline the offending span while the teacher types.

The endpoint never evaluates anything. It parses, checks shape and size, and
returns a canonical S-expression for display and for the cross-language contract
tests.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.auth.dependencies import get_current_user
from app.core import limits
from app.database.models import User
from app.graphs.grammar import RESERVED_NAMES, GraphError, check_identifier_shape
from app.graphs.parser import ExpressionError, parse_expression

router = APIRouter(prefix="/graphs", tags=["graphs"])


class GraphExpressionValidateRequest(BaseModel):
    """One curve's expression plus the parameters the graph declares.

    ``expression`` is capped generously here so the parser's own, more precise
    limit produces the error the teacher sees.
    """

    expression: str = Field(default="", max_length=4096)
    independentVariable: Literal["x", "y"] = "x"
    parameters: list[str] = Field(default_factory=list, max_length=64)


class GraphExpressionValidateResponse(BaseModel):
    valid: bool
    # Canonical S-expression, for display and contract tests. Never persisted.
    normalized: str | None = None
    # The lookalike-folded source text, which is what error offsets refer to.
    expression: str = ""
    node_count: int | None = None
    depth: int | None = None
    errors: list[dict] = Field(default_factory=list)


@router.post("/validate", response_model=GraphExpressionValidateResponse)
def validate_graph_expression(
    payload: GraphExpressionValidateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
) -> GraphExpressionValidateResponse:
    """Parse one expression under the restricted grammar.

    Authenticated and rate-limited: parsing is cheap, but it is still CPU an
    unauthenticated caller must not be able to hammer.
    """
    limits.enforce_http_limit(
        f"graph_validate:{current_user.id}",
        capacity=limits.GRAPH_VALIDATE_ATTEMPTS,
        window_seconds=limits.GRAPH_VALIDATE_WINDOW_SECONDS,
        detail="Too many validation requests. Please wait and try again.",
    )

    errors: list[GraphError] = []
    declared: list[str] = []
    for index, name in enumerate(payload.parameters):
        if not check_identifier_shape(name):
            errors.append(
                GraphError(
                    code="INVALID_PARAMETER_NAME",
                    message=(
                        f"{name!r} is not a valid parameter name "
                        "(lowercase letter, then letters, digits or underscore)."
                    ),
                    path=f"parameters.{index}",
                )
            )
            continue
        if name in RESERVED_NAMES or name == payload.independentVariable:
            errors.append(
                GraphError(
                    code="RESERVED_IDENTIFIER",
                    message=f"{name!r} is reserved and cannot be a parameter.",
                    path=f"parameters.{index}",
                )
            )
            continue
        declared.append(name)

    if errors:
        return GraphExpressionValidateResponse(
            valid=False, expression=payload.expression, errors=[e.as_dict() for e in errors]
        )

    try:
        from app.graphs.grammar import authoring_notation_error
        notation_error = authoring_notation_error(payload.expression)
        if notation_error:
            raise ExpressionError(notation_error)
        parsed = parse_expression(payload.expression, declared, variables=(payload.independentVariable,))
    except ExpressionError as error:
        return GraphExpressionValidateResponse(
            valid=False,
            expression=payload.expression,
            errors=[error.error.as_dict()],
        )

    return GraphExpressionValidateResponse(
        valid=True,
        normalized=parsed.sexpr,
        expression=parsed.normalised,
        node_count=parsed.node_count,
        depth=parsed.depth,
        errors=[],
    )
