"""Durable lessons: revision, schema version, archive flag, updated_at.

M6 made the lesson row the cold-start source of truth. ``revision`` is the
optimistic-concurrency token; ``schema_version`` versions the stored JSON payload
independently of the database schema; ``archived`` hides a lesson without
destroying it; ``updated_at`` orders the dashboard list.

The unique index on ``room_id`` is what makes "one lesson per room" true at the
database level, so two concurrent first saves cannot both insert.

Revision ID: 0002_lessons_durable
Revises: 0001_pre_m6
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = "0002_lessons_durable"
down_revision: str | None = "0001_pre_m6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("lessons") as batch:
        batch.add_column(
            sa.Column("schema_version", sa.Integer(), server_default="1", nullable=False)
        )
        batch.add_column(
            sa.Column("revision", sa.Integer(), server_default="0", nullable=False)
        )
        batch.add_column(
            sa.Column("archived", sa.Boolean(), server_default=sa.text("false"), nullable=False)
        )
        # Nullable: a table with existing rows cannot gain a NOT NULL column
        # without a default, and the ORM sets this on every write.
        batch.add_column(sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True))
        batch.create_index("uq_lessons_room", ["room_id"], unique=True)


def downgrade() -> None:
    with op.batch_alter_table("lessons") as batch:
        batch.drop_index("uq_lessons_room")
        batch.drop_column("updated_at")
        batch.drop_column("archived")
        batch.drop_column("revision")
        batch.drop_column("schema_version")
