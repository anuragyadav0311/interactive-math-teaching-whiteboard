"""Content-free shared provider reservations. No route, credential or network.

The singleton UPDATE is the first decision read/write transaction lock in
both supported databases (SQLite write lock / PostgreSQL row lock). All
admission, dispatch and terminal accounting decisions use the same lock.
The database clock high-water mark prevents backward clock cap resets.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import logging
import re
import threading
import time
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import Field, StringConstraints, model_validator
from sqlalchemy import case, func, select, text, update
from sqlalchemy.exc import SQLAlchemyError

from app.assistance.contracts import StrictModel, _pairs, _nonfinite
from app.database.models import ProviderAccountingState, ProviderReservation

S = ProviderAccountingState.__table__
R = ProviderReservation.__table__
OPEN = ('reserved','dispatched','unknown')
MAX_LEDGER_ROWS = 100_000  # Never discard spend, idempotency or unknown invoices.
CAPACITY_WARNING_ROWS = 80_000
CAPACITY_CRITICAL_ROWS = 95_000
CAPACITY_NOTICE_INTERVAL_SECONDS = 3600
MAX_GLOBAL_UTC_DAY_ADMISSIONS = 1440
CAPACITY_STATES = ('reserved','dispatched','unknown','settled','void','max_charge')
_capacity_logger = logging.getLogger(__name__)


def capacity_level(total):
    if type(total) is not int or total<0:raise AccountingDenied('invalid')
    if total>=MAX_LEDGER_ROWS:return 'blocked'
    if total>=CAPACITY_CRITICAL_ROWS:return 'critical'
    if total>=CAPACITY_WARNING_ROWS:return 'warning'
    return 'normal'


def capacity_projection(total):
    """Content-free row capacity; not a budget, average load or forecast."""
    level=capacity_level(total);remaining=max(0,MAX_LEDGER_ROWS-total)
    return {'level':level,'rows':total,'remaining_rows':remaining,'maximum_rows':MAX_LEDGER_ROWS,
            'warning_at_rows':CAPACITY_WARNING_ROWS,'critical_at_rows':CAPACITY_CRITICAL_ROWS,
            'full_maximum_utc_admission_days_remaining':remaining//MAX_GLOBAL_UTC_DAY_ADMISSIONS,
            'admission_ceiling_reached':total>=MAX_LEDGER_ROWS,'automatic_rotation':False}


def capacity_snapshot(engine):
    """One consistent read-only aggregate; never lock, expire, purge or rotate.
    All statuses including unknown count toward the immutable row ceiling.
    The operator-only command intentionally returns no per-row/account IDs,
    provider identity, invoice, model, scope, room, content or credentials.
    """
    if engine.dialect.name not in ('sqlite','postgresql'):raise AccountingDenied('configuration')
    try:
        with engine.connect() as conn:
            counts={row[0]:int(row[1]) for row in conn.execute(select(R.c.state,func.count()).group_by(R.c.state))}
        if set(counts)-set(CAPACITY_STATES):raise AccountingDenied('configuration')
        counts={state:counts.get(state,0) for state in CAPACITY_STATES}
        return {**capacity_projection(sum(counts.values())),'counts':counts,'held_rows':sum(counts[k] for k in OPEN),'unknown_rows':counts['unknown'],'read_only':True}
    except SQLAlchemyError:raise AccountingDenied() from None
MINUTE_MS, DAY_MS = 60_000, 86_400_000
Currency = Annotated[str,StringConstraints(pattern=r'^[A-Z]{3}$')]
Version = Annotated[str,StringConstraints(pattern=r'^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$')]
Cost = Annotated[int,Field(ge=0,le=10**12)]
Units = Annotated[int,Field(ge=0,le=32768)]
UnitRate = Annotated[int,Field(ge=0,le=10**6)]

class AccountingDenied(Exception):
    def __init__(self,reason='unavailable'):
        self.reason=reason
        super().__init__('Provider admission or accounting unavailable.')

class ProviderLimits(StrictModel):
    allow_hosted: bool = False
    currency: Currency | None = None
    owner_per_minute: Annotated[int,Field(ge=1,le=2)] = 2
    owner_per_day: Annotated[int,Field(ge=1,le=120)] = 30
    global_per_minute: Annotated[int,Field(ge=1,le=8)] = 8
    global_per_day: Annotated[int,Field(ge=1,le=MAX_GLOBAL_UTC_DAY_ADMISSIONS)] = 120
    global_concurrency: Annotated[int,Field(ge=1,le=2)] = 2
    owner_daily_micros: Cost = 0
    global_daily_micros: Cost = 0
    total_micros: Cost = 0
    @model_validator(mode='after')
    def bounds(self):
        if (self.owner_per_minute>self.global_per_minute or self.owner_per_day>self.global_per_day or
            self.owner_daily_micros>self.global_daily_micros or self.global_daily_micros>self.total_micros or
            self.allow_hosted and self.currency is None or not self.allow_hosted and (self.owner_daily_micros or self.global_daily_micros or self.total_micros)):
            raise ValueError('Inconsistent provider limits.')
        return self

class MeteredPrice(StrictModel):
    """Operator-reviewed upper bounds and conservative integer micro-unit tariff.

    The exact gateway must enforce these bounds before making its vendor call.
    No claim that a declaration alone proves a real supplier price or entitlement.
    """
    contract: Literal['inkplot-metering-v1']
    currency: Currency
    price_version: Version
    max_input: Annotated[int,Field(ge=1,le=32768)]
    max_output: Annotated[int,Field(ge=1,le=32768)]
    max_image: Units = 0
    input_rate: UnitRate
    output_rate: UnitRate
    image_rate: UnitRate = 0
    operator_metering_approved: Literal[True]
    @model_validator(mode='before')
    @classmethod
    def explicit_approval(cls,value):
        if type(value) is not dict or value.get('operator_metering_approved') is not True:raise ValueError('Explicit metering approval required.')
        return value
    @property
    def max_cost(self):
        return self.max_input*self.input_rate+self.max_output*self.output_rate+self.max_image*self.image_rate

class UsageReceipt(StrictModel):
    dispatch_id: Annotated[str,StringConstraints(pattern=r'^[a-f0-9]{32}$')]
    price_version: Version
    input_units: Units
    output_units: Units
    image_units: Units

@dataclass(frozen=True)
class ProviderBinding:
    mode: Literal['hosted','same_host']
    binding_key: str
    model_id: str
    model_revision: str
    source: Literal['image','ink','word_problem']
    price: MeteredPrice | None = None
    def __post_init__(self):
        if (self.mode not in ('hosted','same_host') or self.source not in ('image','ink','word_problem') or
            not re.fullmatch(r'[a-f0-9]{64}',self.binding_key) or not 1<=len(self.model_id)<=120 or not 1<=len(self.model_revision)<=96 or
            any(ord(c)<32 or ord(c)>126 for c in self.model_id+self.model_revision) or self.mode=='same_host' and self.price is not None):
            raise AccountingDenied('invalid')

@dataclass(frozen=True)
class ProviderTicket:
    id: str
    scope_key: str
    binding_key: str
    mode: str
    price_version: str
    def metered_envelope(self,price:MeteredPrice):
        if price.price_version!=self.price_version or self.mode!='hosted':raise AccountingDenied('invalid')
        return {'contract':price.contract,'dispatch_id':self.id,'price_version':price.price_version,
                'currency':price.currency,'max_input_units':price.max_input,'max_output_units':price.max_output,
                'max_image_units':price.max_image,'maximum_micros':price.max_cost}


def _digest(*values):
    return hashlib.sha256(json.dumps(values,separators=(',',':'),ensure_ascii=True).encode()).hexdigest()


def _clock(conn):
    # Read after acquisition, not PostgreSQL transaction-start timestamp.
    return int(conn.scalar(text("SELECT CAST(EXTRACT(EPOCH FROM clock_timestamp())*1000 AS BIGINT)" if conn.dialect.name=='postgresql' else "SELECT CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)")))


def load_provider_limits(raw):
    if raw in (None,''):return ProviderLimits()
    try:
        if type(raw) is not str or not 0<len(raw.encode())<=4096:raise ValueError()
        json.loads(raw,object_pairs_hook=_pairs,parse_constant=_nonfinite)
        return ProviderLimits.model_validate_json(raw)
    except Exception:raise AccountingDenied('configuration') from None


class ProviderAccounting:
    """Each instance attaches to the SAME existing application database.

    No persisted content, raw account/room/token or browser request identifiers.
    Unknown dispatched invoices reserve their worst-case amount and concurrency
    pending out-of-band reconciliation. The only safe timeout release is an
    undispatched reservation (the committed dispatch CAS is mandatory).
    """
    def __init__(self,engine,limits:ProviderLimits,*,clock=None):
        if type(limits) is not ProviderLimits:raise AccountingDenied('configuration')
        self.engine=engine;self.limits=ProviderLimits.model_validate_json(limits.model_dump_json());self.clock=clock or _clock
        self.policy_key=_digest("provider-limits-v1",self.limits.model_dump_json())
        self._capacity_notice_lock=threading.Lock()
        self._capacity_notice_level='normal'
        self._capacity_notice_at=0.0

    def _capacity_notice(self,total):
        # Emit after DB transaction exit, not while holding the shared lock.
        # Per-process rate limit only suppresses duplicate operator log lines;
        # never controls admission, changes counters, leaks identities or
        # lets logging failure hide an already committed reservation.
        if total is None:return
        try:
            level=capacity_level(total)
            if level=='normal':return
            now=time.monotonic()
            with self._capacity_notice_lock:
                if level==self._capacity_notice_level and now-self._capacity_notice_at<CAPACITY_NOTICE_INTERVAL_SECONDS:return
                self._capacity_notice_level=level;self._capacity_notice_at=now
            _capacity_logger.warning('action=provider_accounting_capacity level=%s rows=%d maximum_rows=%d remaining_rows=%d review_required=true automatic_rotation=false',level,total,MAX_LEDGER_ROWS,max(0,MAX_LEDGER_ROWS-total))
        except Exception:pass

    def available(self):
        """Read-only current shared accounting readiness, no provider contact."""
        try:
            with self.engine.connect() as conn:
                key=conn.scalar(select(S.c.policy_key).where(S.c.id==1))
                conn.execute(select(R.c.id).limit(1)).first()
                return key in (None,self.policy_key)
        except SQLAlchemyError:return False

    def qualifies(self,binding:ProviderBinding):
        p=binding.price;l=self.limits
        if binding.mode=='same_host':return p is None
        return bool(l.allow_hosted and type(p) is MeteredPrice and p.operator_metering_approved is True and p.currency==l.currency and
                    p.max_cost<=l.owner_daily_micros and p.max_cost<=l.global_daily_micros and p.max_cost<=l.total_micros and
                    (binding.source=='word_problem' or p.max_image>0))

    def _lock(self,conn,*,require_policy=True):
        if conn.dialect.name not in ('sqlite','postgresql'):raise AccountingDenied()
        conn.execute(text('INSERT INTO provider_accounting_state (id,serial,last_epoch_ms) VALUES (1,0,0) ON CONFLICT (id) DO NOTHING'))
        result=conn.execute(update(S).where(S.c.id==1).values(serial=S.c.serial+1))
        if result.rowcount!=1:raise AccountingDenied()
        state=conn.execute(select(S).where(S.c.id==1)).mappings().one()
        if require_policy and state['policy_key'] not in (None,self.policy_key):raise AccountingDenied('configuration')
        now=max(state['last_epoch_ms'],self.clock(conn))
        if type(now) is not int or now<=0:raise AccountingDenied()
        conn.execute(update(S).where(S.c.id==1).values(last_epoch_ms=now,**({'policy_key':self.policy_key} if require_policy and state['policy_key'] is None else {})))
        conn.execute(update(R).where(R.c.state=='reserved',R.c.expires_ms<=now).values(state='void',completed_ms=now,actual_cost=0))
        conn.execute(update(R).where(R.c.state=='dispatched',R.c.expires_ms<=now).values(state='unknown'))
        return now,state['currency']

    @staticmethod
    def _count(conn,*clauses):return conn.scalar(select(func.count()).select_from(R).where(*clauses))
    @staticmethod
    def _cost(conn,*clauses):
        return conn.scalar(select(func.coalesce(func.sum(case((R.c.state.in_(OPEN),R.c.max_cost),else_=func.coalesce(R.c.actual_cost,R.c.max_cost))),0)).where(*clauses))

    def reserve(self,access,request_id,binding:ProviderBinding):
        if not self.qualifies(binding):raise AccountingDenied('budget')
        if type(request_id) is not str or not re.fullmatch(r'[a-f0-9]{32}',request_id):raise AccountingDenied('invalid')
        owner=_digest('provider-owner-v1',access.user_id)
        scope=_digest('provider-scope-v1',access.user_id,access.room_id,access.token_version)
        request=_digest('provider-request-v1',owner,request_id)
        p=binding.price;l=self.limits
        version=p.price_version if p else 'local-resource-v1';currency=p.currency if p else None
        caps=(p.max_input,p.max_output,p.max_image) if p else (0,0,0)
        prices=(p.input_rate,p.output_rate,p.image_rate) if p else (0,0,0)
        maximum=p.max_cost if p else 0
        observed_rows=None
        try:
            with self.engine.begin() as conn:
                now,currency_current=self._lock(conn)
                # Shared DB identity is independent of room, worker or process.
                if self._count(conn,R.c.request_key==request):raise AccountingDenied('duplicate')
                observed_rows=self._count(conn)
                if observed_rows>=MAX_LEDGER_ROWS:raise AccountingDenied('capacity')
                if self._count(conn,R.c.state.in_(OPEN))>=l.global_concurrency or self._count(conn,R.c.state.in_(OPEN),R.c.owner_key==owner):raise AccountingDenied('busy')
                if binding.mode=='same_host' and self._count(conn,R.c.state.in_(OPEN),R.c.mode=='same_host'):raise AccountingDenied('busy')
                # Count all admissions, including revoked/not-dispatched, to
                # prevent cancellation or restart from replenishing rate tokens.
                day=now-now%DAY_MS;recent=R.c.created_ms>now-MINUTE_MS;today=R.c.created_ms>=day
                if (self._count(conn,recent,R.c.owner_key==owner)>=l.owner_per_minute or self._count(conn,today,R.c.owner_key==owner)>=l.owner_per_day or
                    self._count(conn,recent)>=l.global_per_minute or self._count(conn,today)>=l.global_per_day):raise AccountingDenied('busy')
                if p:
                    if currency_current not in (None,currency):raise AccountingDenied('budget')
                    # All outstanding worst-case amounts carry across days.
                    # Today's completed spend also counts, even if admitted yesterday.
                    day_cost=R.c.state.in_(OPEN)|(R.c.completed_ms>=day)
                    if (self._cost(conn,R.c.mode=='hosted')+maximum>l.total_micros or
                        self._cost(conn,R.c.mode=='hosted',day_cost)+maximum>l.global_daily_micros or
                        self._cost(conn,R.c.mode=='hosted',day_cost,R.c.owner_key==owner)+maximum>l.owner_daily_micros):raise AccountingDenied('budget')
                    if currency_current is None:conn.execute(update(S).where(S.c.id==1).values(currency=currency))
                tid=uuid4().hex
                conn.execute(R.insert().values(id=tid,request_key=request,owner_key=owner,scope_key=scope,binding_key=binding.binding_key,
                     model_id=binding.model_id,model_revision=binding.model_revision,source=binding.source,mode=binding.mode,price_version=version,
                     currency=currency,max_input=caps[0],max_output=caps[1],max_image=caps[2],input_rate=prices[0],output_rate=prices[1],image_rate=prices[2],
                     max_cost=maximum,state='reserved',created_ms=now,expires_ms=now+90_000))
                ticket=ProviderTicket(tid,scope,binding.binding_key,binding.mode,version)
            # Only claim the additional row after the transaction commits.
            observed_rows+=1
            return ticket
        except SQLAlchemyError:raise AccountingDenied() from None
        finally:self._capacity_notice(observed_rows)

    @staticmethod
    def _ticket_row(conn,ticket):
        if type(ticket) is not ProviderTicket:raise AccountingDenied('invalid')
        row=conn.execute(select(R).where(R.c.id==ticket.id)).mappings().one_or_none()
        if not row or (row['scope_key'],row['binding_key'],row['mode'],row['price_version'])!=(ticket.scope_key,ticket.binding_key,ticket.mode,ticket.price_version):raise AccountingDenied('invalid')
        return row

    def dispatch(self,ticket):
        try:
            with self.engine.begin() as conn:
                now,_=self._lock(conn);row=self._ticket_row(conn,ticket)
                if row['state']!='reserved' or row['expires_ms']<=now:raise AccountingDenied('duplicate')
                conn.execute(update(R).where(R.c.id==ticket.id).values(state='dispatched',dispatched_ms=now))
        except SQLAlchemyError:raise AccountingDenied() from None

    def abort(self,ticket):
        """No known successful receipt. Never release an uncertain dispatch."""
        try:
            with self.engine.begin() as conn:
                now,_=self._lock(conn);row=self._ticket_row(conn,ticket)
                if row['state']=='reserved':conn.execute(update(R).where(R.c.id==ticket.id).values(state='void',completed_ms=now,actual_cost=0))
                elif row['state']=='dispatched':conn.execute(update(R).where(R.c.id==ticket.id).values(state='unknown'))
        except SQLAlchemyError:raise AccountingDenied() from None

    @staticmethod
    def _usage_values(row,usage):
        try:
            u=UsageReceipt.model_validate(usage)
            units=(u.input_units,u.output_units,u.image_units)
            if u.dispatch_id!=row['id'] or u.price_version!=row['price_version'] or row['source']=='word_problem' and u.image_units!=0 or any(a>b for a,b in zip(units,(row['max_input'],row['max_output'],row['max_image']))):raise ValueError()
            cost=sum(a*b for a,b in zip(units,(row['input_rate'],row['output_rate'],row['image_rate'])))
            if cost>row['max_cost']:raise ValueError()
            return dict(actual_input=units[0],actual_output=units[1],actual_image=units[2],actual_cost=cost)
        except Exception:raise AccountingDenied('usage') from None

    def settle(self,ticket,usage=None):
        # Validate actual bounds, price version and dispatch identity. For
        # confirmed local-only work there is no monetary invoice to reconcile.
        invalid=False
        try:
            with self.engine.begin() as conn:
                now,_=self._lock(conn);row=self._ticket_row(conn,ticket)
                if row['state']!='dispatched':raise AccountingDenied('duplicate')
                try:values=self._usage_values(row,usage) if row['mode']=='hosted' else {'actual_cost':0} if usage is None else self._usage_values(row,usage)
                except AccountingDenied:
                    conn.execute(update(R).where(R.c.id==ticket.id).values(state='unknown'));invalid=True
                else:conn.execute(update(R).where(R.c.id==ticket.id).values(state='settled',completed_ms=now,**values))
        except SQLAlchemyError:raise AccountingDenied() from None
        if invalid:raise AccountingDenied('usage')

    def reconfigure(self,limits:ProviderLimits,*,operator_confirmed=False):
        """Explicit offline operator policy rotation; old replicas fail closed.

        Never resets currency, historical spend, rate counters or idempotency.
        Refuses while any request is live or requires reconciliation.
        """
        if operator_confirmed is not True or type(limits) is not ProviderLimits:raise AccountingDenied('invalid')
        next_limits=ProviderLimits.model_validate_json(limits.model_dump_json())
        try:
            with self.engine.begin() as conn:
                _,currency=self._lock(conn,require_policy=False)
                current=conn.scalar(select(S.c.policy_key).where(S.c.id==1))
                if current not in (None,self.policy_key) or self._count(conn,R.c.state.in_(OPEN)) or currency not in (None,next_limits.currency) and next_limits.allow_hosted:raise AccountingDenied('configuration')
                if next_limits.allow_hosted and self._cost(conn,R.c.mode=='hosted')>next_limits.total_micros:raise AccountingDenied('budget')
                conn.execute(update(S).where(S.c.id==1).values(policy_key=_digest('provider-limits-v1',next_limits.model_dump_json())))
        except SQLAlchemyError:raise AccountingDenied() from None

    def reconcile(self,dispatch_id,*,usage=None,charge_maximum=False,operator_confirmed=False):
        """Trusted offline operator path only; never called from teacher routes.

        Confirm against actual approved gateway/provider invoice or explicitly
        take its entire reserved amount. No automatic retry, reset, or guessed
        usage. Terminal records cannot be reconciled twice.
        """
        if operator_confirmed is not True or type(dispatch_id) is not str or not re.fullmatch(r'[a-f0-9]{32}',dispatch_id) or type(charge_maximum) is not bool or charge_maximum==(usage is not None):raise AccountingDenied('invalid')
        try:
            with self.engine.begin() as conn:
                now,_=self._lock(conn,require_policy=False);row=conn.execute(select(R).where(R.c.id==dispatch_id)).mappings().one_or_none()
                if not row or row['state']!='unknown':raise AccountingDenied('invalid')
                values={'actual_cost':row['max_cost']} if charge_maximum else self._usage_values(row,usage)
                conn.execute(update(R).where(R.c.id==dispatch_id).values(state='max_charge' if charge_maximum else 'settled',completed_ms=now,**values))
        except SQLAlchemyError:raise AccountingDenied() from None
