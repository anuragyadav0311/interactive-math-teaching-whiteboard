"""Bounded exact real polynomial integration; structured coefficients only.

Construction, independent derivative/endpoint verification and a structured
SymPy cross-check are separate. No strings are evaluated as mathematical code.
"""
from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction as F
import json

from app.assistance.linear_systems import rational, SystemError

MAX_DEGREE=6
MAX_BOUND=16
MAX_PROOF_BITS=256
MAX_PROOF_BYTES=8*1024
VERSION='inkplot-rational-polynomial-integral-v1'
_ZERO=F(0)


class IntegralError(ValueError):
    """Constant private error; never echo teacher input into logs."""
    def __init__(self):super().__init__('Invalid or unsupported bounded polynomial integral.')


def _assert(condition):
    if not condition:raise IntegralError()


def _q(value,*,proof=False):
    try:return rational(value,proof=proof)
    except SystemError:raise IntegralError() from None


def _bounded(value):
    _assert(value.numerator.bit_length()<=MAX_PROOF_BITS and value.denominator.bit_length()<=MAX_PROOF_BITS)
    return value


def _trim(coefficients):
    coefficients=tuple(coefficients)
    while len(coefficients)>1 and coefficients[-1]==0:coefficients=coefficients[:-1]
    return coefficients


@dataclass(frozen=True)
class Integral:
    coefficients:tuple[F,...] # ascending powers, no trailing zeros except the zero polynomial
    bounds:tuple[F,F]|None  # ordered endpoints; reversed and equal are meaningful

    def wire(self):
        return {'coefficients':[str(c) for c in self.coefficients],
                'bounds':None if self.bounds is None else [str(b) for b in self.bounds]}


def parse_integral(raw):
    _assert(type(raw) is dict and set(raw)=={'coefficients','bounds'})
    coefficients=raw['coefficients'];bounds=raw['bounds']
    _assert(type(coefficients) is list and 1<=len(coefficients)<=MAX_DEGREE+1)
    coefficients=_trim(_q(c) for c in coefficients)
    if bounds is not None:
        _assert(type(bounds) is list and len(bounds)==2)
        bounds=tuple(_q(x) for x in bounds)
        _assert(all(abs(x)<=MAX_BOUND for x in bounds))
    return Integral(coefficients,bounds)


def _horner(coefficients,x):
    value=_ZERO
    for c in reversed(coefficients):value=_bounded(_bounded(value*x)+c)
    return value


def _sum_powers(coefficients,x):
    # Separate evaluation formula, not Horner or the constructor.
    total=_ZERO
    for i,c in enumerate(coefficients):total=_bounded(total+_bounded(c*_bounded(x**i)))
    return total


def _wire(v):return [str(i) for i in v]


def solve_integral(integral):
    """Produce a candidate exact proof and check it before returning."""
    _assert(isinstance(integral,Integral) and parse_integral(integral.wire())==integral)
    primitive=_trim([_ZERO,*(_bounded(c/F(i+1)) for i,c in enumerate(integral.coefficients))])
    bounds=integral.bounds
    endpoints=None if bounds is None else tuple(_horner(primitive,x) for x in bounds)
    value=None if endpoints is None else str(_bounded(endpoints[1]-endpoints[0]))
    raw={'schema_version':1,'kind':'polynomial_integral_checked','engine_version':VERSION,
         'integral':integral.wire(),'primitive':_wire(primitive),'constant':'arbitrary_real' if bounds is None else None,
         'endpoints':None if endpoints is None else _wire(endpoints),'value':value}
    return verify_integral_result(integral,raw)


def verify_integral_result(integral,raw):
    """Independent bounded coefficient-derivative identity and endpoint proof.

    Canonical zero-constant primitive is required. Its derivative matches the
    whole input polynomial identically. With finite real endpoints, polynomial
    continuity establishes the domain of the fundamental theorem. The endpoint
    check uses explicit powers and a second direct integral sum from the
    original integrand. The arbitrary real constant is present only for the
    indefinite result. Negative orientation is never discarded.
    """
    try:
        _assert(isinstance(integral,Integral) and parse_integral(integral.wire())==integral)
        _assert(type(raw) is dict and set(raw)=={'schema_version','kind','engine_version','integral','primitive','constant','endpoints','value'})
        _assert(type(raw['schema_version']) is int and raw['schema_version']==1 and raw['kind']=='polynomial_integral_checked' and raw['engine_version']==VERSION)
        _assert(raw['integral']==integral.wire() and parse_integral(raw['integral'])==integral)
        _assert(len(json.dumps(raw,ensure_ascii=True,allow_nan=False).encode())<=MAX_PROOF_BYTES)
        values=raw['primitive']
        _assert(type(values) is list and 1<=len(values)<=MAX_DEGREE+2)
        primitive=tuple(_q(x,proof=True) for x in values)
        _assert(primitive==_trim(primitive) and primitive[0]==0)
        derivative=_trim(tuple(_bounded(primitive[i]*i) for i in range(1,len(primitive))) or (_ZERO,))
        _assert(derivative==integral.coefficients)
        if integral.bounds is None:
            _assert(raw['constant']=='arbitrary_real' and raw['value'] is None and raw['endpoints'] is None)
        else:
            _assert(raw['constant'] is None and type(raw['endpoints']) is list and len(raw['endpoints'])==2)
            a,b=integral.bounds
            endpoints=tuple(_q(v,proof=True) for v in raw['endpoints'])
            _assert(endpoints==(_sum_powers(primitive,a),_sum_powers(primitive,b)))
            value=_q(raw['value'],proof=True)
            direct=_ZERO
            for i,c in enumerate(integral.coefficients):
                term=_bounded(_bounded(c*_bounded(b**(i+1)-a**(i+1)))/F(i+1))
                direct=_bounded(direct+term)
            _assert(value==_bounded(endpoints[1]-endpoints[0])==direct)
            if a==b:_assert(value==0)
        return raw
    except (IntegralError,ValueError,TypeError,KeyError,ZeroDivisionError,OverflowError,RecursionError):
        raise IntegralError() from None


def verify_symbolic_identity(integral,proof):
    """Second, isolated symbolic check using only structured rational objects.

    No parse_expr, sympify on user text, eval or general integration. Build
    QQ polynomials directly and require exact derivative and endpoint identity.
    This is called only inside the existing resource-bounded worker.
    """
    import sympy as sp
    checked=verify_integral_result(integral,proof)
    x=sp.Symbol('x',real=True)
    as_rational=lambda value:sp.Rational(value.numerator,value.denominator)
    def poly(coefficients):return sp.Poly.from_list([as_rational(c) for c in reversed(coefficients)],gens=x,domain=sp.QQ)
    p=poly(integral.coefficients)
    primitive=poly(tuple(_q(c,proof=True) for c in checked['primitive']))
    _assert(primitive.diff()==p)
    if integral.bounds is not None:
        a,b=map(as_rational,integral.bounds)
        _assert(primitive.eval(a)==as_rational(_q(checked['endpoints'][0],proof=True)))
        _assert(primitive.eval(b)==as_rational(_q(checked['endpoints'][1],proof=True)))
        _assert(primitive.eval(b)-primitive.eval(a)==as_rational(_q(checked['value'],proof=True)))
    return checked
