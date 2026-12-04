"""Role-neutral accounts: retire both role columns as authorization inputs.

Accounts stop being teachers or students. Hosting becomes a property of a room
(``rooms.owner_id``), which this migration does not touch at all, so every
existing room keeps its host, membership, invitations, permissions, lesson,
graphs and files.

What this migration deliberately does *not* do is drop ``users.role``.

Dropping a column on SQLite requires rebuilding the table. Rebuilding ``users``
means ``DROP TABLE users``, and ``rooms.owner_id`` and ``room_members.user_id``
both reference it with ``ON DELETE CASCADE`` - so with foreign keys enforced the
rebuild silently deletes every room and every membership in the database. That
was observed while developing this migration: a seeded database came back with
zero rooms. Suppressing foreign keys around the rebuild would avoid that, but it
turns a schema change into an operation whose safety depends on pragma ordering
inside a transaction.

So both role columns are kept, and their *authority* is removed instead:

* ``users.role`` and ``room_members.role`` are rewritten to ``"MEMBER"``.
* Nothing in the application reads either column. ``Room.owner_id`` is the only
  host authority; ``admission_status`` plus ``can_view``/``can_write``/
  ``can_highlight`` are the only participant permissions.
* Both are documented in ``app/database/models.py`` as legacy, non-authorizing.

Normalizing is not a loss of information. The single fact ``room_members.role``
encoded - "this row belongs to the host" - is exactly
``rooms.owner_id == room_members.user_id``, which is preserved verbatim.

Revision ID: 0004_role_neutral_accounts
Revises: 0003_lesson_files
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0004_role_neutral_accounts"
down_revision: str | None = "0003_lesson_files"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("UPDATE users SET role = 'MEMBER'")
    op.execute("UPDATE room_members SET role = 'MEMBER'")


def downgrade() -> None:
    """Restore the old labels from ownership.

    This is a faithful reconstruction for the one thing the old code read: the
    host's row said ``EDUCATOR`` and everyone else's said ``STUDENT``. Nothing
    else about the previous values is recoverable, because they carried no other
    meaning.
    """

    op.execute(
        "UPDATE room_members SET role = CASE "
        "WHEN user_id = (SELECT owner_id FROM rooms WHERE rooms.id = room_members.room_id) "
        "THEN 'EDUCATOR' ELSE 'STUDENT' END"
    )
    op.execute(
        "UPDATE users SET role = CASE "
        "WHEN id IN (SELECT owner_id FROM rooms) THEN 'EDUCATOR' ELSE 'STUDENT' END"
    )
