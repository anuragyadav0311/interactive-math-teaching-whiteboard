"""Room lifecycle states and revisioned attachment commits.

Two additive column groups, no table rebuild (the ``ON DELETE CASCADE`` hazard
documented in migration 0004 stays avoided):

``rooms.status``
    ``ACTIVE`` (the historical state), ``ENDING`` (the host asked to end the
    session; the final durable save may still be in flight) and ``ENDED``
    (terminal). The old ``active`` boolean stays and keeps meaning "not
    ENDED": every existing query and response keeps working. Rows that are
    already inactive are backfilled to ``ENDED`` — that is what they were.

``lesson_files.content_hash`` / ``lesson_files.committed``
    Attachment commit workflow (M8.Q3 / B-07): bytes are staged with
    ``committed = false`` while the board manifest that references them is
    still being written, and the row becomes committed only when a lesson save
    that references the file id is accepted. ``content_hash`` is the SHA-256 of
    ``content`` and makes an upload idempotent without ever trusting the
    client: a retransmitted upload of the same bytes is answered 200 with the
    stored row, and a second upload of *different* bytes under a committed
    file id is refused instead of silently replacing history. Existing rows
    are backfilled ``committed = true`` (they were referenced by an accepted
    save) with an empty hash, which the upload path treats as "legacy, verify
    against actual bytes".

Revision ID: 0008_room_lifecycle_and_file_commit
Revises: 0007_verification_token_state
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = "0008_room_lifecycle_and_file_commit"
down_revision: str | None = "0007_verification_token_state"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "rooms",
        sa.Column("status", sa.String(length=16), nullable=False, server_default="ACTIVE"),
    )
    # A room that is already inactive was ended by the pre-0008 endpoint.
    op.execute("UPDATE rooms SET status = 'ENDED' WHERE active = false")

    op.add_column(
        "lesson_files",
        sa.Column("content_hash", sa.String(length=64), nullable=False, server_default=""),
    )
    op.add_column(
        "lesson_files",
        sa.Column("committed", sa.Boolean(), nullable=False, server_default=sa.true()),
    )


def downgrade() -> None:
    op.drop_column("lesson_files", "committed")
    op.drop_column("lesson_files", "content_hash")
    op.drop_column("rooms", "status")
