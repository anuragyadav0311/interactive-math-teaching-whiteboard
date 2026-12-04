"""Graph annotations: a durable, separate collection of marks drawn over graphs.

Additive only: one column, no table rebuild, no row rewritten.

``lessons.graph_annotations_json`` holds a JSON array of annotations keyed by
``graphId``, defaulting to ``'[]'``. Every existing lesson therefore reads as "no
annotations", which is exactly what it was before this revision existed — no graph
gains a mark it never had, and no lesson is reinterpreted.

Why a column instead of a table, and a column separate from ``graphs_json``:

* A separate *collection* is required because an annotation is append/remove-only
  and must not contend with a graph spec's ``baseRevision``; folding marks into the
  spec would make every stroke a full-spec write and turn concurrent annotating and
  dragging into ``STALE_GRAPH`` conflicts that lose strokes.
* A column rather than a table follows the same reasoning that kept graphs in
  ``graphs_json`` (docs/graphs.md §7): the lesson is saved as a whole by one writer
  and the row's ``revision`` already serialises writes, so per-annotation rows would
  add a migration, a cascade and a second ordering authority without adding a
  capability.

``ADD COLUMN`` is an in-place operation on SQLite, so this cannot trip the
``ON DELETE CASCADE`` rebuild hazard documented in migration 0004.

Revision ID: 0006_graph_annotations
Revises: 0005_email_verification_and_join_policy
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = "0006_graph_annotations"
down_revision: str | None = "0005_email_verification_and_join_policy"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "lessons",
        sa.Column(
            "graph_annotations_json",
            sa.Text(),
            nullable=False,
            server_default="[]",
        ),
    )


def downgrade() -> None:
    # Deliberately destructive of annotations only, and only when a caller asks to
    # go back. Nothing else in the lesson is touched, so a downgrade cannot lose a
    # board, an equation or a graph.
    with op.batch_alter_table("lessons") as batch:
        batch.drop_column("graph_annotations_json")
