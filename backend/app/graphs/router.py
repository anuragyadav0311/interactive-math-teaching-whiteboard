from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
import sympy as sp

from app.auth.dependencies import get_current_user
from app.database.models import User
from app.graphs.parser import compile_safe_evaluator, parse_safe_bivariate_expr

router = APIRouter(prefix="/graphs", tags=["graphs"])


class GraphGenerateRequest(BaseModel):
    equation: str = Field(min_length=1, max_length=200)
    xMin: float = Field(default=-5.0, ge=-100.0, le=100.0)
    xMax: float = Field(default=5.0, ge=-100.0, le=100.0)
    yMin: float = Field(default=-5.0, ge=-100.0, le=100.0)
    yMax: float = Field(default=5.0, ge=-100.0, le=100.0)
    steps: int = Field(default=40, ge=8, le=80)
    zClip: float = Field(default=20.0, ge=1.0, le=100.0)

    @model_validator(mode="after")
    def validate_bounds(self) -> GraphGenerateRequest:
        if self.xMin >= self.xMax:
            raise ValueError("xMin must be strictly less than xMax.")
        if self.yMin >= self.yMax:
            raise ValueError("yMin must be strictly less than yMax.")
        return self


class GraphGenerateResponse(BaseModel):
    equation: str
    latex: str
    xs: list[float]
    ys: list[float]
    zs: list[list[float | None]]
    zMin: float
    zMax: float
    validPoints: int


def sample_surface(payload: GraphGenerateRequest) -> GraphGenerateResponse:
    normalized, expr = parse_safe_bivariate_expr(payload.equation)
    evaluator = compile_safe_evaluator(expr)

    steps = payload.steps
    xs = [
        round(payload.xMin + (payload.xMax - payload.xMin) * (i / steps), 6)
        for i in range(steps + 1)
    ]
    ys = [
        round(payload.yMin + (payload.yMax - payload.yMin) * (i / steps), 6)
        for i in range(steps + 1)
    ]

    zs: list[list[float | None]] = []
    z_min = float("inf")
    z_max = float("-inf")
    valid_points = 0

    for y_val in ys:
        row: list[float | None] = []
        for x_val in xs:
            val = evaluator(x_val, y_val)
            if val is None or abs(val) > payload.zClip:
                row.append(None)
            else:
                rounded = round(val, 6)
                row.append(rounded)
                valid_points += 1
                if rounded < z_min:
                    z_min = rounded
                if rounded > z_max:
                    z_max = rounded
        zs.append(row)

    if valid_points == 0:
        raise HTTPException(
            status_code=422,
            detail="No finite real-valued points exist in the selected domain.",
        )

    return GraphGenerateResponse(
        equation=normalized,
        latex=sp.latex(expr),
        xs=xs,
        ys=ys,
        zs=zs,
        zMin=z_min,
        zMax=z_max,
        validPoints=valid_points,
    )


@router.post("/generate", response_model=GraphGenerateResponse)
def generate_graph(
    payload: GraphGenerateRequest,
    _current_user: User = Depends(get_current_user),
) -> GraphGenerateResponse:
    return sample_surface(payload)
