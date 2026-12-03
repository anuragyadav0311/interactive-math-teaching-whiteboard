"""Bounded storage for the binary files a lesson's board references.

Excalidraw image elements point at a ``fileId``; the bytes live here instead of
inside every autosave payload. One row per (lesson, file), deleted with the
lesson by the foreign key.

Revision ID: 0003_lesson_files
Revises: 0002_lessons_durable
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = "0003_lesson_files"
down_revision: str | None = "0002_lessons_durable"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "lesson_files",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("lesson_id", sa.String(length=36), nullable=False),
        sa.Column("file_id", sa.String(length=64), nullable=False),
        sa.Column("mime_type", sa.String(length=64), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("content", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["lesson_id"], ["lessons.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("lesson_id", "file_id", name="uq_lesson_files_lesson_file"),
    )
    op.create_index("ix_lesson_files_lesson_id", "lesson_files", ["lesson_id"])


def downgrade() -> None:
    op.drop_index("ix_lesson_files_lesson_id", table_name="lesson_files")
    op.drop_table("lesson_files")
