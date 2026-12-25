"""Offline S5 fixture budget, rate, deadline and breaker foundation.

No environment-controlled activation, networking, credentials, or real prices.
All costs are artificial integer fixture units; no paid inference. Production
multi-process/global budget and concrete adapter are separate approval gates.
"""
from __future__ import annotations

import asyncio
from collections import deque
from dataclasses import dataclass,field
from datetime import datetime,timezone
import math
from typing import Callable, Mapping
import time

from app.assistance.contracts import MAX_RESULT_BYTES
from app.assistance.language import (LanguageAdapter,LanguageInput,ProposalPacket,Usage,
    fixture_review,manual_review,validate_proposal)
from app.assistance.language_models import (BoundSyntheticLanguageAdapter, LanguageModelSelection,
    SyntheticLanguageTransport, bind_synthetic_transport)

MAX_ACTIVE=2
MAX_NEW_PER_MINUTE=10
MAX_RATE_OWNERS=128
MAX_DEADLINE=20.0
POLL=.05
PINNED_FIXTURE_REVISIONS=frozenset({'fixture-language-s5-v1','fixture-s5-synthetic-test-v1'})


class AdmissionDenied(Exception):
    def __init__(self,reason):super().__init__(reason);self.reason=reason


class TransientFixtureError(Exception):
    """Synthetic upstream 429/unavailable; no raw error or endpoint names."""
    def __init__(self,retry_after=0.,usage:Usage|None=None):
        if not isinstance(retry_after,(float,int)) or isinstance(retry_after,bool) or not math.isfinite(retry_after) or not 0<=retry_after<=3600:
            raise ValueError("Invalid fixture retry delay.")
        super().__init__('Transient fixture failure.');self.retry_after=float(retry_after);self.usage=usage


@dataclass(frozen=True)
class FixtureBudgetPolicy:
    daily_cap:int=0
    max_input_tokens:int=4096
    max_output_tokens:int=4096
    max_image_tokens:int=0
    input_weight:int=1
    output_weight:int=1
    image_weight:int=1
    deadline_seconds:float=MAX_DEADLINE
    breaker_failures:int=3
    breaker_seconds:float=30.

    def __post_init__(self):
        if type(self.daily_cap) is not int or not 0<=self.daily_cap<=10**12:raise ValueError('Invalid synthetic daily cap.')
        if any(type(x) is not int or not 1<=x<=32768 for x in (self.max_input_tokens,self.max_output_tokens,self.input_weight,self.output_weight,self.image_weight)):
            raise ValueError('Invalid synthetic token cap/weight.')
        # This foundation has no image input or adapter; image-token metering
        # is present for the contract, but a typed synthetic call may never
        # reserve or consume image tokens.
        if type(self.max_image_tokens) is not int or self.max_image_tokens!=0:raise ValueError('Image fixture transport is not implemented.')
        if not isinstance(self.deadline_seconds,(int,float)) or isinstance(self.deadline_seconds,bool) or not 0<self.deadline_seconds<=MAX_DEADLINE:raise ValueError('Invalid interactive deadline.')
        if type(self.breaker_failures) is not int or not 1<=self.breaker_failures<=10 or not isinstance(self.breaker_seconds,(float,int)) or isinstance(self.breaker_seconds,bool) or not 0<self.breaker_seconds<=300:
            raise ValueError('Invalid synthetic breaker.')

    def cost(self,usage:Usage)->int:
        return usage.input_tokens*self.input_weight+usage.output_tokens*self.output_weight+usage.image_tokens*self.image_weight

    def accepts(self,usage):
        return isinstance(usage,Usage) and usage.input_tokens<=self.max_input_tokens and usage.output_tokens<=self.max_output_tokens and usage.image_tokens==0

    @property
    def reservation(self):return self.cost(Usage(self.max_input_tokens,self.max_output_tokens,self.max_image_tokens))


class _Budget:
    def __init__(self,policy,day):
        self.policy=policy;self.day=day;self.latest_day=day();self.spent=0;self.reservations={};self.serial=0

    def refresh(self):
        current=self.day()
        # Never reset a cap on backwards clock motion. Outstanding worst-case
        # reservations carry over a forward date boundary until settled.
        if current>self.latest_day:self.latest_day=current;self.spent=0

    def reserve(self):
        self.refresh();amount=self.policy.reservation
        if self.policy.daily_cap==0 or self.spent+sum(self.reservations.values())+amount>self.policy.daily_cap:
            raise AdmissionDenied('budget')
        self.serial+=1;self.reservations[self.serial]=amount;return self.serial

    def settle(self,ticket,usage,*,not_started=False):
        self.refresh();maximum=self.reservations.pop(ticket)
        if not_started:charge=0
        elif self.policy.accepts(usage):charge=self.policy.cost(usage)
        else:charge=maximum
        self.spent+=charge
        return charge


class _Circuit:
    def __init__(self,policy,clock):
        self.policy=policy;self.clock=clock;self.generation=0;self.failures=0;self.open_until=0.;self.probe=False

    def acquire(self):
        if self.open_until:
            if self.clock()<self.open_until or self.probe:raise AdmissionDenied('circuit')
            self.probe=True;return self.generation,True
        return self.generation,False

    def observe(self,ticket,verdict):
        generation,probe=ticket
        if generation!=self.generation:return
        if verdict=='not_started':
            if probe:self.probe=False
            return
        if verdict=='cancelled':
            if probe:self.probe=False;self.open_until=self.clock()+self.policy.breaker_seconds
            return
        if verdict=='success':
            self.failures=0
            if probe:self.probe=False;self.open_until=0.
            return
        self.failures+=1
        if probe or self.failures>=self.policy.breaker_failures:
            self.generation+=1;self.probe=False;self.open_until=self.clock()+self.policy.breaker_seconds


@dataclass
class _Job:
    key:tuple[str,str]
    deadline:float
    estimated_input:int
    task:asyncio.Task|None=None
    child:asyncio.Task|None=None
    child_is_validation:bool=False
    reservation:int|None=None
    circuit_ticket:tuple[int,bool]|None=None
    attempts:int=0
    unknown:int=0
    usage:Usage=field(default_factory=Usage)
    charged:int=0


class FixtureLanguageExecutor:
    """In-process only. All new admissions are synchronous, no provider queue.

    Production startup never constructs this object. Only explicit synthetic
    test injection can use its fixture route. If a test double fails to honor
    cancellation, its child/slot remains accounted until it actually exits;
    the private request is retired/timeout, no late result or hidden new call.
    """
    def __init__(self,adapter:LanguageAdapter,policy:FixtureBudgetPolicy,*,clock=time.monotonic,day=lambda:datetime.now(timezone.utc).date()):
        # Existing fixed fixture teaching tests stay deterministic. Arbitrary
        # synthetic model labels must instead arrive through the exact
        # configured registry binding, never by a raw adapter revision string.
        if type(adapter) is not BoundSyntheticLanguageAdapter and adapter.revision not in PINNED_FIXTURE_REVISIONS:raise ValueError('Unapproved offline fixture revision.')
        self._bound_adapter=adapter;self._revision=adapter.revision;self.policy=policy;self.clock=clock;self._budget=_Budget(policy,day);self._circuit=_Circuit(policy,clock)
        self._jobs:dict[tuple[str,str],_Job]={};self._rate:dict[str,deque]={};self._closed=False
        self.attempts=0;self.charged_units=0

    @classmethod
    def for_synthetic_selection(cls, selection: LanguageModelSelection,
                                transports: Mapping[str,SyntheticLanguageTransport],
                                policy: FixtureBudgetPolicy, **kwargs):
        # Explicit trusted synthetic injection only. Startup never calls this
        # method or loads a registry/config; flags alone cannot activate it.
        return cls(bind_synthetic_transport(selection,transports),policy,**kwargs)

    @property
    def provenance_revision(self):
        if type(self._bound_adapter) is BoundSyntheticLanguageAdapter:
            return self._bound_adapter.provenance_revision
        return None

    @property
    def revision(self):
        return self._revision

    def _binding_valid(self):
        try:
            return self._bound_adapter.revision==self.revision and (
                type(self._bound_adapter) is BoundSyntheticLanguageAdapter or self.revision in PINNED_FIXTURE_REVISIONS)
        except Exception:
            return False

    def model_binding_current(self):
        return not self._closed and self._binding_valid()

    @property
    def count(self):return len(self._jobs)

    @property
    def budget_reserved(self):return sum(self._budget.reservations.values())

    @property
    def daily_spent(self):self._budget.refresh();return self._budget.spent

    def available(self):return self.model_binding_current() and len(self._jobs)<MAX_ACTIVE

    def _reserve(self,job):
        ticket=self._circuit.acquire()
        try:job.reservation=self._budget.reserve()
        except AdmissionDenied:self._circuit.observe(ticket,'not_started');raise
        job.circuit_ticket=ticket

    def _settle(self,job,usage,verdict,*,not_started=False):
        assert job.reservation is not None and job.circuit_ticket is not None
        charge=self._budget.settle(job.reservation,usage,not_started=not_started)
        self._circuit.observe(job.circuit_ticket,verdict);job.reservation=None;job.circuit_ticket=None
        if not not_started:
            job.charged+=charge;self.charged_units+=charge
            if self.policy.accepts(usage):job.usage=job.usage.add(usage)
            else:job.unknown+=1

    def _prune_rate(self):
        now=self.clock()
        for owner,entries in list(self._rate.items()):
            while entries and entries[0]<=now-60:entries.popleft()
            if not entries:del self._rate[owner]
        return now

    def submit(self,owner:str,room:str,source:LanguageInput,active:Callable[[],bool],complete):
        if not self._binding_valid():raise AdmissionDenied('circuit')
        if not self.available() or (owner,room) in self._jobs:raise AdmissionDenied('busy')
        now=self._prune_rate();entries=self._rate.get(owner)
        if entries is not None and len(entries)>=MAX_NEW_PER_MINUTE or entries is None and len(self._rate)>=MAX_RATE_OWNERS:raise AdmissionDenied('rate')
        # Detached strict input. Never forward internal IDs or scope.
        source=LanguageInput.model_validate(source.model_dump(mode='python'))
        try:estimate=self._bound_adapter.estimate_input_tokens(source.model_copy(deep=True))
        except Exception:raise AdmissionDenied("input") from None
        if type(estimate) is not int or not 0<estimate<=self.policy.max_input_tokens:raise AdmissionDenied("input")
        if not self._binding_valid():raise AdmissionDenied("circuit")
        loop=asyncio.get_running_loop();job=_Job((owner,room),loop.time()+self.policy.deadline_seconds,estimate)
        self._reserve(job)
        self._jobs[job.key]=job;self._rate.setdefault(owner,deque()).append(now)
        try:job.task=loop.create_task(self._run(job,source,active,complete))
        except BaseException:
            self._settle(job,None,'not_started',not_started=True);del self._jobs[job.key];self._rate[owner].pop();raise
        job.task.add_done_callback(lambda t:self._done(job,t))

    def _done(self,job,task):
        if not task.cancelled():task.exception() # suppress untrusted error prose
        if job.task is not None and job.task.done() and (job.child is None or job.child.done()) and self._jobs.get(job.key) is job:
            # Covers cancellation before coroutine entry (no provider started).
            if job.reservation is not None:self._settle(job,None,'not_started' if job.attempts==0 else 'cancelled',not_started=job.attempts==0)
            del self._jobs[job.key]

    async def _wait_child(self,job,active,*,cancel_child=True):
        loop=asyncio.get_running_loop()
        while True:
            if not active() or not self.model_binding_current():
                if cancel_child:job.child.cancel()
                return 'cancelled'
            remaining=job.deadline-loop.time()
            if remaining<=0:
                if cancel_child:job.child.cancel()
                return 'timeout'
            done,_=await asyncio.wait({job.child},timeout=min(POLL,remaining))
            if done:
                if not active() or not self.model_binding_current():return 'cancelled'
                return 'timeout' if loop.time()>=job.deadline else 'done'

    async def _delay(self,job,active,seconds):
        loop=asyncio.get_running_loop();until=loop.time()+seconds
        if until>=job.deadline:return 'timeout'
        while loop.time()<until:
            if not active() or not self.model_binding_current():return 'cancelled'
            await asyncio.sleep(min(POLL,max(0,until-loop.time())))
        return 'done' if active() and self.model_binding_current() else 'cancelled'

    def _manual(self,job,source,disposition):
        return manual_review(source,disposition,job.usage,attempts=job.attempts,charged_units=job.charged,unmetered_attempts=job.unknown)

    async def _run(self,job,source,active,complete):
        loop=asyncio.get_running_loop();result=None
        try:
            for attempt in range(2):
                if not active() or self._closed or not self._binding_valid():
                    if job.reservation is not None:self._settle(job,None,'not_started',not_started=True)
                    return
                if loop.time()>=job.deadline:
                    if job.reservation is not None:self._settle(job,None,'not_started',not_started=True)
                    result=self._manual(job,source,'timeout');break
                if attempt:
                    try:self._reserve(job)
                    except AdmissionDenied as e:
                        result=self._manual(job,source,'budget_exhausted' if e.reason=='budget' else 'provider_failure');break
                job.attempts+=1;self.attempts+=1
                job.child_is_validation=False
                job.child=loop.create_task(self._bound_adapter.interpret(source.model_copy(deep=True)))
                job.child.add_done_callback(lambda t:self._done(job,t))
                status=await self._wait_child(job,active)
                if status!='done':
                    self._settle(job,None,'cancelled' if status=='cancelled' else 'failure')
                    if status=='cancelled':return
                    result=self._manual(job,source,'timeout');break
                try:packet=job.child.result()
                except TransientFixtureError as error:
                    self._settle(job,error.usage,'failure')
                    if attempt:result=self._manual(job,source,'provider_failure');break
                    waited=await self._delay(job,active,error.retry_after)
                    if waited=='cancelled':return
                    if waited=='timeout':result=self._manual(job,source,'timeout');break
                    continue
                except (Exception,asyncio.CancelledError):
                    self._settle(job,None,'failure');result=self._manual(job,source,'provider_failure');break
                if not isinstance(packet,ProposalPacket) or not self.policy.accepts(packet.usage) or packet.usage.input_tokens<job.estimated_input or not packet.usage.output_tokens:
                    self._settle(job,None,'failure');result=self._manual(job,source,'provider_failure');break
                # Bounded pure proposal validation off the event loop. Do not
                # cancel the thread wrapper: retain the slot until it finishes
                # if the owner cancels or the remaining deadline expires.
                job.child_is_validation=True
                job.child=loop.create_task(asyncio.to_thread(validate_proposal,packet.raw,source))
                job.child.add_done_callback(lambda t:self._done(job,t))
                status=await self._wait_child(job,active,cancel_child=False)
                if status!='done':
                    self._settle(job,packet.usage,'cancelled' if status=='cancelled' else 'failure')
                    if status=='cancelled':return
                    result=self._manual(job,source,'timeout');break
                try:proposal=job.child.result()
                except (Exception,asyncio.CancelledError):
                    self._settle(job,packet.usage,'failure');result=self._manual(job,source,'provider_failure');break
                self._settle(job,packet.usage,'success')
                result=fixture_review(source,proposal,job.usage,attempts=job.attempts,charged_units=job.charged,unmetered_attempts=job.unknown)
                # Leave bounded room for server-stamped draft metadata and the
                # original problem. A valid raw proposal can grow when wrapped;
                # preserve the original with manual correction, never truncate.
                if len(result.model_dump_json().encode("utf-8"))>MAX_RESULT_BYTES-1024:
                    result=self._manual(job,source,"provider_failure")
                break
        except asyncio.CancelledError:
            if job.child is not None and not job.child.done() and not job.child_is_validation:job.child.cancel()
            if job.reservation is not None:self._settle(job,None,'cancelled' if job.attempts else 'not_started',not_started=not job.attempts)
            raise
        except Exception:
            if job.child is not None and not job.child.done() and not job.child_is_validation:job.child.cancel()
            if job.reservation is not None:self._settle(job,None,'failure' if job.attempts else 'not_started',not_started=not job.attempts)
            result=self._manual(job,source,'provider_failure')
        if result is not None and active() and not self._closed and self._binding_valid():
            if loop.time()>=job.deadline and result.disposition!='timeout':result=self._manual(job,source,'timeout')
            # Completion is attempted ONCE. A failing private commit callback
            # must not trigger a second completion or a provider retry.
            try:await complete(result)
            except Exception:pass

    async def close(self):
        self._closed=True
        # Fixtures must cooperate, but never lose an actual lingering slot.
        tasks=set()
        for job in self._jobs.values():
            if job.task and not job.task.done():job.task.cancel();tasks.add(job.task)
            if job.child and not job.child.done():
                if not job.child_is_validation:job.child.cancel()
                tasks.add(job.child)
        if tasks:await asyncio.wait(tasks,timeout=1.)
