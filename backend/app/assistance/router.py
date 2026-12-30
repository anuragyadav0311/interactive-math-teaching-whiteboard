"""Private v1 transport. S2 typed preparation and S3 checked algebra are opt-in.

Authenticate before any body parsing. Stream a small capped JSON body, return
only constant error codes/messages; Pydantic errors may contain raw input or
attacker-controlled field names so must never be echoed by the generic handler.
"""
from __future__ import annotations

import asyncio
import math
import time
import threading
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect
from starlette.responses import JSONResponse, Response

from app.assistance.access import authorize_live_owner
from app.assistance.contracts import (
    MAX_BODY_BYTES, DraftSnapshot, parse_request, ReadingReady, Clarification,
    Failure, ProposedReading, TrustedProvenance, InterpretRequest, VerifyRequest, PreviewRequest, ExactChecked,
    PlotOnly, NoSuitableGraph, RecheckRequest, CheckReceipt,
)
from app.assistance.executor import QueueFull
from app.assistance.flags import load_assistance_flags
from app.assistance.provider_config import OperatorProviderState
from app.assistance.hosted_visual import HostedVisualRuntime, HostedVisualError, MAX_HOSTED_BODY, MAX_SEMANTIC_BODY, parse_semantic_request, parse_request as parse_hosted_visual
from app.assistance.same_host_visual import SameHostRuntime
from app.assistance.exact import GRAMMAR_VERSION
from app.assistance.symbolic import ENGINE_VERSION
from app.assistance.checker import CHECKER_VERSION, FRAC, SYMPY
from app.assistance.plot import PLOT_VERSION, backend_spec,verify_native,PlotError
from app.assistance.recheck import RECHECK_VERSION
from app.graphs.validate import validate_graph_spec
from app.graph3d.validate import validate_scene_spec
from app.core import limits
from app.assistance.state import AssistanceError, PrivateScope, assistance_store, unavailable, busy
from app.auth.dependencies import bearer_scheme
from app.database import session

router = APIRouter(prefix="/rooms/{room_id}/assistance/v1", tags=["private assistance"])
BODY_TIMEOUT_SECONDS = 5
_PRIVATE_HEADERS = {"Cache-Control": "private, no-store", "Pragma": "no-cache", "Vary": "Authorization"}


def _error(status, code, message):
    return JSONResponse({"detail":{"code":code,"message":message}}, status_code=status, headers=_PRIVATE_HEADERS)


def _auth(room_id: str, credential: HTTPAuthorizationCredentials | None):
    with session.SessionLocal() as db:
        return authorize_live_owner(db, room_id, credential)


async def _read(request: Request, max_bytes=MAX_BODY_BYTES) -> bytes:
    if request.url.query:
        raise AssistanceError(422,"ASSISTANCE_INVALID_REQUEST","Submit private request fields in the JSON body only.")
    if request.headers.get("content-type","").split(";",1)[0].strip().lower() != "application/json":
        raise AssistanceError(415,"ASSISTANCE_INVALID_CONTENT_TYPE","JSON content is required.")
    if request.headers.get("content-encoding","identity").strip().lower() != "identity":
        raise AssistanceError(415,"ASSISTANCE_INVALID_CONTENT_TYPE","Compressed requests are not supported.")
    size = request.headers.get("content-length")
    if size is not None:
        if not size.isascii() or not size.isdecimal():
            raise AssistanceError(422,"ASSISTANCE_INVALID_REQUEST","Invalid request length.")
        if len(size) > 10 or int(size) > max_bytes:
            raise AssistanceError(413,"ASSISTANCE_TOO_LARGE","The private request exceeds its size limit.")
    body = bytearray()
    try:
        async with asyncio.timeout(BODY_TIMEOUT_SECONDS):
            async for chunk in request.stream():
                if len(body)+len(chunk) > max_bytes:
                    raise AssistanceError(413,"ASSISTANCE_TOO_LARGE","The private request exceeds its size limit.")
                body.extend(chunk)
    except TimeoutError:
        raise AssistanceError(408,"ASSISTANCE_BODY_TIMEOUT","Private request delivery timed out.") from None
    return bytes(body)


def _perform(action, room_id, credential, original, payload):
    # Body delivery is asynchronous. Re-read auth, ownership, admission and
    # lifecycle after it, in a fresh session, before touching private records.
    access = _auth(room_id, credential)
    if access != original:
        raise AssistanceError(403,"ASSISTANCE_AUTHORITY_CHANGED","Private access changed.")
    assistance_store.enforce_core()
    scope = PrivateScope.from_access(access, payload.tab_scope)
    if action == "status":
        return assistance_store.status(scope, payload.target())
    if action == "cancel":
        return assistance_store.cancel(scope, payload.target())
    # No placeholder success and no job allocation. A real executor/verified
    # placement must be connected in its own later batch.
    raise unavailable()


def _exact_access(room_id,credential,original,payload):
    access=_auth(room_id,credential)
    if access!=original:
        raise AssistanceError(403,"ASSISTANCE_AUTHORITY_CHANGED","Private access changed.")
    flags=load_assistance_flags()
    if (not flags.exact or not isinstance(payload,(InterpretRequest,VerifyRequest,PreviewRequest)) or
        isinstance(payload,VerifyRequest) and not flags.checked or
        isinstance(payload,PreviewRequest) and (not flags.plot or payload.operation!="create_graph" and not flags.checked) or
        payload.source.kind!="typed" or payload.operation in ("word_problem",) or
        isinstance(payload,VerifyRequest) and payload.operation=="create_graph"):
        raise unavailable()
    if payload.source.origin not in ("synthetic","teacher_authored"):
        raise AssistanceError(403,"ASSISTANCE_SOURCE_DISALLOWED","This source is not approved for private interpretation.")
    return PrivateScope.from_access(access,payload.tab_scope)


def _prepared_reading(payload):
    return ProposedReading(operation=payload.operation,variables=payload.variables,domain=payload.domain,
        assumptions=payload.assumptions,units=payload.units,evaluation_point=payload.evaluation_point,
        expressions=[payload.source.text],uncertain_spans=[])


def _matches_prepared(payload,data):
    point=None if payload.evaluation_point is None else payload.evaluation_point.model_dump(mode="json")
    return (data.get("original")==payload.source.text and data.get("variables")==payload.variables and
            data.get("operation")==payload.operation and data.get("domain")==payload.domain.model_dump(mode="json") and
            data.get("evaluation_point")==point and data.get("grammar_version")==GRAMMAR_VERSION and data.get("engine_version")==ENGINE_VERSION)


def _checked_outcome(payload,data):
    reading=payload.confirmed_reading
    if (not _matches_prepared(payload,data) or data.get("checker_version")!=CHECKER_VERSION or
        data.get("units")!=[u.model_dump(mode="json") for u in payload.units]):
        return Failure(status="conflicting_checks",reason="conflicting_checks",reading=reading)
    claims,checks,steps=data.get("claims"),data.get("checks"),data.get("steps")
    if not isinstance(claims,list) or not isinstance(checks,list) or not isinstance(steps,list) or not 1<=len(claims)<=24 or len(checks)!=len(claims) or len(steps)>24:
        raise ValueError("Invalid worker evidence.")
    kinds=[c.get("kind") if isinstance(c,dict) else None for c in claims]
    operation=payload.operation
    if operation in ("solve","solve_and_graph") and kinds!=["exact_set"] or \
        operation=="evaluate" and kinds!=["exact_value"] or \
        operation=="simplify" and kinds not in (["exact_value"],["exact_relation"]) or \
        operation=="differentiate" and kinds!=["exact_relation"] or \
        operation=="critical_points" and (kinds[0]!="exact_set" or any(k!="critical_point" for k in kinds[1:])):
        raise ValueError("Unexpected checked claim family.")
    primaries={"exact_set":"completeness","critical_point":"classification",
        "exact_value":"substitution" if operation=="evaluate" else "identity",
        "exact_relation":"derivative" if operation=="differentiate" else "identity"}
    if any(c.get("check_type")!=primaries.get(c.get("kind")) for c in claims):
        raise ValueError("Unexpected primary proof for claim family.")
    ids=[uuid4().hex for _ in claims]
    wired=[];receipts=[]
    for cid,claim,group in zip(ids,claims,checks):
        if not isinstance(claim,dict) or "claim_id" in claim or "units" in claim or not isinstance(group,list):
            raise ValueError("Invalid worker evidence.")
        wired.append({**claim,"claim_id":cid,"units":[u.model_dump(mode="json") for u in payload.units]})
        # Worker-independent claim types require both a rational/rule oracle
        # and symbolic engine check. Classification additionally requires
        # independently substituted coordinates. IDs are minted here, not by
        # a provider or worker-supplied metadata.
        proof=set()
        for check in group:
            if not isinstance(check,dict) or set(check)!={"check_type","engine_version"}:
                raise ValueError("Invalid worker evidence.")
            engine=check["engine_version"]
            family=FRAC if isinstance(engine,str) and (engine==FRAC or engine.startswith(FRAC+"/")) else SYMPY if isinstance(engine,str) and (engine==SYMPY or engine.startswith(SYMPY+"/")) else None
            if family is None:raise ValueError("Invalid worker evidence.")
            proof.add((check["check_type"],family))
            receipts.append({**check,"claim_id":cid,"check_id":uuid4().hex})
        primary=claim.get("check_type")
        required={(primary,FRAC),(primary,SYMPY)}
        if claim.get("kind")=="critical_point":
            required={("classification",FRAC),("substitution",FRAC),("substitution",SYMPY)}
        if claim.get("kind")=="exact_set" and claim.get("set_kind")=="finite":
            required.add(("substitution",FRAC))
            if payload.operation in ("solve","solve_and_graph"):required.add(("substitution",SYMPY))
        if not required<=proof:raise ValueError("Missing independent mathematical evidence.")
    linked=[]
    for step in steps:
        if not isinstance(step,dict) or set(step)!={"before","after","explanation","claim_index"} or type(step["claim_index"]) is not int or not 0<=step["claim_index"]<len(ids):
            raise ValueError("Invalid checked step.")
        linked.append({**{k:v for k,v in step.items() if k!="claim_index"},"claim_ids":[ids[step["claim_index"]]]})
    return ExactChecked.model_validate({"status":"exact_checked","reading":reading,"claims":wired,
                                        "steps":linked,"receipts":receipts,"plot":None})


def _plot_result(payload,result,started,expected_claims):
    reading=payload.confirmed_reading
    provenance=None
    outcome=Failure(status="timeout" if result.get("status")=="timeout" else "error",reading=reading)
    if result.get("status")=="unsupported":
        outcome=NoSuitableGraph(status="no_suitable_graph",reading=reading,reason="resource_limit" if str(result.get("reason", "")).startswith("LIMIT_") else "unsupported_family")
    if result.get("status")=="plot_complete":
        try:
            data=result["prepared"]
            if (not _matches_prepared(payload,data) or data.get("units")!=[u.model_dump(mode="json") for u in payload.units] or
                data.get("checker_version")!=CHECKER_VERSION or data.get("plot_version")!=PLOT_VERSION or data.get("choice")!=payload.choice):
                raise ValueError("Mismatched plot preparation.")
            # The actual admitted same-tab checked parent is the authority, not
            # arbitrary client evidence. Require deterministic S3 rerun claims
            # to match its exact mathematical content before accepting a plot.
            actual=result["checked_claims"]
            if actual is not None:
                if not isinstance(actual,list) or any(not isinstance(c,dict) for c in actual):raise ValueError("Invalid checked claims.")
                actual=[{k:v for k,v in c.items() if v is not None} for c in actual]
            if actual!=expected_claims:raise ValueError("Conflicting checked parent.")
            proposal=result["proposal"]
            if proposal["status"]=="plotted":
                plot=proposal["plot"]
                if not isinstance(plot,dict) or plot.get("view_x") is None or plot.get("view_y") is None:
                    raise ValueError("Incomplete plot.")
                outcome=PlotOnly.model_validate({"status":"plot_only","reading":reading,"plot":plot,
                    "receipts":[{"check_id":uuid4().hex,"claim_id":None,"check_type":"plot_validation","engine_version":PLOT_VERSION}]})
                # Reapply ordinary runtime ceilings in the API process too;
                # the isolated worker deliberately does not inherit deployment env.
                spec=backend_spec(outcome.plot.model_dump(mode="json",exclude_none=True))
                errors=validate_graph_spec(spec) if outcome.plot.kind=="2d" else validate_scene_spec(spec)
                if errors:outcome=NoSuitableGraph(status="no_suitable_graph",reading=reading,reason="native_validation")
                else:
                    try:verify_native(outcome.plot.model_dump(mode="json",exclude_none=True),spec)
                    except PlotError as error:
                        outcome=NoSuitableGraph(status="no_suitable_graph",reading=reading,reason="precision_loss" if error.args[0]=="precision_loss" else "native_validation")
            elif proposal["status"]=="no_suitable_graph":
                outcome=NoSuitableGraph(status="no_suitable_graph",reading=reading,reason=proposal["reason"])
            else:raise ValueError("Invalid plot outcome.")
            provenance=TrustedProvenance(grammar_version=GRAMMAR_VERSION,engine_version=PLOT_VERSION,
                elapsed_ms=int((time.monotonic()-started)*1000))
        except (ValueError,TypeError,KeyError,ValidationError):
            outcome=Failure(status="conflicting_checks",reason="conflicting_checks",reading=reading)
    return outcome,provenance


def _finish_plot(scope,target,room_id,credential,payload,result,started,expected_claims):
    outcome,provenance=_plot_result(payload,result,started,expected_claims)
    def authorize():
        return PrivateScope.from_access(_auth(room_id,credential),payload.tab_scope)
    return assistance_store.finish(scope,target,outcome,authorize,provenance=provenance)


def _exact_result(payload,result,started):
    # S2 preparation and S3 verification are different explicit operations.
    status=result.get("status")
    provenance=None
    verified=isinstance(payload,VerifyRequest)
    reading=payload.confirmed_reading if verified else None
    if status=="prepared" and not verified:
        if not _matches_prepared(payload,result["prepared"]):
            outcome=Failure(status="error")
        else:
            outcome=ReadingReady(status="reading_ready",reading=_prepared_reading(payload))
            provenance=TrustedProvenance(grammar_version=GRAMMAR_VERSION,engine_version=ENGINE_VERSION,
                elapsed_ms=int((time.monotonic()-started)*1000))
    elif status=="checked" and verified:
        try:
            outcome=_checked_outcome(payload,result["checked"])
        except (ValueError,TypeError,KeyError,ValidationError):
            outcome=Failure(status="conflicting_checks",reason="conflicting_checks",reading=reading)
        if outcome.status=="exact_checked":
            provenance=TrustedProvenance(grammar_version=GRAMMAR_VERSION,engine_version=CHECKER_VERSION,
                elapsed_ms=int((time.monotonic()-started)*1000))
    elif status in ("unsupported","clarification_needed","unresolved","conflicting_checks"):
        reason=result.get("reason")
        missing={"DOMAIN_REQUIRED":"Specify a supported real domain.","VARIABLES_REQUIRED":"Specify the variables explicitly.",
                 "AMBIGUOUS_NOTATION":"Write the full exponent as x^23. Use * for multiplication.",
                 "EQUALITY_REQUIRED":"Enter both sides of the equation.","EXPLICIT_ORIENTATION_REQUIRED":"Specify the graph orientation.",
                 "ASSUMPTIONS_REQUIRED":"Use explicit supported real-domain notation instead of free-form assumptions.",
                 "EVALUATION_POINT_REQUIRED":"Specify the exact evaluation point for the declared variable.",
                 "ANGLE_UNITS":"Supported trigonometric identities use radians; explicitly convert degrees."}
        if reason in missing:
            outcome=Clarification(status="clarification_needed",reading=reading,missing=[missing[reason]])
        elif verified and status=="unresolved" and reason in ("undefined","domain_not_established","unsupported_set"):
            outcome=Failure(status="unresolved",reason=reason,reading=reading)
        elif verified and status=="conflicting_checks":
            outcome=Failure(status="conflicting_checks",reason="conflicting_checks",reading=reading)
        else:
            outcome=Failure(status="unsupported",reading=reading,reason=reason if reason in ("unsupported_family","resource_limit") else None)
    else:
        outcome=Failure(status="timeout" if status=="timeout" else "error",reading=reading)
    return outcome,provenance


def _finish_exact(scope,target,room_id,credential,payload,result,started):
    outcome,provenance=_exact_result(payload,result,started)
    def authorize():
        return PrivateScope.from_access(_auth(room_id,credential),payload.tab_scope)
    return assistance_store.finish(scope,target,outcome,authorize,provenance=provenance)


async def _exact_route(request,room_id,credential,original,payload):
    scope=await run_in_threadpool(_exact_access,room_id,credential,original,payload)
    # After the asynchronous authority check, do bounded store admission and
    # executor submission in this event-loop turn. An identical request must
    # not observe a pending receipt between failed queue admission and rollback.
    # No DB, symbolic work or blocking IO in begin().
    is_verify=isinstance(payload,VerifyRequest)
    is_plot=isinstance(payload,PreviewRequest)
    executor=request.app.state.symbolic_executor
    snapshot,created=assistance_store.begin(scope,payload,uses_exact=True,
        uses_checked=is_verify or is_plot and payload.operation!="create_graph",uses_plot=is_plot,
        admission_allowed=(executor.available if not payload.assumptions else None))
    if not created:return snapshot
    target=snapshot.target()
    started=time.monotonic()
    expected_claims=None
    if is_plot and payload.operation!="create_graph":
        try:
            parent=assistance_store.status(scope,payload.target)
            if parent.outcome.status!="exact_checked":raise ValueError("Missing checked parent.")
            expected_claims=[c.model_dump(mode="json",exclude={"claim_id","units"},exclude_none=True) for c in parent.outcome.claims]
        except (AssistanceError,ValueError):
            assistance_store.abandon_pending(scope,target)
            raise
    raw={"text":payload.source.text,"operation":payload.operation,"variables":payload.variables,
         "action":"plot" if is_plot else "check" if is_verify else "prepare",
         "units":[u.model_dump(mode="json") for u in payload.units],
         "evaluation_point":None if payload.evaluation_point is None else payload.evaluation_point.model_dump(mode="json"),
         "domain":payload.domain.model_dump(mode="json"),
         "plot_cap":min(512,limits.GRAPH_MAX_EXPRESSION_CHARS),
         "plot_literal":min(10**12,math.floor(limits.GRAPH_MAX_NUMERIC_LITERAL)) if math.isfinite(limits.GRAPH_MAX_NUMERIC_LITERAL) else 0}
    if is_plot:raw["choice"]=payload.choice
    async def complete(result):
        try:
            if is_plot:
                await run_in_threadpool(_finish_plot,scope,target,room_id,credential,payload,result,started,expected_claims)
            else:
                await run_in_threadpool(_finish_exact,scope,target,room_id,credential,payload,result,started)
        except Exception:
            # Never leave a hidden pending job after an unexpected completion
            # failure, or expose raw exception strings.
            assistance_store.abandon_pending(scope,target)
    try:
        if payload.assumptions:
            await complete({"status":"unsupported","reason":"ASSUMPTIONS_REQUIRED"})
            return assistance_store.status(scope,target)
        executor.submit(raw,lambda:assistance_store.is_pending(scope,target),complete)
    except QueueFull:
        assistance_store.abandon_pending(scope,target)
        raise busy() from None
    except BaseException:
        assistance_store.abandon_pending(scope,target)
        raise
    return snapshot



def _claims(outcome):
    return [c.model_dump(mode="json",exclude={"claim_id","units"},exclude_none=True) for c in outcome.claims]


def _finish_recheck(scope,target,room_id,credential,payload,result,started,context):
    # Previous result was captured in the same bounded store critical section
    # as retirement. Never accept a client's claim, plot or model opinion.
    reading=_prepared_reading(payload)
    base=payload.model_dump(mode="python",exclude={"target","reason","teacher_comment","complex_requested"})
    previous=context.previous.outcome
    disposition,method,detail="ambiguous","none","error"
    outcome=Failure(status="error",reading=reading)
    provenance=None
    if payload.reason=="reading":
        if payload.complex_requested:
            outcome=Failure(status="unsupported",reason="unsupported_family",reading=reading)
            detail="complex_unsupported"
        else:
            typed=InterpretRequest.model_validate({**base,"kind":"interpret"})
            outcome,provenance=_exact_result(typed,result,started)
            if outcome.status=="reading_ready":
                disposition="corrected" if context.reading_changed else "unchanged"
                method="reading_comparison";detail="reading_changed" if context.reading_changed else "reading_unchanged"
            elif outcome.status=="timeout":detail="timeout"
            elif outcome.status in ("unsupported","clarification_needed"):detail="clarification"
    elif payload.reason=="calculation":
        if result.get("status")=="timeout":outcome=Failure(status="timeout",reading=reading);detail="timeout"
        elif result.get("status") in ("unsupported","unresolved","clarification_needed"):
            outcome=Failure(status="unresolved",reason="unsupported_set",reading=reading);detail="no_independent_method"
        elif result.get("status")=="recheck_complete" and result.get("version")==RECHECK_VERSION:
            try:
                review=result["review"]
                if review["verdict"]=="unconfirmed":
                    outcome=Failure(status="unresolved",reason="unsupported_set",reading=reading);detail="no_independent_method"
                elif review["verdict"]=="disagreement":raise ValueError("Conflicting independent calculation.")
                elif review["verdict"]=="confirmed":
                    independent=review["method"]
                    expected_methods={"solve":{"polynomial_roots"},"solve_and_graph":{"polynomial_roots"},
                        "differentiate":{"polynomial_derivative","rational_derivative"},"simplify":{"polynomial_identity","rational_identity"},
                        "evaluate":{"polynomial_identity","perfect_rational_value","rational_identity"},
                        "critical_points":{"polynomial_critical_points"}}.get(payload.operation,set())
                    if independent not in expected_methods:raise ValueError("Missing independent evidence.")
                    typed=VerifyRequest.model_validate({**base,"kind":"verify","target":payload.target,"confirmed_reading":reading})
                    revised=_checked_outcome(typed,review["checked"])
                    if previous.status!="exact_checked":
                        outcome=Failure(status="unresolved",reason="unsupported_set",reading=reading);detail="no_independent_method"
                    else:
                        if revised.status!="exact_checked" or revised.reading!=previous.reading or _claims(revised)!=_claims(previous):raise ValueError("Contradictory checked claims.")
                        extra=[CheckReceipt(check_id=uuid4().hex,claim_id=c.claim_id,check_type=c.check_type,engine_version=RECHECK_VERSION+"/"+independent) for c in revised.claims]
                        outcome=ExactChecked.model_validate({**revised.model_dump(),"receipts":[*revised.receipts,*extra]})
                        disposition,method,detail="unchanged",independent,"agreed"
                else:raise ValueError("Invalid independent evidence.")
            except (ValueError,TypeError,KeyError,ValidationError):
                outcome=Failure(status="conflicting_checks",reason="conflicting_checks",reading=reading)
                disposition,method,detail="disagreement","none","contradiction"
        elif result.get("status")=="conflicting_checks":
            outcome=Failure(status="conflicting_checks",reason="conflicting_checks",reading=reading);disposition,detail="disagreement","contradiction"
    else:
        try:
            if context.graph_authority is None or context.graph_choice is None or previous.status!="plot_only":raise ValueError("Missing graph lineage.")
            authority=context.graph_authority.outcome
            typed=PreviewRequest.model_validate({**base,"kind":"preview","target":context.graph_authority.target(),"confirmed_reading":reading,"choice":context.graph_choice})
            expected=_claims(authority) if authority.status=="exact_checked" else None
            if result.get("status")=="plot_complete" and result["prepared"].get("recheck_version")!=RECHECK_VERSION:raise ValueError("Missing independent graph evidence.")
            outcome,provenance=_plot_result(typed,result,started,expected)
            if outcome.status=="plot_only":
                if outcome.reading!=previous.reading or outcome.plot!=previous.plot:raise ValueError("Contradictory graph bounds or geometry.")
                receipt=CheckReceipt(check_id=uuid4().hex,claim_id=None,check_type="plot_validation",engine_version=RECHECK_VERSION+"/native-graph")
                outcome=PlotOnly.model_validate({**outcome.model_dump(),"receipts":[*outcome.receipts,receipt]})
                disposition,method,detail="unchanged","native_graph","agreed"
            elif outcome.status=="conflicting_checks" or outcome.status=="no_suitable_graph" and outcome.reason in ("conflicting_checks","native_validation"):
                raise ValueError("Conflicting graph evidence.")
            elif outcome.status=="timeout":detail="timeout"
            elif outcome.status=="no_suitable_graph":detail="no_independent_method"
        except (ValueError,TypeError,KeyError,ValidationError):
            outcome=Failure(status="conflicting_checks",reason="conflicting_checks",reading=reading)
            disposition,method,detail="disagreement","none","contradiction"
    if disposition=="unchanged" and method not in ("reading_comparison","none"):
        provenance=TrustedProvenance(grammar_version=GRAMMAR_VERSION,engine_version=RECHECK_VERSION,elapsed_ms=int((time.monotonic()-started)*1000))
    def authorize():return PrivateScope.from_access(_auth(room_id,credential),payload.tab_scope)
    return assistance_store.finish(scope,target,outcome,authorize,provenance=provenance,revision_result=(disposition,method,detail))


async def _recheck_route(request,room_id,credential,original,payload):
    # Independent opt-in flag; no live language model or arbitrary source.
    def access():
        fresh=_auth(room_id,credential)
        if fresh!=original:raise AssistanceError(403,"ASSISTANCE_AUTHORITY_CHANGED","Private access changed.")
        flags=load_assistance_flags()
        if not flags.recheck or not isinstance(payload,RecheckRequest) or payload.source.kind!="typed" or payload.operation=="word_problem" or payload.reason=="calculation" and not flags.checked or payload.reason=="graph" and (not flags.plot or payload.operation!="create_graph" and not flags.checked):raise unavailable()
        if payload.source.origin not in ("synthetic","teacher_authored"):raise AssistanceError(403,"ASSISTANCE_SOURCE_DISALLOWED","This source is not approved for private interpretation.")
        return PrivateScope.from_access(fresh,payload.tab_scope)
    scope=await run_in_threadpool(access)
    executor=request.app.state.symbolic_executor
    contexts=[];graph=payload.reason=="graph";calculation=payload.reason=="calculation"
    immediate=payload.complex_requested or bool(payload.assumptions)
    snapshot,created=assistance_store.begin(scope,payload,uses_exact=True,uses_checked=calculation or graph and payload.operation!="create_graph",uses_plot=graph,
                       admission_allowed=None if immediate else executor.available,recheck_context=contexts)
    if not created:return snapshot
    context=contexts[0];target=snapshot.target();started=time.monotonic()
    raw={"text":payload.source.text,"operation":payload.operation,"variables":payload.variables,
         "action":"recheck_graph" if graph else "recheck_calculation" if calculation else "prepare",
         "units":[u.model_dump(mode="json") for u in payload.units],
         "evaluation_point":None if payload.evaluation_point is None else payload.evaluation_point.model_dump(mode="json"),
         "domain":payload.domain.model_dump(mode="json"),"plot_cap":min(512,limits.GRAPH_MAX_EXPRESSION_CHARS),
         "plot_literal":min(10**12,math.floor(limits.GRAPH_MAX_NUMERIC_LITERAL)) if math.isfinite(limits.GRAPH_MAX_NUMERIC_LITERAL) else 0}
    if graph:raw["choice"]=context.graph_choice
    async def complete(result):
        try:await run_in_threadpool(_finish_recheck,scope,target,room_id,credential,payload,result,started,context)
        except Exception:assistance_store.abandon_pending(scope,target)
    try:
        if immediate:
            await complete({"status":"unsupported","reason":"ASSUMPTIONS_REQUIRED"})
            return assistance_store.status(scope,target)
        executor.submit(raw,lambda:assistance_store.is_pending(scope,target),complete)
    except QueueFull:
        assistance_store.abandon_pending(scope,target);raise busy() from None
    except BaseException:
        assistance_store.abandon_pending(scope,target);raise
    return snapshot


def _fixture_language_access(room_id,credential,original,payload):
    access=_auth(room_id,credential)
    if access!=original:raise AssistanceError(403,"ASSISTANCE_AUTHORITY_CHANGED","Private access changed.")
    flags=load_assistance_flags()
    if not flags.core or not flags.hosted or not isinstance(payload,InterpretRequest) or payload.operation!="word_problem":raise unavailable()
    # Foundation is synthetic test fixtures ONLY. Actual teacher-authored
    # prose, image/ink/unknown/student origin and provider setup need later
    # authorization. A flag alone cannot configure an adapter.
    if payload.source.kind!="typed" or payload.source.origin!="synthetic":
        raise AssistanceError(403,"ASSISTANCE_SOURCE_DISALLOWED","This source is not approved for offline fixture interpretation.")
    from app.assistance.language import looks_explicit_formula
    if payload.variables or payload.units or payload.evaluation_point is not None or payload.domain.kind!="unspecified" or looks_explicit_formula(payload.source.text):
        raise AssistanceError(422,"ASSISTANCE_INVALID_REQUEST","Use the explicit typed path for confirmed mathematical parameters.")
    return PrivateScope.from_access(access,payload.tab_scope)


async def _fixture_language_route(request,room_id,credential,original,payload):
    # Lazy, provider-neutral, in-process test injection only. No environment
    # configuration can construct a fixture or real provider runtime.
    from app.assistance.language import LanguageInput
    from app.assistance.language_executor import FixtureLanguageExecutor,AdmissionDenied
    scope=await run_in_threadpool(_fixture_language_access,room_id,credential,original,payload)
    executor=getattr(request.app.state,"assistance_fixture_executor",None)
    if not isinstance(executor,FixtureLanguageExecutor):raise unavailable()
    source=LanguageInput(problem=payload.source.text,approved_assumptions=payload.assumptions)
    snapshot,created=assistance_store.begin(scope,payload,uses_hosted=True,admission_allowed=executor.available)
    if not created:return snapshot
    target=snapshot.target()
    started=time.monotonic()
    def active():
        # A replaced server runtime must retire its old private draft. Never
        # send it to another model or deliver a late result under the new one.
        if getattr(request.app.state,"assistance_fixture_executor",None) is not executor or not executor.model_binding_current():
            assistance_store.abandon_pending(scope,target)
            return False
        return assistance_store.is_pending(scope,target)

    async def complete(outcome):
        if not active():return
        def authorize():
            if getattr(request.app.state,"assistance_fixture_executor",None) is not executor or not executor.model_binding_current():return None
            return PrivateScope.from_access(_auth(room_id,credential),payload.tab_scope)
        try:
            # Store completion performs a fresh real owner/admission/lifecycle
            # check and never retains the bearer in a job record. No room or
            # source data ever reaches a normal board mutation or WS.
            await run_in_threadpool(lambda:assistance_store.finish(scope,target,outcome,authorize,
                provenance=TrustedProvenance(engine_version="fixture-language-s5-v1",model_revision=executor.provenance_revision,elapsed_ms=int((time.monotonic()-started)*1000))))
        except Exception:assistance_store.abandon_pending(scope,target)
    try:executor.submit(scope.access.user_id,scope.access.room_id,source,active,complete)
    except AdmissionDenied as error:
        assistance_store.abandon_pending(scope,target)
        if error.reason=="circuit":raise AssistanceError(503,"ASSISTANCE_UNAVAILABLE","Fixture interpretation is temporarily unavailable.") from None
        if error.reason=="input":raise AssistanceError(422,"ASSISTANCE_INVALID_REQUEST","The offline fixture input exceeds its limit; shorten it or use explicit typed math.") from None
        raise AssistanceError(429,"ASSISTANCE_BUSY","Private fixture quota, budget or capacity reached. Try again later.") from None
    except BaseException:
        assistance_store.abandon_pending(scope,target);raise
    return snapshot


async def _placement_route(room_id,credential,original,payload):
    # Refresh owner/session/room on this event-loop turn; no await separates
    # that authority check from the ticket and ordinary mutation. Existing
    # Clear and End can neither interleave a new placement nor revive a ticket.
    from app.database.models import Room
    from app.assistance.placement import build_review,apply_review,current_receipt
    from app.websocket.manager import room_manager
    with session.SessionLocal() as db:
        access=authorize_live_owner(db,room_id,credential)
        if access!=original:raise AssistanceError(403,"ASSISTANCE_AUTHORITY_CHANGED","Private access changed.")
        scope=PrivateScope.from_access(access,payload.tab_scope)
        room=db.get(Room,access.room_id);code=room.room_code
        def mark_native_content():
            if not room.board_had_content:room.board_had_content=True;db.commit()
        event=None
        if payload.kind=="placement_preview":
            response=assistance_store.preview_placement(scope,payload,lambda snapshot,expiry:build_review(snapshot,payload,expiry,access.room_id,access.user_id,code))
        elif payload.kind=="placement_discard":response=assistance_store.discard_placement(scope,payload)
        else:
            response,event=assistance_store.confirm_placement(scope,payload,
                lambda snapshot,request,review,base:apply_review(snapshot,request,review,base,access.room_id,access.user_id,code,mark_native_content),
                lambda review,receipt:current_receipt(review,receipt,access.room_id,access.user_id))
    # The normal room manager broadcasts *only* the approved ordinary accepted
    # frame. A lost/cancelled HTTP response never re-executes the operation.
    if event is not None:await room_manager.broadcast_to_room(access.room_id,event,shield_delivery=True)
    return JSONResponse(response.model_dump(mode="json"),headers=_PRIVATE_HEADERS)


def _route(action):
    async def endpoint(room_id: str, request: Request,
                       credential: HTTPAuthorizationCredentials | None = Depends(bearer_scheme)):
        try:
            original = await run_in_threadpool(_auth, room_id, credential)
            # Disabled core: no content parsing, storage, or provider traffic.
            assistance_store.enforce_core()
            raw = await _read(request)
            payload = parse_request(raw, action)
            if action=="interpret" and payload.operation=="word_problem":
                snapshot=await _fixture_language_route(request,room_id,credential,original,payload)
            elif action in ("placement_preview","place","placement_discard"):
                return await _placement_route(room_id,credential,original,payload)
            elif action=="recheck":
                snapshot=await _recheck_route(request,room_id,credential,original,payload)
            elif action in ("interpret","verify","preview"):
                snapshot=await _exact_route(request,room_id,credential,original,payload)
            else:
                snapshot = await run_in_threadpool(_perform, action, room_id, credential, original, payload)
            return JSONResponse(snapshot.model_dump(mode="json",exclude={"revision"} if snapshot.revision is None else None), headers=_PRIVATE_HEADERS)
        except AssistanceError as error:
            return _error(error.status,error.code,error.message)
        except HTTPException as error:
            # Keep ordinary normal auth/lifecycle status, not exception data.
            if error.status_code == 401:
                return _error(401,"ASSISTANCE_AUTH_REQUIRED","Authentication is required.")
            if error.status_code == 404:
                return _error(404,"ASSISTANCE_NOT_FOUND","Classroom not found.")
            if error.status_code == 403:
                return _error(403,"ASSISTANCE_OWNER_REQUIRED","Only the admitted room host may use private assistance.")
            if error.status_code == 409:
                return _error(409,"ASSISTANCE_ROOM_CLOSED","This classroom is not active.")
            return _error(error.status_code,"ASSISTANCE_UNAVAILABLE","Math assistance is unavailable.")
        except SQLAlchemyError:
            return _error(503,"ASSISTANCE_UNAVAILABLE","Math assistance is unavailable.")
        except (ValueError, ValidationError, UnicodeError, RecursionError, ClientDisconnect):
            return _error(422,"ASSISTANCE_INVALID_REQUEST","Invalid private assistance request.")
    return endpoint


@router.post("/hosted_visual",include_in_schema=False)
async def hosted_visual(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    return await _server_visual(room_id,request,credential,same_host=False)


@router.post("/same_host_visual",include_in_schema=False)
async def same_host_visual(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    return await _server_visual(room_id,request,credential,same_host=True)


@router.post("/hosted_word_problem",include_in_schema=False)
async def hosted_word_problem(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    return await _server_visual(room_id,request,credential,same_host=False,semantic=True)

@router.post("/same_host_word_problem",include_in_schema=False)
async def same_host_word_problem(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    return await _server_visual(room_id,request,credential,same_host=True,semantic=True)

async def _server_visual(room_id,request,credential,same_host,semantic=False):
    cancel=threading.Event()
    acquired=False
    attr="assistance_same_host_runtime" if same_host else "assistance_hosted_visual_runtime"
    flag="same_host_ollama" if same_host else "hosted_visual"
    runtime_type=SameHostRuntime if same_host else HostedVisualRuntime
    try:
        original=await run_in_threadpool(_auth,room_id,credential)
        flags=load_assistance_flags()
        runtime=getattr(request.app.state,attr,None)
        if not getattr(flags,flag) or semantic and not flags.word_problem or type(runtime) is not runtime_type:
            raise unavailable()
        if not runtime.body_slots.acquire(blocking=False):raise HostedVisualError("busy")
        acquired=True
        raw=await _read(request,MAX_SEMANTIC_BODY if semantic else MAX_HOSTED_BODY)
        payload=(parse_semantic_request if semantic else parse_hosted_visual)(raw)
        del raw
        def current():
            if cancel.is_set() or getattr(request.app.state,attr,None) is not runtime:
                return False
            flags=load_assistance_flags()
            if not getattr(flags,flag) or not getattr(flags,payload.source):
                return False
            try:return _auth(room_id,credential)==original
            except Exception:return False
        job=asyncio.create_task(run_in_threadpool(runtime.recognize,original,payload,current,cancel.is_set))
        try:
            while not job.done():
                await asyncio.sleep(.1)
                if await request.is_disconnected():cancel.set()
            result=await job
            if not await run_in_threadpool(current):raise HostedVisualError("cancelled")
            return JSONResponse(result,headers=_PRIVATE_HEADERS)
        finally:
            cancel.set()
            if not job.done():job.add_done_callback(lambda f:None if f.cancelled() else f.exception())
    except HostedVisualError as error:
        mapping={"invalid":(422,"ASSISTANCE_INVALID_REQUEST","Invalid or unavailable approved hosted reading input."),
                 "busy":(429,"ASSISTANCE_BUSY","The approved reader's recent request limit was reached."),
                 "expired":(409,"ASSISTANCE_PROFILE_EXPIRED","Reader selection expired. Reopen AI settings and select the approved reader again."),
                 "budget":(503,"ASSISTANCE_UNAVAILABLE","Hosted reading is not qualified for the approved spending limits."),
                 "accounting":(503,"ASSISTANCE_UNAVAILABLE","Reader accounting is unavailable; use manual reading. Do not automatically retry."),
                 "credential":(503,"ASSISTANCE_UNAVAILABLE","The operator must configure the approved hosted credential."),
                 "cancelled":(409,"ASSISTANCE_AUTHORITY_CHANGED","Reader request was cancelled or private access changed."),
                 "offline":(503,"ASSISTANCE_UNAVAILABLE","Ollama is not reachable on the InkPlot server loopback."),
                 "not_installed":(503,"ASSISTANCE_UNAVAILABLE","The approved server model is not installed."),
                 "ineligible":(503,"ASSISTANCE_UNAVAILABLE","The approved server model is ineligible or its pinned revision changed."),
                 "memory":(503,"ASSISTANCE_UNAVAILABLE","Not enough available memory for the selected server-local model.")}
        status,code,message=mapping.get(error.code,(503,"ASSISTANCE_UNAVAILABLE","The approved reader is unavailable. Review the crop manually."))
        return _error(status,code,message)
    except AssistanceError as error:return _error(error.status,error.code,error.message)
    except HTTPException as error:
        if error.status_code==401:return _error(401,"ASSISTANCE_AUTH_REQUIRED","Authentication is required.")
        if error.status_code==404:return _error(404,"ASSISTANCE_NOT_FOUND","Classroom not found.")
        if error.status_code==403:return _error(403,"ASSISTANCE_OWNER_REQUIRED","Only the admitted room host may use private assistance.")
        return _error(error.status_code,"ASSISTANCE_UNAVAILABLE","Private assistance is unavailable.")
    except (ValueError,ValidationError,UnicodeError,RecursionError,ClientDisconnect,SQLAlchemyError):
        return _error(422,"ASSISTANCE_INVALID_REQUEST","Invalid private assistance request.")
    finally:
        cancel.set()
        if acquired:runtime.body_slots.release()


def _operator_native_runtime(request):
    # Dedicated extra opt-in in addition to existing exact/word/hosted gate.
    # No startup factory or default model config. Explicit qualified operator
    # injection only; the disabled synthetic fixture is for tests, not an
    # environment-driven fallback or normal provider discovery.
    import os
    from app.assistance.operator_native_api import OperatorNativeApi
    flags=load_assistance_flags()
    runtime=getattr(request.app.state,"assistance_operator_native_runtime",None)
    if os.getenv("ASSISTANCE_OPERATOR_NATIVE","")!="1" or not (flags.core and flags.exact and flags.word_problem and flags.hosted) or type(runtime) is not OperatorNativeApi:
        raise unavailable()
    return runtime


@router.get("/operator_native_reader",include_in_schema=False)
async def operator_native_reader(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    try:
        await run_in_threadpool(_auth,room_id,credential)
        runtime=_operator_native_runtime(request)
        if request.url.query:raise AssistanceError(422,"ASSISTANCE_INVALID_REQUEST","Invalid reader discovery.")
        return JSONResponse(runtime.descriptor(),headers=_PRIVATE_HEADERS)
    except AssistanceError as error:return _error(error.status,error.code,error.message)
    except HTTPException as error:return _error(error.status_code,"ASSISTANCE_UNAVAILABLE","Private operator reader unavailable.")
    except SQLAlchemyError:return _error(503,"ASSISTANCE_UNAVAILABLE","Private operator reader unavailable.")


@router.post("/operator_native/{action}",include_in_schema=False)
async def operator_native_action(room_id:str,action:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    from app.assistance.operator_native_api import MAX_OPERATOR_NATIVE_BODY,decode
    from app.assistance.operator_native_reader import OperatorReaderRefused
    cancel=threading.Event();runtime=None;acquired=False;delivery_record=None
    try:
        original=await run_in_threadpool(_auth,room_id,credential)
        runtime=_operator_native_runtime(request)
        if action not in ("preview","approve","dispatch","revoke"):raise AssistanceError(404,"ASSISTANCE_NOT_FOUND","Private action unavailable.")
        if not runtime.body_slots.acquire(blocking=False):raise busy()
        acquired=True
        raw=await _read(request,MAX_OPERATOR_NATIVE_BODY)
        payload=decode(action,raw);del raw
        runtime.body_slots.release();acquired=False
        def active():
            if cancel.is_set():return False
            try:return _operator_native_runtime(request) is runtime
            except AssistanceError:return False
        if await run_in_threadpool(_auth,room_id,credential)!=original or not active():raise OperatorReaderRefused()
        if action!="dispatch":
            result=await run_in_threadpool({"preview":runtime.prepare,"approve":runtime.approve,"revoke":runtime.revoke}[action],original,payload)
        else:
            job=asyncio.create_task(run_in_threadpool(runtime.read,original,payload,session.SessionLocal,room_id,credential,active,cancel.is_set))
            try:
                while not job.done():
                    await asyncio.sleep(.05)
                    if await request.is_disconnected():cancel.set()
                delivery_record,result=await job
            finally:
                if not job.done():
                    cancel.set()
                    def retire_late(f):
                        if f.cancelled():return
                        try:r,_=f.result();runtime.registry.retire(r)
                        except Exception:pass
                    job.add_done_callback(retire_late)
        if not active() or await run_in_threadpool(_auth,room_id,credential)!=original or not active():raise OperatorReaderRefused()
        if delivery_record is not None:runtime.registry.deliver(delivery_record,original,payload)
        return JSONResponse(result,headers=_PRIVATE_HEADERS)
    except OperatorReaderRefused:return _error(409,"ASSISTANCE_AUTHORITY_CHANGED","Private reader preview or approval unavailable. Review manually or start a new approved reading.")
    except AssistanceError as error:return _error(error.status,error.code,error.message)
    except HTTPException as error:return _error(error.status_code,"ASSISTANCE_UNAVAILABLE","Private operator reader unavailable.")
    except (ValueError,ValidationError,UnicodeError,RecursionError,ClientDisconnect,SQLAlchemyError):return _error(422,"ASSISTANCE_INVALID_REQUEST","Invalid private assistance request.")
    finally:
        cancel.set()
        if delivery_record is not None:runtime.registry.retire(delivery_record)
        if acquired:runtime.body_slots.release()


@router.get("/same_host_readers",include_in_schema=False)
async def same_host_readers(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    try:
        original=await run_in_threadpool(_auth,room_id,credential)
        flags=load_assistance_flags()
        runtime=getattr(request.app.state,"assistance_same_host_runtime",None)
        if request.url.query or not flags.same_host_ollama or type(runtime) is not SameHostRuntime:raise unavailable()
        def current():
            if getattr(request.app.state,"assistance_same_host_runtime",None) is not runtime or not load_assistance_flags().same_host_ollama:return False
            try:return _auth(room_id,credential)==original
            except Exception:return False
        readers=await run_in_threadpool(runtime.discover,flags,current)
        if not await run_in_threadpool(current):raise HostedVisualError("cancelled")
        return JSONResponse({"schema_version":1,"readers":readers},headers=_PRIVATE_HEADERS)
    except HostedVisualError as error:
        return _error(429 if error.code=="busy" else 503,"ASSISTANCE_UNAVAILABLE","Server-local reader discovery is unavailable or busy.")
    except AssistanceError as error:return _error(error.status,error.code,error.message)
    except HTTPException as error:
        return _error(error.status_code,"ASSISTANCE_UNAVAILABLE","Private server-local discovery is unavailable.")


@router.get("/capabilities", include_in_schema=False)
async def assistance_capabilities(room_id: str, request: Request,
                                  credential: HTTPAuthorizationCredentials | None = Depends(bearer_scheme)):
    """Non-content-bearing discovery, never creates or exposes a draft.
    The browser may only offer capabilities the current live owner can use.
    In-process synthetic provider fixtures are not a deployable language path.
    """
    try:
        await run_in_threadpool(_auth, room_id, credential)
        flags = load_assistance_flags()
        if not flags.core:
            raise unavailable()
        if request.url.query:
            raise AssistanceError(422, "ASSISTANCE_INVALID_REQUEST", "Capability discovery does not accept parameters.")
        provider=getattr(request.app.state,"assistance_provider_state",None)
        provider_status=provider.redacted_status() if type(provider) is OperatorProviderState else None
        hosted_runtime=getattr(request.app.state,"assistance_hosted_visual_runtime",None)
        hosted_readers=hosted_runtime.capabilities(flags) if flags.hosted_visual and type(hosted_runtime) is HostedVisualRuntime else []
        same_host_runtime=getattr(request.app.state,"assistance_same_host_runtime",None)
        same_host_readers=same_host_runtime.capabilities(flags) if flags.same_host_ollama and type(same_host_runtime) is SameHostRuntime else []
        return JSONResponse({"schema_version": 1, "exact": flags.exact,
                             "checked": flags.checked, "plot": flags.plot,
                             "language": False,**({"word_problem":True} if flags.word_problem else {}),**({"provider":provider_status} if provider_status is not None else {}),**({"recheck":True} if flags.recheck else {}),**({"place":True} if flags.place else {}),**({"image":True} if flags.exact and flags.image else {}),**({"ink":True} if flags.exact and flags.ink else {}),**({"tidy":True} if flags.tidy else {}),**({"local_companion":True} if flags.local_companion else {}),**({"hosted_readers":hosted_readers} if hosted_readers else {}),**({"same_host_readers":same_host_readers} if same_host_readers else {})}, headers=_PRIVATE_HEADERS)
    except AssistanceError as error:
        return _error(error.status, error.code, error.message)
    except HTTPException as error:
        if error.status_code == 401:
            return _error(401, "ASSISTANCE_AUTH_REQUIRED", "Authentication is required.")
        if error.status_code == 404:
            return _error(404, "ASSISTANCE_NOT_FOUND", "Classroom not found.")
        if error.status_code == 403:
            return _error(403, "ASSISTANCE_OWNER_REQUIRED", "Only the admitted room host may use private assistance.")
        if error.status_code == 409:
            return _error(409, "ASSISTANCE_ROOM_CLOSED", "This classroom is not active.")
        return _error(error.status_code, "ASSISTANCE_UNAVAILABLE", "Math assistance is unavailable.")
    except SQLAlchemyError:
        return _error(503, "ASSISTANCE_UNAVAILABLE", "Math assistance is unavailable.")


@router.post("/image_source", include_in_schema=False)
async def private_board_image(room_id: str, request: Request,
                              credential: HTTPAuthorizationCredentials | None = Depends(bearer_scheme)):
    """Acquire only one existing live-room image for a private browser crop."""
    from app.assistance.image_source import parse_board_image, require_image_flag, require_live_reference, read_approved_file
    try:
        original = await run_in_threadpool(_auth, room_id, credential)
        require_image_flag()
        payload = parse_board_image(await _read(request))
        refreshed = await run_in_threadpool(_auth, room_id, credential)
        if refreshed != original:
            raise AssistanceError(403,"ASSISTANCE_AUTHORITY_CHANGED","Private access changed.")
        require_live_reference(original.room_id, payload)
        mime, data = await run_in_threadpool(read_approved_file, room_id, credential, original, payload)
        final_access = await run_in_threadpool(_auth, room_id, credential)
        if final_access != original:
            raise AssistanceError(403,"ASSISTANCE_AUTHORITY_CHANGED","Private access changed.")
        require_image_flag()
        require_live_reference(original.room_id, payload)
        return Response(data, media_type=mime, headers={**_PRIVATE_HEADERS,"X-Content-Type-Options":"nosniff"})
    except AssistanceError as error:
        return _error(error.status,error.code,error.message)
    except HTTPException as error:
        if error.status_code == 401:
            return _error(401,"ASSISTANCE_AUTH_REQUIRED","Authentication is required.")
        if error.status_code == 404:
            return _error(404,"ASSISTANCE_NOT_FOUND","Classroom not found.")
        if error.status_code == 403:
            return _error(403,"ASSISTANCE_OWNER_REQUIRED","Only the admitted room host may use private assistance.")
        if error.status_code == 409:
            return _error(409,"ASSISTANCE_ROOM_CLOSED","This classroom is not active.")
        return _error(error.status_code,"ASSISTANCE_UNAVAILABLE","Math assistance is unavailable.")
    except SQLAlchemyError:
        return _error(503,"ASSISTANCE_UNAVAILABLE","Math assistance is unavailable.")
    except (ValueError, ValidationError, UnicodeError, RecursionError, ClientDisconnect):
        return _error(422,"ASSISTANCE_INVALID_REQUEST","Invalid private assistance request.")


@router.post("/ink_tidy",include_in_schema=False)
async def private_ink_tidy(room_id:str,request:Request,
                           credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    from app.assistance.ink_tidy import InkOperations,parse_ink_request
    from app.database.models import Room
    from app.websocket.manager import room_manager
    try:
        original=await run_in_threadpool(_auth,room_id,credential)
        if not load_assistance_flags().tidy:raise unavailable()
        payload=parse_ink_request(await _read(request))
        # Body delivery awaited; read authenticated live owner again.
        # No await until exact-source CAS and normal collaboration commit.
        with session.SessionLocal() as db:
            access=authorize_live_owner(db,room_id,credential)
            if access!=original:raise AssistanceError(403,"ASSISTANCE_AUTHORITY_CHANGED","Private access changed.")
            scope=PrivateScope.from_access(access,payload.tab_scope)
            room=db.get(Room,access.room_id)
            def mark_native_content():
                if not room.board_had_content:room.board_had_content=True;db.commit()
            operations=InkOperations(access.room_id,access.user_id,room.room_code,mark_native_content)
            response,event=assistance_store.ink_tidy(scope,payload,operations)
        if event is not None:await room_manager.broadcast_to_room(access.room_id,event,shield_delivery=True)
        return JSONResponse(response,headers=_PRIVATE_HEADERS)
    except AssistanceError as error:
        return _error(error.status,error.code,error.message)
    except HTTPException as error:
        if error.status_code==401:return _error(401,"ASSISTANCE_AUTH_REQUIRED","Authentication is required.")
        if error.status_code==404:return _error(404,"ASSISTANCE_NOT_FOUND","Classroom not found.")
        if error.status_code==403:return _error(403,"ASSISTANCE_OWNER_REQUIRED","Only the admitted room host may use private assistance.")
        if error.status_code==409:return _error(409,"ASSISTANCE_ROOM_CLOSED","This classroom is not active.")
        return _error(error.status_code,"ASSISTANCE_UNAVAILABLE","Math assistance is unavailable.")
    except SQLAlchemyError:return _error(503,"ASSISTANCE_UNAVAILABLE","Math assistance is unavailable.")
    except (ValueError,ValidationError,UnicodeError,RecursionError,ClientDisconnect):
        return _error(422,"ASSISTANCE_INVALID_REQUEST","Invalid private ink request.")


for _action in ("interpret","verify","preview","recheck","status","cancel","placement_preview","place","placement_discard"):
    router.add_api_route("/"+_action, _route(_action), methods=["POST"],
                         name="assistance_v1_"+_action, response_model=DraftSnapshot,
                         # Explicit streaming/validation described in the v1
                         # contract docs; do not auto-consume request bodies.
                         include_in_schema=False)
