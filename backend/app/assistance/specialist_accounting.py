"""Dedicated durable, content-free specialist request-unit ledger.

No token pricing, provider call, account or automatic route activation. A
separate operator-reviewed request budget is required for any reservation;
unknown invoices retain their full maximum and active slot across days.
"""
from __future__ import annotations
from typing import Annotated
from uuid import uuid4
from pydantic import Field,model_validator
from sqlalchemy import case,func,select,text,update
from sqlalchemy.exc import SQLAlchemyError
from app.assistance.contracts import StrictModel
from app.assistance.access import AccessIdentity
from app.assistance.provider_accounting import AccountingDenied,MINUTE_MS,DAY_MS,MAX_LEDGER_ROWS,Cost,Currency,_clock,_digest
from app.assistance.operator_specialist_reader import SpecialistRequestPrice,SpecialistUsage,SpecialistTicket
from app.assistance.operator_native_reader import _pin
from app.database.models import SpecialistAccountingState,SpecialistRequestReservation

S=SpecialistAccountingState.__table__;R=SpecialistRequestReservation.__table__
OPEN=('reserved','dispatched','unknown')
REQUEST_TTL_MS=90_000

class SpecialistLimits(StrictModel):
    # Separately approved category budget; never treats previously authorized
    # LLM tokens as approved specialist spend.
    allow_specialist:bool=False
    currency:Currency|None=None
    owner_per_minute:Annotated[int,Field(ge=1,le=2)]=2
    owner_per_day:Annotated[int,Field(ge=1,le=120)]=30
    global_per_minute:Annotated[int,Field(ge=1,le=8)]=8
    global_per_day:Annotated[int,Field(ge=1,le=1440)]=120
    global_concurrency:Annotated[int,Field(ge=1,le=2)]=2
    owner_daily_micros:Cost=0
    global_daily_micros:Cost=0
    total_micros:Cost=0
    @model_validator(mode='after')
    def bounds(self):
        if (self.owner_per_minute>self.global_per_minute or self.owner_per_day>self.global_per_day or
            self.owner_daily_micros>self.global_daily_micros or self.global_daily_micros>self.total_micros or
            self.allow_specialist and self.currency is None or
            not self.allow_specialist and (self.owner_daily_micros or self.global_daily_micros or self.total_micros)):
            raise ValueError('Invalid independent specialist limits.')
        return self

class SpecialistRequestAccounting:
    def __init__(self,engine,limits:SpecialistLimits,*,clock=None):
        if type(limits) is not SpecialistLimits:raise AccountingDenied('configuration')
        self.engine=engine;self.limits=SpecialistLimits.model_validate_json(limits.model_dump_json());self.clock=clock or _clock
        self.policy_key=_digest('specialist-request-limits-v1',self.limits.model_dump_json())
    def available(self):
        try:
            with self.engine.connect() as c:
                key=c.scalar(select(S.c.policy_key).where(S.c.id==1));c.execute(select(R.c.id).limit(1)).first()
                return key in (None,self.policy_key)
        except SQLAlchemyError:return False
    def qualifies(self,price):
        l=self.limits
        return bool(type(price) is SpecialistRequestPrice and price.operator_reviewed is True and l.allow_specialist and price.currency==l.currency and price.maximum_micros<=min(l.owner_daily_micros,l.global_daily_micros,l.total_micros))
    def _lock(self,c,*,require_policy=True):
        if c.dialect.name not in ('sqlite','postgresql'):raise AccountingDenied('configuration')
        # First decision acquires a write lock in SQLite, row lock in PG.
        c.execute(text('INSERT INTO specialist_accounting_state (id,serial,last_epoch_ms) VALUES (1,0,0) ON CONFLICT (id) DO NOTHING'))
        if c.execute(update(S).where(S.c.id==1).values(serial=S.c.serial+1)).rowcount!=1:raise AccountingDenied()
        state=c.execute(select(S).where(S.c.id==1)).mappings().one()
        if require_policy and state['policy_key'] not in (None,self.policy_key):raise AccountingDenied('configuration')
        raw=self.clock(c)
        if type(raw) is not int or raw<=0:raise AccountingDenied('configuration')
        now=max(state['last_epoch_ms'],raw)
        c.execute(update(S).where(S.c.id==1).values(last_epoch_ms=now,**({'policy_key':self.policy_key} if require_policy and state['policy_key'] is None else {})))
        c.execute(update(R).where(R.c.state=='reserved',R.c.expires_ms<=now).values(state='void',completed_ms=now,billed_requests=0,actual_cost=0))
        c.execute(update(R).where(R.c.state=='dispatched',R.c.expires_ms<=now).values(state='unknown'))
        return now,state['currency']
    @staticmethod
    def _count(c,*where):return c.scalar(select(func.count()).select_from(R).where(*where))
    @staticmethod
    def _cost(c,*where):
        return c.scalar(select(func.coalesce(func.sum(case((R.c.state.in_(OPEN),R.c.maximum_cost),else_=func.coalesce(R.c.actual_cost,R.c.maximum_cost))),0)).where(*where))
    def reserve(self,owner,request_id,binding_id,price):
        if not self.qualifies(price):raise AccountingDenied('budget')
        if type(owner) is not AccessIdentity or not _pin(request_id,32) or not _pin(binding_id,64):raise AccountingDenied('invalid')
        owner_key=_digest('specialist-owner-v1',owner.user_id)
        scope_key=_digest('specialist-scope-v1',owner.user_id,owner.room_id,owner.token_version)
        request_key=_digest('specialist-request-v1',owner_key,request_id)
        l=self.limits;maximum=price.maximum_micros
        try:
            with self.engine.begin() as c:
                now,existing_currency=self._lock(c)
                if self._count(c,R.c.request_key==request_key):raise AccountingDenied('duplicate')
                if self._count(c)>=MAX_LEDGER_ROWS:raise AccountingDenied('capacity')
                if self._count(c,R.c.state.in_(OPEN))>=l.global_concurrency or self._count(c,R.c.state.in_(OPEN),R.c.owner_key==owner_key):raise AccountingDenied('busy')
                day=now-now%DAY_MS;recent=R.c.created_ms>now-MINUTE_MS;today=R.c.created_ms>=day
                if (self._count(c,recent,R.c.owner_key==owner_key)>=l.owner_per_minute or self._count(c,today,R.c.owner_key==owner_key)>=l.owner_per_day or
                    self._count(c,recent)>=l.global_per_minute or self._count(c,today)>=l.global_per_day):raise AccountingDenied('busy')
                if existing_currency not in (None,price.currency):raise AccountingDenied('budget')
                due=R.c.state.in_(OPEN)|(R.c.completed_ms>=day)
                if (self._cost(c)+maximum>l.total_micros or self._cost(c,due)+maximum>l.global_daily_micros or
                    self._cost(c,due,R.c.owner_key==owner_key)+maximum>l.owner_daily_micros):raise AccountingDenied('budget')
                if existing_currency is None:c.execute(update(S).where(S.c.id==1).values(currency=price.currency))
                tid=uuid4().hex
                c.execute(R.insert().values(id=tid,request_key=request_key,owner_key=owner_key,scope_key=scope_key,binding_key=binding_id,
                    price_version=price.price_version,currency=price.currency,maximum_cost=maximum,state='reserved',created_ms=now,expires_ms=now+REQUEST_TTL_MS))
                ticket=SpecialistTicket(tid,binding_id,price.price_version,scope_key)
            return ticket
        except SQLAlchemyError:raise AccountingDenied() from None
    @staticmethod
    def _ticket(c,t):
        if type(t) is not SpecialistTicket or not _pin(t.dispatch_id,32) or not _pin(t.scope_key,64):raise AccountingDenied('invalid')
        r=c.execute(select(R).where(R.c.id==t.dispatch_id)).mappings().one_or_none()
        if not r or (r['binding_key'],r['price_version'],r['scope_key'])!=(t.binding_id,t.price_version,t.scope_key):raise AccountingDenied('invalid')
        return r
    def dispatch(self,ticket):
        try:
            with self.engine.begin() as c:
                now,_=self._lock(c);r=self._ticket(c,ticket)
                if r['state']!='reserved' or r['expires_ms']<=now:raise AccountingDenied('duplicate')
                c.execute(update(R).where(R.c.id==ticket.dispatch_id).values(state='dispatched',dispatched_ms=now))
        except SQLAlchemyError:raise AccountingDenied() from None
    def abort(self,ticket):
        try:
            with self.engine.begin() as c:
                now,_=self._lock(c);r=self._ticket(c,ticket)
                if r['state']=='reserved':c.execute(update(R).where(R.c.id==ticket.dispatch_id).values(state='void',completed_ms=now,billed_requests=0,actual_cost=0))
                elif r['state']=='dispatched':c.execute(update(R).where(R.c.id==ticket.dispatch_id).values(state='unknown'))
        except SQLAlchemyError:raise AccountingDenied() from None
    @staticmethod
    def _usage_values(c,r,u):
        if type(u) is not SpecialistUsage or not _pin(u.dispatch_id,32) or u.dispatch_id!=r['id'] or u.price_version!=r['price_version'] or type(u.billed_requests) is not int or u.billed_requests not in (0,1) or type(u.charged_micros) is not int or not 0<=u.charged_micros<=r['maximum_cost'] or (u.billed_requests==0 and u.charged_micros!=0) or not _pin(u.invoice_evidence_sha256,64):
            raise AccountingDenied('usage')
        # An exact per-dispatch reviewed receipt cannot settle two rows.
        if SpecialistRequestAccounting._count(c,R.c.invoice_evidence_sha256==u.invoice_evidence_sha256):raise AccountingDenied('usage')
        return {'billed_requests':u.billed_requests,'actual_cost':u.charged_micros,'invoice_evidence_sha256':u.invoice_evidence_sha256}
    def settle(self,ticket,usage):
        invalid=False
        try:
            with self.engine.begin() as c:
                now,_=self._lock(c);r=self._ticket(c,ticket)
                if r['state']!='dispatched':raise AccountingDenied('duplicate')
                try:v=self._usage_values(c,r,usage)
                except AccountingDenied:
                    c.execute(update(R).where(R.c.id==ticket.dispatch_id).values(state='unknown'));invalid=True
                else:c.execute(update(R).where(R.c.id==ticket.dispatch_id).values(state='settled',completed_ms=now,**v))
        except SQLAlchemyError:raise AccountingDenied() from None
        if invalid:raise AccountingDenied('usage')
    def reconcile(self,dispatch_id,*,usage=None,charge_maximum=False,operator_confirmed=False):
        # Offline issued exact invoice reconciliation only, not public API
        # approval or model output authority. Alternative explicit max
        # charge preserves conservative cost without inventing count.
        if operator_confirmed is not True or not _pin(dispatch_id,32) or type(charge_maximum) is not bool or charge_maximum==(usage is not None):raise AccountingDenied('invalid')
        try:
            with self.engine.begin() as c:
                now,_=self._lock(c,require_policy=False);r=c.execute(select(R).where(R.c.id==dispatch_id)).mappings().one_or_none()
                if not r or r['state']!='unknown':raise AccountingDenied('invalid')
                v={'actual_cost':r['maximum_cost']} if charge_maximum else self._usage_values(c,r,usage)
                c.execute(update(R).where(R.c.id==dispatch_id).values(state='max_charge' if charge_maximum else 'settled',completed_ms=now,**v))
        except SQLAlchemyError:raise AccountingDenied() from None
    def reconfigure(self,limits,*,operator_confirmed=False):
        if operator_confirmed is not True or type(limits) is not SpecialistLimits:raise AccountingDenied('invalid')
        new=SpecialistLimits.model_validate_json(limits.model_dump_json())
        try:
            with self.engine.begin() as c:
                _,currency=self._lock(c,require_policy=False);key=c.scalar(select(S.c.policy_key).where(S.c.id==1))
                if key not in (None,self.policy_key) or self._count(c,R.c.state.in_(OPEN)) or (new.allow_specialist and currency not in (None,new.currency)):raise AccountingDenied('configuration')
                if new.allow_specialist and self._cost(c)>new.total_micros:raise AccountingDenied('budget')
                c.execute(update(S).where(S.c.id==1).values(policy_key=_digest('specialist-request-limits-v1',new.model_dump_json())))
        except SQLAlchemyError:raise AccountingDenied() from None
