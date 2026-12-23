"""Private v1 transport. All compute and placement actions remain unavailable.

Authenticate before any body parsing. Stream a small capped JSON body, return
only constant error codes/messages; Pydantic errors may contain raw input or
attacker-controlled field names so must never be echoed by the generic handler.
"""
from __future__ import annotations

import asyncio

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect
from starlette.responses import JSONResponse

from app.assistance.access import authorize_live_owner
from app.assistance.contracts import MAX_BODY_BYTES, DraftSnapshot, parse_request
from app.assistance.state import AssistanceError, PrivateScope, assistance_store, unavailable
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


def _route(action):
    async def endpoint(room_id: str, request: Request,
                       credential: HTTPAuthorizationCredentials | None = Depends(bearer_scheme)):
        try:
            original = await run_in_threadpool(_auth, room_id, credential)
            # Disabled core: no content parsing, storage, or provider traffic.
            assistance_store.enforce_core()
            raw = await _read(request)
            payload = parse_request(raw, action)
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
