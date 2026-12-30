"""Schema migrations.

Alembic owns the schema. Nothing in the application issues DDL: the API calls
:func:`ensure_current` on start, which either upgrades a known database or refuses
to touch one it cannot identify.

Why the detection step exists: adopting an existing database with a blind
``alembic stamp head`` would record a revision that the schema may not actually
match, and every later migration would then run against the wrong assumptions.
Instead the schema is inspected, matched against the revisions this project
knows, and only then stamped. A database that matches nothing is reported with
its differences and left untouched.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
import logging
from pathlib import Path

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import DateTime, Engine, inspect, text
from sqlalchemy.engine import URL

logger = logging.getLogger(__name__)

BACKEND_DIR = Path(__file__).resolve().parents[2]
ALEMBIC_INI = BACKEND_DIR / "alembic.ini"
ALEMBIC_DIR = BACKEND_DIR / "alembic"
VERSION_ID_CAPACITY = 128

# An arbitrary constant, shared by every process that migrates this application.
# PostgreSQL advisory locks are cluster-wide, so two replicas starting at once
# take turns instead of both running the same migration.
MIGRATION_LOCK_KEY = 0x6D617468  # "math"

# The tables every known revision has. Their absence means this is not a
# database this project created.
BASE_TABLES = frozenset(
    {
        "users",
        "rooms",
        "room_invitations",
        "room_join_denials",
        "room_members",
        "lessons",
    }
)

# Added by 0002.
LESSON_DURABLE_COLUMNS = frozenset({"schema_version", "revision", "archived", "updated_at"})

# Added by 0003.
LESSON_FILE_COLUMNS = frozenset({"id", "lesson_id", "file_id", "mime_type", "byte_size", "content"})

# Added by 0005. Three markers because the revision adds two columns and two
# tables: seeing some of them without the others is a half-applied migration, not
# a database to guess about.
VERIFICATION_COLUMN = "email_verified_at"
JOIN_POLICY_COLUMN = "join_domain_policy"
JOIN_POLICY_TABLES = frozenset({"room_allowed_domains", "email_verification_tokens"})

# Added by 0006. One column, so one marker; it is checked after the 0005 markers
# because a database cannot reach 0006 without them.
ANNOTATIONS_COLUMN = "graph_annotations_json"

# Added by 0007: the token state column and the partial unique index that makes
# "one live link per account" a storage guarantee. Both are markers, because a
# database with the column but no index would silently allow the duplicate the
# revision exists to prevent.
TOKEN_STATE_COLUMN = "status"
TOKEN_STATE_INDEX = "uq_email_verification_tokens_active_user"

# Added by 0008: the room lifecycle column and the attachment-commit columns.
# Both groups are markers: seeing one without the other is a half-applied
# migration.
ROOM_LIFECYCLE_COLUMN = "status"
FILE_COMMIT_COLUMNS = frozenset({"content_hash", "committed"})

# Both additive accounting tables must be present together. No guessed adoption.
PROVIDER_ACCOUNTING_TABLES = frozenset({"provider_accounting_state", "provider_reservations"})
SPECIALIST_ACCOUNTING_TABLES = frozenset({"specialist_accounting_state", "specialist_request_reservations"})

# Revisions that change data but no DDL. Their schema is indistinguishable from
# the revision they follow, so detection cannot tell them apart and must not
# report a mismatch when the recorded revision is one of these.
#
# 0004 retires the role labels and deliberately performs no DDL: dropping a
# column on SQLite rebuilds the table, and rebuilding ``users`` cascades through
# ``rooms.owner_id`` and ``room_members.user_id``, which would delete every room
# and membership in the database.
DATA_ONLY_REVISIONS: dict[str, str] = {
    "0004_role_neutral_accounts": "0003_lesson_files",
}


class SchemaMismatch(RuntimeError):
    """The database matches no revision this project knows how to migrate."""


def config_for(url: str | URL) -> Config:
    """Alembic config pointed at this checkout and this database URL."""
    config = Config(str(ALEMBIC_INI))
    config.set_main_option("script_location", str(ALEMBIC_DIR))
    # INI interpolation misreads percent escapes, and str(URL) masks passwords.
    config.attributes["database_url"] = url
    return config


def head_revision(config: Config) -> str:
    return ScriptDirectory.from_config(config).get_current_head()


def validate_revision_ids(config: Config) -> None:
    for revision in ScriptDirectory.from_config(config).walk_revisions():
        if len(revision.revision) > VERSION_ID_CAPACITY:
            raise ValueError(
                f"Alembic revision {revision.revision!r} exceeds "
                f"the {VERSION_ID_CAPACITY}-character version-table capacity"
            )


@contextmanager
def migration_lock(engine: Engine) -> Iterator[None]:
    """Serialise migration runs on PostgreSQL; a no-op elsewhere.

    The lock is held on a connection that stays open for the whole upgrade, so a
    second process blocks rather than interleaving DDL with this one. It is
    advisory: it only protects processes that ask for it, which is why the CLI is
    the documented way to migrate.
    """
    if engine.dialect.name != "postgresql":
        yield
        return
    with engine.connect() as connection:
        connection.execute(text("SELECT pg_advisory_lock(:key)"), {"key": MIGRATION_LOCK_KEY})
        connection.commit()
        try:
            yield
        finally:
            connection.execute(text("SELECT pg_advisory_unlock(:key)"), {"key": MIGRATION_LOCK_KEY})
            connection.commit()


def _same_datetime_type_on_sqlite(
    context, inspected_column, metadata_column, inspected_type, metadata_type
) -> bool | None:
    """Treat SQLite's TIMESTAMP and DATETIME spellings of a datetime column as one type.

    A database written by an earlier local checkout declares
    ``lessons.updated_at`` as TIMESTAMP while the model says DATETIME. SQLite has
    dynamic typing: both declarations get NUMERIC affinity, and SQLAlchemy parses
    the stored text through the model's own column type, so the value round-trips
    unchanged. Calling that schema drift refused to start an otherwise current
    database; rebuilding the table to respell the column is worse, because the
    batch rebuild drops and recreates ``lessons`` and cascades to its children.

    Only the datetime family is exempt, and only on SQLite: every other type
    difference, and every difference on PostgreSQL, still reports drift.
    """
    if context.dialect.name != "sqlite":
        return None
    if isinstance(inspected_type, DateTime) and isinstance(metadata_type, DateTime):
        return False
    return None


def _verify_head_schema(engine: Engine) -> None:
    from app.database.models import Base

    with engine.connect() as connection:
        context = MigrationContext.configure(
            connection, opts={"compare_type": _same_datetime_type_on_sqlite}
        )
        differences = compare_metadata(context, Base.metadata)
    if differences:
        # Report operations, without dumping raw column defaults or connection data.
        changes = sorted({diff[0] for row in differences for diff in (row if isinstance(row, list) else [row])})
        raise SchemaMismatch("Database at Alembic head has schema drift: " + ", ".join(changes))


def current_revision(engine: Engine) -> str | None:
    """The revision recorded in the database, or None if Alembic never ran."""
    with engine.connect() as connection:
        context = MigrationContext.configure(connection)
        return context.get_current_revision()


def _has_token_state(inspector) -> bool:
    """Whether 0007 is fully applied: the column *and* its unique index.

    Half of it is worse than neither: a column without the index permits exactly
    the duplicate live links the revision exists to prevent, so a database in
    that state is reported as a mismatch rather than quietly upgraded.
    """
    columns = {column["name"] for column in inspector.get_columns("email_verification_tokens")}
    indexes = {index["name"] for index in inspector.get_indexes("email_verification_tokens")}
    has_column = TOKEN_STATE_COLUMN in columns
    has_index = TOKEN_STATE_INDEX in indexes
    if has_column != has_index:
        raise SchemaMismatch(
            "verification-token state is partially migrated: "
            + ("column without its unique index" if has_column else "index without its column")
        )
    return has_column


def detect_revision(engine: Engine) -> str | None:
    """Which revision this schema *is*, judged from the schema itself.

    Returns ``None`` for an empty database (nothing has been created yet).
    Raises :class:`SchemaMismatch` for a database that matches no revision, or
    that looks half-migrated.
    """
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if not (tables - {"alembic_version"}):
        return None

    missing = BASE_TABLES - tables
    if missing:
        raise SchemaMismatch(
            "database is missing base tables: " + ", ".join(sorted(missing))
        )

    accounting_tables = PROVIDER_ACCOUNTING_TABLES & tables
    if accounting_tables:
        if accounting_tables != PROVIDER_ACCOUNTING_TABLES or not {"lesson_files", *JOIN_POLICY_TABLES} <= tables:
            raise SchemaMismatch("Provider accounting schema is partially migrated")
        if ROOM_LIFECYCLE_COLUMN not in {c["name"] for c in inspector.get_columns("rooms")} or not FILE_COMMIT_COLUMNS <= {c["name"] for c in inspector.get_columns("lesson_files")}:
            raise SchemaMismatch("Provider accounting exists before room lifecycle schema")

    specialist_tables = SPECIALIST_ACCOUNTING_TABLES & tables
    if specialist_tables:
        if specialist_tables != SPECIALIST_ACCOUNTING_TABLES or accounting_tables != PROVIDER_ACCOUNTING_TABLES:
            raise SchemaMismatch("Specialist accounting schema is partially migrated or precedes provider accounting")
        reservation_cols={c["name"] for c in inspector.get_columns("specialist_request_reservations")}
        state_cols={c["name"] for c in inspector.get_columns("specialist_accounting_state")}
        unique_cols={tuple(c["column_names"]) for c in inspector.get_unique_constraints("specialist_request_reservations")}
        if not {"id","request_key","owner_key","scope_key","binding_key","price_version","currency","maximum_cost","billed_requests","actual_cost","invoice_evidence_sha256","state","created_ms","expires_ms","dispatched_ms","completed_ms"} <= reservation_cols or not {"id","serial","last_epoch_ms","policy_key","currency"} <= state_cols or not {("request_key",),("invoice_evidence_sha256",)} <= unique_cols:
            raise SchemaMismatch("Specialist accounting schema lacks required columns or replay/receipt uniqueness")

    lesson_columns = {column["name"] for column in inspector.get_columns("lessons")}
    durable_present = LESSON_DURABLE_COLUMNS & lesson_columns
    if durable_present != LESSON_DURABLE_COLUMNS:
        if durable_present:
            raise SchemaMismatch(
                "lessons table is partially migrated: has "
                + ", ".join(sorted(durable_present))
                + "; missing "
                + ", ".join(sorted(LESSON_DURABLE_COLUMNS - durable_present))
            )
        if "lesson_files" in tables:
            raise SchemaMismatch("lesson_files exists but the lessons table is pre-M6")
        return "0001_pre_m6"

    if "lesson_files" not in tables:
        return "0002_lessons_durable"

    file_columns = {column["name"] for column in inspector.get_columns("lesson_files")}
    if not LESSON_FILE_COLUMNS <= file_columns:
        raise SchemaMismatch(
            "lesson_files is missing columns: "
            + ", ".join(sorted(LESSON_FILE_COLUMNS - file_columns))
        )

    user_columns = {column["name"] for column in inspector.get_columns("users")}
    room_columns = {column["name"] for column in inspector.get_columns("rooms")}
    has_verification_column = VERIFICATION_COLUMN in user_columns
    has_policy_column = JOIN_POLICY_COLUMN in room_columns
    present_tables = JOIN_POLICY_TABLES & tables

    if has_verification_column or has_policy_column or present_tables:
        missing = [
            name
            for name, present in (
                (f"users.{VERIFICATION_COLUMN}", has_verification_column),
                (f"rooms.{JOIN_POLICY_COLUMN}", has_policy_column),
                *((table, table in tables) for table in sorted(JOIN_POLICY_TABLES)),
            )
            if not present
        ]
        if missing:
            raise SchemaMismatch(
                "email-verification schema is partially migrated: missing "
                + ", ".join(missing)
            )
        if ANNOTATIONS_COLUMN not in lesson_columns:
            return "0005_email_verification_and_join_policy"
        if not _has_token_state(inspector):
            return "0006_graph_annotations"
        file_commit_present = FILE_COMMIT_COLUMNS <= file_columns
        lifecycle_present = ROOM_LIFECYCLE_COLUMN in room_columns
        if file_commit_present and lifecycle_present:
            present = PROVIDER_ACCOUNTING_TABLES & tables
            if present and present != PROVIDER_ACCOUNTING_TABLES:
                raise SchemaMismatch("Provider accounting schema is partially migrated")
            if present:
                return "0010_specialist_request_meter" if specialist_tables else "0009_provider_accounting"
            return "0008_room_lifecycle_and_file_commit"
        if file_commit_present or lifecycle_present:
            raise SchemaMismatch(
                "room lifecycle / attachment commit schema is partially migrated: "
                + ", ".join(
                    name
                    for name, present in (
                        (f"rooms.{ROOM_LIFECYCLE_COLUMN}", lifecycle_present),
                        (
                            "lesson_files." + ", ".join(sorted(FILE_COMMIT_COLUMNS)),
                            file_commit_present,
                        ),
                    )
                    if not present
                )
                + " missing"
            )
        return "0007_verification_token_state"

    if ANNOTATIONS_COLUMN in lesson_columns:
        raise SchemaMismatch("graph annotations exist before the email-verification schema")

    # 0004 adds no DDL, so this is also the shape of a database at 0004.
    # ensure_current() knows that and does not treat it as a mismatch.
    return "0003_lesson_files"


def ensure_current(engine: Engine) -> str:
    """Bring the database to head, adopting it first if it predates Alembic.

    Returns the revision the database is at afterwards. Never drops data: the
    only writes are the ``alembic_version`` row and the migrations themselves.
    """
    config = config_for(engine.url)
    config.attributes["engine"] = engine
    # In-process startup/CLI callers own their logging configuration. Alembic
    # fileConfig would replace redacting handlers and reset the request log
    # level on the first boot or upgrade. The standalone Alembic CLI retains
    # its own console logging; only this programmatic path opts out.
    config.attributes["configure_logger"] = False
    head = head_revision(config)

    detected = detect_revision(engine)
    stamped = current_revision(engine)

    if detected is None:
        if stamped is not None:
            raise SchemaMismatch("Alembic records a revision but the application tables are missing")
        logger.info("migrations: empty database, creating schema at %s", head)
        command.upgrade(config, "head")
        return head

    if detected == head:
        _verify_head_schema(engine)

    if stamped is None:
        logger.info("migrations: adopting existing database at %s", detected)
        command.stamp(config, detected)
        stamped = detected
    elif stamped != detected and DATA_ONLY_REVISIONS.get(stamped) != detected:
        # Someone stamped a revision the schema does not match. Do not guess.
        # The exception above is a revision that adds no DDL: it shares its
        # parent's schema by construction, so matching the parent is the
        # expected state rather than evidence of tampering.
        raise SchemaMismatch(
            f"alembic_version says {stamped} but the schema matches {detected}; "
            "resolve this by hand before starting the API"
        )

    if stamped != head:
        logger.info("migrations: upgrading %s -> %s", stamped, head)
        command.upgrade(config, "head")
    else:
        logger.info("migrations: already at head (%s)", head)
    return head
