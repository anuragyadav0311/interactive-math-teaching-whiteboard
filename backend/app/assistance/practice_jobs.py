"""Private, bounded asynchronous S11 jobs. Never a room/lesson writer."""
from __future__ import annotations
import asyncio
from dataclasses import dataclass, field
import hashlib
import json
import secrets
import time
from types import SimpleNamespace
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import Field, TypeAdapter, field_validator, model_validator
from app.assistance.contracts import PrivateRequest, StrictModel, Id, Version, MathText, ProposedReading, RealDomain, _pairs, _nonfinite, MAX_BODY_BYTES
from app.assistance.flags import load_assistance_flags
from app.assistance.practice import Candidate, FAMILIES, TIERS, ATTEMPTS, DOMAIN, candidate, eligible, fingerprint, template, _facts, _poly
from app.assistance.rational import FamilyError, real_roots, Oracle
from app.assistance.linear_systems import parse_system, verify_system_result, SystemError
from app.assistance.polynomial_integrals import parse_integral, verify_integral_result, IntegralError
from app.assistance.finite_math import parse_task, verify_finite_result, FiniteMathError, COUNT_KINDS, PROBABILITY_KINDS
from app.assistance.number_theory import parse_number_task,verify_number_result,NumberTheoryError
from app.assistance.descriptive_stats import parse_stats,verify_stats_result,StatsError
from app.assistance.propositional_logic import parse_logic,verify_logic_result
from app.assistance.partition_probability import parse_partition,verify_partition_result
from app.assistance.matrix_basics import parse_matrix_task,verify_matrix_result
from app.assistance.vector_geometry import parse_geometry,verify_geometry_result
from app.assistance.linear_inequalities import parse_inequality,verify_inequality_result
from app.assistance.unit_circle import parse_unit_circle,verify_unit_circle_result
from app.assistance.quadratic_surfaces import parse_surface,verify_surface_result
from app.assistance.infinite_series import parse_series,verify_series_result
from app.assistance.polynomial_area import parse_area,verify_area_result
from app.assistance.tangent_lines import parse_tangent,verify_tangent_result
from app.assistance.finite_limits import parse_limit,verify_limit_result
from app.assistance.finite_sequences import parse_sequence,verify_sequence_result,SequenceError
from app.assistance.practice_corpus import Section, select_section, corpus_candidate, REVISION as CORPUS_REVISION
from app.assistance.practice_curriculum import select_curriculum,REVISION as CURRICULUM_REVISION
from app.assistance.exact import ExactInputError
from app.assistance.executor import QueueFull
from app.assistance.state import PrivateScope, busy, conflict, not_found, unavailable, AssistanceError

TTL=15*60
JOB_SECONDS=60
MAX_RECORDS=32
MAX_PER_OWNER=4
MAX_REPLAY_RECORDS=128
MAX_REPLAY_PER_OWNER=16
MAX_ACTIVE=2
MAX_ACTIONS=64
MAX_PUBLIC_BYTES=192*1024
MAX_ITEM_BYTES=16*1024
Family=Literal['linear','quadratic','derivative','critical','system','integral','counting','probability','number-theory','descriptive-statistics','finite-sequences','finite-limits','tangent-lines','polynomial-area','infinite-series','quadratic-surfaces','unit-circle','linear-inequalities','vector-geometry','matrix-basics','partition-probability','propositional-logic']
Tier=Literal['Easy','Standard','Challenge']
SmallInt=Annotated[int,Field(ge=-512,le=512)]
Seed=Annotated[int,Field(ge=0,le=2**32-1)]

class Example(StrictModel):
    operation: Literal['solve','differentiate','critical_points']
    expression: MathText

class Start(PrivateRequest):
    kind: Literal['start']
    count: Literal[5,10]
    tier: Tier
    families: Annotated[list[Family],Field(min_length=1,max_length=10)]
    seed: Seed|None=None
    examples: Annotated[list[Example],Field(max_length=8)]
    confirmed: Literal[True]
    source_section_id: Annotated[str,Field(min_length=8,max_length=64,pattern=r'^[a-z0-9-]+$')]|None=None
    curriculum_topic_id: Annotated[str,Field(min_length=5,max_length=64,pattern=r'^[a-z0-9-]+$')]|None=None
    @field_validator('confirmed',mode='before')
    @classmethod
    def _confirmed(cls,value):
        if value is not True:raise ValueError('Explicit source review required.')
        return value
    @model_validator(mode='after')
    def _mix(self):
        if len(set(self.families))!=len(self.families):raise ValueError('Duplicate family.')
        if len(self.families)>self.count:raise ValueError('Choose no more topics than questions.')
        if self.curriculum_topic_id is not None:
            if self.source_section_id is not None or self.examples:raise ValueError('Choose a topic-only request or explicitly reviewed advanced examples/source.')
            select_curriculum(self.curriculum_topic_id,self.families,self.tier)
        elif self.source_section_id is not None:select_section(self.source_section_id,self.families,self.tier)
        return self

class Target(PrivateRequest):
    job_id: Id

class Status(Target):
    kind: Literal['status','cancel']

class ItemAction(Target):
    item_id: Id
    revision: Version

class Lock(ItemAction):
    kind: Literal['lock']
    locked: bool

class Regenerate(ItemAction):
    kind: Literal['regenerate']

RationalLiteral=Annotated[str,Field(min_length=1,max_length=16)]
MatrixRow=Annotated[list[RationalLiteral],Field(min_length=2,max_length=3)]
class SystemInput(StrictModel):
    coefficients: Annotated[list[MatrixRow],Field(min_length=2,max_length=3)]
    constants: MatrixRow
    @model_validator(mode='after')
    def _system(self):
        parse_system(self.model_dump())
        return self

class IntegralInput(StrictModel):
    coefficients: Annotated[list[RationalLiteral],Field(min_length=1,max_length=7)]
    bounds: Annotated[list[RationalLiteral],Field(min_length=2,max_length=2)]|None
    @model_validator(mode='after')
    def _integral(self):
        parse_integral(self.model_dump())
        return self

class FiniteInputBase(StrictModel):
    @model_validator(mode='after')
    def _finite(self):
        parse_task(self.model_dump())
        return self

class FiniteSelection(FiniteInputBase):
    kind:Literal['ordered_selection','unordered_selection']
    population:Annotated[int,Field(ge=0,le=32)]
    size:Annotated[int,Field(ge=0,le=32)]

class FiniteGroups(FiniteInputBase):
    kind:Literal['multiset_arrangements']
    groups:Annotated[list[Annotated[int,Field(ge=1,le=24)]],Field(min_length=2,max_length=5)]

class FiniteOneDraw(FiniteInputBase):
    kind:Literal['one_draw']
    population:Annotated[int,Field(ge=1,le=32)]
    marked:Annotated[int,Field(ge=0,le=32)]

class FiniteRepeated(FiniteInputBase):
    kind:Literal['with_replacement','without_replacement']
    population:Annotated[int,Field(ge=1,le=32)]
    marked:Annotated[int,Field(ge=0,le=32)]
    draws:Annotated[int,Field(ge=1,le=10)]
    exactly:Annotated[int,Field(ge=0,le=10)]

FiniteInput=Annotated[FiniteSelection|FiniteGroups|FiniteOneDraw|FiniteRepeated,Field(discriminator='kind')]

class NumberInputBase(StrictModel):
    @model_validator(mode='after')
    def _number(self):
        parse_number_task(self.model_dump())
        return self

class NumberGcd(NumberInputBase):
    kind:Literal['gcd_lcm']
    first:Annotated[int,Field(ge=1,le=512)]
    second:Annotated[int,Field(ge=1,le=512)]

class NumberRemainder(NumberInputBase):
    kind:Literal['euclidean_remainder']
    dividend:Annotated[int,Field(ge=-9999,le=9999)]
    modulus:Annotated[int,Field(ge=2,le=97)]

class NumberPower(NumberInputBase):
    kind:Literal['modular_power']
    base:Annotated[int,Field(ge=-9999,le=9999)]
    exponent:Annotated[int,Field(ge=1,le=10**9)]
    modulus:Annotated[int,Field(ge=2,le=97)]

NumberInput=Annotated[NumberGcd|NumberRemainder|NumberPower,Field(discriminator='kind')]

class StatsInput(StrictModel):
    kind:Literal['center_range','population_variance','sample_variance']
    values:Annotated[list[RationalLiteral],Field(min_length=1,max_length=12)]
    @model_validator(mode='after')
    def _stats(self):
        parse_stats(self.model_dump())
        return self

class SequenceInput(StrictModel):
    kind:Literal['arithmetic','geometric']
    first:RationalLiteral
    step:RationalLiteral
    n:Annotated[int,Field(ge=1,le=24)]
    @model_validator(mode='after')
    def _sequence(self):
        parse_sequence(self.model_dump())
        return self

Proposition=Annotated[str,Field(min_length=1,max_length=160)]
class LogicInput(StrictModel):
    kind:Literal['evaluate','classify','equivalence']
    left:Proposition
    right:Proposition|None
    assigned:Annotated[list[bool],Field(min_length=2,max_length=2)]|None
    @model_validator(mode='after')
    def _logic(self):
        parse_logic(self.model_dump())
        return self

class PartitionInput(StrictModel):
    kind:Literal['joint','total','posterior']
    priors:Annotated[list[RationalLiteral],Field(min_length=2,max_length=3)]
    rates:Annotated[list[RationalLiteral],Field(min_length=2,max_length=3)]
    target:Annotated[int,Field(ge=0,le=2)]|None
    @model_validator(mode='after')
    def _partition(self):
        parse_partition(self.model_dump())
        return self

class MatrixTaskInput(StrictModel):
    kind:Literal['determinant','inverse','eigen']
    matrix:Annotated[list[MatrixRow],Field(min_length=2,max_length=2)]
    @model_validator(mode='after')
    def _matrix_task(self):
        parse_matrix_task(self.model_dump())
        return self

class GeometryInput(StrictModel):
    kind:Literal['dot','cross','line_plane']
    vectors:Annotated[list[MatrixRow],Field(min_length=2,max_length=3)]
    offset:RationalLiteral|None
    @model_validator(mode='after')
    def _geometry(self):
        parse_geometry(self.model_dump())
        return self

class InequalityComparison(StrictModel):
    op:Literal['<','<=','>','>=']
    left:Annotated[list[RationalLiteral],Field(min_length=2,max_length=2)]
    right:Annotated[list[RationalLiteral],Field(min_length=2,max_length=2)]

class InequalityInput(StrictModel):
    kind:Literal['single','both_sides','intersection']
    clauses:Annotated[list[InequalityComparison],Field(min_length=1,max_length=2)]
    @model_validator(mode='after')
    def _inequality(self):
        parse_inequality(self.model_dump())
        return self

class UnitCircleInputBase(StrictModel):
    function:Literal['sin','cos','tan']
    @model_validator(mode='after')
    def _unit_circle(self):
        parse_unit_circle(self.model_dump())
        return self

class UnitCircleEvaluate(UnitCircleInputBase):
    kind:Literal['first_quadrant','signed_angle']
    angle_degrees:Annotated[int,Field(ge=-1440,le=1440)]

class UnitCircleSolve(UnitCircleInputBase):
    kind:Literal['one_turn']
    target:Annotated[str,Field(min_length=1,max_length=16)]

UnitCircleInput=Annotated[UnitCircleEvaluate|UnitCircleSolve,Field(discriminator='kind')]

class SurfaceInput(StrictModel):
    kind:Literal['partial_x','gradient','plane']
    coefficients:Annotated[list[RationalLiteral],Field(min_length=6,max_length=6)]
    at:Annotated[list[RationalLiteral],Field(min_length=2,max_length=2)]
    @model_validator(mode='after')
    def _surface(self):
        parse_surface(self.model_dump())
        return self

class SeriesInputBase(StrictModel):
    @model_validator(mode='after')
    def _series(self):
        parse_series(self.model_dump())
        return self

class GeometricSeriesInput(SeriesInputBase):
    kind:Literal['positive_geometric','signed_geometric']
    ratio:RationalLiteral
    first:RationalLiteral

class PSeriesInput(SeriesInputBase):
    kind:Literal['p_series']
    power:RationalLiteral

SeriesInput=Annotated[GeometricSeriesInput|PSeriesInput,Field(discriminator='kind')]

class AreaInput(StrictModel):
    kind:Literal['no_crossing','one_crossing','two_crossings']
    first:Annotated[list[RationalLiteral],Field(min_length=1,max_length=3)]
    second:Annotated[list[RationalLiteral],Field(min_length=1,max_length=3)]
    bounds:Annotated[list[RationalLiteral],Field(min_length=2,max_length=2)]
    @model_validator(mode='after')
    def _area(self):
        parse_area(self.model_dump())
        return self

class TangentInput(StrictModel):
    kind:Literal['slope','tangent','normal']
    at:RationalLiteral
    coefficients:Annotated[list[RationalLiteral],Field(min_length=3,max_length=4)]
    @model_validator(mode='after')
    def _tangent(self):
        parse_tangent(self.model_dump())
        return self

class LimitInputBase(StrictModel):
    at:RationalLiteral
    @model_validator(mode='after')
    def _limit(self):
        parse_limit(self.model_dump())
        return self

class PolynomialLimitInput(LimitInputBase):
    kind:Literal['polynomial']
    coefficients:Annotated[list[RationalLiteral],Field(min_length=2,max_length=3)]

class RemovableLimitInput(LimitInputBase):
    kind:Literal['removable']
    coefficients:Annotated[list[RationalLiteral],Field(min_length=3,max_length=4)]
    denominator_scale:RationalLiteral

class PiecewiseLimitInput(LimitInputBase):
    kind:Literal['piecewise']
    left:Annotated[list[RationalLiteral],Field(min_length=1,max_length=3)]
    right:Annotated[list[RationalLiteral],Field(min_length=1,max_length=3)]
    at_value:RationalLiteral|None

LimitInput=Annotated[PolynomialLimitInput|RemovableLimitInput|PiecewiseLimitInput,Field(discriminator='kind')]

class Edit(ItemAction):
    kind: Literal['edit']
    expression: MathText|None=None
    parameter_base: Annotated[list[SmallInt],Field(min_length=2,max_length=2)]|None=None
    parameter_values: Annotated[list[SmallInt],Field(min_length=3,max_length=3)]|None=None
    system:SystemInput|None=None
    integral:IntegralInput|None=None
    finite:FiniteInput|None=None
    number:NumberInput|None=None
    stats:StatsInput|None=None
    sequence:SequenceInput|None=None
    limit:LimitInput|None=None
    tangent:TangentInput|None=None
    area:AreaInput|None=None
    series:SeriesInput|None=None
    surface:SurfaceInput|None=None
    unit_circle:UnitCircleInput|None=None
    inequality:InequalityInput|None=None
    geometry:GeometryInput|None=None
    matrix_task:MatrixTaskInput|None=None
    partition:PartitionInput|None=None
    logic:LogicInput|None=None
    @model_validator(mode='after')
    def _edit(self):
        if sum(v is not None for v in (self.expression,self.parameter_base,self.system,self.integral,self.finite,self.number,self.stats,self.sequence,self.limit,self.tangent,self.area,self.series,self.surface,self.unit_circle,self.inequality,self.geometry,self.matrix_task,self.partition,self.logic))!=1 or (self.parameter_base is None)!=(self.parameter_values is None):raise ValueError('Choose one exact edit form.')
        return self

ADAPTER=TypeAdapter(Annotated[Start|Status|Lock|Regenerate|Edit,Field(discriminator='kind')])

def parse(raw):
    if len(raw)>MAX_BODY_BYTES:raise ValueError('Practice request too large.')
    return ADAPTER.validate_python(json.loads(raw.decode('utf-8'),object_pairs_hook=_pairs,parse_constant=_nonfinite))


def enabled():
    f=load_assistance_flags();return f.core and f.exact and f.checked and f.practice


def _invalid():
    return AssistanceError(422,'PRACTICE_UNSUPPORTED_EXAMPLE','Use a reviewed supported equation, derivative or critical-point polynomial in x, or a structured system or polynomial integral or elementary finite math, number theory, descriptive statistics, finite sequence or finite-point limit or tangent-line or geometric-area or infinite-series or quadratic-surface or unit-circle or linear-inequality or vector-geometry or bounded matrix or conditional probability or propositional logic edit. Remove incompatible samples.')


def _example_signatures(request):
    result=set()
    for example in request.examples:
        try:
            f=_facts(example.expression,example.operation)
            family='critical' if f[0]=='critical' else 'derivative' if f[0]!='solve' else 'linear' if len(f[1])==2 else 'quadratic' if len(f[1])==3 else None
            if family not in request.families:raise _invalid()
            signatures=fingerprint(Candidate(example.operation,(example.expression,)))
            result.update(signatures)
        except (ExactInputError,FamilyError,ValueError,TypeError,ZeroDivisionError):raise _invalid() from None
    return frozenset(result)


def _digest(request):
    return hashlib.sha256(request.model_dump_json().encode()).digest()


@dataclass
class Item:
    id:str
    family:str
    index:int
    revision:int=1
    locked:bool=False
    candidate:Candidate|None=None
    keys:list=field(default_factory=list,repr=False)
    signature:tuple=field(default_factory=tuple,repr=False)
    status:str='pending'
    reason:str|None=None
    def view(self):
        problem=self.candidate
        view=None if problem is None else {'operation':problem.operation,'expressions':list(problem.expressions),'mode':problem.mode,'parameter_base':list(problem.parameter_base),'parameter_values':list(problem.parameter),'wording':template(problem)}
        if problem is not None and problem.system is not None:view['system']=problem.system.wire()
        if problem is not None and problem.integral is not None:view['integral']=problem.integral.wire()
        if problem is not None and problem.finite is not None:view['finite']=problem.finite.wire()
        if problem is not None and problem.number is not None:view['number']=problem.number.wire()
        if problem is not None and problem.stats is not None:view['stats']=problem.stats.wire()
        if problem is not None and problem.sequence is not None:view['sequence']=problem.sequence.wire()
        if problem is not None and problem.limit is not None:view['limit']=problem.limit.wire()
        if problem is not None and problem.tangent is not None:view['tangent']=problem.tangent.wire()
        if problem is not None and problem.area is not None:view['area']=problem.area.wire()
        if problem is not None and problem.series is not None:view['series']=problem.series.wire()
        if problem is not None and problem.surface is not None:view['surface']=problem.surface.wire()
        if problem is not None and problem.unit_circle is not None:view['unit_circle']=problem.unit_circle.wire()
        if problem is not None and problem.inequality is not None:view['inequality']=problem.inequality.wire()
        if problem is not None and problem.geometry is not None:view['geometry']=problem.geometry.wire()
        if problem is not None and problem.matrix_task is not None:view['matrix_task']=problem.matrix_task.wire()
        if problem is not None and problem.partition is not None:view['partition']=problem.partition.wire()
        if problem is not None and problem.logic is not None:view['logic']=problem.logic.wire()
        return {'item_id':self.id,'index':self.index,'family':self.family,'revision':self.revision,'locked':self.locked,
                'status':self.status,'reason':self.reason,'problem':view,'keys':self.keys if self.status=='verified' else []}

@dataclass
class Job:
    scope:PrivateScope
    id:str
    start_id:str
    seed:int
    tier:str
    signatures:frozenset=field(repr=False)
    items:list[Item]=field(repr=False)
    expires:float
    start_digest:bytes=field(repr=False)
    section:Section|None=None
    curriculum_topic_id:str|None=None
    status:str='pending'
    reason:str|None=None
    actions:dict=field(default_factory=dict,repr=False)
    task:asyncio.Task|None=field(default=None,repr=False)
    def snapshot(self):
        view={'schema_version':1,'job_id':self.id,'start_id':self.start_id,'seed':self.seed,'tier':self.tier,'requested_count':len(self.items),'verified_count':sum(i.status=='verified' for i in self.items),'status':self.status,'reason':self.reason,'expires_in_ms':max(0,int((self.expires-time.monotonic())*1000)),'items':[i.view() for i in self.items]}
        if self.section is not None:
            view.update(source_section_id=self.section.id,source_section_revision=CORPUS_REVISION)
        if self.curriculum_topic_id is not None:view.update(curriculum_topic_id=self.curriculum_topic_id,curriculum_revision=CURRICULUM_REVISION)
        if len(json.dumps(view,ensure_ascii=True).encode())>MAX_PUBLIC_BYTES:raise unavailable()
        return view


def _edited(item,request):
    if request.logic is not None:
        if item.family!='propositional-logic':raise _invalid()
        return Candidate('propositional_logic',(),mode='logic',logic=parse_logic(request.logic.model_dump()))
    if item.family=='propositional-logic':raise _invalid()
    if request.partition is not None:
        if item.family!='partition-probability':raise _invalid()
        return Candidate('partition_probability',(),mode='partition',partition=parse_partition(request.partition.model_dump()))
    if item.family=='partition-probability':raise _invalid()
    if request.matrix_task is not None:
        if item.family!='matrix-basics':raise _invalid()
        return Candidate('matrix_basics',(),mode='matrix_task',matrix_task=parse_matrix_task(request.matrix_task.model_dump()))
    if item.family=='matrix-basics':raise _invalid()
    if request.geometry is not None:
        if item.family!='vector-geometry':raise _invalid()
        return Candidate('vector_geometry',(),mode='geometry',geometry=parse_geometry(request.geometry.model_dump()))
    if item.family=='vector-geometry':raise _invalid()
    if request.inequality is not None:
        if item.family!='linear-inequalities':raise _invalid()
        return Candidate('linear_inequality',(),mode='inequality',inequality=parse_inequality(request.inequality.model_dump()))
    if item.family=='linear-inequalities':raise _invalid()
    if request.unit_circle is not None:
        if item.family!='unit-circle':raise _invalid()
        return Candidate('unit_circle',(),mode='unit_circle',unit_circle=parse_unit_circle(request.unit_circle.model_dump()))
    if item.family=='unit-circle':raise _invalid()
    if request.surface is not None:
        if item.family!='quadratic-surfaces':raise _invalid()
        return Candidate('quadratic_surface',(),mode='surface',surface=parse_surface(request.surface.model_dump()))
    if item.family=='quadratic-surfaces':raise _invalid()
    if request.series is not None:
        if item.family!='infinite-series':raise _invalid()
        return Candidate('infinite_series',(),mode='series',series=parse_series(request.series.model_dump()))
    if item.family=='infinite-series':raise _invalid()
    if request.area is not None:
        if item.family!='polynomial-area':raise _invalid()
        return Candidate('polynomial_area',(),mode='area',area=parse_area(request.area.model_dump()))
    if item.family=='polynomial-area':raise _invalid()
    if request.tangent is not None:
        if item.family!='tangent-lines':raise _invalid()
        return Candidate('tangent_lines',(),mode='tangent',tangent=parse_tangent(request.tangent.model_dump()))
    if item.family=='tangent-lines':raise _invalid()
    if request.limit is not None:
        if item.family!='finite-limits':raise _invalid()
        return Candidate('finite_limit',(),mode='limit',limit=parse_limit(request.limit.model_dump()))
    if item.family=='finite-limits':raise _invalid()
    if request.sequence is not None:
        if item.family!='finite-sequences':raise _invalid()
        return Candidate('finite_sequence',(),mode='sequence',sequence=parse_sequence(request.sequence.model_dump()))
    if item.family=='finite-sequences':raise _invalid()
    if request.stats is not None:
        if item.family!='descriptive-statistics':raise _invalid()
        return Candidate('descriptive_stats',(),mode='stats',stats=parse_stats(request.stats.model_dump()))
    if item.family=='descriptive-statistics':raise _invalid()
    if request.number is not None:
        if item.family!='number-theory':raise _invalid()
        return Candidate('number_theory',(),mode='number',number=parse_number_task(request.number.model_dump()))
    if item.family=='number-theory':raise _invalid()
    if request.finite is not None:
        task=parse_task(request.finite.model_dump())
        if not (item.family=='counting' and task.kind in COUNT_KINDS or item.family=='probability' and task.kind in PROBABILITY_KINDS):raise _invalid()
        return Candidate('finite_math',(),mode='finite',finite=task)
    if item.family in ('counting','probability'):raise _invalid()
    if request.integral is not None:
        if item.family!='integral':raise _invalid()
        return Candidate('integrate_polynomial',(),mode='integral',integral=parse_integral(request.integral.model_dump()))
    if item.family=='integral':raise _invalid()
    if request.system is not None:
        if item.family!='system':raise _invalid()
        return Candidate('solve_system',(),mode='system',system=parse_system(request.system.model_dump()))
    if item.family=='system':raise _invalid()
    if request.parameter_base is not None:
        if item.family!='quadratic':raise _invalid()
        a,b=request.parameter_base;values=tuple(request.parameter_values)
        return Candidate('solve',tuple(_poly((c,b,a))+'=0' for c in values),'parameter',values,(a,b))
    mode='discriminant' if item.candidate and item.candidate.mode in ('discriminant','parameter') else 'ordinary'
    return Candidate('critical_points' if item.family=='critical' else 'differentiate' if item.family=='derivative' else 'solve',(request.expression,),mode)


class PracticeStore:
    """One asyncio event-loop authority per app; no DB rows or persistent keys."""
    def __init__(self):
        self.jobs={};self.tasks=set();self.normalizations=set()
        self._normalization_slots=asyncio.Semaphore(MAX_ACTIVE)
    def cleanup(self):
        now=time.monotonic();allowed=enabled()
        for key,job in list(self.jobs.items()):
            if job.expires<=now or not allowed:
                self._retire(job);del self.jobs[key]
    @staticmethod
    def _retire(job):
        job.status='cancelled';job.reason=None;job.signatures=frozenset()
        for item in job.items:item.candidate=None;item.keys=[];item.signature=();item.status='cancelled';item.reason=None
        if job.task is not None and not job.task.done():job.task.cancel()
    def retire_user(self,user_id):
        # Auth logout is on this same event loop. Do not retire on room End.
        if not self.jobs:return
        for key,job in list(self.jobs.items()):
            if job.scope.access.user_id==user_id:
                self._retire(job);del self.jobs[key]

    async def close(self):
        for job in self.jobs.values():self._retire(job)
        self.jobs.clear()
        tasks=tuple(self.tasks)
        if tasks:
            await asyncio.gather(*tasks,return_exceptions=True)
            # Done callbacks may be scheduled one event-loop turn later. At
            # shutdown all exact gathered tasks are terminal; release only
            # those references rather than pretending pending work is gone.
            self.tasks.difference_update(tasks)
        # A cancelled waiter does not cancel its shielded, bounded physical
        # normalization. Join only the actual owned computations at shutdown.
        normalizations=tuple(self.normalizations)
        if normalizations:
            await asyncio.gather(*normalizations,return_exceptions=True)
            self.normalizations.difference_update(normalizations)
    def active(self,job):
        return enabled() and job.status=='pending' and job.expires>time.monotonic() and self.jobs.get(job.id) is job
    def _admit(self,scope):
        if sum(j.status=='pending' for j in self.jobs.values())>=MAX_ACTIVE or any(j.status=='pending' and j.scope.access.user_id==scope.access.user_id for j in self.jobs.values()):raise busy()
    def start(self,scope,request,executor,authorize,signatures=None):
        self.cleanup()
        if not enabled():raise unavailable()
        existing=next((j for j in self.jobs.values() if j.scope.access.user_id==scope.access.user_id and j.scope.access.room_id==scope.access.room_id and j.start_id==request.request_id),None)
        if existing:
            if not existing.scope.matches(scope) or existing.start_digest!=_digest(request):raise conflict()
            return existing.snapshot()
        self._admit(scope)
        owner_jobs=[j for j in self.jobs.values() if j.scope.access.user_id==scope.access.user_id]
        if len(self.jobs)>=MAX_REPLAY_RECORDS or len(owner_jobs)>=MAX_REPLAY_PER_OWNER or sum(j.status!='cancelled' for j in self.jobs.values())>=MAX_RECORDS or sum(j.status!='cancelled' for j in owner_jobs)>=MAX_PER_OWNER:raise busy()
        signatures=_example_signatures(request) if signatures is None else signatures
        seed=request.seed if request.seed is not None else secrets.randbits(32)
        items=[Item(uuid4().hex,request.families[i%len(request.families)],i) for i in range(request.count)]
        section=select_curriculum(request.curriculum_topic_id,request.families,request.tier).section if request.curriculum_topic_id is not None else select_section(request.source_section_id,request.families,request.tier) if request.source_section_id is not None else None
        job=Job(scope,uuid4().hex,request.request_id,seed,request.tier,signatures,items,time.monotonic()+TTL,_digest(request),section=section,curriculum_topic_id=request.curriculum_topic_id)
        self.jobs[job.id]=job
        self._launch(job,items,executor,authorize)
        return job.snapshot()
    def act(self,scope,request,executor,authorize):
        self.cleanup()
        if not enabled():raise unavailable()
        job=self.jobs.get(request.job_id)
        if not job or not job.scope.matches(scope):raise not_found()
        if request.kind=='status':return job.snapshot()
        previous=job.actions.get(request.request_id)
        if previous is not None:
            if previous!=_digest(request):raise conflict()
            return job.snapshot()
        if request.kind=='cancel':self._retire(job);return job.snapshot()
        if job.status in ('cancelled','pending'):raise conflict()
        if len(job.actions)>=MAX_ACTIONS:raise busy()
        item=next((i for i in job.items if i.id==request.item_id),None)
        if item is None or item.revision!=request.revision:raise conflict()
        if request.kind=='lock':
            if item.status!='verified':raise conflict()
            item.locked=request.locked;item.revision+=1
        else:
            if item.locked:raise conflict()
            self._admit(scope)
            edited=_edited(item,request) if request.kind=='edit' else None
            item.revision+=1
            item.candidate=edited;item.keys=[];item.signature=();item.status='pending';item.reason=None
            job.status='pending';job.reason=None
            self._launch(job,[item],executor,authorize,explicit=edited)
        job.actions[request.request_id]=_digest(request)
        return job.snapshot()
    def _launch(self,job,items,executor,authorize,explicit=None):
        task=asyncio.create_task(self._generate(job,items,executor,authorize,explicit))
        job.task=task;self.tasks.add(task)
        def done(t):
            self.tasks.discard(t)
            if not t.cancelled():t.exception()
        task.add_done_callback(done)
    async def _normalize(self,job,proposed,family,tier,deadline):
        return await self._bounded_compute(job,deadline,_eligible_signature,proposed,family,tier)
    async def _bounded_compute(self,job,deadline,operation,*args):
        # Bound the physically running rational normalizations, even when a
        # user cancels and starts another set before its old thread returns.
        # No math in FastAPI's event loop and no untracked detached work.
        try:
            async with asyncio.timeout(max(.001,deadline-time.monotonic())):
                await self._normalization_slots.acquire()
                if not self.active(job) or time.monotonic()>=deadline:
                    self._normalization_slots.release();return None
                try:task=asyncio.create_task(asyncio.to_thread(operation,*args))
                except BaseException:
                    self._normalization_slots.release();raise
                self.normalizations.add(task)
                def finished(done):
                    self.normalizations.discard(done)
                    self._normalization_slots.release()
                    if not done.cancelled():done.exception()
                task.add_done_callback(finished)
                prepared=await asyncio.shield(task)
                return prepared if self.active(job) and time.monotonic()<deadline else None
        except TimeoutError:return None

    async def _check_structured(self,job,proposed,executor,deadline):
        if proposed.system is not None:
            field,problem,verify='system',proposed.system,verify_system_result
        elif proposed.integral is not None:
            field,problem,verify='integral',proposed.integral,verify_integral_result
        elif proposed.finite is not None:
            field,problem,verify='finite',proposed.finite,verify_finite_result
        elif proposed.number is not None:
            field,problem,verify='number',proposed.number,verify_number_result
        elif proposed.stats is not None:
            field,problem,verify='stats',proposed.stats,verify_stats_result
        elif proposed.sequence is not None:
            field,problem,verify='sequence',proposed.sequence,verify_sequence_result
        elif proposed.logic is not None:
            field,problem,verify='logic',proposed.logic,verify_logic_result
        elif proposed.partition is not None:
            field,problem,verify='partition',proposed.partition,verify_partition_result
        elif proposed.matrix_task is not None:
            field,problem,verify='matrix_task',proposed.matrix_task,verify_matrix_result
        elif proposed.geometry is not None:
            field,problem,verify='geometry',proposed.geometry,verify_geometry_result
        elif proposed.inequality is not None:
            field,problem,verify='inequality',proposed.inequality,verify_inequality_result
        elif proposed.unit_circle is not None:
            field,problem,verify='unit_circle',proposed.unit_circle,verify_unit_circle_result
        elif proposed.surface is not None:
            field,problem,verify='surface',proposed.surface,verify_surface_result
        elif proposed.series is not None:
            field,problem,verify='series',proposed.series,verify_series_result
        elif proposed.area is not None:
            field,problem,verify='area',proposed.area,verify_area_result
        elif proposed.tangent is not None:
            field,problem,verify='tangent',proposed.tangent,verify_tangent_result
        elif proposed.limit is not None:
            field,problem,verify='limit',proposed.limit,verify_limit_result
        else:return None
        result=asyncio.get_running_loop().create_future()
        active=lambda:self.active(job) and time.monotonic()<deadline
        async def complete(value):
            if not result.done():result.set_result(value)
        try:
            executor.submit({'action':'check_'+field,field:problem.wire()},lambda:active() and not result.done(),complete)
            async with asyncio.timeout(max(.001,min(4.25,deadline-time.monotonic()))):raw=await result
            if raw.get('status')!='checked' or not active():return None
            checked=await self._bounded_compute(job,deadline,verify,problem,raw['checked'])
            if checked is None or not active():return None
            return {field+'_checked':checked,'discriminant':None}
        except (QueueFull,TimeoutError,ValueError,TypeError,KeyError,SystemError,IntegralError,FiniteMathError,NumberTheoryError,StatsError,SequenceError):return None
        finally:
            if not result.done():result.cancel()

    async def _generate(self,job,items,executor,authorize,explicit):
        deadline=min(time.monotonic()+JOB_SECONDS,job.expires)
        try:
            for item in items:
                if not self.active(job):return
                used=set(job.signatures)
                for other in job.items:
                    if other is not item and other.status=='verified':used.update(other.signature)
                reason='exhausted_candidates'
                for attempt in range(1 if explicit is not None else ATTEMPTS):
                    if not self.active(job):return
                    if time.monotonic()>=deadline:reason='deadline';break
                    proposed=explicit or (corpus_candidate(job.section,job.tier,job.seed,item.index,item.revision-1,attempt) if job.section else candidate(item.family,job.tier,job.seed,item.index,item.revision-1,attempt))
                    prepared=await self._normalize(job,proposed,item.family,job.tier,deadline)
                    if not self.active(job):return
                    if time.monotonic()>=deadline:reason='deadline';break
                    if prepared is None:reason='unsupported_family';continue
                    sig,expected=prepared
                    if len(set(sig))!=len(sig) or set(sig)&used:reason='duplicate_or_source_copy';continue
                    keys=[]
                    if proposed.system is not None or proposed.integral is not None or proposed.finite is not None or proposed.number is not None or proposed.stats is not None or proposed.sequence is not None or proposed.limit is not None or proposed.tangent is not None or proposed.area is not None or proposed.series is not None or proposed.surface is not None or proposed.unit_circle is not None or proposed.inequality is not None or proposed.geometry is not None or proposed.matrix_task is not None or proposed.partition is not None or proposed.logic is not None:
                        if not await authorize() or not self.active(job):self._retire(job);return
                        key=await self._check_structured(job,proposed,executor,deadline)
                        if not await authorize() or not self.active(job):self._retire(job);return
                        if key is None:reason='independent_check_unavailable';continue
                        keys.append(key)
                    else:
                        for expression,expectation in zip(proposed.expressions,expected):
                            if time.monotonic()>=deadline:reason='deadline';break
                            if not await authorize() or not self.active(job):self._retire(job);return
                            key=await _check(expression,proposed.operation,executor,lambda:self.active(job) and time.monotonic()<deadline,deadline,expectation)
                            if not await authorize() or not self.active(job):self._retire(job);return
                            if key is None:reason='independent_check_unavailable';break
                            keys.append(key)
                        if len(keys)!=len(proposed.expressions):continue
                    # No item survives without a complete independently checked key.
                    # Bound the complete question+key, never silently truncate.
                    preview=Item(item.id,item.family,item.index,item.revision,candidate=proposed,keys=keys,signature=sig,status='verified')
                    if len(json.dumps(preview.view(),ensure_ascii=True).encode())>MAX_ITEM_BYTES:reason='answer_too_large';continue
                    item.candidate=proposed;item.keys=keys;item.signature=sig;item.status='verified';item.reason=None;break
                if item.status!='verified':
                    item.candidate=explicit;item.keys=[];item.status='unverified';item.reason=reason
            if not await authorize() or not self.active(job):self._retire(job);return
            job.status='ready' if all(i.status=='verified' for i in job.items) else 'partial'
            job.reason=None if job.status=='ready' else 'Some requested questions could not be checked. Retry missing items or choose a broader topic.'
        except asyncio.CancelledError:raise
        except Exception:
            if self.active(job):
                for item in job.items:
                    if item.status=='pending':item.status='unverified';item.keys=[];item.reason='independent_check_unavailable'
                job.status='partial';job.reason='Checking did not finish. Retry unverified questions.'
        finally:
            if job.task is asyncio.current_task():job.task=None


def _eligible_signature(proposed,family,tier):
    # Bounded lossless parser/rational normalization only, off the API loop.
    if not eligible(proposed,family,tier):return None
    signatures=fingerprint(proposed)
    if proposed.system is not None or proposed.integral is not None or proposed.finite is not None or proposed.number is not None or proposed.stats is not None or proposed.sequence is not None or proposed.limit is not None or proposed.tangent is not None or proposed.area is not None or proposed.series is not None or proposed.surface is not None or proposed.unit_circle is not None or proposed.inequality is not None or proposed.geometry is not None or proposed.matrix_task is not None or proposed.partition is not None or proposed.logic is not None:return signatures,()
    # Compute the independent expected fact from the exact unscaled original
    # polynomial here, not as a second parse on the asyncio request loop.
    def expectation(expression):
        if proposed.operation=='solve':return real_roots(_facts(expression,proposed.operation)[1])
        if proposed.operation!='critical_points':return None
        p=_facts(expression,proposed.operation)[1];o=Oracle();d=o.derivative(p);second=o.derivative(d);roots=real_roots(d)
        classes=[]
        for root,m in roots.members:
            sign=o.evaluate(second,root).sign()
            if m==1 and sign:classes.append('minimum' if sign>0 else 'maximum')
            elif m==2 and not sign:classes.append('stationary_inflection')
            else:raise FamilyError('conflicting_checks')
        return roots,tuple(classes)
    expected=tuple(expectation(expression) for expression in proposed.expressions)
    return signatures,expected


async def _check(expression,operation,executor,active,deadline,expected):
    """All proofs come from the existing bounded S2/S3 subprocess and receipt validator."""
    from app.assistance.router import _checked_outcome
    from app.assistance.contracts import ExactChecked
    domain=RealDomain(kind='reals')
    reading=ProposedReading(operation=operation,variables=['x'],domain=domain,assumptions=[],units=[],expressions=[expression],uncertain_spans=[])
    payload=SimpleNamespace(confirmed_reading=reading,source=SimpleNamespace(text=expression),operation=operation,variables=['x'],domain=domain,evaluation_point=None,units=[])
    result=asyncio.get_running_loop().create_future()
    async def complete(value):
        if not result.done():result.set_result(value)
    try:
        executor.submit({'action':'check','text':expression,'operation':operation,'variables':['x'],'domain':DOMAIN,'units':[],'evaluation_point':None,'plot_cap':512,'plot_literal':10**12},lambda:active() and not result.done(),complete)
        async with asyncio.timeout(max(.001,min(4.25,deadline-time.monotonic()))):raw=await result
        if raw.get('status')!='checked' or not active():return None
        outcome=_checked_outcome(payload,raw['checked'])
        if not isinstance(outcome,ExactChecked):return None
        extra=None
        if operation=='solve':
            if expected is None:return None
            claim=outcome.claims[0]
            if claim.set_kind!=expected.kind or [r.multiplicity for r in claim.roots]!=[m for _,m in expected.members]:return None
            if expected.discriminant is not None:extra=str(expected.discriminant)
        elif operation=='critical_points':
            if expected is None:return None
            roots,classes=expected;claim=outcome.claims[0];points=outcome.claims[1:]
            # Independent S3 already proves exact coordinates and derivatives.
            # This additional practice boundary rejects omitted/extra/mismatched
            # stationary classifications for the actual normalized polynomial.
            if claim.kind!='exact_set' or claim.set_kind!=roots.kind or [r.multiplicity for r in claim.roots]!=[m for _,m in roots.members]:return None
            if any(p.kind!='critical_point' or p.classification=='endpoint' or p.bounded_extremum is not None or p.endpoint_included is not None for p in points):return None
            if tuple(p.classification for p in points)!=classes or [p.x for p in points]!=[r.value for r in claim.roots]:return None
        return {'checked':outcome.model_dump(mode='json'),'discriminant':extra}
    except (QueueFull,TimeoutError,ValueError,TypeError,KeyError,ExactInputError,FamilyError):return None
    finally:
        if not result.done():result.cancel()
