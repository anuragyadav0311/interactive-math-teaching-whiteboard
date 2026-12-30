"""Lossless bounded grammar adapter; not a solver or a proof.

Only S2's explicitly supported input is accepted. The exact path shares the
graph lexer and precedence rules, but never passes a numeral through float.
Source offsets are Unicode code points into the untouched question.
"""
from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction
import re
import math

from app.graphs.grammar import CONSTANTS, FUNCTIONS, LOOKALIKES, ExpressionError, check_identifier_shape
from app.graphs.parser import _Parser, _tokenize, _Token
from app.graphs.grammar import ambiguous_math_span

MAX_CHARS = 2000
MAX_NODES = 128
MAX_DEPTH = 16
MAX_DIGITS = 32
MAX_POWER = 32
MAX_SCIENTIFIC_EXPONENT = 64
MAX_RATIONAL_BITS = 1024
MAX_EXPANSION = 128
MAX_GRAPH_CHARS = 512
MAX_GRAPH_LITERAL = 10**12
GRAMMAR_VERSION = "inkplot-exact-s3-v2"
_OPERATIONS = frozenset({"solve", "solve_and_graph", "create_graph", "evaluate", "simplify", "differentiate", "critical_points"})
_PLOTS = frozenset({"create_graph", "solve_and_graph"})
_NUMBER = re.compile(r"(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE]([+-]?[0-9]+))?\Z")


class ExactInputError(ValueError):
    """Constant failure code; never echo the input via an exception or log."""
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def fail(code="UNSUPPORTED_NOTATION"):
    raise ExactInputError(code)


@dataclass(frozen=True)
class SourceToken:
    kind: str
    value: str
    start: int
    end: int


# Exact node: (kind, ..., start, end). Numeric leaves use Fraction, not str-to-
# binary64; literals and operator tokens are also retained in SourceToken.
@dataclass(frozen=True)
class Side:
    source: str
    start: int
    end: int
    tree: tuple
    tokens: tuple[SourceToken, ...]


@dataclass(frozen=True)
class Problem:
    original: str
    operation: str
    variables: tuple[str, ...]
    domain: dict
    sides: tuple[Side, ...]
    conditions: tuple[dict, ...]
    node_count: int
    evaluation_point: dict | None = None
    point_value: Fraction | None = None


def literal(lexeme: str) -> Fraction:
    m = _NUMBER.fullmatch(lexeme)
    if not m:
        fail()
    if sum(c.isdigit() for c in lexeme) > MAX_DIGITS:
        fail("LIMIT_DIGITS")
    if m[1] is not None and abs(int(m[1])) > MAX_SCIENTIFIC_EXPONENT:
        fail("LIMIT_EXPONENT")
    # Fraction's supported decimal/scientific notation is exact. It receives
    # only the audited numeric grammar and small exponents/lengths above.
    return Fraction(lexeme)


def _normalize(source: str, offset: int) -> tuple[str, list[int]]:
    if ambiguous_math_span(source):
        fail("AMBIGUOUS_NOTATION")
    chars, mapping = [], []
    for i, ch in enumerate(source, offset):
        part = LOOKALIKES.get(ch, ch)
        if not part.isascii():
            fail()
        chars.append(part)
        mapping.extend([i] * len(part))
    return "".join(chars), mapping


class _ExactParser(_Parser):
    def __init__(self, tokens, variables, positions, raw_end, plot_literal):
        super().__init__(tokens, frozenset(), variables)
        self.positions = positions
        self.raw_end = raw_end
        self.plot_literal = plot_literal

    def _span(self, start, end):
        if start >= end or start >= len(self.positions):
            return self.raw_end, self.raw_end
        return self.positions[start], self.positions[end-1]+1

    def _node(self, node, depth):
        # Grammar recursion bound plus actual left-associated tree bound below.
        self._nodes += 1
        if self._nodes > MAX_NODES:
            fail("LIMIT_NODES")
        self._max_depth = max(self._max_depth, depth)
        kind = node[0]
        if kind == "bin":
            return (*node, node[2][-2], node[3][-1])
        if kind == "neg":
            return (*node, node[1][-2], node[1][-1])
        if kind == "call":
            return (*node, node[2][-2], node[2][-1])
        token = self._tokens[self._index-1]
        return (*node, *self._span(token.position, token.position+token.length))

    def _enter(self, depth):
        if depth > MAX_DEPTH:
            fail("LIMIT_DEPTH")

    def _unary(self, depth):
        first = self._peek()
        result = super()._unary(depth)
        if first.kind == "op" and first.value in ("+", "-"):
            return (*result[:-2], self.positions[first.position], result[-1])
        return result

    def _primary(self, depth):
        first = self._peek()
        result = super()._primary(depth)
        last = self._tokens[self._index-1]
        return (*result[:-2], *self._span(first.position, last.position+last.length))

    def _number_node(self, token: _Token, depth: int):
        value = literal(token.value)
        if self.plot_literal is not None and abs(value) > self.plot_literal:
            fail("LIMIT_PLOT_LITERAL")
        return self._node(("num", value), depth)


def _parse_side(source: str, start: int, variables: tuple[str, ...], plot_literal=None) -> Side:
    if not source.strip():
        fail("EMPTY_EXPRESSION")
    normalized, mapping = _normalize(source, start)
    try:
        tokens = _tokenize(normalized)
        parser = _ExactParser(tokens, variables, mapping, start+len(source), plot_literal)
        tree = parser.parse()
    except ExpressionError as error:
        if error.error.code in ("UNDECLARED_PARAMETER","AMBIGUOUS_IMPLICIT_MULTIPLICATION"):
            fail("VARIABLES_REQUIRED")
        fail()
    spans = tuple(SourceToken(t.kind, t.value, *parser._span(t.position, t.position+t.length)) for t in tokens if t.kind != "eof")
    return Side(source, start, start+len(source), tree, spans)


def _checked_fraction(value):
    if value is not None and (value.numerator.bit_length() > MAX_RATIONAL_BITS or value.denominator.bit_length() > MAX_RATIONAL_BITS):
        fail("LIMIT_RATIONAL")
    return value


def _constant_power(base, exponent):
    if base is None or exponent is None or exponent.denominator != 1:
        return None
    n = exponent.numerator
    if not base and n < 0:
        return None
    # Guard allocation *before* powering, including repeatedly nested powers.
    if max(base.numerator.bit_length(), base.denominator.bit_length()) * abs(n) > MAX_RATIONAL_BITS:
        fail("LIMIT_RATIONAL")
    return _checked_fraction(base**n)


@dataclass(frozen=True)
class _Cost:
    nodes: int
    terms: int
    constant: Fraction | None


def _analyse(node, conditions: list, depth=1, *, source_name="question") -> _Cost:
    if depth > MAX_DEPTH:
        fail("LIMIT_DEPTH")
    kind = node[0]

    def constraint(relation, sub):
        conditions.append({"relation": relation, "source": source_name, "start": sub[-2], "end": sub[-1]})

    def child(sub):
        return _analyse(sub, conditions, depth+1, source_name=source_name)

    terms, count, const = 1, 1, None
    if kind == "num":
        const = node[1]
    elif kind == "neg":
        a = child(node[1])
        terms, count, const = a.terms, a.nodes+1, None if a.constant is None else -a.constant
    elif kind == "call":
        fn, sub = node[1:3]
        a = child(sub)
        terms, count = a.terms, a.nodes+1
        relations = {"sqrt": "nonnegative", "ln": "positive", "log": "positive",
                     "tan": "cos_nonzero", "asin": "unit_interval", "acos": "unit_interval"}
        if fn in relations:
            constraint(relations[fn], sub)
    elif kind == "bin":
        op, left, right = node[1:4]
        a, b = child(left), child(right)
        aa, bb = a.constant, b.constant
        count = a.nodes+b.nodes+1
        if op == "+" or op == "-":
            terms = a.terms+b.terms
            if aa is not None and bb is not None:
                const = aa+bb if op == "+" else aa-bb
        elif op == "*" or op == "/":
            terms = a.terms*b.terms
            if op == "/":
                constraint("nonzero", right)
            if aa is not None and bb is not None and (op == "*" or bb):
                const = aa*bb if op == "*" else aa/bb
        elif op == "^":
            # Integer powers and bounded rational powers. Unknown exponent
            # is admitted only on a strictly positive known base (e/pi or a
            # positive rational). No complex or branch-changing convention.
            if bb is None:
                if not (aa is not None and aa > 0 or left[:2] in (("const","e"), ("const","pi"))):
                    fail("UNSUPPORTED_POWER")
                terms = a.terms*b.terms
            else:
                if abs(bb) > MAX_POWER or bb.denominator > MAX_POWER:
                    fail("LIMIT_EXPONENT")
                if bb.denominator == 1:
                    if bb <= 0:
                        constraint("nonzero", left)
                    if bb == 0 and aa == 0:
                        fail("UNDEFINED_POWER")
                    # Conservative expansion bound; a valid syntax tree may
                    # still be too expensive for the supported symbolic path.
                    terms = math.comb(abs(bb.numerator)+a.terms-1,a.terms-1)
                    const = _constant_power(aa, bb)
                else:
                    constraint("positive" if bb < 0 else "nonnegative", left)
                    terms = a.terms*b.terms
        else:
            fail()
    elif kind not in ("var", "const"):
        fail()
    if count > MAX_NODES:
        fail("LIMIT_NODES")
    if const is not None:
        terms = 1
    if terms > MAX_EXPANSION:
        fail("LIMIT_EXPANSION")
    return _Cost(count, terms, _checked_fraction(const))


# Graph view bounds can be exact rational multiples/offsets of pi. Restrict
# this extension to explicit plots; S3's rational solve domains stay unchanged.
_PI_LOW = Fraction("3.14159265358979323846264338327950288419716939937510")
_PI_HIGH = _PI_LOW + Fraction(1, 10**50)


def plot_bound_pair(node):
    """Exact a+b*pi; no symbolic string parsing or arbitrary constant folding."""
    k=node[0]
    if k=="num":return node[1],Fraction(0)
    if k=="const" and node[1]=="pi":return Fraction(0),Fraction(1)
    if k=="neg":
        a,b=plot_bound_pair(node[1]);return -a,-b
    if k=="bin":
        op,left,right=node[1:4]
        a,b=plot_bound_pair(left);c,d=plot_bound_pair(right)
        if op=="+":return _checked_fraction(a+c),_checked_fraction(b+d)
        if op=="-":return _checked_fraction(a-c),_checked_fraction(b-d)
        if op=="*" and not (b and d):return _checked_fraction(a*c),_checked_fraction(a*d+b*c)
        if op=="/" and not d and c:return _checked_fraction(a/c),_checked_fraction(b/c)
    fail("UNSUPPORTED_DOMAIN_BOUND")


def plot_bound_bracket(pair):
    a,b=pair
    return (a+b*_PI_LOW,a+b*_PI_HIGH) if b>=0 else (a+b*_PI_HIGH,a+b*_PI_LOW)


def _interval(interval, variables, name, *, plot_constants=False):
    expected = {"kind", "variable", "lower", "upper", "lower_closed", "upper_closed"}
    if not isinstance(interval, dict) or set(interval) != expected or interval["kind"] != "interval" or interval["variable"] not in variables:
        fail("DOMAIN_REQUIRED")
    bounds = []
    nodes = 0
    for field in ("lower", "upper"):
        text = interval[field]
        if not isinstance(text, str) or len(text) > MAX_GRAPH_CHARS:
            fail("DOMAIN_REQUIRED")
        side = _parse_side(text, 0, ())
        guards = []
        cost = _analyse(side.tree, guards, source_name=name+"."+field)
        if any(g["relation"] != "nonzero" for g in guards):
            fail("UNSUPPORTED_DOMAIN_BOUND")
        if cost.constant is None and not plot_constants:
            fail("UNSUPPORTED_DOMAIN_BOUND")
        # If any denominator were zero, exact constant evaluation could not
        # have succeeded. Otherwise rational bounds are explicit and exact.
        bounds.append(plot_bound_pair(side.tree) if plot_constants and cost.constant is None else
                      (cost.constant,Fraction(0)))
        nodes += cost.nodes
    lower,upper=(plot_bound_bracket(pair) for pair in bounds)
    if type(interval["lower_closed"]) is not bool or type(interval["upper_closed"]) is not bool or lower[1]>=upper[0]:
        fail("DOMAIN_REQUIRED")
    return nodes


def prepare_exact(text: str, *, operation: str, variables, domain, plot_cap=MAX_GRAPH_CHARS,
                  plot_literal=MAX_GRAPH_LITERAL, evaluation_point=None) -> Problem:
    if type(text) is not str or len(text) > MAX_CHARS:
        fail("LIMIT_CHARACTERS")
    if type(operation) is not str or operation not in _OPERATIONS:
        fail()
    if not isinstance(variables, (tuple,list)) or len(variables)>3 or any(type(v) is not str or not check_identifier_shape(v) or re.fullmatch(r"[a-z][a-z0-9_]{0,15}",v) is None or v in FUNCTIONS or v in CONSTANTS for v in variables):
        fail("VARIABLES_REQUIRED")
    variables=tuple(variables)
    if len(set(variables)) != len(variables):
        fail("VARIABLES_REQUIRED")
    if operation in ("solve","solve_and_graph","differentiate","critical_points") and len(variables)!=1:
        fail("VARIABLES_REQUIRED")
    point_value=None
    if operation=="evaluate":
        if variables:
            if len(variables)!=1 or not isinstance(evaluation_point,dict) or set(evaluation_point)!={"variable","value"} or evaluation_point["variable"]!=variables[0]:
                fail("EVALUATION_POINT_REQUIRED")
            value=evaluation_point["value"]
            if type(value) is not str or len(value)>MAX_GRAPH_CHARS:
                fail("EVALUATION_POINT_REQUIRED")
            p=_parse_side(value,0,())
            cost=_analyse(p.tree,[])
            if cost.constant is None:fail("EVALUATION_POINT_REQUIRED")
            point_value=cost.constant
            point_nodes=cost.nodes
        elif evaluation_point is not None:fail("VARIABLES_REQUIRED")
    elif evaluation_point is not None:fail("EVALUATION_POINT_REQUIRED")
    if operation in _PLOTS and (type(plot_cap) is not int or not 1 <= plot_cap <= MAX_GRAPH_CHARS or type(plot_literal) is not int or plot_literal < 0):
        fail("LIMIT_PLOT")
    if operation in _PLOTS and len(text) > plot_cap:
        fail("LIMIT_CHARACTERS")
    if type(domain) is not dict:
        fail("DOMAIN_REQUIRED")
    nodes=point_nodes if point_value is not None else 0
    if domain == {"kind":"reals"}:
        pass
    elif domain.get("kind") == "interval":
        if len(variables)!=1:
            fail("DOMAIN_REQUIRED")
        nodes+=_interval(domain, variables, "domain",plot_constants=operation=="create_graph")
    elif domain.get("kind")=="halfline":
        if (set(domain)!={"kind","variable","bound","side","closed"} or len(variables)!=1 or
            domain["variable"]!=variables[0] or domain["side"] not in ("lower","upper") or type(domain["closed"]) is not bool):
            fail("DOMAIN_REQUIRED")
        text_bound=domain["bound"]
        if type(text_bound) is not str or len(text_bound)>MAX_GRAPH_CHARS:fail("DOMAIN_REQUIRED")
        bound=_analyse(_parse_side(text_bound,0,()).tree,[])
        if bound.constant is None:fail("UNSUPPORTED_DOMAIN_BOUND")
        nodes+=bound.nodes
    elif set(domain)=={"kind","first","second"} and domain.get("kind")=="rectangle":
        if len(variables)!=2:
            fail("DOMAIN_REQUIRED")
        nodes+=_interval(domain["first"],variables,"domain.first",plot_constants=operation=="create_graph")
        nodes+=_interval(domain["second"],variables,"domain.second",plot_constants=operation=="create_graph")
        if {domain["first"]["variable"],domain["second"]["variable"]}!=set(variables):
            fail("DOMAIN_REQUIRED")
    else:
        fail("DOMAIN_REQUIRED")
    # Only one top-level equality; do not reinterpret malformed/nested signs.
    level=0
    equal=None
    for i,ch in enumerate(text):
        if ch=="(": level+=1
        elif ch==")": level-=1
        elif ch=="=":
            if level!=0 or equal is not None:
                fail()
            equal=i
        if level < 0:
            fail()
    if level:
        fail()
    if operation in ("solve","solve_and_graph") and equal is None:
        fail("EQUALITY_REQUIRED")
    if operation=="create_graph":
        dependent={("x",):"y", ("y",):"x", ("x","y"):"z"}.get(variables)
        if dependent is None or equal is None or text[:equal].strip()!=dependent:
            fail("EXPLICIT_ORIENTATION_REQUIRED")
        left=_parse_side(text[:equal],0,(dependent,),plot_literal)
        right=_parse_side(text[equal+1:],equal+1,variables,plot_literal)
        sides=(left,right)
    elif equal is not None:
        if operation not in ("solve","solve_and_graph"):
            fail()
        sides=(_parse_side(text[:equal],0,variables,plot_literal if operation in _PLOTS else None),
               _parse_side(text[equal+1:],equal+1,variables,plot_literal if operation in _PLOTS else None))
    else:
        sides=(_parse_side(text,0,variables),)
    conditions=[]
    for side in sides:
        nodes+=_analyse(side.tree, conditions).nodes
    if nodes>MAX_NODES:
        fail("LIMIT_NODES")
    if operation in _PLOTS:
        for side in sides:
            normalized,_=_normalize(side.source,side.start)
            if len(normalized.strip())>plot_cap:
                fail("LIMIT_CHARACTERS")
    # Preserve original domains and all unsimplified constraints. No solved
    # exclusion or proof is inferred from an unresolved condition.
    import copy
    return Problem(text,operation,variables,copy.deepcopy(domain),sides,tuple(conditions),nodes,copy.deepcopy(evaluation_point),point_value)
