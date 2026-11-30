from __future__ import annotations

import math

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
import sympy as sp

from app.auth.dependencies import get_current_user
from app.database.models import User
from app.graphs.parser import (
    X_SYMBOL,
    Y_SYMBOL,
    compile_safe_evaluator,
    parse_safe_bivariate_expr,
)

router = APIRouter(prefix="/calculus", tags=["calculus"])


class DifferentiateRequest(BaseModel):
    equation: str = Field(min_length=1, max_length=200)
    x0: float = Field(default=1.0, ge=-100.0, le=100.0)
    y0: float = Field(default=1.0, ge=-100.0, le=100.0)
    xMin: float = Field(default=-5.0, ge=-100.0, le=100.0)
    xMax: float = Field(default=5.0, ge=-100.0, le=100.0)
    yMin: float = Field(default=-5.0, ge=-100.0, le=100.0)
    yMax: float = Field(default=5.0, ge=-100.0, le=100.0)
    integralGridN: int = Field(default=8, ge=2, le=16)
    vectorGridN: int = Field(default=7, ge=3, le=12)
    vectorFieldP: str | None = Field(default=None, max_length=200)
    vectorFieldQ: str | None = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def validate_bounds(self) -> DifferentiateRequest:
        if self.xMin >= self.xMax:
            raise ValueError("xMin must be strictly less than xMax.")
        if self.yMin >= self.yMax:
            raise ValueError("yMin must be strictly less than yMax.")
        return self


class PointCalculusInfo(BaseModel):
    x0: float
    y0: float
    z0: float | None
    fxAtPoint: float | None
    fyAtPoint: float | None
    gradientMagnitude: float | None


class TangentPlaneInfo(BaseModel):
    equationText: str
    latex: str
    z0: float
    fx: float
    fy: float


class IntegralCell(BaseModel):
    x: float
    y: float
    width: float
    depth: float
    height: float


class DoubleIntegralInfo(BaseModel):
    approxValue: float
    gridN: int
    cellArea: float
    cells: list[IntegralCell]


class VectorSample(BaseModel):
    x: float
    y: float
    dx: float
    dy: float
    magnitude: float


class VectorFieldInfo(BaseModel):
    mode: str
    pExpr: str
    qExpr: str
    vectors: list[VectorSample]


class DifferentiateResponse(BaseModel):
    equation: str
    latex: str
    fxExpr: str
    fxLatex: str
    fyExpr: str
    fyLatex: str
    point: PointCalculusInfo
    tangentPlane: TangentPlaneInfo | None = None
    doubleIntegral: DoubleIntegralInfo
    vectorField: VectorFieldInfo


def _format_signed_term(coeff: float, var_name: str, val0: float) -> str:
    sign = "+" if coeff >= 0 else "-"
    shifted = f"({var_name} - {val0:g})" if val0 >= 0 else f"({var_name} + {abs(val0):g})"
    return f" {sign} {abs(coeff):g}{shifted}"


def compute_calculus(payload: DifferentiateRequest) -> DifferentiateResponse:
    normalized, expr = parse_safe_bivariate_expr(payload.equation)
    fx_expr = sp.diff(expr, X_SYMBOL)
    fy_expr = sp.diff(expr, Y_SYMBOL)

    eval_f = compile_safe_evaluator(expr)
    eval_fx = compile_safe_evaluator(fx_expr)
    eval_fy = compile_safe_evaluator(fy_expr)

    z0 = eval_f(payload.x0, payload.y0)
    fx0 = eval_fx(payload.x0, payload.y0)
    fy0 = eval_fy(payload.x0, payload.y0)

    grad_mag: float | None = None
    if fx0 is not None and fy0 is not None:
        grad_mag = round(math.hypot(fx0, fy0), 6)

    tangent_plane: TangentPlaneInfo | None = None
    if z0 is not None and fx0 is not None and fy0 is not None:
        z0_r = round(z0, 4)
        fx_r = round(fx0, 4)
        fy_r = round(fy0, 4)
        eq_text = (
            f"z = {z0_r:g}"
            f"{_format_signed_term(fx_r, 'x', round(payload.x0, 4))}"
            f"{_format_signed_term(fy_r, 'y', round(payload.y0, 4))}"
        )
        symbolic_plane = z0_r + fx_r * (X_SYMBOL - round(payload.x0, 4)) + fy_r * (
            Y_SYMBOL - round(payload.y0, 4)
        )
        tangent_plane = TangentPlaneInfo(
            equationText=eq_text,
            latex=f"z = {sp.latex(symbolic_plane)}",
            z0=z0_r,
            fx=fx_r,
            fy=fy_r,
        )

    # Level 7: Midpoint Riemann sum double integral approximation
    n_int = payload.integralGridN
    dx = (payload.xMax - payload.xMin) / n_int
    dy = (payload.yMax - payload.yMin) / n_int
    cell_area = dx * dy
    cells: list[IntegralCell] = []
    integral_sum = 0.0
    for iy in range(n_int):
        cy = payload.yMin + (iy + 0.5) * dy
        for ix in range(n_int):
            cx = payload.xMin + (ix + 0.5) * dx
            val = eval_f(cx, cy)
            if val is None or abs(val) > 25.0:
                continue
            h = round(val, 5)
            integral_sum += h * cell_area
            cells.append(
                IntegralCell(
                    x=round(cx, 5),
                    y=round(cy, 5),
                    width=round(dx, 5),
                    depth=round(dy, 5),
                    height=h,
                )
            )

    # Level 8: Vector field (custom P, Q if both supplied, otherwise gradient field)
    use_custom = bool(
        payload.vectorFieldP and payload.vectorFieldP.strip()
        and payload.vectorFieldQ and payload.vectorFieldQ.strip()
    )
    if use_custom:
        _, p_sym = parse_safe_bivariate_expr(payload.vectorFieldP or "")
        _, q_sym = parse_safe_bivariate_expr(payload.vectorFieldQ or "")
        eval_p = compile_safe_evaluator(p_sym)
        eval_q = compile_safe_evaluator(q_sym)
        vf_mode = "custom"
        p_str = str(p_sym)
        q_str = str(q_sym)
    else:
        eval_p = eval_fx
        eval_q = eval_fy
        vf_mode = "gradient"
        p_str = str(fx_expr)
        q_str = str(fy_expr)

    n_vec = payload.vectorGridN
    vectors: list[VectorSample] = []
    for iy in range(n_vec):
        vy = payload.yMin + (payload.yMax - payload.yMin) * (iy / max(1, n_vec - 1))
        for ix in range(n_vec):
            vx = payload.xMin + (payload.xMax - payload.xMin) * (ix / max(1, n_vec - 1))
            px = eval_p(vx, vy)
            qy = eval_q(vx, vy)
            if px is None or qy is None:
                continue
            mag = math.hypot(px, qy)
            if not math.isfinite(mag):
                continue
            vectors.append(
                VectorSample(
                    x=round(vx, 5),
                    y=round(vy, 5),
                    dx=round(px, 5),
                    dy=round(qy, 5),
                    magnitude=round(mag, 5),
                )
            )

    return DifferentiateResponse(
        equation=normalized,
        latex=sp.latex(expr),
        fxExpr=str(fx_expr),
        fxLatex=sp.latex(fx_expr),
        fyExpr=str(fy_expr),
        fyLatex=sp.latex(fy_expr),
        point=PointCalculusInfo(
            x0=round(payload.x0, 4),
            y0=round(payload.y0, 4),
            z0=round(z0, 6) if z0 is not None else None,
            fxAtPoint=round(fx0, 6) if fx0 is not None else None,
            fyAtPoint=round(fy0, 6) if fy0 is not None else None,
            gradientMagnitude=grad_mag,
        ),
        tangentPlane=tangent_plane,
        doubleIntegral=DoubleIntegralInfo(
            approxValue=round(integral_sum, 4),
            gridN=n_int,
            cellArea=round(cell_area, 5),
            cells=cells,
        ),
        vectorField=VectorFieldInfo(
            mode=vf_mode,
            pExpr=p_str,
            qExpr=q_str,
            vectors=vectors,
        ),
    )


@router.post("/differentiate", response_model=DifferentiateResponse)
def differentiate_equation(
    payload: DifferentiateRequest,
    _current_user: User = Depends(get_current_user),
) -> DifferentiateResponse:
    try:
        return compute_calculus(payload)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Could not compute calculus data: {exc}",
        ) from exc
