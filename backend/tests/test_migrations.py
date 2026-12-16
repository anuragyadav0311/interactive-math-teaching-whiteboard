"""The migration path, from every starting point this project has shipped.

Four kinds of database exist in the wild: one created before M6, one created by
M6's additive DDL, one created by M7's file table, and a fresh one. All must
reach head without losing rows, and a database that matches nothing must be
refused rather than stamped.
"""

from __future__ import annotations

import json

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import Engine, Text, TIMESTAMP, inspect, text
from sqlalchemy.exc import IntegrityError

from app.database.migrations import (
    SchemaMismatch,
    config_for,
    current_revision,
    detect_revision,
    ensure_current,
    head_revision,
)
from app.database.models import Base

HEAD = "0008_room_lifecycle_and_file_commit"

LEGACY_ROWS = (
    "INSERT INTO users (id,name,email,password_hash,role,token_version,created_at)"
    " VALUES ('u1','Teacher','t@example.edu','h','EDUCATOR',0,'2026-01-01 00:00:00')",
    "INSERT INTO rooms (id,room_code,name,subject,owner_id,active,board_had_content,created_at)"
    " VALUES ('r1','MATH-OLD','Legacy','Mathematics','u1',true,false,'2026-01-01 00:00:00')",
    "INSERT INTO lessons (id,room_id,title,created_by,board_state_json,equations_json,"
    "graphs_json,notes,created_at) VALUES ('l1','r1','Legacy lesson','u1',"
    "'[{\"id\":\"rect-1\"}]','[{\"id\":\"eq-1\"}]','[]','note','2026-01-01 00:00:00')",
)

MEMBER_ROW = (
    "INSERT INTO room_members (id,room_id,user_id,role,admission_status,"
    "can_view,can_write,can_highlight,joined_at)"
    " VALUES ('m1','r1','u1','EDUCATOR','ADMITTED',true,true,true,'2026-01-01 00:00:00')"
)


def _at(engine, revision: str) -> None:
    command.upgrade(config_for(engine.url), revision)


def _insert_legacy_rows(engine) -> None:
    with engine.begin() as connection:
        for statement in LEGACY_ROWS:
            connection.execute(text(statement))


def test_fresh_database_reaches_head_and_matches_the_models(db_engine: Engine) -> None:
    engine = db_engine

    assert ensure_current(engine) == HEAD
    assert current_revision(engine) == HEAD

    # Alembic's own comparison: the migrated schema and the model metadata must
    # describe the same tables, columns, types and indexes.
    with engine.connect() as connection:
        context = MigrationContext.configure(connection, opts={"compare_type": True})
        assert compare_metadata(context, Base.metadata) == []


def test_rerunning_at_head_is_a_no_op(db_engine: Engine) -> None:
    engine = db_engine
    ensure_current(engine)
    ensure_current(engine)
    assert current_revision(engine) == HEAD


def test_pre_m6_database_is_adopted_and_upgraded(db_engine: Engine) -> None:
    engine = db_engine
    _at(engine, "0001_pre_m6")
    _insert_legacy_rows(engine)

    assert detect_revision(engine) == "0001_pre_m6"
    assert current_revision(engine) == "0001_pre_m6"

    ensure_current(engine)

    assert current_revision(engine) == HEAD
    with engine.connect() as connection:
        row = connection.execute(
            text(
                "SELECT title, board_state_json, equations_json, notes, revision, archived "
                "FROM lessons WHERE id='l1'"
            )
        ).one()
    # The row survives and gains the M6 defaults.
    assert row[0] == "Legacy lesson"
    assert row[1] == '[{"id":"rect-1"}]'
    assert row[2] == '[{"id":"eq-1"}]'
    assert row[3] == "note"
    assert row[4] == 0
    assert bool(row[5]) is False


def test_m6_database_gains_only_the_file_table(db_engine: Engine) -> None:
    engine = db_engine
    _at(engine, "0002_lessons_durable")
    _insert_legacy_rows(engine)

    assert detect_revision(engine) == "0002_lessons_durable"
    ensure_current(engine)

    assert current_revision(engine) == HEAD
    assert "lesson_files" in inspect(engine).get_table_names()
    with engine.connect() as connection:
        assert connection.execute(text("SELECT COUNT(*) FROM lessons")).scalar() == 1


def test_an_unrecognised_database_is_refused_not_stamped(db_engine: Engine) -> None:
    engine = db_engine
    _at(engine, "0001_pre_m6")
    # Someone recorded head against a schema that is still pre-M6.
    command.stamp(config_for(engine.url), "0003_lesson_files")

    with pytest.raises(SchemaMismatch) as error:
        ensure_current(engine)
    assert "0003_lesson_files" in str(error.value)
    assert "0001_pre_m6" in str(error.value)


def test_a_database_missing_base_tables_is_refused(db_engine: Engine) -> None:
    engine = db_engine
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE unrelated (id INTEGER PRIMARY KEY)"))

    with pytest.raises(SchemaMismatch) as error:
        detect_revision(engine)
    assert "missing base tables" in str(error.value)


def test_downgrade_to_the_baseline_keeps_the_lesson_row(db_engine: Engine) -> None:
    engine = db_engine
    ensure_current(engine)
    _insert_legacy_rows(engine)

    command.downgrade(config_for(engine.url), "0001_pre_m6")

    columns = {column["name"] for column in inspect(engine).get_columns("lessons")}
    assert "revision" not in columns
    assert "lesson_files" not in inspect(engine).get_table_names()
    with engine.connect() as connection:
        assert connection.execute(text("SELECT COUNT(*) FROM lessons")).scalar() == 1


def test_role_neutral_migration_keeps_every_row(db_engine: Engine) -> None:
    """0004 retires the role labels without touching rooms, members or lessons.

    This is the migration that had to be written carefully: dropping ``users.role``
    on SQLite rebuilds the table, and rebuilding ``users`` cascades through
    ``rooms.owner_id`` and ``room_members.user_id``, deleting every room and
    membership. So the test seeds a host, a room, a membership and a lesson, then
    asserts all four survive and that no label still claims authority.
    """
    engine = db_engine
    _at(engine, "0003_lesson_files")
    _insert_legacy_rows(engine)
    with engine.begin() as connection:
        connection.execute(text(MEMBER_ROW))

    assert detect_revision(engine) == "0003_lesson_files"
    ensure_current(engine)

    assert current_revision(engine) == HEAD
    with engine.connect() as connection:
        assert connection.execute(text("SELECT COUNT(*) FROM users")).scalar() == 1
        assert connection.execute(text("SELECT COUNT(*) FROM rooms")).scalar() == 1
        assert connection.execute(text("SELECT COUNT(*) FROM room_members")).scalar() == 1
        assert connection.execute(text("SELECT COUNT(*) FROM lessons")).scalar() == 1
        # Ownership is what carries authority, and it is untouched.
        assert (
            connection.execute(
                text("SELECT owner_id FROM rooms WHERE id='r1'")
            ).scalar()
            == "u1"
        )
        # No label survives that a reader could mistake for a role.
        assert (
            connection.execute(text("SELECT role FROM users")).scalar() == "MEMBER"
        )
        assert (
            connection.execute(text("SELECT role FROM room_members")).scalar() == "MEMBER"
        )


def test_role_neutral_migration_downgrade_reconstructs_labels_from_ownership(
    db_engine: Engine,
) -> None:
    engine = db_engine
    _at(engine, "0003_lesson_files")
    _insert_legacy_rows(engine)
    with engine.begin() as connection:
        connection.execute(text(MEMBER_ROW))
    ensure_current(engine)

    command.downgrade(config_for(engine.url), "0003_lesson_files")

    with engine.connect() as connection:
        # The owner gets the host label back; nobody else does.
        assert connection.execute(text("SELECT role FROM room_members")).scalar() == (
            "EDUCATOR"
        )
        assert connection.execute(text("SELECT role FROM users")).scalar() == "EDUCATOR"
        assert connection.execute(text("SELECT COUNT(*) FROM rooms")).scalar() == 1


def test_existing_accounts_can_still_sign_in_after_the_migration(
    db_engine: Engine,
) -> None:
    """The migration must not disturb credentials.

    A pre-existing account keeps its scrypt hash, its ``token_version`` and its
    identity. The role column is rewritten, but nothing else on the row changes,
    so the same password still authenticates and already-issued sessions keep
    their validity rule.
    """
    from sqlalchemy.orm import sessionmaker

    from app.auth.security import hash_password, verify_password

    password = "StrongPassword123!"
    engine = db_engine
    _at(engine, "0003_lesson_files")
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO users (id,name,email,password_hash,role,token_version,created_at)"
                " VALUES ('u1','Existing','existing@example.com',:hash,'EDUCATOR',4,"
                "'2026-01-01 00:00:00')"
            ),
            {"hash": hash_password(password)},
        )

    ensure_current(engine)

    with sessionmaker(bind=engine)() as db:
        row = db.execute(
            text("SELECT name, email, password_hash, token_version, role FROM users")
        ).one()
    name, email, stored_hash, token_version, role = row

    assert name == "Existing"
    assert email == "existing@example.com"
    # The credential is untouched: the same password still verifies.
    assert verify_password(password, stored_hash) is True
    assert verify_password("wrong password", stored_hash) is False
    # Signing out before the migration must not be forgotten by it.
    assert token_version == 4
    assert role == "MEMBER"


def test_head_revision_is_what_the_config_reports(db_engine: Engine) -> None:
    engine = db_engine
    assert head_revision(config_for(engine.url)) == HEAD


def test_email_verification_migration_is_additive_and_preserves_every_row(
    db_engine: Engine,
) -> None:
    """0005 adds two columns and two tables, and rewrites nothing.

    The dangerous alternative was dropping/rebuilding a table on SQLite, which
    cascades through ``rooms.owner_id`` and ``room_members.user_id`` and deletes
    every room and membership. This test seeds a host, a room, a membership, a
    lesson and an invitation, then asserts all five survive with their values
    intact and that the new columns hold the safe defaults.
    """
    engine = db_engine
    _at(engine, "0004_role_neutral_accounts")
    _insert_legacy_rows(engine)
    with engine.begin() as connection:
        connection.execute(text(MEMBER_ROW))
        connection.execute(
            text(
                "INSERT INTO room_invitations (id,room_id,token_hash,created_by,"
                "expires_at,revoked_at,created_at) VALUES ('i1','r1','hash-1','u1',"
                "'2030-01-01 00:00:00',NULL,'2026-01-01 00:00:00')"
            )
        )

    assert detect_revision(engine) == "0003_lesson_files"
    ensure_current(engine)

    assert current_revision(engine) == HEAD
    inspector = inspect(engine)
    assert {"room_allowed_domains", "email_verification_tokens"} <= set(
        inspector.get_table_names()
    )
    assert "email_verified_at" in {c["name"] for c in inspector.get_columns("users")}
    assert "join_domain_policy" in {c["name"] for c in inspector.get_columns("rooms")}

    with engine.connect() as connection:
        assert connection.execute(text("SELECT COUNT(*) FROM users")).scalar() == 1
        assert connection.execute(text("SELECT COUNT(*) FROM rooms")).scalar() == 1
        assert connection.execute(text("SELECT COUNT(*) FROM room_members")).scalar() == 1
        assert connection.execute(text("SELECT COUNT(*) FROM lessons")).scalar() == 1
        assert (
            connection.execute(text("SELECT COUNT(*) FROM room_invitations")).scalar()
            == 1
        )
        # Nobody is verified by a migration: proof of a mailbox cannot be invented.
        assert (
            connection.execute(text("SELECT email_verified_at FROM users")).scalar()
            is None
        )
        # Every existing room keeps the behaviour it had before this revision.
        assert (
            connection.execute(text("SELECT join_domain_policy FROM rooms")).scalar()
            == "OPEN"
        )
        # The lesson still belongs to its room, with its board and equations.
        row = connection.execute(
            text("SELECT room_id, board_state_json FROM lessons")
        ).one()
        assert row[0] == "r1"
        assert row[1] == '[{"id":"rect-1"}]'


def test_a_partially_migrated_verification_schema_is_refused(db_engine: Engine) -> None:
    """Half of 0005 is a database to stop on, not to guess about."""
    engine = db_engine
    _at(engine, "0004_role_neutral_accounts")
    with engine.begin() as connection:
        connection.execute(
            text("ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMP")
        )

    with pytest.raises(SchemaMismatch) as error:
        detect_revision(engine)
    assert "partially migrated" in str(error.value)
    assert "rooms.join_domain_policy" in str(error.value)


def test_graph_annotation_migration_adds_one_column_and_preserves_every_row(
    db_engine: Engine,
) -> None:
    """0006 adds ``lessons.graph_annotations_json`` and nothing else.

    The column is additive with a constant default, so it cannot trip the SQLite
    rebuild hazard (migration 0004 documents that a rebuilt ``users`` table
    cascades through ``rooms.owner_id`` and ``room_members.user_id`` and deletes
    every room and membership). Every existing lesson must read as "no
    annotations" — a migration cannot invent marks on a graph.
    """
    engine = db_engine
    _at(engine, "0005_email_verification_and_join_policy")
    _insert_legacy_rows(engine)
    with engine.begin() as connection:
        connection.execute(text(MEMBER_ROW))

    assert detect_revision(engine) == "0005_email_verification_and_join_policy"
    ensure_current(engine)

    assert current_revision(engine) == HEAD
    columns = {column["name"] for column in inspect(engine).get_columns("lessons")}
    assert "graph_annotations_json" in columns

    with engine.connect() as connection:
        assert connection.execute(text("SELECT COUNT(*) FROM users")).scalar() == 1
        assert connection.execute(text("SELECT COUNT(*) FROM rooms")).scalar() == 1
        assert connection.execute(text("SELECT COUNT(*) FROM room_members")).scalar() == 1
        row = connection.execute(
            text("SELECT room_id, board_state_json, equations_json, graphs_json,"
                 " graph_annotations_json FROM lessons")
        ).one()
        assert row[0] == "r1"
        assert row[1] == '[{"id":"rect-1"}]'
        assert row[2] == '[{"id":"eq-1"}]'
        assert row[3] == "[]"
        # Nothing was annotated before this revision existed.
        assert row[4] == "[]"


def test_a_stored_graph_spec_survives_the_annotation_migration(db_engine: Engine) -> None:
    """The lesson's graphs must come back byte for byte, not merely non-empty.

    The row in the other annotation test stores ``[]``, which would pass even if
    the migration rewrote the column. This one stores a real ``GraphSpec`` with a
    curve and a parameter, and asserts the text is identical and still parses into
    the same document — a teacher's plotted function is not the migration's to
    reinterpret.
    """
    from tests.graph_helpers import curve, graph_spec

    spec = graph_spec(
        curves=[curve("a*sin(x)")],
        parameters=[{"name": "a", "value": 2.5, "min": 0, "max": 5, "step": 0.5}],
    )
    stored = json.dumps([spec])

    engine = db_engine
    _at(engine, "0005_email_verification_and_join_policy")
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO users (id,name,email,password_hash,role,token_version,"
                "created_at) VALUES ('u1','Host','h@example.edu','h','MEMBER',0,"
                "'2026-01-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO rooms (id,room_code,name,subject,owner_id,active,"
                "board_had_content,created_at) VALUES ('r1','MATH-GRF','Graphs',"
                "'Mathematics','u1',true,false,'2026-01-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO lessons (id,room_id,title,created_by,board_state_json,"
                "equations_json,graphs_json,notes,created_at) VALUES ('l1','r1',"
                "'Graph lesson','u1','[]','[]',:graphs,'','2026-01-01 00:00:00')"
            ),
            {"graphs": stored},
        )

    ensure_current(engine)

    with engine.connect() as connection:
        graphs_json, annotations_json = connection.execute(
            text("SELECT graphs_json, graph_annotations_json FROM lessons WHERE id='l1'")
        ).one()
    assert graphs_json == stored
    assert json.loads(graphs_json) == [spec]
    assert annotations_json == "[]"


def test_migration_preserves_denials_and_revoked_invitations(db_engine: Engine) -> None:
    """A host's refusal and a revoked link must outlive the upgrade.

    A denial row is what stops a declined account from re-entering through a
    still-valid invitation, so losing it during a migration would silently undo a
    decision a person made. A revoked invitation is the same kind of record.
    """
    engine = db_engine
    _at(engine, "0004_role_neutral_accounts")
    _insert_legacy_rows(engine)
    with engine.begin() as connection:
        connection.execute(text(MEMBER_ROW))
        connection.execute(
            text(
                "INSERT INTO users (id,name,email,password_hash,role,token_version,"
                "created_at) VALUES ('u2','Declined','d@example.edu','h','STUDENT',0,"
                "'2026-01-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO room_invitations (id,room_id,token_hash,created_by,"
                "expires_at,revoked_at,created_at) VALUES ('i1','r1','hash-live','u1',"
                "'2030-01-01 00:00:00',NULL,'2026-01-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO room_invitations (id,room_id,token_hash,created_by,"
                "expires_at,revoked_at,created_at) VALUES ('i2','r1','hash-dead','u1',"
                "'2030-01-01 00:00:00','2026-02-01 00:00:00','2026-01-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO room_join_denials (id,room_id,user_id,denied_by,denied_at)"
                " VALUES ('d1','r1','u2','u1','2026-02-02 00:00:00')"
            )
        )

    ensure_current(engine)

    with engine.connect() as connection:
        assert connection.execute(text("SELECT COUNT(*) FROM users")).scalar() == 2
        assert (
            connection.execute(text("SELECT COUNT(*) FROM room_invitations")).scalar() == 2
        )
        revoked = connection.execute(
            text("SELECT revoked_at FROM room_invitations WHERE id='i2'")
        ).scalar()
        assert revoked is not None
        denial = connection.execute(
            text("SELECT room_id, user_id, denied_by FROM room_join_denials")
        ).one()
        assert tuple(denial) == ("r1", "u2", "u1")


def test_a_restricted_room_keeps_its_policy_and_allowlist(db_engine: Engine) -> None:
    """A room that chose to restrict itself must stay restricted after an upgrade.

    0006 touches only ``lessons``, so this cannot fail today — which is exactly why
    it is worth pinning. A future migration that rebuilds ``rooms`` would take the
    policy and its allowlist with it, and the failure mode is silent: the room would
    simply start admitting anyone. The verified-email state is checked in the same
    place because it is the other half of the rule.
    """
    engine = db_engine
    _at(engine, "0005_email_verification_and_join_policy")
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO users (id,name,email,password_hash,role,token_version,"
                "created_at,email_verified_at) VALUES "
                "('u1','Host','h@insider.edu','h','MEMBER',0,'2026-01-01 00:00:00',"
                "'2026-01-02 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO rooms (id,room_code,name,subject,owner_id,active,"
                "board_had_content,created_at,join_domain_policy) VALUES "
                "('r1','MATH-DOM','Restricted','Mathematics','u1',true,false,"
                "'2026-01-01 00:00:00','EMAIL_DOMAIN')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO room_allowed_domains (id,room_id,domain)"
                " VALUES ('ad1','r1','insider.edu'), ('ad2','r1','partner.edu')"
            )
        )

    ensure_current(engine)

    with engine.connect() as connection:
        assert (
            connection.execute(
                text("SELECT join_domain_policy FROM rooms WHERE id='r1'")
            ).scalar()
            == "EMAIL_DOMAIN"
        )
        domains = {
            row[0]
            for row in connection.execute(
                text("SELECT domain FROM room_allowed_domains WHERE room_id='r1'")
            )
        }
        assert domains == {"insider.edu", "partner.edu"}
        # Verification is a fact about the account, not about the room, and no
        # migration is allowed to invent or discard it.
        assert (
            connection.execute(
                text("SELECT email_verified_at FROM users WHERE id='u1'")
            ).scalar()
            is not None
        )


def test_cascades_still_fire_on_the_migrated_schema(db_engine: Engine) -> None:
    """Deleting a room must still take everything that belonged to it.

    This is the behaviour the SQLite rebuild hazard was about, so it is asserted
    after every migration rather than assumed: foreign keys are on, and a deleted
    room removes its members, invitations, denials, allowed domains, lesson and
    the lesson's files — while the accounts themselves stay.
    """
    engine = db_engine
    ensure_current(engine)
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO users (id,name,email,password_hash,role,token_version,"
                "created_at) VALUES ('u1','Host','h@example.edu','h','MEMBER',0,"
                "'2026-01-01 00:00:00'), ('u2','Guest','g@example.edu','h','MEMBER',0,"
                "'2026-01-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO rooms (id,room_code,name,subject,owner_id,active,"
                "board_had_content,created_at) VALUES ('r1','MATH-CAS','Cascade',"
                "'Mathematics','u1',true,false,'2026-01-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO room_members (id,room_id,user_id,role,admission_status,"
                "can_view,can_write,can_highlight,joined_at) VALUES ('m1','r1','u2',"
                "'MEMBER','ADMITTED',true,false,true,'2026-01-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO room_invitations (id,room_id,token_hash,created_by,"
                "expires_at,created_at) VALUES ('i1','r1','hash-1','u1',"
                "'2030-01-01 00:00:00','2026-01-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO room_join_denials (id,room_id,user_id,denied_by,denied_at)"
                " VALUES ('d1','r1','u2','u1','2026-01-02 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO room_allowed_domains (id,room_id,domain)"
                " VALUES ('ad1','r1','insider.edu')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO lessons (id,room_id,title,created_by,board_state_json,"
                "equations_json,graphs_json,notes,created_at) VALUES ('l1','r1','L',"
                "'u1','[]','[]','[]','','2026-01-01 00:00:00')"
            )
        )
        connection.execute(
            text(
                "INSERT INTO lesson_files (id,lesson_id,file_id,mime_type,byte_size,"
                "content,created_at) VALUES ('f1','l1','file-1','image/png',3,"
                " :content,'2026-01-01 00:00:00')"
            ),
            {"content": bytes([1, 2, 3])},
        )

    with engine.begin() as connection:
        connection.execute(text("DELETE FROM rooms WHERE id='r1'"))

    with engine.connect() as connection:
        for table in (
            "rooms",
            "room_members",
            "room_invitations",
            "room_join_denials",
            "room_allowed_domains",
            "lessons",
            "lesson_files",
        ):
            assert connection.execute(text(f"SELECT COUNT(*) FROM {table}")).scalar() == 0, (
                f"{table} kept a row after its room was deleted"
            )
        # The people are not the room's to delete.
        assert connection.execute(text("SELECT COUNT(*) FROM users")).scalar() == 2


def test_foreign_keys_are_enforced_on_the_migrated_schema(db_engine: Engine) -> None:
    """A membership for a room that does not exist must be refused, not stored."""
    engine = db_engine
    ensure_current(engine)
    with pytest.raises(IntegrityError):
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO room_members (id,room_id,user_id,role,"
                    "admission_status,can_view,can_write,can_highlight,joined_at)"
                    " VALUES ('m1','missing','missing','MEMBER','ADMITTED',true,false,true,"
                    "'2026-01-01 00:00:00')"
                )
            )


@pytest.mark.parametrize("revision", [
    "0001_pre_m6",
    "0002_lessons_durable",
    "0003_lesson_files",
    "0004_role_neutral_accounts",
    "0005_email_verification_and_join_policy",
    "0006_graph_annotations",
    HEAD,
])
def test_each_shipped_revision_preserves_lessons_and_ownership(db_engine: Engine, revision: str) -> None:
    _at(db_engine, revision)
    _insert_legacy_rows(db_engine)
    with db_engine.begin() as connection:
        connection.execute(text(MEMBER_ROW))
        connection.execute(text(
            "INSERT INTO room_invitations (id, room_id, token_hash, created_by, expires_at, created_at)"
            " VALUES ('i1','r1','fixture-digest','u1','2030-01-01','2026-01-01')"
        ))
        connection.execute(text(
            "INSERT INTO room_join_denials (id, room_id, user_id, denied_by, denied_at)"
            " VALUES ('d1','r1','u1','u1','2026-01-02')"
        ))
        connection.execute(text("UPDATE lessons SET graphs_json=:value"), {"value": '[{"id":"g1"}]'})
        if revision >= "0003":
            connection.execute(text(
                "INSERT INTO lesson_files (id,lesson_id,file_id,mime_type,byte_size,content,created_at)"
                " VALUES ('f1','l1','file-1','image/png',3,:content,'2026-01-01')"
            ), {"content": b"png"})
        if revision >= "0005":
            connection.execute(text("UPDATE users SET email_verified_at='2026-01-01'"))
            connection.execute(text("UPDATE rooms SET join_domain_policy='EMAIL_DOMAIN'"))
            connection.execute(text(
                "INSERT INTO room_allowed_domains (id,room_id,domain) VALUES ('a1','r1','example.edu')"
            ))
        if revision >= "0006":
            connection.execute(text("UPDATE lessons SET graph_annotations_json=:value"),
                               {"value": '[{"id":"mark-1"}]'})

    assert ensure_current(db_engine) == HEAD
    assert ensure_current(db_engine) == HEAD
    with db_engine.connect() as connection:
        assert connection.execute(text("SELECT id, password_hash FROM users")).one() == ("u1", "h")
        assert connection.scalar(text("SELECT owner_id FROM rooms")) == "u1"
        assert bool(connection.scalar(text("SELECT can_write FROM room_members"))) is True
        assert connection.scalar(text("SELECT token_hash FROM room_invitations")) == "fixture-digest"
        assert connection.scalar(text("SELECT id FROM room_join_denials")) == "d1"
        assert connection.execute(text(
            "SELECT board_state_json, equations_json, graphs_json, graph_annotations_json, archived FROM lessons"
        )).one() == (
            '[{"id":"rect-1"}]', '[{"id":"eq-1"}]', '[{"id":"g1"}]',
            '[{"id":"mark-1"}]' if revision >= "0006" else "[]", False,
        )
        assert connection.scalar(text("SELECT content FROM lesson_files")) == (b"png" if revision >= "0003" else None)
        verified = connection.scalar(text("SELECT email_verified_at FROM users"))
        policy = connection.scalar(text("SELECT join_domain_policy FROM rooms"))
        if revision >= "0005":
            assert verified is not None and str(verified).startswith("2026-01-01")
            assert policy == "EMAIL_DOMAIN"
            assert connection.scalar(text("SELECT domain FROM room_allowed_domains")) == "example.edu"
        else:
            assert verified is None
            assert policy == "OPEN"


def test_head_with_missing_index_refuses_startup(db_engine: Engine) -> None:
    ensure_current(db_engine)
    with db_engine.begin() as connection:
        connection.execute(text("DROP INDEX ix_rooms_room_code"))
    with pytest.raises(SchemaMismatch, match="schema drift"):
        ensure_current(db_engine)


def test_timestamp_declared_datetime_column_is_not_drift(db_engine: Engine) -> None:
    """A database from an earlier local checkout spells ``updated_at`` TIMESTAMP.

    Regression (M8.P0): startup compared the reflected TIMESTAMP with the model's
    DATETIME, reported ``schema drift: modify_type`` and refused to serve an
    otherwise current schema. SQLite gives both declarations the same storage
    class, so the value must be accepted as it stands rather than rebuilt.
    """
    ensure_current(db_engine)
    _insert_legacy_rows(db_engine)
    with db_engine.begin() as connection:
        connection.execute(
            text("UPDATE lessons SET updated_at='2026-04-05 06:07:08.000009' WHERE id='l1'")
        )
        operations = Operations(MigrationContext.configure(connection))
        with operations.batch_alter_table("lessons") as batch:
            batch.alter_column("updated_at", type_=TIMESTAMP(timezone=True))
    updated_at_type = next(
        column["type"]
        for column in inspect(db_engine).get_columns("lessons")
        if column["name"] == "updated_at"
    )
    assert type(updated_at_type).__name__ == "TIMESTAMP"

    assert ensure_current(db_engine) == HEAD
    # Idempotent: a restart on the same database does the same thing once more.
    assert ensure_current(db_engine) == HEAD

    with db_engine.connect() as connection:
        stored = connection.execute(
            text("SELECT title, updated_at FROM lessons WHERE id='l1'")
        ).one()
    assert stored[0] == "Legacy lesson"
    assert str(stored[1]).startswith("2026-04-05 06:07:08")


def test_genuine_type_drift_at_head_is_still_refused(db_engine: Engine) -> None:
    """Accepting SQLite's TIMESTAMP spelling must not blunt drift detection."""
    ensure_current(db_engine)
    with db_engine.begin() as connection:
        operations = Operations(MigrationContext.configure(connection))
        with operations.batch_alter_table("lessons") as batch:
            batch.alter_column("title", type_=Text())
    with pytest.raises(SchemaMismatch, match="schema drift"):
        ensure_current(db_engine)


def test_disposable_downgrade_then_reupgrade(db_engine: Engine) -> None:
    ensure_current(db_engine)
    _insert_legacy_rows(db_engine)
    command.downgrade(config_for(db_engine.url), "0004_role_neutral_accounts")
    assert ensure_current(db_engine) == HEAD
    with db_engine.connect() as connection:
        assert connection.scalar(text("SELECT title FROM lessons")) == "Legacy lesson"


def test_the_token_state_migration_keeps_one_live_link_and_no_verification(
    db_engine: Engine,
) -> None:
    """Existing rows become live links; duplicates keep the newest; nobody is unverified.

    A database written by the previous code holds one row per account *unless* two
    requests raced, which is exactly the defect 0007 closes. The migration must
    resolve that without touching ``users.email_verified_at``: losing a
    verification someone already earned would be worse than the duplicate.
    """
    _at(db_engine, "0006_graph_annotations")
    with db_engine.begin() as connection:
        connection.execute(text(
            "INSERT INTO users (id,name,email,password_hash,role,token_version,created_at)"
            " VALUES ('u1','Racer','r@example.edu','h','EDUCATOR',0,'2026-01-01 00:00:00')"
        ))
        connection.execute(text(
            "INSERT INTO users (id,name,email,password_hash,role,token_version,created_at)"
            " VALUES ('u2','Done','d@example.edu','h','EDUCATOR',0,'2026-01-01 00:00:00')"
        ))
        connection.execute(text("UPDATE users SET email_verified_at='2026-02-01' WHERE id='u2'"))
        for token_id, user_id, created in (
            ("t-old", "u1", "2026-03-01 00:00:00"),
            ("t-new", "u1", "2026-03-02 00:00:00"),
            ("t-verified", "u2", "2026-03-01 00:00:00"),
        ):
            connection.execute(text(
                "INSERT INTO email_verification_tokens (id,user_id,email,token_hash,created_at,expires_at)"
                " VALUES (:id,:user,:email,:digest,:created,'2030-01-01')"
            ), {"id": token_id, "user": user_id, "email": f"{user_id}@example.edu",
                "digest": f"digest-{token_id}", "created": created})

    assert ensure_current(db_engine) == HEAD
    with db_engine.connect() as connection:
        rows = connection.execute(text(
            "SELECT id, status FROM email_verification_tokens ORDER BY id"
        )).all()
        verified = connection.execute(text(
            "SELECT id, email_verified_at FROM users ORDER BY id"
        )).all()

    # The newest row survives as the live link; the older duplicate is gone.
    assert rows == [("t-new", "active"), ("t-verified", "active")]
    # A verification already earned is untouched by the migration.
    assert verified[0] == ("u1", None)
    assert verified[1][1] is not None


def test_a_half_applied_token_state_is_reported_not_guessed(db_engine: Engine) -> None:
    ensure_current(db_engine)
    with db_engine.begin() as connection:
        connection.execute(text("DROP INDEX uq_email_verification_tokens_active_user"))
    with pytest.raises(SchemaMismatch, match="partially migrated"):
        detect_revision(db_engine)
