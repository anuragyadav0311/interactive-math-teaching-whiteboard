from __future__ import annotations

from datetime import datetime
import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.database.models import Lesson, Room, User
from app.database.session import get_db
from app.permissions.service import can_member_write, require_admitted_member
from app.websocket.manager import room_manager

router = APIRouter(tags=["lessons"])


class LessonCreateRequest(BaseModel):
    room_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=160)
    board_state: list[dict[str, Any]] | None = None
    equations: list[dict[str, Any]] | None = None
    graphs: list[dict[str, Any]] | None = None
    notes: str = Field(default="", max_length=10000)


class LessonResponse(BaseModel):
    id: str
    room_id: str
    room_code: str
    title: str
    created_by: str
    board_state: list[dict[str, Any]]
    equations: list[dict[str, Any]]
    graphs: list[dict[str, Any]]
    notes: str
    created_at: datetime


class LessonSummaryResponse(BaseModel):
    id: str
    room_id: str
    title: str
    created_by: str
    equation_count: int
    graph_count: int
    element_count: int
    notes: str
    created_at: datetime


def _resolve_room(db: Session, room_identifier: str) -> Room:
    trimmed = room_identifier.strip()
    room = db.scalar(
        select(Room).where(
            or_(
                Room.id == trimmed,
                Room.room_code == trimmed.upper(),
            )
        )
    )
    if room is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Classroom room not found.",
        )
    return room


def _safe_json_list(raw: str) -> list[dict[str, Any]]:
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [item for item in parsed if isinstance(item, dict)]
    except Exception:
        pass
    return []


def _to_lesson_response(lesson: Lesson, room_code: str) -> LessonResponse:
    return LessonResponse(
        id=lesson.id,
        room_id=lesson.room_id,
        room_code=room_code,
        title=lesson.title,
        created_by=lesson.created_by,
        board_state=_safe_json_list(lesson.board_state_json),
        equations=_safe_json_list(lesson.equations_json),
        graphs=_safe_json_list(lesson.graphs_json),
        notes=lesson.notes,
        created_at=lesson.created_at,
    )


@router.post("/lessons", response_model=LessonResponse, status_code=status.HTTP_201_CREATED)
def save_lesson(
    payload: LessonCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LessonResponse:
    room = _resolve_room(db, payload.room_id)
    member = require_admitted_member(db, room.id, current_user.id)
    if not can_member_write(member):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Write permission is required to save lessons in this classroom.",
        )

    title = payload.title.strip()
    if not title:
        raise HTTPException(
            status_code=422,
            detail="Lesson title cannot be blank.",
        )

    board_state = (
        payload.board_state
        if payload.board_state is not None
        else room_manager.get_snapshot(room.id)[0]
    )
    equations = (
        payload.equations
        if payload.equations is not None
        else room_manager.get_equations(room.id)
    )
    graphs = (
        payload.graphs
        if payload.graphs is not None
        else room_manager.get_graphs(room.id)
    )

    lesson = Lesson(
        room_id=room.id,
        title=title,
        created_by=current_user.id,
        board_state_json=json.dumps(board_state),
        equations_json=json.dumps(equations),
        graphs_json=json.dumps(graphs),
        notes=payload.notes.strip(),
    )
    db.add(lesson)
    db.commit()
    db.refresh(lesson)

    return _to_lesson_response(lesson, room.room_code)


@router.get("/lessons/{lesson_id}", response_model=LessonResponse)
def get_lesson(
    lesson_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LessonResponse:
    lesson = db.get(Lesson, lesson_id)
    if lesson is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lesson not found.",
        )
    require_admitted_member(db, lesson.room_id, current_user.id)
    room = db.get(Room, lesson.room_id)
    room_code = room.room_code if room else lesson.room_id
    return _to_lesson_response(lesson, room_code)


@router.get("/rooms/{room_id}/lessons", response_model=list[LessonSummaryResponse])
def list_room_lessons(
    room_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[LessonSummaryResponse]:
    room = _resolve_room(db, room_id)
    require_admitted_member(db, room.id, current_user.id)
    lessons = db.scalars(
        select(Lesson)
        .where(Lesson.room_id == room.id)
        .order_by(Lesson.created_at.desc())
    ).all()
    return [
        LessonSummaryResponse(
            id=item.id,
            room_id=item.room_id,
            title=item.title,
            created_by=item.created_by,
            equation_count=len(_safe_json_list(item.equations_json)),
            graph_count=len(_safe_json_list(item.graphs_json)),
            element_count=len(_safe_json_list(item.board_state_json)),
            notes=item.notes,
            created_at=item.created_at,
        )
        for item in lessons
    ]


@router.post("/lessons/{lesson_id}/load", response_model=LessonResponse)
async def load_lesson_into_room(
    lesson_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LessonResponse:
    lesson = db.get(Lesson, lesson_id)
    if lesson is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lesson not found.",
        )
    member = require_admitted_member(db, lesson.room_id, current_user.id)
    if not can_member_write(member):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Write permission is required to load a lesson into the live room.",
        )

    room = db.get(Room, lesson.room_id)
    if room is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Classroom room not found.",
        )

    board_state = _safe_json_list(lesson.board_state_json)
    equations = _safe_json_list(lesson.equations_json)
    graphs = _safe_json_list(lesson.graphs_json)

    version = room_manager.replace_room_content(
        room.id, board_state, equations, graphs
    )
    await room_manager.broadcast_to_room(
        room.id,
        {
            "type": "BOARD_SNAPSHOT",
            "roomId": room.room_code,
            "senderId": current_user.id,
            "payload": {
                "elements": board_state,
                "highlights": room_manager.get_highlights(room.id),
                "equations": equations,
                "graphs": graphs,
                "audioStates": room_manager.get_audio_states(room.id),
                "version": version,
                "onlineUserIds": room_manager.get_online_user_ids(room.id),
            },
        },
    )
    return _to_lesson_response(lesson, room.room_code)
