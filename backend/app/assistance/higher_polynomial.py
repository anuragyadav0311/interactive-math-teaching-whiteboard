"""Bounded exact roots of degree-three/four polynomials.

The Fraction Sturm oracle is independent of SymPy. Canonical irrational roots
are defined by a rational open isolation interval of the exact polynomial,
not a rounded zero. A separate sparse Descartes verifier is used by S7.
"""
from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction as F
import re

from app.assistance.rational import Oracle, FamilyError, ZERO, ONE, bounded
from app.assistance.exact import _parse_side

MAX_BOUND = 2**40
MAX_COEFFICIENT_BITS = 128
MAX_SPLITS = 512
TARGET_WIDTH = F(1, 10**18)
_ROOT = re.compile(r"RootOf\(([^;]+); (-?[0-9]+(?:\.[0-9]+)?) < ([A-Za-z][A-Za-z0-9_]{0,15}) < (-?[0-9]+(?:\.[0-9]+)?)\)\Z")


@dataclass(frozen=True)
class Isolated:
    lo: F
    hi: F
    exact: F | None = None


def polynomial_text(p, variable):
    """Stable exact human-readable normalized coefficient string."""
    terms = []
    for i, c in reversed(list(enumerate(p))):
        if not c:
            continue
        a = abs(c)
        power = variable + (f"^{i}" if i > 1 else "") if i else ""
        term = ("" if a == 1 and power else str(a) + ("*" if power else "")) + power
        terms.append((c < 0, term))
    if not terms:
        return "0"
    negative, first = terms[0]
    return ("-" if negative else "") + first + "".join((" - " if n else " + ") + t for n, t in terms[1:])


def at(oracle, p, x):
    oracle.charge(len(p))
    value = F(0)
    for c in reversed(p):
        value = bounded(bounded(value * x) + c)
    return value


def bound_for(p):
    # Strict Cauchy bound, strictly greater than 1+max |a_i/a_n|.
    ratio = max((abs(c / p[-1]) for c in p[:-1]), default=F(0))
    result = 2 + ratio.numerator // ratio.denominator
    if result > MAX_BOUND:
        raise FamilyError("resource_limit")
    return F(result)


def squarefree_parts(oracle, p):
    p = oracle.monic(p)
    repeated = oracle.gcd(p, oracle.derivative(p))
    remaining = oracle.divide_exact(p, repeated)
    parts = []
    m = 1
    while remaining != ONE:
        if m > 4:
            raise FamilyError("conflicting_checks")
        common = oracle.gcd(remaining, repeated)
        part = oracle.divide_exact(remaining, common)
        if part != ONE:
            if oracle.gcd(part, oracle.derivative(part)) != ONE:
                raise FamilyError("conflicting_checks")
            if any(oracle.gcd(part, prior) != ONE for prior, _ in parts):
                raise FamilyError("conflicting_checks")
            parts.append((part, m))
        remaining, repeated = common, oracle.divide_exact(repeated, common)
        m += 1
    rebuilt = ONE
    squarefree = ONE
    for part, m in parts:
        rebuilt = oracle.mul(rebuilt, oracle.power(part, m))
        squarefree = oracle.mul(squarefree, part)
    if rebuilt != p or not parts or repeated != ONE:
        raise FamilyError("conflicting_checks")
    return squarefree, parts


class Sturm:
    """Exact sign variations of a square-free rational polynomial."""
    def __init__(self, oracle, p):
        self.oracle = oracle
        self.p = p
        self.sequence = [p, oracle.derivative(p)]
        while self.sequence[-1] != ZERO:
            _, remainder = oracle.divmod(self.sequence[-2], self.sequence[-1])
            if remainder == ZERO:
                break
            # Positive scaling only; changing the sign is not allowed.
            self.sequence.append(oracle.scale(remainder, -F(1) / abs(remainder[-1])))
        if self.sequence[-1] == ZERO or len(self.sequence[-1]) != 1:
            raise FamilyError("conflicting_checks")

    def value(self, x):
        return at(self.oracle, self.p, x)

    def variations(self, x):
        signs = []
        for p in self.sequence:
            v = at(self.oracle, p, x)
            if v:
                signs.append(v > 0)
        return sum(a != b for a, b in zip(signs, signs[1:]))

    def count_open(self, lo, hi):
        if not lo < hi:
            return 0
        # At a simple zero, zero-elided V(x) equals the right-hand limit;
        # V(lo)-V(hi) counts (lo,hi]. Explicitly exclude a zero at hi.
        count = self.variations(lo) - self.variations(hi) - int(self.value(hi) == 0)
        if not 0 <= count <= len(self.p) - 1:
            raise FamilyError("conflicting_checks")
        return count

    def isolate(self):
        bound = bound_for(self.p)
        if self.value(-bound) == 0 or self.value(bound) == 0:
            raise FamilyError("conflicting_checks")
        total = self.count_open(-bound, bound)
        pending = [(-bound, bound, total)]
        roots = []
        visited = 0
        while pending:
            lo, hi, n = pending.pop()
            if not n:
                continue
            visited += 1
            if visited > MAX_SPLITS:
                raise FamilyError("resource_limit")
            if n == 1 and hi - lo <= TARGET_WIDTH and self.value(lo) and self.value(hi):
                roots.append(Isolated(lo, hi))
                continue
            mid = bounded((lo + hi) / 2)
            rational = self.value(mid) == 0
            a, b = self.count_open(lo, mid), self.count_open(mid, hi)
            if a + b + int(rational) != n:
                raise FamilyError("conflicting_checks")
            if rational:
                roots.append(Isolated(mid, mid, mid))
            if b:
                pending.append((mid, hi, b))
            if a:
                pending.append((lo, mid, a))
        roots.sort(key=lambda r: (r.lo, r.hi))
        if len(roots) != total:
            raise FamilyError("conflicting_checks")
        for a,b in zip(roots,roots[1:]):
            if not a.hi <= b.lo:
                raise FamilyError("conflicting_checks")
        return roots

    def compare(self, r, q):
        if r.exact is not None:
            return (r.exact > q) - (r.exact < q)
        if q <= r.lo:
            return 1
        if q >= r.hi:
            return -1
        if self.value(q) == 0:
            return 0
        return -1 if self.count_open(r.lo, q) else 1


def decimal_string(q, digits):
    scale = 10**digits
    v = q * scale
    if v.denominator != 1:
        raise FamilyError("conflicting_checks")
    n = v.numerator
    sign = "-" if n < 0 else ""
    raw = str(abs(n)).rjust(digits + 1, "0")
    return sign + raw[:-digits] + "." + raw[-digits:]


def root_text(p, variable, lo, hi, digits):
    text = f"RootOf({polynomial_text(p, variable)}; {decimal_string(lo,digits)} < {variable} < {decimal_string(hi,digits)})"
    if len(text) > 512:
        raise FamilyError("resource_limit")
    return text


def extract_root(text):
    """Only the canonical internal root-certificate grammar, never evaluation."""
    if not isinstance(text, str) or len(text) > 512:
        raise FamilyError("resource_limit")
    match = _ROOT.fullmatch(text)
    if not match:
        raise FamilyError("unsupported_family")
    poly, low, variable, high = match.groups()
    if len(low) > 64 or len(high) > 64:
        raise FamilyError("resource_limit")
    lo, hi = F(low), F(high)
    if not lo < hi or hi-lo > F(1, 10**12):
        raise FamilyError("conflicting_checks")
    return poly, variable, lo, hi


def decimal_enclosure(sturm, r):
    for digits in (14, 16, 18, 20, 22):
        scale = 10**digits
        a, b = r.lo * scale, r.hi * scale
        lo = F(a.numerator // a.denominator, scale)
        hi = F(-((-b.numerator)//b.denominator), scale)
        if lo < hi and hi-lo <= F(1,10**12) and sturm.value(lo) and sturm.value(hi) and sturm.count_open(lo,hi)==1:
            return lo,hi,digits
    raise FamilyError("resource_limit")


def coordinate(text):
    """Display-only coordinate of a checked exact isolation certificate."""
    polynomial, var, lo, hi = extract_root(text)
    oracle=Oracle()
    form=oracle.form(_parse_side(polynomial,0,(var,)).tree,var)
    if form.d!=ONE or form.guards or len(form.n) not in (4,5):
        raise FamilyError("conflicting_checks")
    p=oracle.monic(form.n)
    if polynomial_text(p,var)!=polynomial:
        raise FamilyError("conflicting_checks")
    q,_=squarefree_parts(oracle,p)
    checker=Sturm(oracle,q)
    if not checker.value(lo) or not checker.value(hi) or checker.count_open(lo,hi)!=1:
        raise FamilyError("conflicting_checks")
    return float((lo+hi)/2)


def solve_higher(problem, sp, x, oracle, residual, original_values, domain):
    """Two exact independent checks; return checked claim members and counts."""
    p = oracle.monic(residual)
    if len(p) not in (4,5) or any(max(c.numerator.bit_length(),c.denominator.bit_length())>MAX_COEFFICIENT_BITS for c in p):
        raise FamilyError("resource_limit")
    q,parts = squarefree_parts(oracle,p)
    sturm=Sturm(oracle,q)
    isolated=sturm.isolate()
    factor_sturms=[(Sturm(oracle,f),m) for f,m in parts]
    # Symbolic engine constructs its own residual from the original sides.
    # No user string sympification, radicals or approximate substitution.
    symbolic=sp.Poly(original_values[0]-original_values[1],x,domain=sp.QQ)
    monic=symbolic.monic()
    expected=tuple(F(int(c.p),int(c.q)) for c in reversed(monic.all_coeffs()))
    if expected != p:
        raise FamilyError("conflicting_checks")
    roots=symbolic.real_roots(multiple=False,radicals=False)
    if len(roots)!=len(isolated):
        raise FamilyError("conflicting_checks")
    rat=lambda f:sp.Rational(f.numerator,f.denominator)
    members=[]
    total_multiplicity=0
    for isolated_root,(candidate,m) in zip(isolated,roots):
        r=isolated_root
        if candidate.is_Rational:
            rational=F(int(candidate.p),int(candidate.q))
            if sturm.compare(r,rational)!=0 or sturm.value(rational)!=0:
                raise FamilyError("conflicting_checks")
            r=Isolated(rational,rational,rational)
            # Independent original tree evaluation, not the engine's result.
            from app.assistance.rational import Surd
            left,right=(oracle.original_at(side.tree,problem.variables[0],Surd(rational)) for side in problem.sides)
            if (left-right).sign()!=0 or not symbolic.eval(candidate)==0:
                raise FamilyError("conflicting_checks")
        else:
            if r.exact is not None:
                raise FamilyError("conflicting_checks")
            if (candidate>rat(r.lo))!=sp.S.true or (candidate<rat(r.hi))!=sp.S.true:
                raise FamilyError("conflicting_checks")
            # SymPy's exact real_roots can rationally scale a CRootOf during
            # coefficient preprocessing. Recover only an exact rational affine
            # image of one CRootOf, never approximate or evaluate arbitrary
            # radical expressions. Its transformed factor must divide the
            # original independently reconstructed polynomial.
            offset,tail=candidate.as_coeff_Add(rational=True)
            scale,root_object=tail.as_coeff_Mul(rational=True)
            if not offset.is_Rational or not scale.is_Rational or not scale or not isinstance(root_object,sp.CRootOf):
                raise FamilyError("unsupported_set")
            minimal=sp.Poly(root_object.poly.as_expr().subs(root_object.poly.gen,(x-offset)/scale),x,domain=sp.QQ)
            if not symbolic.rem(minimal).is_zero:
                raise FamilyError("conflicting_checks")
        memberships=[]
        for factor,multiplicity in factor_sturms:
            present=factor.value(r.exact)==0 if r.exact is not None else factor.count_open(r.lo,r.hi)==1
            if present:
                memberships.append(multiplicity)
        if memberships!=[m]:
            raise FamilyError("conflicting_checks")
        total_multiplicity+=m
        if domain is not None:
            lo,hi,lc,uc=domain
            sign_lo=sturm.compare(r,lo) if lo is not None else 1
            sign_hi=sturm.compare(r,hi) if hi is not None else -1
            if lo is not None and (candidate>rat(lo))!=(sp.S.true if sign_lo>0 else sp.S.false):
                raise FamilyError("conflicting_checks")
            if hi is not None and (candidate<rat(hi))!=(sp.S.true if sign_hi<0 else sp.S.false):
                raise FamilyError("conflicting_checks")
            if not (sign_lo>0 or lc and sign_lo==0) or not (sign_hi<0 or uc and sign_hi==0):
                continue
        if r.exact is not None:
            value=str(r.exact)
        else:
            lo,hi,digits=decimal_enclosure(sturm,r)
            value=root_text(p,problem.variables[0],lo,hi,digits)
        members.append({"value":value,"multiplicity":int(m)})
    return members,len(isolated),int(total_multiplicity)
