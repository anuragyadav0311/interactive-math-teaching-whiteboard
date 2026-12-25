from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.dependencies import bearer_scheme, get_current_user, get_optional_user
from app.auth.schemas import (
    AuthResponse,
    LoginRequest,
    ProfileUpdateRequest,
    RegisterRequest,
    UserResponse,
    VerificationConfirmRequest,
    VerificationConfirmResponse,
    VerificationRequestResponse,
    WsTicketResponse,
)
from app.auth.security import (
    create_access_token,
    decode_access_token,
    hash_password,
    verify_password_with_timing_parity,
)
from app.auth.ws_tickets import TicketCapacityError, ticket_store
from app.core import limits
from app.core.config import settings
from app.core.logging import audit
from app.database.models import User
from app.database.session import get_db
from app.email import delivery as email_delivery
from app.email import verification as email_verification

router = APIRouter(prefix="/auth", tags=["auth"])


def _to_user_response(user: User) -> UserResponse:
    return UserResponse(
        id=user.id,
        name=user.name,
        email=user.email,
        created_at=user.created_at,
        email_verified=user.email_verified_at is not None,
        email_verified_at=user.email_verified_at,
        email_verification_available=email_delivery.email_delivery_available(),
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
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    audit("account_registered", user_id=user.id)
    token = create_access_token(user_id=user.id, token_version=user.token_version)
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

    audit("login_succeeded", user_id=user.id)
    token = create_access_token(user_id=user.id, token_version=user.token_version)
    return AuthResponse(access_token=token, user=_to_user_response(user))


@router.post("/logout")
async def logout(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    """Invalidate every outstanding token for the current user.

    Tokens carry the ``token_version`` they were issued with, so incrementing it
    rejects all previously issued tokens on both HTTP and WebSocket paths. The
    in-process socket registry is also revoked immediately so an established
    admitted or waiting socket cannot receive another room update.
    """
    from app.websocket.manager import room_manager

    current_user.token_version += 1
    db.add(current_user)
    db.commit()
    # Private practice deliberately survives End, not revocation of this user.
    practice = getattr(request.app.state, "practice_store", None)
    if practice is not None:
        practice.retire_user(current_user.id)
    await room_manager.revoke_user_sessions(current_user.id)
    audit("logout", user_id=current_user.id)
    return {"ok": True}


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)) -> UserResponse:
    return _to_user_response(current_user)


@router.patch("/me", response_model=UserResponse)
def update_profile(
    payload: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserResponse:
    current_user.name = payload.name
    db.commit()
    audit("profile_updated", user_id=current_user.id)
    return _to_user_response(current_user)


@router.post("/email/verification", response_model=VerificationRequestResponse)
def request_email_verification(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VerificationRequestResponse:
    """Send a fresh verification link to the account's own address.

    Nothing about this endpoint gates anything. An unverified account signs in,
    creates rooms and joins unrestricted rooms exactly as before; verification
    only matters to a room whose host asked for a domain restriction.

    The response says whether a message went out and how it went out — never the
    link itself, which would hand the token to anything that can read an HTTP
    response (a proxy log, a browser history entry, a shoulder).
    """
    limits.enforce_http_limit(
        limits.client_key(request, f"verify-request:{current_user.id}"),
        capacity=limits.EMAIL_VERIFICATION_REQUEST_ATTEMPTS,
        window_seconds=limits.EMAIL_VERIFICATION_REQUEST_WINDOW_SECONDS,
        detail="Too many verification emails requested. Please wait before trying again.",
    )

    config = email_delivery.delivery_config()
    if current_user.email_verified_at is not None:
        return VerificationRequestResponse(
            status="already_verified", delivery=config.mode, expires_in=0
        )

    if not email_delivery.email_delivery_available():
        # Refusing is the honest answer: without a relay there is no way to prove
        # ownership, so pretending to have sent something would be a lie the
        # person cannot detect until the link never arrives.
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Email verification is not available on this server.",
        )

    token, staged = email_verification.stage_token(
        db, current_user, ttl_hours=limits.EMAIL_VERIFICATION_TTL_HOURS
    )
    verify_url = email_verification.build_verify_url(settings.public_base_url, token)
    try:
        email_delivery.send_verification_email(
            to=current_user.email, verify_url=verify_url, config=config
        )
    except email_delivery.EmailDeliveryError:
        # The staged token never became the live one, so the link the person
        # already has — if any — is still the one that works. Deleting the
        # staged row keeps the table honest about what was delivered.
        email_verification.discard_token(db, staged.id)
        # The exception is not stringified: an SMTP banner can echo credentials.
        audit("email_verification_send_failed", user_id=current_user.id)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="We could not send the verification email. Please try again later.",
        ) from None

    # Only now may the new link supersede the previous one: it is the first
    # moment at which this token is known to have been delivered.
    if not email_verification.activate_token(db, staged.id):
        audit("email_verification_activate_failed", user_id=current_user.id)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="We could not complete the verification request. Please try again.",
        )

    # No token, no link, no address in the log — only the fact that a message was
    # handed to a relay.
    audit("email_verification_requested", user_id=current_user.id, delivery=config.mode)
    return VerificationRequestResponse(
        status="sent",
        delivery=config.mode,
        expires_in=limits.EMAIL_VERIFICATION_TTL_HOURS * 3600,
    )


@router.post("/email/verify", response_model=VerificationConfirmResponse)
def confirm_email_verification(
    payload: VerificationConfirmRequest,
    request: Request,
    current_user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
) -> VerificationConfirmResponse:
    """Redeem a link. The token is the credential, so signing in is optional.

    Rate-limited per client because this is the one unauthenticated endpoint that
    accepts a guessable-shaped secret, and a wrong guess must be cheap to reject
    but expensive to repeat.
    """
    limits.enforce_http_limit(
        limits.client_key(request, "verify-confirm"),
        capacity=limits.EMAIL_VERIFICATION_CONFIRM_ATTEMPTS,
        window_seconds=limits.EMAIL_VERIFICATION_CONFIRM_WINDOW_SECONDS,
        detail="Too many verification attempts. Please wait and try again.",
    )

    result = email_verification.consume_token(db, payload.token)
    if result.status == "verified":
        audit("email_verified", user_id=result.user_id)

    # Only the account that owns the token is told which account it was: a link
    # opened on someone else's device must not print a name and an address.
    account = None
    if current_user is not None and result.user_id == current_user.id:
        db.refresh(current_user)
        account = _to_user_response(current_user)

    return VerificationConfirmResponse(status=result.status, user=account)


@router.post("/ws-ticket", response_model=WsTicketResponse)
def issue_websocket_ticket(
    request: Request,
    current_user: User = Depends(get_current_user),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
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
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        session_expires_at = float(decode_access_token(credentials.credentials)["exp"])
    except (KeyError, TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid session",
            headers={"WWW-Authenticate": "Bearer"},
        ) from None
    try:
        ticket, expires_in = ticket_store.issue(
            user_id=current_user.id,
            token_version=current_user.token_version,
            session_expires_at=session_expires_at,
        )
    except TicketCapacityError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    return WsTicketResponse(ticket=ticket, expires_in=expires_in)
