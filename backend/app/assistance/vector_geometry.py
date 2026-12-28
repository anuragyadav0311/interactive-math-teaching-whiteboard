"""Bounded exact Euclidean vector operations and line/plane incidence."""
from dataclasses import dataclass
from fractions import Fraction as F

from app.assistance.linear_systems import SystemError, rational

VERSION='inkplot-vector-geometry-v1'
KINDS=('dot','cross','line_plane')
TIERS=('Easy','Standard','Challenge')


class GeometryError(ValueError):
    def __init__(self):
        super().__init__('Invalid or unsupported bounded vector geometry.')


def _need(condition):
    if not condition:raise GeometryError()


def _q(raw,*,proof=False):
    try:return rational(raw,proof=proof)
    except SystemError:raise GeometryError() from None


@dataclass(frozen=True)
class GeometryTask:
    kind:str
    vectors:tuple[tuple[F,...],...]
    offset:F|None=None

    def wire(self):
        return {'kind':self.kind,'vectors':[list(map(str,v)) for v in self.vectors],
                'offset':None if self.offset is None else str(self.offset)}


def parse_geometry(raw):
    _need(type(raw) is dict and set(raw)=={'kind','vectors','offset'}
          and type(raw['kind']) is str and raw['kind'] in KINDS)
    kind=raw['kind']
    vectors=raw['vectors']
    _need(type(vectors) is list and len(vectors)==(3 if kind=='line_plane' else 2))
    dimension=2 if kind=='dot' else 3
    _need(all(type(v) is list and len(v)==dimension for v in vectors))
    vectors=tuple(tuple(_q(a) for a in v) for v in vectors)
    offset=raw['offset']
    if kind=='line_plane':
        _need(any(vectors[1]) and any(vectors[2]))
        return GeometryTask(kind,vectors,_q(offset))
    _need(offset is None and all(any(v) for v in vectors))
    _need(any(a.denominator!=1 for v in vectors for a in v)==(kind=='cross'))
    return GeometryTask(kind,vectors)


def _canonical(task):
    _need(isinstance(task,GeometryTask) and parse_geometry(task.wire())==task)


def geometry_tier_suitable(task,tier):
    _canonical(task)
    return tier in TIERS and task.kind==KINDS[TIERS.index(tier)]


def geometry_signature(t):
    _canonical(t)
    a,b=t.vectors[:2]
    if t.kind=='dot':return tuple(sorted((a,b)))
    if t.kind=='cross':return a,b
    c=t.vectors[2];scale=next(k for k in c if k)
    pivot=next(i for i,k in enumerate(b) if k)
    direction=tuple(k/b[pivot] for k in b)
    origin=tuple(k-a[pivot]*d for k,d in zip(a,direction,strict=True))
    return origin,direction,tuple(k/scale for k in c),t.offset/scale


def _dot(a,b):
    return sum((x*y for x,y in zip(a,b,strict=True)),F(0))


def solve_geometry(task):
    """Worker uses components, cyclic minors and parametric substitution."""
    _canonical(task)
    a,b=task.vectors[:2]
    if task.kind=='dot':
        result={'kind':'scalar','value':str(_dot(a,b))}
    elif task.kind=='cross':
        result={'kind':'vector','components':[
            str(a[j]*b[k]-a[k]*b[j]) for j,k in ((1,2),(2,0),(0,1))]}
    else:
        c=task.vectors[2]
        slab=task.offset-_dot(a,c);velocity=_dot(b,c)
        if not velocity:result={'kind':'parallel' if slab else 'contained'}
        else:
            p=slab/velocity
            result={'kind':'point','parameter':str(p),
                    'coordinates':[str(x+p*d) for x,d in zip(a,b,strict=True)]}
    return {'schema_version':1,'kind':'vector_geometry_checked','engine_version':VERSION,
            'task':task.wire(),'result':result}


def verify_geometry_result(task,proof):
    """Verify by polarization, oriented determinants and exact incidence."""
    _canonical(task)
    _need(type(proof) is dict and set(proof)=={'schema_version','kind','engine_version','task','result'}
          and type(proof['schema_version']) is int and proof['schema_version']==1
          and proof['kind']=='vector_geometry_checked' and proof['engine_version']==VERSION
          and proof['task']==task.wire())
    result=proof['result']
    _need(type(result) is dict and type(result.get('kind')) is str)
    a,b=task.vectors[:2]
    if task.kind=='dot':
        _need(set(result)=={'kind','value'} and result['kind']=='scalar')
        # ||a+b||^2-||a-b||^2 = 4(a dot b).
        plus=sum((x+y)**2 for x,y in zip(a,b,strict=True))
        minus=sum((x-y)**2 for x,y in zip(a,b,strict=True))
        _need(4*_q(result['value'],proof=True)==plus-minus)
    elif task.kind=='cross':
        _need(set(result)=={'kind','components'} and result['kind']=='vector'
              and type(result['components']) is list and len(result['components'])==3)
        actual=tuple(_q(v,proof=True) for v in result['components'])
        def det(rows):
            return sum(
                sign*rows[0][i]*rows[1][j]*rows[2][k]
                for sign,i,j,k in ((1,0,1,2),(1,1,2,0),(1,2,0,1),(-1,2,1,0),(-1,1,0,2),(-1,0,2,1))
            )
        _need(all(actual[i]==det((a,b,tuple(F(j==i) for j in range(3)))) for i in range(3)))
    else:
        c=task.vectors[2]
        residual=lambda point:sum(point[i]*c[i] for i in range(3))-task.offset
        origin=residual(a)
        other=residual(tuple(a[i]+b[i] for i in range(3)))
        if origin==other:
            _need(set(result)=={'kind'} and result['kind']==('parallel' if origin else 'contained'))
        else:
            _need(set(result)=={'kind','parameter','coordinates'} and result['kind']=='point'
                  and type(result['coordinates']) is list and len(result['coordinates'])==3)
            target=tuple(_q(v,proof=True) for v in result['coordinates'])
            t=_q(result['parameter'],proof=True)
            _need(not residual(target) and all(target[i]-a[i]==t*b[i] for i in range(3)))
    return proof
