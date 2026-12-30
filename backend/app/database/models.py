from datetime import datetime, timezone
import uuid

from sqlalchemy import (
    Boolean,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    text,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.session import Base


def _uuid_str() -> str:
    return str(uuid.uuid4())


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="MEMBER")
    # LEGACY, NOT AUTHORIZATION. Retained because dropping a column on SQLite
    # rebuilds the table, and rebuilding ``users`` cascades through
    # ``rooms.owner_id`` and ``room_members.user_id`` - deleting every room and
    # membership in the database (observed, see migration 0004). Migration 0004
    # rewrites every value to "MEMBER"; nothing may read this column.
    #
    # Accounts are not teachers or students: any account may host a room, and
    # hosting is expressed per room by ``Room.owner_id``. A global role would be a
    # second source of authority that could disagree with ownership - exactly the
    # bug that let a member row claiming "EDUCATOR" act as a host in someone
    # else's room.
    # Incremented on logout. Access tokens carry the version they were issued
    # with, so bumping this invalidates every outstanding token for the user.
    token_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # When the address was proven to belong to this account, or NULL if it never
    # was. Registration deliberately does not set it: issuing an access token
    # proves control of a password, never control of a mailbox. Only a token
    # delivered to the address (or, in development, printed by the console
    # sender) can set this, and only a verified address may satisfy a room's
    # domain policy.
    email_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now, nullable=False)

    owned_rooms: Mapped[list["Room"]] = relationship(back_populates="owner")
    memberships: Mapped[list["RoomMember"]] = relationship(back_populates="user")

    @property
    def email_verified(self) -> bool:
        return self.email_verified_at is not None


class Room(Base):
    __tablename__ = "rooms"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    room_code: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    subject: Mapped[str] = mapped_column(String(80), nullable=False, default="Mathematics")
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Three-state lifecycle (M8.Q3): ACTIVE accepts work, ENDING means the host
    # asked to end the session and the final durable save may still be in
    # flight (mutations are refused, existing sockets stay connected so they
    # can display the ending state), ENDED is terminal. ``active`` stays and
    # means "not ENDED"; rows where the two disagree (active=False) are ENDED.
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="ACTIVE", server_default="ACTIVE"
    )
    # Survives restarts and tells clients whether this room ever had board
    # content. Without it an empty in-memory snapshot is indistinguishable from
    # "the server lost the board", which is exactly the ambiguity we must not
    # hide. The real board payload arrives with durable lessons (Milestone 6).
    board_had_content: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="0", nullable=False
    )
    # "OPEN" (default) or "EMAIL_DOMAIN". The policy belongs to the room, never
    # to the account: the same person is a stranger to one room's rule and welcome
    # in another. Stored as a string rather than a boolean so a future policy kind
    # does not need a new column.
    join_domain_policy: Mapped[str] = mapped_column(
        String(16), nullable=False, default="OPEN", server_default="OPEN"
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now, nullable=False)

    owner: Mapped["User"] = relationship(back_populates="owned_rooms")
    members: Mapped[list["RoomMember"]] = relationship(
        back_populates="room",
        cascade="all, delete-orphan",
        order_by="RoomMember.joined_at",
    )
    lessons: Mapped[list["Lesson"]] = relationship(
        back_populates="room",
        cascade="all, delete-orphan",
    )
    invitations: Mapped[list["RoomInvitation"]] = relationship(
        back_populates="room",
        cascade="all, delete-orphan",
    )
    allowed_domains: Mapped[list["RoomAllowedDomain"]] = relationship(
        back_populates="room",
        cascade="all, delete-orphan",
        order_by="RoomAllowedDomain.domain",
    )


class RoomInvitation(Base):
    """A revocable, expiring credential that lets a student request entry.

    Only the SHA-256 of the token is stored, so a database leak does not hand out
    working invitation links. ``room_code`` is a human-readable label and is
    deliberately *not* an access secret.
    """

    __tablename__ = "room_invitations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    room_id: Mapped[str] = mapped_column(
        ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False, index=True
    )
    token_hash: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, nullable=False
    )
    created_by: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    room: Mapped["Room"] = relationship(back_populates="invitations")


class RoomJoinDenial(Base):
    """Records that the owner declined a specific user's request to join.

    Deleting the ``RoomMember`` row alone made denial meaningless: the next
    ``POST /rooms/join`` with a still-valid invitation recreated a WAITING row
    immediately, so the host's decision was discarded within seconds. This row
    survives member deletion and is what ``join`` consults.

    Denial is scoped to the room, not to an invitation token, because a member
    row never recorded which invitation was used. It lasts for the lifetime of
    the room: each lesson gets its own room, and a teacher who wants to admit a
    previously declined student creates a new session.
    """

    __tablename__ = "room_join_denials"
    __table_args__ = (
        UniqueConstraint("room_id", "user_id", name="uq_room_denial_room_user"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    room_id: Mapped[str] = mapped_column(
        ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    denied_by: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    denied_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )


class RoomAllowedDomain(Base):
    """One domain a restricted room accepts.

    A child table rather than a comma-separated string on ``rooms``: the unique
    constraint is what makes "the same domain twice" impossible, and a stored
    list would have to be re-parsed and re-validated on every read. Every row is
    already in canonical form (lowercase ASCII, no trailing dot) because the API
    normalizes before writing; nothing else may insert here.
    """

    __tablename__ = "room_allowed_domains"
    __table_args__ = (
        UniqueConstraint("room_id", "domain", name="uq_room_allowed_domain"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    room_id: Mapped[str] = mapped_column(
        ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False, index=True
    )
    domain: Mapped[str] = mapped_column(String(253), nullable=False)

    room: Mapped["Room"] = relationship(back_populates="allowed_domains")


class RoomMember(Base):
    __tablename__ = "room_members"
    __table_args__ = (UniqueConstraint("room_id", "user_id", name="uq_room_member_room_user"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    room_id: Mapped[str] = mapped_column(ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="MEMBER")
    # LEGACY, NOT AUTHORIZATION. This column predates role-neutral accounts and
    # is retained only so existing rows keep loading; the migration that removed
    # ``users.role`` normalizes every value to "MEMBER". Nothing may read it to
    # decide access. Host authority is ``Room.owner_id == user_id``; participant
    # permissions are ``admission_status`` plus the three ``can_*`` flags below.
    admission_status: Mapped[str] = mapped_column(String(20), nullable=False, default="WAITING")
    can_view: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    can_write: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    can_highlight: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now, nullable=False)

    room: Mapped["Room"] = relationship(back_populates="members")
    user: Mapped["User"] = relationship(back_populates="memberships")


class Lesson(Base):
    """The durable copy of one classroom's board.

    One lesson per room (enforced by ``uq_lessons_room``): a room *is* a lesson,
    and ``archived`` hides it without destroying the row. Until M6 this table
    existed but nothing wrote to it, so a restart lost the board entirely.
    """

    __tablename__ = "lessons"
    __table_args__ = (Index("uq_lessons_room", "room_id", unique=True),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    room_id: Mapped[str] = mapped_column(ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)

    # Payload contract version. Independent of the database schema: it lets the
    # stored JSON gain fields (graphs, later) without another migration, and lets
    # the loader refuse a payload it does not understand.
    schema_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    # Optimistic-concurrency token: the revision this payload represents. A save
    # must name the revision it started from, or it is refused with 409.
    revision: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )

    board_state_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    equations_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    graphs_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    # Marks drawn over graphs, in graph data coordinates. A separate collection
    # from `graphs_json` on purpose: an annotation is append/remove-only, so it
    # must not contend with a graph spec's `baseRevision` (see
    # app/graphs/annotations.py and docs/graphs.md §6a).
    graph_annotations_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)

    archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now, nullable=False)
    # Nullable so the additive migration can add it to an existing table without
    # a non-constant default; the ORM always sets it on write.
    updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, nullable=True
    )

    room: Mapped["Room"] = relationship(back_populates="lessons")


class LessonFile(Base):
    """One binary file referenced by a lesson's board.

    Excalidraw image elements carry a ``fileId``; the bytes live here rather than
    inside every autosave payload, so a board with a screenshot does not re-upload
    it on each debounce tick. Bounded by the lesson service (per-file and
    per-lesson ceilings) and removed with its lesson by the foreign key.
    """

    __tablename__ = "lesson_files"
    __table_args__ = (
        UniqueConstraint("lesson_id", "file_id", name="uq_lesson_files_lesson_file"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    lesson_id: Mapped[str] = mapped_column(
        ForeignKey("lessons.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # The renderer's own id (base62-ish), never used as a path.
    file_id: Mapped[str] = mapped_column(String(64), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(64), nullable=False)
    byte_size: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    # SHA-256 of `content`, hex. Empty for rows written before M8.Q3: the upload
    # path verifies those against the actual bytes instead of trusting the cache.
    content_hash: Mapped[str] = mapped_column(
        String(64), nullable=False, default="", server_default=""
    )
    # Staged (False) bytes are not yet referenced by any accepted lesson save;
    # committed (True) bytes are immutable. A staged row that is never committed
    # is orphan storage reclaimable by the same pruning that drops unreferenced
    # files.
    committed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )


class EmailVerificationToken(Base):
    """A single-use credential that proves control of one address.

    Only the SHA-256 of the token is stored, for the same reason invitation
    tokens are hashed: a database leak must not hand out working links. The row
    records the address it was issued for, so a token minted before an email
    change cannot verify the new one.

    Superseded tokens are deleted rather than kept, which makes "the newest link
    is the only valid link" a property of the data instead of a rule someone has
    to remember to apply.
    """

    __tablename__ = "email_verification_tokens"

    # One live link per account, enforced by the database rather than by the
    # issuing code remembering to delete first. Partial, so the pending rows a
    # failed send leaves behind do not collide with the live link.
    __table_args__ = (
        Index(
            "uq_email_verification_tokens_active_user",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'active'"),
            sqlite_where=text("status = 'active'"),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # The address this token was issued to. Verification must not silently
    # confirm a different address than the one the mail was sent to.
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    token_hash: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    consumed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # ``pending`` until the relay has accepted the message, then ``active``.
    #
    # The two states exist because the message has to be sent *after* the token
    # exists (the link contains it) but *before* it may supersede the previous
    # link. A partial unique index on (user_id) WHERE status = 'active' makes
    # "one live link per account" a property of the database rather than a rule
    # every writer has to remember. Pending rows are inert: redemption requires
    # ``active``, so a staged token is never a credential.
    #
    # The server default is ``active`` so rows written before this column existed
    # keep working after the migration without rewriting them, and so a caller
    # that forgets to set it produces a usable link rather than a dead one.
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="active", default="active"
    )


class ProviderAccountingState(Base):
    """Single shared serialization row, created atomically on first use."""
    __tablename__ = "provider_accounting_state"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    serial: Mapped[int] = mapped_column(BigInteger, nullable=False)
    last_epoch_ms: Mapped[int] = mapped_column(BigInteger, nullable=False)
    policy_key: Mapped[str | None] = mapped_column(String(64))
    currency: Mapped[str | None] = mapped_column(String(3))
    __table_args__ = (CheckConstraint("id = 1", name="ck_provider_accounting_singleton"),)


class ProviderReservation(Base):
    """Content-free, immutable dispatch identity; no foreign-key cascade resets spend."""
    __tablename__ = "provider_reservations"
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    request_key: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    owner_key: Mapped[str] = mapped_column(String(64), nullable=False)
    scope_key: Mapped[str] = mapped_column(String(64), nullable=False)
    binding_key: Mapped[str] = mapped_column(String(64), nullable=False)
    model_id: Mapped[str] = mapped_column(String(120), nullable=False)
    model_revision: Mapped[str] = mapped_column(String(96), nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False)
    mode: Mapped[str] = mapped_column(String(16), nullable=False)
    price_version: Mapped[str] = mapped_column(String(96), nullable=False)
    currency: Mapped[str | None] = mapped_column(String(3))
    max_input: Mapped[int] = mapped_column(Integer, nullable=False)
    max_output: Mapped[int] = mapped_column(Integer, nullable=False)
    max_image: Mapped[int] = mapped_column(Integer, nullable=False)
    input_rate: Mapped[int] = mapped_column(BigInteger, nullable=False)
    output_rate: Mapped[int] = mapped_column(BigInteger, nullable=False)
    image_rate: Mapped[int] = mapped_column(BigInteger, nullable=False)
    max_cost: Mapped[int] = mapped_column(BigInteger, nullable=False)
    actual_input: Mapped[int | None] = mapped_column(Integer)
    actual_output: Mapped[int | None] = mapped_column(Integer)
    actual_image: Mapped[int | None] = mapped_column(Integer)
    actual_cost: Mapped[int | None] = mapped_column(BigInteger)
    state: Mapped[str] = mapped_column(String(16), nullable=False)
    created_ms: Mapped[int] = mapped_column(BigInteger, nullable=False)
    expires_ms: Mapped[int] = mapped_column(BigInteger, nullable=False)
    dispatched_ms: Mapped[int | None] = mapped_column(BigInteger)
    completed_ms: Mapped[int | None] = mapped_column(BigInteger)
    __table_args__ = (
        CheckConstraint("state IN ('reserved','dispatched','unknown','settled','void','max_charge')", name="ck_provider_reservation_state"),
        CheckConstraint("mode IN ('hosted','same_host')", name="ck_provider_reservation_mode"),
        CheckConstraint("max_cost >= 0 AND (actual_cost IS NULL OR (actual_cost >= 0 AND actual_cost <= max_cost))", name="ck_provider_reservation_cost"),
        CheckConstraint("expires_ms > created_ms", name="ck_provider_reservation_expiry"),
        Index("ix_provider_reservation_created", "created_ms"),
        Index("ix_provider_reservation_owner_created", "owner_key", "created_ms"),
        Index("ix_provider_reservation_state", "state"),
        Index("ix_provider_reservation_completed", "completed_ms"),
    )


class SpecialistAccountingState(Base):
    """Separate request-unit policy and DB-clock serialization singleton."""
    __tablename__ = "specialist_accounting_state"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    serial: Mapped[int] = mapped_column(BigInteger, nullable=False)
    last_epoch_ms: Mapped[int] = mapped_column(BigInteger, nullable=False)
    policy_key: Mapped[str | None] = mapped_column(String(64))
    currency: Mapped[str | None] = mapped_column(String(3))
    __table_args__ = (CheckConstraint("id = 1", name="ck_specialist_accounting_singleton"),)


class SpecialistRequestReservation(Base):
    """One separately billed specialist request; no token-rate approximation."""
    __tablename__ = "specialist_request_reservations"
    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    request_key: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    owner_key: Mapped[str] = mapped_column(String(64), nullable=False)
    scope_key: Mapped[str] = mapped_column(String(64), nullable=False)
    binding_key: Mapped[str] = mapped_column(String(64), nullable=False)
    price_version: Mapped[str] = mapped_column(String(96), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    maximum_cost: Mapped[int] = mapped_column(BigInteger, nullable=False)
    billed_requests: Mapped[int | None] = mapped_column(Integer)
    actual_cost: Mapped[int | None] = mapped_column(BigInteger)
    invoice_evidence_sha256: Mapped[str | None] = mapped_column(String(64), unique=True)
    state: Mapped[str] = mapped_column(String(16), nullable=False)
    created_ms: Mapped[int] = mapped_column(BigInteger, nullable=False)
    expires_ms: Mapped[int] = mapped_column(BigInteger, nullable=False)
    dispatched_ms: Mapped[int | None] = mapped_column(BigInteger)
    completed_ms: Mapped[int | None] = mapped_column(BigInteger)
    __table_args__ = (
        CheckConstraint("state IN ('reserved','dispatched','unknown','settled','void','max_charge')", name="ck_specialist_reservation_state"),
        CheckConstraint("maximum_cost >= 0 AND (actual_cost IS NULL OR (actual_cost >= 0 AND actual_cost <= maximum_cost))", name="ck_specialist_reservation_cost"),
        CheckConstraint("billed_requests IS NULL OR billed_requests IN (0,1)", name="ck_specialist_request_count"),
        CheckConstraint("billed_requests IS NULL OR billed_requests != 0 OR actual_cost = 0", name="ck_specialist_zero_request_cost"),
        CheckConstraint("state != 'settled' OR (billed_requests IS NOT NULL AND actual_cost IS NOT NULL AND invoice_evidence_sha256 IS NOT NULL)", name="ck_specialist_settlement_receipt"),
        CheckConstraint("expires_ms > created_ms", name="ck_specialist_reservation_expiry"),
        Index("ix_specialist_reservation_created", "created_ms"),
        Index("ix_specialist_reservation_owner_created", "owner_key", "created_ms"),
        Index("ix_specialist_reservation_state", "state"),
        Index("ix_specialist_reservation_completed", "completed_ms"),
    )
