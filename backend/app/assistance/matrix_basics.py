"""Exact classroom 2x2 matrices: determinant, inverse, bounded real spectrum."""
from dataclasses import dataclass
from fractions import Fraction as F
from math import isqrt

from app.assistance.linear_systems import SystemError, rational

KINDS=('determinant','inverse','eigen')
TIERS=('Easy','Standard','Challenge')
VERSION='inkplot-matrix-basics-v1'
IDENTITY=((F(1),F(0)),(F(0),F(1)))


class MatrixTaskError(ValueError):
    def __init__(self):
        super().__init__('Invalid or unsupported exact two-by-two matrix.')


def _need(condition):
    if not condition:raise MatrixTaskError()


def _q(raw,*,proof=False):
    try:return rational(raw,proof=proof)
    except SystemError:raise MatrixTaskError() from None


def _matrix(raw,*,proof=False):
    _need(type(raw) is list and len(raw)==2 and all(type(row) is list and len(row)==2 for row in raw))
    return tuple(tuple(_q(x,proof=proof) for x in row) for row in raw)


def _wire(matrix):
    return [list(map(str,row)) for row in matrix]


@dataclass(frozen=True)
class MatrixTask:
    kind:str
    matrix:tuple[tuple[F,...],...]

    def wire(self):
        return {'kind':self.kind,'matrix':_wire(self.matrix)}


def _sqrt_square(d):
    _need(d>=0)
    n,b=isqrt(d.numerator),isqrt(d.denominator)
    _need(n*n==d.numerator and b*b==d.denominator)
    return F(n,b)


def parse_matrix_task(raw):
    _need(type(raw) is dict and set(raw)=={'kind','matrix'} and type(raw['kind']) is str and raw['kind'] in KINDS)
    m=_matrix(raw['matrix']);kind=raw['kind']
    if kind in ('determinant','inverse'):
        _need(any(v.denominator>1 for row in m for v in row)==(kind=='inverse'))
    else:
        # Support exact rational roots and the proven absence of real roots.
        # Do not stringify an approximation or claim a negative result for surds.
        (a,b),(c,d)=m;discriminant=(a-d)**2+4*b*c
        if discriminant>=0:_sqrt_square(discriminant)
    return MatrixTask(kind,m)


def _canonical(task):
    _need(isinstance(task,MatrixTask) and parse_matrix_task(task.wire())==task)


def matrix_tier_suitable(task,tier):
    _canonical(task)
    return tier in TIERS and task.kind==KINDS[TIERS.index(tier)]


def solve_matrix_task(task):
    """Worker uses the diagonal products, adjugate and quadratic roots."""
    _canonical(task)
    (a,b),(c,d)=task.matrix
    det=a*d-b*c
    if task.kind=='determinant':
        result={'kind':'determinant','value':str(det)}
    elif task.kind=='inverse':
        result={'kind':'singular'} if not det else {'kind':'inverse','matrix':_wire(((d/det,-b/det),(-c/det,a/det)))}
    else:
        discriminant=(a+d)**2-4*det
        if discriminant<0:result={'kind':'no_real'}
        elif discriminant==0:
            result={'kind':'eigen','roots':[{'value':str((a+d)/2),'multiplicity':2,'dimension':2 if a==d and b==c==0 else 1}]}
        else:
            diff=_sqrt_square(discriminant)
            result={'kind':'eigen','roots':[{'value':str((a+d+x)/2),'multiplicity':1,'dimension':1} for x in (-diff,diff)]}
    return {'schema_version':1,'kind':'matrix_basics_checked','engine_version':VERSION,
            'task':task.wire(),'result':result}


def verify_matrix_result(task,proof):
    """Independent determinant elimination, two-sided identity and spectral certificate."""
    _canonical(task)
    _need(type(proof) is dict and set(proof)=={'schema_version','kind','engine_version','task','result'}
          and type(proof['schema_version']) is int and proof['schema_version']==1
          and proof['kind']=='matrix_basics_checked' and proof['engine_version']==VERSION and proof['task']==task.wire())
    result=proof['result']
    _need(type(result) is dict and type(result.get('kind')) is str)
    (a,b),(c,d)=task.matrix
    det=a*(d-(c/a)*b) if a else -c*b
    if task.kind=='determinant':
        _need(set(result)=={'kind','value'} and result['kind']=='determinant'
              and _q(result['value'],proof=True)==det)
    elif task.kind=='inverse':
        if det==0:
            _need(result=={'kind':'singular'})
        else:
            _need(set(result)=={'kind','matrix'} and result['kind']=='inverse')
            inverse=_matrix(result['matrix'],proof=True)
            def times(l,r):
                return tuple(tuple(sum(l[i][k]*r[k][j] for k in (0,1)) for j in (0,1)) for i in (0,1))
            _need(times(task.matrix,inverse)==times(inverse,task.matrix)==IDENTITY)
    else:
        tr=a+d
        if tr*tr<4*det:
            _need(result=={'kind':'no_real'})
        else:
            _need(set(result)=={'kind','roots'} and result['kind']=='eigen'
                  and type(result['roots']) is list and len(result['roots']) in (1,2))
            expanded=[];previous=None
            for r in result['roots']:
                _need(type(r) is dict and set(r)=={'value','multiplicity','dimension'}
                      and type(r['multiplicity']) is int and r['multiplicity'] in (1,2)
                      and type(r['dimension']) is int and r['dimension'] in (1,2))
                root=_q(r['value'],proof=True)
                _need(previous is None or previous<root)
                previous=root
                dim=2 if a==d==root and b==c==0 else 1
                _need(r['dimension']==dim and r['dimension']<=r['multiplicity'])
                expanded.extend([root]*r['multiplicity'])
            _need(len(expanded)==2 and sum(expanded)==tr and expanded[0]*expanded[1]==det)
    return proof
