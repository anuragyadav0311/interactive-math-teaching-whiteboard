"""Exact bounded structured rational systems. No symbolic strings or evaluation.

Primary Gauss-Jordan reduction emits an invertible row-transform witness.
An independent verifier uses small exact minors, determinant identities,
substitution, nullspace rank and a contradiction witness. It never invokes
the reducer. Only square 2x2 and 3x3 coefficient matrices are supported.
"""
from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction as F
from itertools import combinations, permutations
import json
import re

MAX_NUMERATOR=4096
MAX_DENOMINATOR=256
MAX_PROOF_BITS=256
MAX_PROOF_BYTES=16*1024
VERSION='inkplot-rational-system-v1'
_INPUT=re.compile(r'(?:0|-?[1-9][0-9]{0,3})(?:/[1-9][0-9]{0,2})?\Z')
_PROOF=re.compile(r'(?:0|-?[1-9][0-9]{0,77})(?:/[1-9][0-9]{0,77})?\Z')
_ZERO=F(0)
_ONE=F(1)


class SystemError(ValueError):
    """Constant private error. Never include coefficients in logs."""
    def __init__(self):
        super().__init__('Invalid or unsupported bounded rational system.')


def _assert(condition):
    if not condition:raise SystemError()


def rational(value,*,proof=False):
    pattern=_PROOF if proof else _INPUT
    _assert(type(value) is str and len(value)<=160 and pattern.fullmatch(value) is not None)
    result=F(value)
    if proof:
        _assert(str(result)==value and result.numerator.bit_length()<=MAX_PROOF_BITS and result.denominator.bit_length()<=MAX_PROOF_BITS)
    else:
        # Bound raw numerator/denominator, not just the reduced fraction.
        parts=value.split('/')
        _assert(abs(int(parts[0]))<=MAX_NUMERATOR and (len(parts)==1 or int(parts[1])<=MAX_DENOMINATOR))
    return result


def _vector(values,n,*,proof=False):
    _assert(type(values) is list and len(values)==n)
    return tuple(rational(v,proof=proof) for v in values)


def _matrix(values,rows,cols,*,proof=False):
    _assert(type(values) is list and len(values)==rows)
    return tuple(_vector(row,cols,proof=proof) for row in values)


@dataclass(frozen=True)
class System:
    coefficients:tuple[tuple[F,...],...]
    constants:tuple[F,...]

    @property
    def size(self):return len(self.constants)

    @property
    def augmented(self):return tuple((*row,b) for row,b in zip(self.coefficients,self.constants,strict=True))

    def wire(self):
        return {'coefficients':[[str(x) for x in row] for row in self.coefficients],
                'constants':[str(x) for x in self.constants]}


def parse_system(raw):
    _assert(type(raw) is dict and set(raw)=={'coefficients','constants'} and type(raw['constants']) is list)
    n=len(raw['constants']);_assert(n in (2,3))
    return System(_matrix(raw['coefficients'],n,n),_vector(raw['constants'],n))


def _bounded(v):
    _assert(v.numerator.bit_length()<=MAX_PROOF_BITS and v.denominator.bit_length()<=MAX_PROOF_BITS)
    return v


def determinant(matrix):
    """Independent Leibniz expansion; at most six summands."""
    n=len(matrix);_assert(1<=n<=3 and all(len(row)==n for row in matrix))
    value=_ZERO
    for order in permutations(range(n)):
        product=_ONE
        for i,j in enumerate(order):product=_bounded(product*matrix[i][j])
        parity=sum(order[i]>order[j] for i in range(n) for j in range(i+1,n))%2
        value=_bounded(value-product if parity else value+product)
    return value


def rank_minors(matrix):
    """Independent rank oracle for at most 3x4, or a 3xk basis."""
    rows=len(matrix);_assert(1<=rows<=3)
    cols=len(matrix[0]);_assert(0<=cols<=4 and all(len(row)==cols for row in matrix))
    for k in range(min(rows,cols),0,-1):
        for rs in combinations(range(rows),k):
            for cs in combinations(range(cols),k):
                minor=tuple(tuple(matrix[i][j] for j in cs) for i in rs)
                if determinant(minor):return k
    return 0


def _dot(left,right):
    _assert(len(left)==len(right))
    total=_ZERO
    for a,b in zip(left,right,strict=True):total=_bounded(total+_bounded(a*b))
    return total


def _columns(matrix):
    return tuple(zip(*matrix,strict=True))


def _product(a,b):
    columns=_columns(b)
    return tuple(tuple(_dot(row,column) for column in columns) for row in a)


def reduce_with_transform(system):
    """Primary exact Gauss-Jordan including the augmented column."""
    n=system.size
    rows=[list(row) for row in system.augmented]
    transform=[[F(i==j) for j in range(n)] for i in range(n)]
    rank=0
    for col in range(n+1):
        pivot=next((i for i in range(rank,n) if rows[i][col]),None)
        if pivot is None:continue
        rows[rank],rows[pivot]=rows[pivot],rows[rank]
        transform[rank],transform[pivot]=transform[pivot],transform[rank]
        scale=rows[rank][col]
        rows[rank]=[_bounded(v/scale) for v in rows[rank]]
        transform[rank]=[_bounded(v/scale) for v in transform[rank]]
        for i in range(n):
            if i==rank:continue
            factor=rows[i][col]
            if factor:
                rows[i]=[_bounded(x-_bounded(factor*y)) for x,y in zip(rows[i],rows[rank],strict=True)]
                transform[i]=[_bounded(x-_bounded(factor*y)) for x,y in zip(transform[i],transform[rank],strict=True)]
        rank+=1
        if rank==n:break
    return tuple(map(tuple,rows)),tuple(map(tuple,transform))


def rref_pivots(rref):
    pivots=[];zero_seen=False
    for i,row in enumerate(rref):
        p=next((j for j,v in enumerate(row) if v),None)
        if p is None:
            zero_seen=True;continue
        _assert(not zero_seen and (not pivots or p>pivots[-1]) and row[p]==1)
        _assert(all(other[p]==0 for j,other in enumerate(rref) if j!=i))
        pivots.append(p)
    return tuple(pivots)


def _solution_from_rref(rref,pivots,n):
    free=tuple(j for j in range(n) if j not in pivots)
    part=[_ZERO]*n
    for i,p in enumerate(pivots):part[p]=rref[i][-1]
    basis=[]
    for f in free:
        vec=[_ZERO]*n;vec[f]=_ONE
        for i,p in enumerate(pivots):vec[p]=-rref[i][f]
        basis.append(tuple(vec))
    return tuple(part),tuple(basis)


def _wire_vector(v):return [str(x) for x in v]
def _wire_matrix(m):return [_wire_vector(row) for row in m]


def solve_system(system):
    """Construct a candidate proof in the isolated worker, then verify it."""
    _assert(isinstance(system,System) and parse_system(system.wire())==system)
    n=system.size
    rref,transform=reduce_with_transform(system)
    pivots=rref_pivots(rref)
    rank_aug=len(pivots);rank_a=sum(p<n for p in pivots)
    contradiction=None;particular=None;basis=()
    if rank_aug>rank_a:
        classification='inconsistent'
        contradiction=transform[pivots.index(n)]
    else:
        classification='unique' if rank_a==n else 'underdetermined'
        particular,basis=_solution_from_rref(rref,pivots,n)
    result={'schema_version':1,'kind':'linear_system_checked','engine_version':VERSION,
            'system':system.wire(),'classification':classification,'rank_coefficient':rank_a,'rank_augmented':rank_aug,
            'rref':_wire_matrix(rref),'transform':_wire_matrix(transform),
            'particular':None if particular is None else _wire_vector(particular),
            'basis':_wire_matrix(basis),'contradiction':None if contradiction is None else _wire_vector(contradiction)}
    return verify_system_result(system,result)


def verify_system_result(system,raw):
    """Verify exact result against original matrix without calling reducer.

    The rank oracle uses original independent determinant minors. Invertible
    transform certifies row-equivalence and RREF validity, then exact
    substitution/rank verifies the complete solution family or contradiction.
    """
    try:
        _assert(isinstance(system,System) and type(raw) is dict and set(raw)=={
            'schema_version','kind','engine_version','system','classification','rank_coefficient','rank_augmented',
            'rref','transform','particular','basis','contradiction'})
        _assert(type(raw['schema_version']) is int and raw['schema_version']==1 and raw['kind']=='linear_system_checked' and raw['engine_version']==VERSION)
        _assert(parse_system(raw['system'])==system and raw['system']==system.wire())
        _assert(len(json.dumps(raw,ensure_ascii=True,allow_nan=False).encode())<=MAX_PROOF_BYTES)
        n=system.size
        a,b=system.coefficients,system.constants
        aug=system.augmented
        ra,rb=rank_minors(a),rank_minors(aug)
        _assert(type(raw['rank_coefficient']) is int and type(raw['rank_augmented']) is int and raw['rank_coefficient']==ra and raw['rank_augmented']==rb)
        rref=_matrix(raw['rref'],n,n+1,proof=True)
        transform=_matrix(raw['transform'],n,n,proof=True)
        _assert(determinant(transform)!=0 and _product(transform,aug)==rref)
        pivots=rref_pivots(rref)
        _assert(len(pivots)==rb and sum(p<n for p in pivots)==ra)
        classification='inconsistent' if rb>ra else 'unique' if ra==n else 'underdetermined'
        _assert(raw['classification']==classification)
        if classification=='inconsistent':
            _assert(raw['particular'] is None and raw['basis']==[])
            w=_vector(raw['contradiction'],n,proof=True)
            _assert(all(_dot(w,col)==0 for col in _columns(a)) and _dot(w,b)!=0)
            _assert(w==transform[pivots.index(n)])
        else:
            _assert(raw['contradiction'] is None)
            part=_vector(raw['particular'],n,proof=True)
            _assert(tuple(_dot(row,part) for row in a)==b)
            basis=_matrix(raw['basis'],n-ra,n,proof=True)
            for v in basis:_assert(all(_dot(row,v)==0 for row in a))
            _assert(rank_minors(tuple(tuple(v[i] for v in basis) for i in range(n)))==n-ra)
            # Stable particular and free-coordinate basis, checked against
            # certified RREF but independently prove every vector and rank.
            canonical_part,canonical_basis=_solution_from_rref(rref,pivots,n)
            _assert(part==canonical_part and basis==canonical_basis)
            if classification=='unique':
                det=determinant(a);_assert(det!=0)
                for j in range(n):
                    replaced=tuple(tuple(b[i] if k==j else a[i][k] for k in range(n)) for i in range(n))
                    _assert(part[j]==determinant(replaced)/det)
        return raw
    except (SystemError,ValueError,TypeError,KeyError,ZeroDivisionError,OverflowError,RecursionError):
        raise SystemError() from None
