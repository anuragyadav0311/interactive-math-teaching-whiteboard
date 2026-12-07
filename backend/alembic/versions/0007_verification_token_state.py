"""One live verification link per account, enforced by the database.

Additive plus one partial unique index. No table is rebuilt, so the
``ON DELETE CASCADE`` hazard documented in migration 0004 cannot be triggered.

Why the column exists: a verification link can only supersede its predecessor
*after* the message carrying it has been accepted by a relay, and it must exist
in the database before it can be sent. Those two facts cannot be made atomic, so
a token is written ``pending``, activated when delivery succeeds, and deleted
when it fails. A failed resend therefore leaves the previously delivered link
untouched.

Why the index: "one live link per account" used to be a rule the issuing code
followed by deleting first. Two concurrent requests could both delete, both
insert, and leave two live links — or, worse, one request could delete a link the
other had just delivered. ``WHERE status = 'active'`` makes the invariant hold at
the storage layer and lets a loser of the race retry against a known state
instead of a guessed one.

Existing rows are backfilled to ``active`` by the server default, which is what
they were: the previous code deleted superseded rows, so every surviving row was
a live link. A database that nonetheless holds duplicates — the race this
migration closes — keeps the newest row per account and drops the rest. Verified
accounts are not touched at all: ``users.email_verified_at`` is not read or
written here, so nobody loses a verification they already earned.

Revision ID: 0007_verification_token_state
Revises: 0006_graph_annotations
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = "0007_verification_token_state"
down_revision: str | None = "0006_graph_annotations"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

INDEX_NAME = "uq_email_verification_tokens_active_user"

# Keep the newest row per user and delete the older ones. Written with a
# correlated subquery rather than a window function so the same statement runs on
# the oldest SQLite this project supports and on PostgreSQL unchanged.
DEDUPE = sa.text(
    """
    DELETE FROM email_verification_tokens
    WHERE id IN (
        SELECT older.id
        FROM email_verification_tokens AS older
        WHERE EXISTS (
            SELECT 1
            FROM email_verification_tokens AS newer
            WHERE newer.user_id = older.user_id
              AND (
                newer.created_at > older.created_at
                OR (newer.created_at = older.created_at AND newer.id > older.id)
              )
        )
    )
    """
)


def upgrade() -> None:
    op.add_column(
        "email_verification_tokens",
        sa.Column(
            "status",
            sa.String(length=16),
            nullable=False,
            server_default="active",
        ),
    )
    # Rows that predate the column are live links; make that explicit rather than
    # leaving it implied by a default that only applies to future inserts.
    op.execute("UPDATE email_verification_tokens SET status = 'active'")
    op.execute(DEDUPE)
    op.create_index(
        INDEX_NAME,
        "email_verification_tokens",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("status = 'active'"),
        sqlite_where=sa.text("status = 'active'"),
    )


def downgrade() -> None:
    op.drop_index(INDEX_NAME, table_name="email_verification_tokens")
    with op.batch_alter_table("email_verification_tokens") as batch:
        batch.drop_column("status")
