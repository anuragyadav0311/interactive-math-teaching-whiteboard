from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.schemas import (
    AuthResponse,
    LoginRequest,
    RegisterRequest,
    UserResponse,
    WsTicketResponse,
)
from app.auth.security import (
    create_access_token,
    hash_password,
    verify_password_with_timing_parity,
)
from app.auth.ws_tickets import TicketCapacityError, ticket_store
from app.core import limits
from app.core.logging import audit
from app.database.models import User
from app.database.session import get_db

router = APIRouter(prefix="/auth", tags=["auth"])


def _to_user_response(user: User) -> UserResponse:
    role = "EDUCATOR" if user.role == "EDUCATOR" else "STUDENT"
    return UserResponse(
        id=user.id,
        name=user.name,
        email=user.email,
        role=role,
        created_at=user.created_at,
    )


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthResponse:
    limits.enforce_http_limit(
        limits.client_key(request, "register"),
        capacity=limits.REGISTER_ATTEMPTS,
        window_seconds=limits.REGISTER_WINDOW_SECONDS,
        detail="Too many registration attempts. Please wait and try again.",
    )
    normalized_email = payload.email.strip().lower()
    existing = db.scalar(select(User).where(User.email == normalized_email))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    user = User(
        name=payload.name.strip(),
        email=normalized_email,
        password_hash=hash_password(payload.password),
        # Public registration can only create students. Teachers are provisioned
        # out-of-band via `python -m app.cli provision-teacher`.
        role="STUDENT",
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    audit("account_registered", user_id=user.id)
    token = create_access_token(
        user_id=user.id, role=user.role, token_version=user.token_version
    )
    return AuthResponse(access_token=token, user=_to_user_response(user))


@router.post("/login", response_model=AuthResponse)
def login(
    payload: LoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthResponse:
    normalized_email = payload.email.strip().lower()

    # Two ceilings: a tight one per account, and a looser one per address so
    # rotating emails cannot turn the login form into a scrypt work amplifier.
    limits.enforce_http_limit(
        limits.client_key(request, "login-ip"),
        capacity=limits.LOGIN_IP_ATTEMPTS,
        window_seconds=limits.LOGIN_IP_WINDOW_SECONDS,
        detail="Too many sign-in attempts. Please wait and try again.",
    )
    limits.enforce_http_limit(
        limits.client_key(request, f"login:{normalized_email}"),
        capacity=limits.LOGIN_ATTEMPTS,
        window_seconds=limits.LOGIN_WINDOW_SECONDS,
        detail="Too many sign-in attempts. Please wait and try again.",
    )

    user = db.scalar(select(User).where(User.email == normalized_email))

    # Run the same password derivation whether or not the account exists, so an
    # unknown email does not answer measurably faster than a wrong password.
    stored_hash = user.password_hash if user is not None else None
    password_matches = verify_password_with_timing_parity(payload.password, stored_hash)
    if user is None or not password_matches:
        audit(
            "login_failed",
            user_id=user.id if user is not None else "unknown",
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    audit("login_succeeded", user_id=user.id, role=user.role)
    token = create_access_token(
        user_id=user.id, role=user.role, token_version=user.token_version
    )
    return AuthResponse(access_token=token, user=_to_user_response(user))


@router.post("/logout")
def logout(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    """Invalidate every outstanding token for the current user.

    Tokens carry the ``token_version`` they were issued with, so incrementing it
    rejects all previously issued tokens on both HTTP and WebSocket paths.
    """
    current_user.token_version += 1
    db.add(current_user)
    db.commit()
    audit("logout", user_id=current_user.id)
    return {"ok": True}


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)) -> UserResponse:
    return _to_user_response(current_user)


@router.post("/ws-ticket", response_model=WsTicketResponse)
def issue_websocket_ticket(
    request: Request,
    current_user: User = Depends(get_current_user),
) -> WsTicketResponse:
    """Exchange a bearer token for a single-use WebSocket ticket.

    The ticket is presented in the first frame of the socket rather than in the
    URL, so the credential never reaches access logs. It is bound to the caller's
    current ``token_version``: signing out invalidates unused tickets too.
    """
    limits.enforce_http_limit(
        limits.client_key(request, f"ws-ticket:{current_user.id}"),
        capacity=limits.WS_TICKET_ATTEMPTS,
        window_seconds=limits.WS_TICKET_WINDOW_SECONDS,
        detail="Too many connection attempts. Please wait and try again.",
    )
    try:
        ticket, expires_in = ticket_store.issue(
            user_id=current_user.id,
            token_version=current_user.token_version,
        )
    except TicketCapacityError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    return WsTicketResponse(ticket=ticket, expires_in=expires_in)
