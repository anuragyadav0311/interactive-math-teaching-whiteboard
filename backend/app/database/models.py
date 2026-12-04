from datetime import datetime, timezone
import uuid

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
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
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utc_now, nullable=False)

    owned_rooms: Mapped[list["Room"]] = relationship(back_populates="owner")
    memberships: Mapped[list["RoomMember"]] = relationship(back_populates="user")


class Room(Base):
    __tablename__ = "rooms"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    room_code: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    subject: Mapped[str] = mapped_column(String(80), nullable=False, default="Mathematics")
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Survives restarts and tells clients whether this room ever had board
    # content. Without it an empty in-memory snapshot is indistinguishable from
    # "the server lost the board", which is exactly the ambiguity we must not
    # hide. The real board payload arrives with durable lessons (Milestone 6).
    board_had_content: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="0", nullable=False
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
    can_highlight: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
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
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
