"""Private v1 transport. S2 optionally admits only explicit typed preparation.

Authenticate before any body parsing. Stream a small capped JSON body, return
only constant error codes/messages; Pydantic errors may contain raw input or
attacker-controlled field names so must never be echoed by the generic handler.
"""
from __future__ import annotations

import asyncio
import math
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect
from starlette.responses import JSONResponse

from app.assistance.access import authorize_live_owner
from app.assistance.contracts import (
    MAX_BODY_BYTES, DraftSnapshot, parse_request, ReadingReady, Clarification,
    Failure, ProposedReading, TrustedProvenance, InterpretRequest,
)
from app.assistance.executor import QueueFull
from app.assistance.flags import load_assistance_flags
from app.assistance.exact import GRAMMAR_VERSION
from app.assistance.symbolic import ENGINE_VERSION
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


async def _read(request: Request) -> bytes:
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
        if len(size) > 10 or int(size) > MAX_BODY_BYTES:
            raise AssistanceError(413,"ASSISTANCE_TOO_LARGE","The private request exceeds its size limit.")
    body = bytearray()
    try:
        async with asyncio.timeout(BODY_TIMEOUT_SECONDS):
            async for chunk in request.stream():
                if len(body)+len(chunk) > MAX_BODY_BYTES:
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
    if not load_assistance_flags().exact or not isinstance(payload,InterpretRequest) or payload.source.kind!="typed" or payload.operation=="word_problem":
        raise unavailable()
    if payload.source.origin not in ("synthetic","teacher_authored"):
        raise AssistanceError(403,"ASSISTANCE_SOURCE_DISALLOWED","This source is not approved for private interpretation.")
    return PrivateScope.from_access(access,payload.tab_scope)


def _finish_exact(scope,target,room_id,credential,payload,result,started):
    # The worker's preparation is not a proof or a calculation claimed to be
    # verified. Do not return candidate strings as checked results in S2.
    status=result.get("status")
    provenance=None
    if status=="prepared":
        data=result["prepared"]
        if (data.get("original")!=payload.source.text or data.get("variables")!=payload.variables
            or data.get("operation")!=payload.operation or data.get("domain")!=payload.domain.model_dump(mode="json")
            or data.get("grammar_version")!=GRAMMAR_VERSION or data.get("engine_version")!=ENGINE_VERSION):
            outcome=Failure(status="error")
        else:
            reading=ProposedReading(operation=payload.operation,variables=payload.variables,domain=payload.domain,
                                    assumptions=payload.assumptions,units=payload.units,
                                    expressions=[payload.source.text],uncertain_spans=[])
            outcome=ReadingReady(status="reading_ready",reading=reading)
            provenance=TrustedProvenance(grammar_version=GRAMMAR_VERSION,engine_version=ENGINE_VERSION,
                                         elapsed_ms=int((time.monotonic()-started)*1000))
    elif status=="unsupported":
        reason=result.get("reason")
        if reason in ("DOMAIN_REQUIRED","VARIABLES_REQUIRED","EQUALITY_REQUIRED","EXPLICIT_ORIENTATION_REQUIRED","ASSUMPTIONS_REQUIRED"):
            missing={"DOMAIN_REQUIRED":"Specify a supported real domain.","VARIABLES_REQUIRED":"Specify the variables explicitly.",
                     "EQUALITY_REQUIRED":"Enter both sides of the equation.","EXPLICIT_ORIENTATION_REQUIRED":"Specify the graph orientation.",
                     "ASSUMPTIONS_REQUIRED":"Use explicit supported real-domain notation instead of free-form assumptions."}
            outcome=Clarification(status="clarification_needed",reading=None,missing=[missing[reason]])
        else:
            outcome=Failure(status="unsupported")
    else:
        outcome=Failure(status="timeout" if status=="timeout" else "error")
    def authorize():
        return PrivateScope.from_access(_auth(room_id,credential),payload.tab_scope)
    return assistance_store.finish(scope,target,outcome,authorize,provenance=provenance)


async def _exact_route(request,room_id,credential,original,payload):
    scope=await run_in_threadpool(_exact_access,room_id,credential,original,payload)
    # After the asynchronous authority check, do bounded store admission and
    # executor submission in this event-loop turn. An identical request must
    # not observe a pending receipt between failed queue admission and rollback.
    # No DB, symbolic work or blocking IO in begin().
    snapshot,created=assistance_store.begin(scope,payload,uses_exact=True)
    if not created:return snapshot
    target=snapshot.target()
    started=time.monotonic()
    raw={"text":payload.source.text,"operation":payload.operation,"variables":payload.variables,
         "domain":payload.domain.model_dump(mode="json"),
         "plot_cap":min(512,limits.GRAPH_MAX_EXPRESSION_CHARS),
         "plot_literal":min(10**12,math.floor(limits.GRAPH_MAX_NUMERIC_LITERAL)) if math.isfinite(limits.GRAPH_MAX_NUMERIC_LITERAL) else 0}
    async def complete(result):
        try:
            await run_in_threadpool(_finish_exact,scope,target,room_id,credential,payload,result,started)
        except Exception:
            # Never leave a hidden pending job after an unexpected completion
            # failure, or expose raw exception strings.
            assistance_store.abandon_pending(scope,target)
    try:
        if payload.assumptions:
            await complete({"status":"unsupported","reason":"ASSUMPTIONS_REQUIRED"})
            return assistance_store.status(scope,target)
        request.app.state.symbolic_executor.submit(raw,lambda:assistance_store.is_pending(scope,target),complete)
    except QueueFull:
        assistance_store.abandon_pending(scope,target)
        raise busy() from None
    except BaseException:
        assistance_store.abandon_pending(scope,target)
        raise
    return snapshot


def _route(action):
    async def endpoint(room_id: str, request: Request,
                       credential: HTTPAuthorizationCredentials | None = Depends(bearer_scheme)):
        try:
            original = await run_in_threadpool(_auth, room_id, credential)
            # Disabled core: no content parsing, storage, or provider traffic.
            assistance_store.enforce_core()
            raw = await _read(request)
            payload = parse_request(raw, action)
            if action=="interpret":
                snapshot=await _exact_route(request,room_id,credential,original,payload)
            else:
                snapshot = await run_in_threadpool(_perform, action, room_id, credential, original, payload)
            return JSONResponse(snapshot.model_dump(mode="json"), headers=_PRIVATE_HEADERS)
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


for _action in ("interpret","verify","recheck","status","cancel","place"):
    router.add_api_route("/"+_action, _route(_action), methods=["POST"],
                         name="assistance_v1_"+_action, response_model=DraftSnapshot,
                         # Explicit streaming/validation described in the v1
                         # contract docs; do not auto-consume request bodies.
                         include_in_schema=False)
