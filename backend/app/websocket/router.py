from collections.abc import Generator
from contextlib import contextmanager
from typing import Any

from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect, status
import jwt
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.auth.security import decode_access_token
from app.database.models import Room, RoomMember, User
from app.database.session import get_db
from app.equations.router import validate_latex_expression
from app.graphs.parser import parse_safe_bivariate_expr
from app.permissions.service import (
    can_member_highlight,
    can_member_write,
    get_room_member,
)
from app.websocket.manager import room_manager

router = APIRouter(tags=["websocket"])


@contextmanager
def _open_db(websocket: WebSocket) -> Generator[Session, None, None]:
    provider = websocket.app.dependency_overrides.get(get_db, get_db)
    gen = provider()
    db = next(gen)
    try:
        yield db
    finally:
        try:
            next(gen)
        except StopIteration:
            pass


def _authenticate_ws_user(db: Session, token: str | None) -> User | None:
    if not token:
        return None
    try:
        payload = decode_access_token(token)
        user_id = payload.get("sub")
        if not isinstance(user_id, str):
            return None
    except jwt.PyJWTError:
        return None
    return db.get(User, user_id)


def _find_ws_room(db: Session, room_identifier: str) -> Room | None:
    normalized = room_identifier.strip().upper()
    return db.scalar(
        select(Room).where(
            or_(
                Room.id == room_identifier.strip(),
                Room.room_code == normalized,
            )
        )
    )


def _check_member_in_fresh_session(
    websocket: WebSocket,
    room_id: str,
    user_id: str,
) -> RoomMember | None:
    with _open_db(websocket) as db:
        return get_room_member(db, room_id, user_id)


def _coerce_vec3(raw: Any, default: dict[str, float]) -> dict[str, float]:
    if not isinstance(raw, dict):
        return dict(default)
    return {
        axis: float(raw[axis]) if isinstance(raw.get(axis), (int, float)) else default[axis]
        for axis in ("x", "y", "z")
    }


def _coerce_domain(raw: Any) -> dict[str, float] | None:
    if not isinstance(raw, dict):
        return None
    try:
        x_min = float(raw["xMin"])
        x_max = float(raw["xMax"])
        y_min = float(raw["yMin"])
        y_max = float(raw["yMax"])
    except (KeyError, TypeError, ValueError):
        return None
    if x_min >= x_max or y_min >= y_max:
        return None
    return {
        "xMin": max(-100.0, min(100.0, x_min)),
        "xMax": max(-100.0, min(100.0, x_max)),
        "yMin": max(-100.0, min(100.0, y_min)),
        "yMax": max(-100.0, min(100.0, y_max)),
    }


def _sanitize_graph_object(raw: dict[str, Any]) -> dict[str, Any]:
    graph_id = str(raw.get("id") or "").strip()
    if not graph_id:
        raise ValueError("3D graph id is required.")
    normalized_eq, _ = parse_safe_bivariate_expr(str(raw.get("equation") or ""))
    domain = _coerce_domain(raw.get("domain")) or {
        "xMin": -5.0,
        "xMax": 5.0,
        "yMin": -5.0,
        "yMax": 5.0,
    }
    raw_scale = raw.get("scale", 1.0)
    scale = (
        max(0.4, min(2.5, float(raw_scale)))
        if isinstance(raw_scale, (int, float))
        else 1.0
    )
    selected_pt = raw.get("selectedPoint")
    clean_point: dict[str, float] | None = None
    if (
        isinstance(selected_pt, dict)
        and isinstance(selected_pt.get("x"), (int, float))
        and isinstance(selected_pt.get("y"), (int, float))
    ):
        clean_point = {"x": float(selected_pt["x"]), "y": float(selected_pt["y"])}

    vf_p = str(raw.get("vectorFieldP") or "").strip()
    vf_q = str(raw.get("vectorFieldQ") or "").strip()
    if vf_p:
        vf_p, _ = parse_safe_bivariate_expr(vf_p)
    if vf_q:
        vf_q, _ = parse_safe_bivariate_expr(vf_q)

    graph_obj: dict[str, Any] = {
        "id": graph_id,
        "equation": normalized_eq,
        "domain": domain,
        "scale": scale,
        "position": _coerce_vec3(raw.get("position"), {"x": 0.0, "y": 0.0, "z": 0.0}),
        "rotation": _coerce_vec3(raw.get("rotation"), {"x": 0.0, "y": 0.0, "z": 0.0}),
        "visible": bool(raw.get("visible", True)),
        "showAxes": bool(raw.get("showAxes", True)),
        "showGrid": bool(raw.get("showGrid", True)),
        "wireframe": bool(raw.get("wireframe", False)),
        "selectedPoint": clean_point,
        "showTangentPlane": bool(raw.get("showTangentPlane", False)),
        "showGradient": bool(raw.get("showGradient", False)),
        "showDoubleIntegral": bool(raw.get("showDoubleIntegral", False)),
        "showVectorField": bool(raw.get("showVectorField", False)),
        "vectorFieldP": vf_p,
        "vectorFieldQ": vf_q,
    }
    raw_cam = raw.get("camera")
    if isinstance(raw_cam, dict):
        graph_obj["camera"] = {
            "position": _coerce_vec3(
                raw_cam.get("position"), {"x": 8.5, "y": 6.8, "z": 8.5}
            ),
            "target": _coerce_vec3(
                raw_cam.get("target"), {"x": 0.0, "y": 0.8, "z": 0.0}
            ),
        }
    return graph_obj


async def _handle_waiting_socket(
    websocket: WebSocket,
    canonical_room_id: str,
    room_code: str,
    user_id: str,
) -> None:
    await room_manager.connect_waiting(canonical_room_id, user_id, websocket)
    await websocket.send_json(
        {
            "type": "WAITING_STATUS",
            "roomId": room_code,
            "senderId": "server",
            "payload": {"status": "WAITING"},
        }
    )

    try:
        while True:
            raw_message: Any = await websocket.receive_json()
            if not isinstance(raw_message, dict):
                continue
            if raw_message.get("type") == "PING":
                await websocket.send_json(
                    {
                        "type": "PONG",
                        "roomId": room_code,
                        "senderId": "server",
                        "payload": {},
                    }
                )
                continue
            await websocket.send_json(
                {
                    "type": "ERROR",
                    "roomId": room_code,
                    "senderId": "server",
                    "payload": {
                        "code": "WAITING_ADMISSION",
                        "message": "Waiting for the host to admit you to the classroom.",
                    },
                }
            )
    except WebSocketDisconnect:
        room_manager.disconnect_waiting(canonical_room_id, user_id, websocket)


@router.websocket("/ws/rooms/{room_id}")
async def room_websocket(
    websocket: WebSocket,
    room_id: str,
    token: str | None = Query(default=None),
) -> None:
    with _open_db(websocket) as db:
        user = _authenticate_ws_user(db, token)
        if user is None:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Unauthorized")
            return

        room = _find_ws_room(db, room_id)
        if room is None or not room.active:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Room not found")
            return

        member = get_room_member(db, room.id, user.id)
        if member is None:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Forbidden")
            return

        canonical_room_id = room.id
        room_code = room.room_code
        user_id = user.id
        user_name = user.name
        admission_status = member.admission_status

    if admission_status != "ADMITTED":
        await _handle_waiting_socket(websocket, canonical_room_id, room_code, user_id)
        return

    await room_manager.connect(canonical_room_id, user_id, websocket)
    online_ids = room_manager.get_online_user_ids(canonical_room_id)

    snapshot_elements, snapshot_version = room_manager.get_snapshot(canonical_room_id)
    await websocket.send_json(
        {
            "type": "BOARD_SNAPSHOT",
            "roomId": room_code,
            "senderId": "server",
            "payload": {
                "elements": snapshot_elements,
                "highlights": room_manager.get_highlights(canonical_room_id),
                "equations": room_manager.get_equations(canonical_room_id),
                "graphs": room_manager.get_graphs(canonical_room_id),
                "audioStates": room_manager.get_audio_states(canonical_room_id),
                "version": snapshot_version,
                "onlineUserIds": online_ids,
            },
        }
    )

    await room_manager.broadcast_to_room(
        canonical_room_id,
        {
            "type": "JOIN_ROOM",
            "roomId": room_code,
            "senderId": user_id,
            "payload": {
                "userId": user_id,
                "onlineUserIds": online_ids,
            },
        },
        exclude_websocket=websocket,
    )
    await room_manager.broadcast_to_room(
        canonical_room_id,
        {
            "type": "USER_PRESENCE",
            "roomId": room_code,
            "senderId": "server",
            "payload": {
                "onlineUserIds": online_ids,
                "refreshMembers": False,
            },
        },
    )

    try:
        while True:
            raw_message: Any = await websocket.receive_json()
            if not isinstance(raw_message, dict):
                continue

            event_type = raw_message.get("type")
            payload = raw_message.get("payload")
            if not isinstance(payload, dict):
                payload = {}

            if event_type == "PING":
                await websocket.send_json(
                    {
                        "type": "PONG",
                        "roomId": room_code,
                        "senderId": "server",
                        "payload": {},
                    }
                )
                continue

            if event_type == "BOARD_REQUEST":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or fresh_member.admission_status != "ADMITTED":
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Classroom admission is required.",
                            },
                        }
                    )
                    continue
                elements, version = room_manager.get_snapshot(canonical_room_id)
                await websocket.send_json(
                    {
                        "type": "BOARD_SNAPSHOT",
                        "roomId": room_code,
                        "senderId": "server",
                        "payload": {
                            "elements": elements,
                            "highlights": room_manager.get_highlights(canonical_room_id),
                            "equations": room_manager.get_equations(canonical_room_id),
                            "graphs": room_manager.get_graphs(canonical_room_id),
                            "audioStates": room_manager.get_audio_states(canonical_room_id),
                            "version": version,
                            "onlineUserIds": room_manager.get_online_user_ids(canonical_room_id),
                        },
                    }
                )
                continue

            if event_type == "BOARD_UPDATE":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or not can_member_write(fresh_member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to edit this board.",
                            },
                        }
                    )
                    continue

                elements = payload.get("elements")
                if not isinstance(elements, list):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "INVALID_PAYLOAD",
                                "message": "BOARD_UPDATE requires an elements list.",
                            },
                        }
                    )
                    continue

                version = room_manager.update_snapshot(canonical_room_id, elements)
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "BOARD_UPDATE",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "elements": elements,
                            "version": version,
                        },
                    },
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "HIGHLIGHT_UPDATE":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or not can_member_highlight(fresh_member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_HIGHLIGHT",
                                "message": "Highlight permission is disabled for your account.",
                            },
                        }
                    )
                    continue

                strokes = payload.get("strokes")
                if not isinstance(strokes, list):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "INVALID_PAYLOAD",
                                "message": "HIGHLIGHT_UPDATE requires a strokes list.",
                            },
                        }
                    )
                    continue

                entry = room_manager.set_user_highlights(
                    canonical_room_id,
                    user_id,
                    user_name,
                    strokes,
                )
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "HIGHLIGHT_UPDATE",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": entry,
                    },
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "HIGHLIGHT_CLEAR_ALL":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if (
                    fresh_member is None
                    or fresh_member.admission_status != "ADMITTED"
                    or fresh_member.role != "EDUCATOR"
                ):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Only the educator can clear all class highlights.",
                            },
                        }
                    )
                    continue

                room_manager.clear_all_highlights(canonical_room_id)
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "HIGHLIGHT_CLEAR_ALL",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {},
                    },
                )
                continue

            if event_type == "AUDIO_STATE":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or fresh_member.admission_status != "ADMITTED":
                    continue
                mic_enabled = bool(payload.get("micEnabled"))
                room_manager.set_audio_state(canonical_room_id, user_id, mic_enabled)
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "AUDIO_STATE",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "userId": user_id,
                            "micEnabled": mic_enabled,
                        },
                    },
                )
                continue

            if event_type == "HOST_MUTE_USER":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if (
                    fresh_member is None
                    or fresh_member.admission_status != "ADMITTED"
                    or fresh_member.role != "EDUCATOR"
                ):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Only the educator can mute participants.",
                            },
                        }
                    )
                    continue
                target_user_id = payload.get("targetUserId")
                if not isinstance(target_user_id, str) or not target_user_id:
                    continue
                room_manager.set_audio_state(canonical_room_id, target_user_id, False)
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "AUDIO_STATE",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {
                            "userId": target_user_id,
                            "micEnabled": False,
                        },
                    },
                )
                await room_manager.send_to_admitted_user(
                    canonical_room_id,
                    target_user_id,
                    {
                        "type": "HOST_MUTED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {"mutedBy": user_name},
                    },
                )
                continue

            if event_type == "HOST_MUTE_ALL":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if (
                    fresh_member is None
                    or fresh_member.admission_status != "ADMITTED"
                    or fresh_member.role != "EDUCATOR"
                ):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_ACTION",
                                "message": "Only the educator can mute all participants.",
                            },
                        }
                    )
                    continue
                muted_ids = room_manager.mute_all_audio(
                    canonical_room_id,
                    except_user_id=user_id,
                )
                for uid in muted_ids:
                    await room_manager.broadcast_to_room(
                        canonical_room_id,
                        {
                            "type": "AUDIO_STATE",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": {"userId": uid, "micEnabled": False},
                        },
                    )
                    await room_manager.send_to_admitted_user(
                        canonical_room_id,
                        uid,
                        {
                            "type": "HOST_MUTED",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": {"mutedBy": user_name},
                        },
                    )
                continue

            if event_type in ("RTC_OFFER", "RTC_ANSWER", "RTC_ICE_CANDIDATE"):
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or fresh_member.admission_status != "ADMITTED":
                    continue
                target_user_id = payload.get("targetUserId")
                if not isinstance(target_user_id, str) or not target_user_id:
                    continue
                await room_manager.send_to_admitted_user(
                    canonical_room_id,
                    target_user_id,
                    {
                        "type": event_type,
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": payload,
                    },
                )
                continue

            if event_type == "EQUATION_CREATED":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or not can_member_write(fresh_member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to add equations.",
                            },
                        }
                    )
                    continue

                raw_eq = payload.get("equation")
                if not isinstance(raw_eq, dict) or not isinstance(raw_eq.get("id"), str):
                    continue
                valid, normalized_latex, error_msg = validate_latex_expression(
                    str(raw_eq.get("latex", ""))
                )
                if not valid:
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "INVALID_EQUATION",
                                "message": error_msg or "Invalid equation.",
                            },
                        }
                    )
                    continue

                equation_obj = {
                    "id": raw_eq["id"],
                    "type": "equation",
                    "latex": normalized_latex,
                    "x": float(raw_eq.get("x", 200)),
                    "y": float(raw_eq.get("y", 200)),
                    "scale": max(0.6, min(3.0, float(raw_eq.get("scale", 1.1)))),
                    "rotation": float(raw_eq.get("rotation", 0)),
                }
                room_manager.add_equation(canonical_room_id, equation_obj)
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "EQUATION_CREATED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {"equation": equation_obj},
                    },
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "OBJECT_MOVED":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or not can_member_write(fresh_member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to move or edit equations.",
                            },
                        }
                    )
                    continue

                eq_id = payload.get("id")
                if not isinstance(eq_id, str) or not eq_id:
                    continue
                patch: dict[str, Any] = {}
                for coord in ("x", "y", "rotation"):
                    if coord in payload and isinstance(payload[coord], (int, float)):
                        patch[coord] = float(payload[coord])
                if "scale" in payload and isinstance(payload["scale"], (int, float)):
                    patch["scale"] = max(0.6, min(3.0, float(payload["scale"])))
                if "latex" in payload and isinstance(payload["latex"], str):
                    valid, normalized_latex, error_msg = validate_latex_expression(
                        payload["latex"]
                    )
                    if not valid:
                        await websocket.send_json(
                            {
                                "type": "ERROR",
                                "roomId": room_code,
                                "senderId": "server",
                                "payload": {
                                    "code": "INVALID_EQUATION",
                                    "message": error_msg or "Invalid equation.",
                                },
                            }
                        )
                        continue
                    patch["latex"] = normalized_latex

                updated = room_manager.update_equation(canonical_room_id, eq_id, patch)
                if updated is not None:
                    await room_manager.broadcast_to_room(
                        canonical_room_id,
                        {
                            "type": "OBJECT_MOVED",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": updated,
                        },
                        exclude_websocket=websocket,
                    )
                continue

            if event_type == "OBJECT_DELETED":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or not can_member_write(fresh_member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to delete equations.",
                            },
                        }
                    )
                    continue

                eq_id = payload.get("id")
                if isinstance(eq_id, str) and room_manager.delete_equation(
                    canonical_room_id, eq_id
                ):
                    await room_manager.broadcast_to_room(
                        canonical_room_id,
                        {
                            "type": "OBJECT_DELETED",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": {"id": eq_id},
                        },
                        exclude_websocket=websocket,
                    )
                continue

            if event_type == "GRAPH_3D_CREATED":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or not can_member_write(fresh_member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to create 3D graphs.",
                            },
                        }
                    )
                    continue

                raw_graph = payload.get("graph")
                if not isinstance(raw_graph, dict):
                    continue
                try:
                    graph_obj = _sanitize_graph_object(raw_graph)
                except (HTTPException, ValueError) as exc:
                    msg = exc.detail if isinstance(exc, HTTPException) else str(exc)
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "INVALID_GRAPH",
                                "message": str(msg),
                            },
                        }
                    )
                    continue

                room_manager.upsert_graph(canonical_room_id, graph_obj)
                await room_manager.broadcast_to_room(
                    canonical_room_id,
                    {
                        "type": "GRAPH_3D_CREATED",
                        "roomId": room_code,
                        "senderId": user_id,
                        "payload": {"graph": graph_obj},
                    },
                    exclude_websocket=websocket,
                )
                continue

            if event_type == "GRAPH_TRANSFORM":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or not can_member_write(fresh_member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to modify 3D graphs.",
                            },
                        }
                    )
                    continue

                graph_id = payload.get("graphId")
                if not isinstance(graph_id, str) or not graph_id.strip():
                    continue

                patch: dict[str, Any] = {}
                try:
                    if "equation" in payload and isinstance(payload["equation"], str):
                        eq_norm, _ = parse_safe_bivariate_expr(payload["equation"])
                        patch["equation"] = eq_norm
                    if "domain" in payload:
                        clean_dom = _coerce_domain(payload["domain"])
                        if clean_dom is None:
                            raise ValueError("Invalid 3D domain bounds.")
                        patch["domain"] = clean_dom
                    if "scale" in payload and isinstance(payload["scale"], (int, float)):
                        patch["scale"] = max(0.4, min(2.5, float(payload["scale"])))
                    if "position" in payload and isinstance(payload["position"], dict):
                        patch["position"] = _coerce_vec3(
                            payload["position"], {"x": 0.0, "y": 0.0, "z": 0.0}
                        )
                    if "rotation" in payload and isinstance(payload["rotation"], dict):
                        patch["rotation"] = _coerce_vec3(
                            payload["rotation"], {"x": 0.0, "y": 0.0, "z": 0.0}
                        )
                    for flag in (
                        "visible",
                        "showAxes",
                        "showGrid",
                        "wireframe",
                        "showTangentPlane",
                        "showGradient",
                        "showDoubleIntegral",
                        "showVectorField",
                    ):
                        if flag in payload and isinstance(payload[flag], bool):
                            patch[flag] = payload[flag]
                    if "selectedPoint" in payload:
                        raw_pt = payload["selectedPoint"]
                        if raw_pt is None:
                            patch["selectedPoint"] = None
                        elif (
                            isinstance(raw_pt, dict)
                            and isinstance(raw_pt.get("x"), (int, float))
                            and isinstance(raw_pt.get("y"), (int, float))
                        ):
                            patch["selectedPoint"] = {
                                "x": float(raw_pt["x"]),
                                "y": float(raw_pt["y"]),
                            }
                    if "vectorFieldP" in payload:
                        raw_p = str(payload["vectorFieldP"] or "").strip()
                        patch["vectorFieldP"] = (
                            parse_safe_bivariate_expr(raw_p)[0] if raw_p else ""
                        )
                    if "vectorFieldQ" in payload:
                        raw_q = str(payload["vectorFieldQ"] or "").strip()
                        patch["vectorFieldQ"] = (
                            parse_safe_bivariate_expr(raw_q)[0] if raw_q else ""
                        )
                    if "camera" in payload and isinstance(payload["camera"], dict):
                        cam = payload["camera"]
                        patch["camera"] = {
                            "position": _coerce_vec3(
                                cam.get("position"), {"x": 8.5, "y": 6.8, "z": 8.5}
                            ),
                            "target": _coerce_vec3(
                                cam.get("target"), {"x": 0.0, "y": 0.8, "z": 0.0}
                            ),
                        }
                except (HTTPException, ValueError) as exc:
                    msg = exc.detail if isinstance(exc, HTTPException) else str(exc)
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "INVALID_GRAPH",
                                "message": str(msg),
                            },
                        }
                    )
                    continue

                if not patch:
                    continue

                # Auto-create default graph entry if transform arrives first
                updated_graph = room_manager.update_graph(
                    canonical_room_id, graph_id.strip(), patch
                )
                if updated_graph is None and "equation" in patch:
                    base_graph = _sanitize_graph_object(
                        {"id": graph_id.strip(), **patch}
                    )
                    updated_graph = room_manager.upsert_graph(
                        canonical_room_id, base_graph
                    )

                if updated_graph is not None:
                    await room_manager.broadcast_to_room(
                        canonical_room_id,
                        {
                            "type": "GRAPH_TRANSFORM",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": {
                                "graphId": graph_id.strip(),
                                **patch,
                            },
                        },
                        exclude_websocket=websocket,
                    )
                continue

            if event_type == "GRAPH_3D_DELETED":
                fresh_member = _check_member_in_fresh_session(
                    websocket,
                    canonical_room_id,
                    user_id,
                )
                if fresh_member is None or not can_member_write(fresh_member):
                    await websocket.send_json(
                        {
                            "type": "ERROR",
                            "roomId": room_code,
                            "senderId": "server",
                            "payload": {
                                "code": "FORBIDDEN_WRITE",
                                "message": "Write permission is required to delete 3D graphs.",
                            },
                        }
                    )
                    continue

                graph_id = payload.get("graphId")
                if isinstance(graph_id, str) and room_manager.delete_graph(
                    canonical_room_id, graph_id
                ):
                    await room_manager.broadcast_to_room(
                        canonical_room_id,
                        {
                            "type": "GRAPH_3D_DELETED",
                            "roomId": room_code,
                            "senderId": user_id,
                            "payload": {"graphId": graph_id},
                        },
                        exclude_websocket=websocket,
                    )
                continue

    except WebSocketDisconnect:
        fully_offline = room_manager.disconnect(canonical_room_id, user_id, websocket)
        if fully_offline:
            room_manager.set_audio_state(canonical_room_id, user_id, False)
            remaining_ids = room_manager.get_online_user_ids(canonical_room_id)
            await room_manager.broadcast_to_room(
                canonical_room_id,
                {
                    "type": "AUDIO_STATE",
                    "roomId": room_code,
                    "senderId": user_id,
                    "payload": {
                        "userId": user_id,
                        "micEnabled": False,
                    },
                },
            )
            await room_manager.broadcast_to_room(
                canonical_room_id,
                {
                    "type": "LEAVE_ROOM",
                    "roomId": room_code,
                    "senderId": user_id,
                    "payload": {
                        "userId": user_id,
                        "onlineUserIds": remaining_ids,
                    },
                },
            )
            await room_manager.broadcast_to_room(
                canonical_room_id,
                {
                    "type": "USER_PRESENCE",
                    "roomId": room_code,
                    "senderId": "server",
                    "payload": {
                        "onlineUserIds": remaining_ids,
                        "refreshMembers": False,
                    },
                },
            )
