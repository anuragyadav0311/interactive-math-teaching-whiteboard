"""Owner-only private practice API, including finished read-only lessons."""
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError
from sqlalchemy import or_,select
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect
from starlette.responses import JSONResponse

from app.assistance.access import AccessIdentity
from app.assistance.practice_jobs import enabled,parse,_example_signatures
from app.assistance import question_bank, question_bank_indexed
from app.assistance.router import _read,_error,_PRIVATE_HEADERS
from app.assistance.state import AssistanceError,PrivateScope,unavailable
from app.auth.dependencies import bearer_scheme,get_current_user
from app.database import session
from app.database.models import Room,Lesson
from app.permissions.service import get_room_member,require_room_host
from app.rooms.lifecycle import room_status,ACTIVE,ENDED

router=APIRouter(tags=['private practice'])


def _auth(room_id,credential,*,start=False):
    with session.SessionLocal() as db:
        user=get_current_user(credentials=credential,db=db)
        room=db.scalar(select(Room).where(or_(Room.id==room_id.strip(),Room.room_code==room_id.strip().upper())).execution_options(populate_existing=True))
        if room is None or get_room_member(db,room.id,user.id) is None:raise HTTPException(404,'Classroom not found.')
        require_room_host(db,room,user)
        # Starting in a non-live room requires an existing saved copy. A job
        # already admitted on a live board remains private through End; only
        # current authenticated room ownership is needed to read or cancel it.
        if start and room_status(room)!=ACTIVE:
            if room_status(room)!=ENDED or db.scalar(select(Lesson.id).where(Lesson.room_id==room.id,Lesson.created_by==user.id)) is None:
                raise HTTPException(409,'Saved lesson not available.')
        return AccessIdentity(user.id,room.id,user.token_version)


def _signed_in(credential):
    with session.SessionLocal() as db:get_current_user(credentials=credential,db=db)


def _http(error):
    if error.status_code==401:return _error(401,'ASSISTANCE_AUTH_REQUIRED','Authentication is required.')
    if error.status_code==404:return _error(404,'ASSISTANCE_NOT_FOUND','Classroom not found.')
    if error.status_code==403:return _error(403,'ASSISTANCE_OWNER_REQUIRED','Only the room owner may use private practice.')
    if error.status_code==409:return _error(409,'PRACTICE_SAVED_COPY_REQUIRED','Wait for the finished saved lesson, or use an active room.')
    return _error(error.status_code,'ASSISTANCE_UNAVAILABLE','Private practice is unavailable.')


@router.get('/assistance/v1/practice-capability',include_in_schema=False)
async def account_practice_capability(request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    """One content-free discovery for the already owner-only saved-board list."""
    try:
        await run_in_threadpool(_signed_in,credential)
        if not enabled():raise unavailable()
        if request.url.query:raise ValueError()
        return JSONResponse({'schema_version':1,'practice':True},headers=_PRIVATE_HEADERS)
    except HTTPException as error:return _http(error)
    except AssistanceError as error:return _error(error.status,error.code,error.message)
    except SQLAlchemyError:return _error(503,'ASSISTANCE_UNAVAILABLE','Private practice is unavailable.')
    except ValueError:return _error(422,'ASSISTANCE_INVALID_REQUEST','Invalid private practice request.')


@router.get('/rooms/{room_id}/assistance/v1/practice',include_in_schema=False)
async def room_practice_capability(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    try:
        await run_in_threadpool(_auth,room_id,credential,start=True)
        if not enabled():raise unavailable()
        if request.url.query:raise ValueError()
        return JSONResponse({'schema_version':1,'practice':True,**({'question_bank':True} if question_bank.enabled() else {}),
            **({'question_bank_indexed':True} if question_bank_indexed.enabled() else {})},headers=_PRIVATE_HEADERS)
    except HTTPException as error:return _http(error)
    except AssistanceError as error:return _error(error.status,error.code,error.message)
    except SQLAlchemyError:return _error(503,'ASSISTANCE_UNAVAILABLE','Private practice is unavailable.')
    except ValueError:return _error(422,'ASSISTANCE_INVALID_REQUEST','Invalid private practice request.')


@router.post('/rooms/{room_id}/assistance/v1/practice',include_in_schema=False)
async def private_practice(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    try:
        initial=await run_in_threadpool(_auth,room_id,credential)
        if not enabled():raise unavailable()
        payload=parse(await _read(request))
        current=await run_in_threadpool(_auth,room_id,credential,start=payload.kind=='start')
        if initial!=current:raise AssistanceError(403,'ASSISTANCE_AUTHORITY_CHANGED','Private access changed.')
        scope=PrivateScope.from_access(current,payload.tab_scope)
        async def authorize():
            try:return enabled() and await run_in_threadpool(_auth,room_id,credential)==current
            except (HTTPException,SQLAlchemyError):return False
        store=request.app.state.practice_store;executor=request.app.state.symbolic_executor
        if payload.kind=='start':
            # Bounded grammar/normalization on the reviewed examples is off the
            # FastAPI loop. Fresh authority again before admission.
            signatures=await run_in_threadpool(_example_signatures,payload)
            if not await authorize():raise AssistanceError(403,'ASSISTANCE_AUTHORITY_CHANGED','Private access changed.')
            # Start may have crossed into End while reviewing the sample.
            if await run_in_threadpool(_auth,room_id,credential,start=True)!=current:raise AssistanceError(403,'ASSISTANCE_AUTHORITY_CHANGED','Private access changed.')
            result=store.start(scope,payload,executor,authorize,signatures)
        else:result=store.act(scope,payload,executor,authorize)
        return JSONResponse(result,headers=_PRIVATE_HEADERS)
    except HTTPException as error:return _http(error)
    except AssistanceError as error:return _error(error.status,error.code,error.message)
    except SQLAlchemyError:return _error(503,'ASSISTANCE_UNAVAILABLE','Private practice is unavailable.')
    except (ValueError,ValidationError,UnicodeError,RecursionError,ClientDisconnect):return _error(422,'ASSISTANCE_INVALID_REQUEST','Invalid private practice request.')

@router.get('/rooms/{room_id}/assistance/v1/question-bank',include_in_schema=False)
async def question_bank_catalogue(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    try:
        initial=await run_in_threadpool(_auth,room_id,credential,start=True)
        if not question_bank.enabled():raise unavailable()
        if request.url.query:raise ValueError()
        result=await run_in_threadpool(question_bank.catalogue)
        if not question_bank.enabled() or await run_in_threadpool(_auth,room_id,credential,start=True)!=initial:
            raise AssistanceError(403,'ASSISTANCE_AUTHORITY_CHANGED','Private access changed.')
        return JSONResponse(result,headers=_PRIVATE_HEADERS)
    except HTTPException as error:return _http(error)
    except AssistanceError as error:return _error(error.status,error.code,error.message)
    except SQLAlchemyError:return _error(503,'ASSISTANCE_UNAVAILABLE','Private practice is unavailable.')
    except ValueError:return _error(422,'ASSISTANCE_INVALID_REQUEST','Invalid question bank request.')


async def _legacy_bank_post(room_id,request,credential,*,count_only=False):
    try:
        initial=await run_in_threadpool(_auth,room_id,credential,start=True)
        if not question_bank.enabled():raise unavailable()
        if request.url.query:raise ValueError()
        query=question_bank.parse(await _read(request,max_bytes=32*1024))
        current=await run_in_threadpool(_auth,room_id,credential,start=True)
        if initial!=current or not question_bank.enabled():
            raise AssistanceError(403,'ASSISTANCE_AUTHORITY_CHANGED','Private access changed.')
        result=await run_in_threadpool(question_bank.availability if count_only else question_bank.select,query)
        if not question_bank.enabled() or await run_in_threadpool(_auth,room_id,credential,start=True)!=current:
            raise AssistanceError(403,'ASSISTANCE_AUTHORITY_CHANGED','Private access changed.')
        return JSONResponse(result,headers=_PRIVATE_HEADERS)
    except HTTPException as error:return _http(error)
    except AssistanceError as error:return _error(error.status,error.code,error.message)
    except SQLAlchemyError:return _error(503,'ASSISTANCE_UNAVAILABLE','Private practice is unavailable.')
    except (ValueError,ValidationError,UnicodeError,RecursionError,ClientDisconnect):return _error(422,'ASSISTANCE_INVALID_REQUEST','Invalid question bank request.')

@router.post('/rooms/{room_id}/assistance/v1/question-bank',include_in_schema=False)
async def question_bank_select(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    return await _legacy_bank_post(room_id,request,credential)


@router.post('/rooms/{room_id}/assistance/v1/question-bank/availability',include_in_schema=False)
async def question_bank_availability(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    return await _legacy_bank_post(room_id,request,credential,count_only=True)

@router.get('/rooms/{room_id}/assistance/v1/question-bank/examples',include_in_schema=False)
async def question_bank_examples(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    try:
        initial=await run_in_threadpool(_auth,room_id,credential,start=True)
        if not question_bank.enabled():raise unavailable()
        query=question_bank_indexed.parse_page(request.query_params.multi_items(),'examples')
        result=await run_in_threadpool(question_bank.examples_page,query)
        if not question_bank.enabled() or await run_in_threadpool(_auth,room_id,credential,start=True)!=initial:
            raise AssistanceError(403,'ASSISTANCE_AUTHORITY_CHANGED','Private access changed.')
        return JSONResponse(result,headers=_PRIVATE_HEADERS)
    except HTTPException as error:return _http(error)
    except AssistanceError as error:return _error(error.status,error.code,error.message)
    except SQLAlchemyError:return _error(503,'ASSISTANCE_UNAVAILABLE','Private practice is unavailable.')
    except (ValueError,ValidationError,UnicodeError,RecursionError,ClientDisconnect):return _error(422,'ASSISTANCE_INVALID_REQUEST','Invalid question bank example request.')

# V2 is a separate default-off contract. The current v1 path remains unchanged
# for existing clients and the original generator.
async def _indexed_bank(room_id, request, credential, kind, *, selecting=False,count_only=False):
    try:
        initial=await run_in_threadpool(_auth,room_id,credential,start=True)
        if not question_bank_indexed.enabled():raise unavailable()
        if selecting:
            if request.url.query:raise ValueError()
            query=question_bank_indexed.parse_select(await _read(request,max_bytes=32*1024))
            current=await run_in_threadpool(_auth,room_id,credential,start=True)
            if initial!=current or not question_bank_indexed.enabled():
                raise AssistanceError(403,'ASSISTANCE_AUTHORITY_CHANGED','Private access changed.')
            result=await run_in_threadpool(question_bank_indexed.availability if count_only else question_bank_indexed.select,query)
        elif kind is None:
            if request.url.query:raise ValueError()
            current=initial
            result=await run_in_threadpool(question_bank_indexed.catalogue)
        else:
            query=question_bank_indexed.parse_page(request.query_params.multi_items(),kind)
            current=initial
            result=await run_in_threadpool(question_bank_indexed.page,kind,query)
        # Fresh ownership, lesson lifecycle, token version and feature flag
        # after the bounded immutable index work, before revealing any receipt.
        if not question_bank_indexed.enabled() or await run_in_threadpool(_auth,room_id,credential,start=True)!=current:
            raise AssistanceError(403,'ASSISTANCE_AUTHORITY_CHANGED','Private access changed.')
        return JSONResponse(result,headers=_PRIVATE_HEADERS)
    except HTTPException as error:return _http(error)
    except AssistanceError as error:return _error(error.status,error.code,error.message)
    except SQLAlchemyError:return _error(503,'ASSISTANCE_UNAVAILABLE','Private practice is unavailable.')
    except (ValueError,ValidationError,UnicodeError,RecursionError,ClientDisconnect):return _error(422,'ASSISTANCE_INVALID_REQUEST','Invalid indexed question bank request.')


@router.get('/rooms/{room_id}/assistance/v1/question-bank/v2',include_in_schema=False)
async def indexed_bank_catalogue(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    return await _indexed_bank(room_id,request,credential,None)


@router.get('/rooms/{room_id}/assistance/v1/question-bank/v2/{kind}',include_in_schema=False)
async def indexed_bank_page(room_id:str,kind:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    return await _indexed_bank(room_id,request,credential,kind)


@router.post('/rooms/{room_id}/assistance/v1/question-bank/v2',include_in_schema=False)
async def indexed_bank_select(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    return await _indexed_bank(room_id,request,credential,'select',selecting=True)


@router.post('/rooms/{room_id}/assistance/v1/question-bank/v2/availability',include_in_schema=False)
async def indexed_bank_availability(room_id:str,request:Request,credential:HTTPAuthorizationCredentials|None=Depends(bearer_scheme)):
    return await _indexed_bank(room_id,request,credential,'availability',selecting=True,count_only=True)
