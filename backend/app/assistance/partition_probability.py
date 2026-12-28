"""Exact two- or three-group elementary probability, never a statistical inference model."""
from dataclasses import dataclass
from fractions import Fraction as F
from math import lcm

from app.assistance.linear_systems import SystemError,rational

KINDS=('joint','total','posterior')
TIERS=('Easy','Standard','Challenge')
VERSION='inkplot-partition-probability-v1'


class PartitionError(ValueError):
    def __init__(self):
        super().__init__('Invalid or unsupported bounded probability partition.')


def _need(condition):
    if not condition:raise PartitionError()


def _q(raw,*,proof=False):
    try:return rational(raw,proof=proof)
    except SystemError:raise PartitionError() from None


@dataclass(frozen=True)
class Partition:
    kind:str
    priors:tuple[F,...]
    rates:tuple[F,...]
    target:int|None

    def wire(self):
        return {'kind':self.kind,'priors':list(map(str,self.priors)),
                'rates':list(map(str,self.rates)),'target':self.target}


def parse_partition(raw):
    _need(type(raw) is dict and set(raw)=={'kind','priors','rates','target'}
          and type(raw['kind']) is str and raw['kind'] in KINDS)
    kind=raw['kind'];n=3 if kind=='posterior' else 2
    _need(all(type(raw[field]) is list and len(raw[field])==n for field in ('priors','rates')))
    priors,rates=(tuple(_q(v) for v in raw[field]) for field in ('priors','rates'))
    _need(all(0<p<1 for p in priors) and sum(priors)==1 and all(0<=x<=1 for x in rates))
    target=raw['target']
    if kind=='total':_need(target is None)
    else:_need(type(target) is int and 0<=target<n)
    if kind=='posterior':_need(any(rates))
    return Partition(kind,priors,rates,target)


def _canonical(task):
    _need(isinstance(task,Partition) and parse_partition(task.wire())==task)


def partition_tier_suitable(task,tier):
    _canonical(task)
    return tier in TIERS and task.kind==KINDS[TIERS.index(tier)]


def partition_signature(task):
    _canonical(task)
    return tuple(sorted((p,r,i==task.target) for i,(p,r) in enumerate(zip(task.priors,task.rates,strict=True))))


def solve_partition(task):
    """Worker uses weighted probability products under the declared model."""
    _canonical(task)
    weights=tuple(p*r for p,r in zip(task.priors,task.rates,strict=True))
    marked=sum(weights,F(0))
    selected=weights[task.target] if task.target is not None else None
    answer=marked if task.kind=='total' else selected if task.kind=='joint' else selected/marked
    return {'schema_version':1,'kind':'partition_probability_checked','engine_version':VERSION,
            'task':task.wire(),'marked':str(marked),'selected':None if selected is None else str(selected),
            'answer':str(answer)}


def verify_partition_result(task,proof):
    """API certifies integer counts in a bounded rational common sample space."""
    _canonical(task)
    _need(type(proof) is dict and set(proof)=={'schema_version','kind','engine_version','task','marked','selected','answer'}
          and type(proof['schema_version']) is int and proof['schema_version']==1
          and proof['kind']=='partition_probability_checked' and proof['engine_version']==VERSION and proof['task']==task.wire())
    choose=lcm(*(p.denominator for p in task.priors))
    draw=lcm(*(r.denominator for r in task.rates))
    universe=choose*draw
    matches=[]
    for p,r in zip(task.priors,task.rates,strict=True):
        choose_group=p.numerator*(choose//p.denominator)
        marked_in_group=r.numerator*(draw//r.denominator)
        matches.append(choose_group*marked_in_group)
    observed=sum(matches);marked=_q(proof['marked'],proof=True);answer=_q(proof['answer'],proof=True)
    _need(0<=marked<=1 and 0<=answer<=1 and marked*universe==observed)
    if task.target is None:
        _need(proof['selected'] is None and answer*universe==observed)
    else:
        selected=_q(proof['selected'],proof=True);selected_count=matches[task.target]
        _need(0<=selected<=marked and selected*universe==selected_count
              and answer*(universe if task.kind=='joint' else observed)==selected_count)
    return proof
