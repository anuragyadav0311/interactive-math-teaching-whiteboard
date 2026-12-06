"""Verified email ownership and an optional per-room domain restriction.

Additive only. Two new columns, two new tables, nothing dropped, nothing
rewritten:

* ``users.email_verified_at`` - NULL for every existing account, because no
  existing account has proved control of its mailbox. Registration does not set
  it either; only redeeming a delivered token does.
* ``rooms.join_domain_policy`` - ``'OPEN'`` for every existing room, which is
  exactly what those rooms were before this revision existed. No room silently
  becomes restricted.
* ``room_allowed_domains`` - a child table with a uniqueness constraint instead
  of a comma-separated column, so "the same domain twice" cannot be stored.
* ``email_verification_tokens`` - hashed single-use tokens.

Why ``ADD COLUMN`` and ``CREATE TABLE`` rather than a table rebuild: on SQLite a
rebuild is ``DROP TABLE`` plus recreate, and ``rooms.owner_id`` /
``room_members.user_id`` reference ``users`` with ``ON DELETE CASCADE``. Rebuilding
``users`` therefore deletes every room and every membership (see migration 0004,
where this was observed). Adding a nullable column is an in-place operation that
touches no existing row, so rooms, users, memberships, lessons, graphs, files and
invitations are preserved byte for byte.

Revision ID: 0005_email_verification_and_join_policy
Revises: 0004_role_neutral_accounts
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = "0005_email_verification_and_join_policy"
down_revision: str | None = "0004_role_neutral_accounts"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("email_verified_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.add_column(
        "rooms",
        sa.Column(
            "join_domain_policy",
            sa.String(length=16),
            nullable=False,
            server_default="OPEN",
        ),
    )

    op.create_table(
        "room_allowed_domains",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column(
            "room_id",
            sa.String(length=36),
            sa.ForeignKey("rooms.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("domain", sa.String(length=253), nullable=False),
        sa.UniqueConstraint("room_id", "domain", name="uq_room_allowed_domain"),
    )
    op.create_index(
        "ix_room_allowed_domains_room_id",
        "room_allowed_domains",
        ["room_id"],
    )

    op.create_table(
        "email_verification_tokens",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column(
            "user_id",
            sa.String(length=36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        # The address the link was sent to, so a token minted before an email
        # change cannot confirm the new address.
        sa.Column("email", sa.String(length=255), nullable=False),
        # SHA-256 of the token. The plaintext exists only in the message.
        # Uniqueness comes from the unique index below, which is what
        # ``unique=True, index=True`` produces on the model as well.
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_email_verification_tokens_user_id",
        "email_verification_tokens",
        ["user_id"],
    )
    op.create_index(
        "ix_email_verification_tokens_token_hash",
        "email_verification_tokens",
        ["token_hash"],
        unique=True,
    )


def downgrade() -> None:
    """Remove the verification feature without rebuilding users or rooms.

    Use native DROP COLUMN (SQLite 3.35+) to keep foreign-key cascades away
    from memberships and lessons. This downgrade discards verification and
    domain policy data, so it is for disposable databases only.
    """
    op.drop_index(
        "ix_email_verification_tokens_token_hash",
        table_name="email_verification_tokens",
    )
    op.drop_index(
        "ix_email_verification_tokens_user_id",
        table_name="email_verification_tokens",
    )
    op.drop_table("email_verification_tokens")

    op.drop_index("ix_room_allowed_domains_room_id", table_name="room_allowed_domains")
    op.drop_table("room_allowed_domains")

    op.drop_column("rooms", "join_domain_policy")
    op.drop_column("users", "email_verified_at")
