import re

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.auth.dependencies import get_current_user
from app.database.models import User

router = APIRouter(prefix="/equations", tags=["equations"])

_FORBIDDEN_COMMANDS = re.compile(
    r"\\(?:write|input|include|openout|openin|read|catcode|loop|def|edef|gdef|xdef|"
    r"href|url|htmlData|htmlClass|htmlId|htmlStyle|class|style)\b|<script",
    re.IGNORECASE,
)


class EquationValidateRequest(BaseModel):
    latex: str = Field(max_length=1000)


class EquationValidateResponse(BaseModel):
    valid: bool
    normalized_latex: str
    error: str | None = None


def validate_latex_expression(raw_latex: str) -> tuple[bool, str, str | None]:
    normalized = " ".join(raw_latex.strip().split())
    if not normalized:
        return False, "", "Please enter a mathematical equation."
    if len(normalized) > 500:
        return False, normalized, "Equation is too long (maximum 500 characters)."
    if _FORBIDDEN_COMMANDS.search(normalized):
        return False, normalized, "Equation contains unsupported LaTeX commands."

    brace_depth = 0
    paren_depth = 0
    idx = 0
    length = len(normalized)
    while idx < length:
        ch = normalized[idx]
        if ch == "\\":
            idx += 2
            continue
        if ch == "{":
            brace_depth += 1
        elif ch == "}":
            brace_depth -= 1
            if brace_depth < 0:
                return False, normalized, "Unmatched closing brace '}' in equation."
        elif ch == "(":
            paren_depth += 1
        elif ch == ")":
            paren_depth -= 1
            if paren_depth < 0:
                return False, normalized, "Unmatched closing parenthesis ')' in equation."
        idx += 1

    if brace_depth != 0:
        return False, normalized, "Unclosed '{' brace in equation."
    if paren_depth != 0:
        return False, normalized, "Unclosed '(' parenthesis in equation."

    return True, normalized, None


@router.post("/validate", response_model=EquationValidateResponse)
def validate_equation(
    payload: EquationValidateRequest,
    _current_user: User = Depends(get_current_user),
) -> EquationValidateResponse:
    valid, normalized, error = validate_latex_expression(payload.latex)
    return EquationValidateResponse(
        valid=valid,
        normalized_latex=normalized,
        error=error,
    )
