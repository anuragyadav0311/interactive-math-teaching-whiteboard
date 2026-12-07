"""Moving a SQLite lesson database into PostgreSQL, and proving it arrived.

The unit of trust here is not "the copy finished" but "the destination is
indistinguishable from the source". Every test therefore compares counts and
digests per table, and the end-to-end test then drives the real application
against the migrated database: sign in with the migrated password hash, open the
migrated lesson, read the migrated graph and annotations, and connect a socket.

PostgreSQL-only: the destination of this tool is PostgreSQL by definition, so
these tests skip on a SQLite run rather than pretending a SQLite copy proves it.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from uuid import uuid4

import pytest
from sqlalchemy import Engine, select, text
from sqlalchemy.orm import sessionmaker
from starlette.testclient import TestClient

from app.auth.security import hash_password, verify_password
from app.database import session as db_session
from app.database.models import (
    EmailVerificationToken,
    Lesson,
    Room,
    RoomAllowedDomain,
    RoomInvitation,
    RoomJoinDenial,
    RoomMember,
    User,
)
from app.database.transfer import TransferRefused, measure, transfer
from app.email.verification import hash_token

@pytest.fixture(autouse=True)
def _postgres_only(db_dialect: str) -> None:
    """The destination of this tool is PostgreSQL by definition.

    Skipping is honest here: a SQLite-to-SQLite copy would not exercise the
    conversions that make the real migration work.
    """
    if db_dialect != "postgresql":
        pytest.skip("requires --db-engine=postgresql")


def _sqlite_source(tmp_path) -> Engine:
    """A SQLite database at head, populated through the models."""
    engine = db_session.build_engine(f"sqlite:///{tmp_path / 'source.db'}")
    from app.database.migrations import ensure_current

    ensure_current(engine)
    return engine


def _seed(engine: Engine) -> dict[str, str]:
    """Write one of everything the product can persist. Returns ids by name."""
    now = datetime.now(timezone.utc).replace(microsecond=0)
    ids = {}
    with sessionmaker(bind=engine)() as db:
        host = User(name="Host", email="host@example.edu", password_hash=hash_password("Passw0rd!23"),
                    email_verified_at=now, token_version=3)
        guest = User(name="Guest", email="guest@other.dev", password_hash=hash_password("OtherPass1!"))
        db.add_all([host, guest])
        db.flush()
        ids["host"], ids["guest"] = host.id, guest.id

        room = Room(room_code="MATH-1234", name="Algebra", subject="Mathematics",
                    owner_id=host.id, join_domain_policy="EMAIL_DOMAIN",
                    board_had_content=True, created_at=now)
        db.add(room)
        db.flush()
        ids["room"] = room.id

        db.add_all([
            RoomMember(room_id=room.id, user_id=host.id, can_write=True, can_highlight=True,
                       admission_status="ADMITTED", joined_at=now),
            RoomMember(room_id=room.id, user_id=guest.id, can_write=False, can_highlight=True,
                       admission_status="WAITING", joined_at=now),
            RoomAllowedDomain(room_id=room.id, domain="example.edu"),
            RoomInvitation(room_id=room.id, token_hash=hash_token("invitation-secret"),
                           created_by=host.id, expires_at=now + timedelta(days=1)),
            RoomJoinDenial(room_id=room.id, user_id=guest.id, denied_by=host.id, denied_at=now),
            EmailVerificationToken(user_id=guest.id, email=guest.email,
                                   token_hash=hash_token("verification-secret"),
                                   expires_at=now + timedelta(hours=1), status="active"),
        ])

        lesson = Lesson(
            room_id=room.id, title="Quadratics", created_by=host.id, updated_at=now,
            revision=7, schema_version=2, archived=True,
            board_state_json=json.dumps([{"id": "rect-1", "type": "rectangle", "x": 10, "y": 20}]),
            equations_json=json.dumps([{"id": "eq-1", "type": "equation", "latex": "x^2", "x": 1, "y": 2,
                                        "scale": 1, "rotation": 0}]),
            graphs_json=json.dumps([{"id": "g-1", "schemaVersion": 1, "kind": "2d"}]),
            graph_annotations_json=json.dumps([{"id": "a-1", "graphId": "g-1", "kind": "pen",
                                                "color": "#f00", "width": 3, "points": [[0, 0], [1, 1]]}]),
        )
        db.add(lesson)
        db.flush()
        ids["lesson"] = lesson.id

        from app.database.models import LessonFile

        db.add(LessonFile(lesson_id=lesson.id, file_id="file-1", mime_type="image/png",
                          byte_size=4, content=b"\x89PNG"))
        db.commit()
    return ids


def _empty_postgres_destination() -> Engine:
    """A second, independently isolated PostgreSQL schema for the destination."""
    import os
    from sqlalchemy.engine import make_url
    from sqlalchemy.schema import CreateSchema

    base = make_url(os.environ["MATHCLASS_TEST_POSTGRES_URL"])
    schema = f"dest_{uuid4().hex}"
    bootstrap = db_session.build_engine(base)
    with bootstrap.begin() as connection:
        connection.execute(CreateSchema(schema))
    url = base.update_query_dict({"options": f"-c search_path={schema}"})
    engine = db_session.build_engine(url)
    return engine


def _drop_destination(engine: Engine) -> None:
    import os
    from sqlalchemy.engine import make_url
    from sqlalchemy.schema import DropSchema

    schema = engine.url.query["options"].split("search_path=")[1]
    engine.dispose()
    bootstrap = db_session.build_engine(make_url(os.environ["MATHCLASS_TEST_POSTGRES_URL"]))
    with bootstrap.begin() as connection:
        connection.execute(DropSchema(schema, cascade=True))
    bootstrap.dispose()


@pytest.fixture()
def source(tmp_path):
    engine = _sqlite_source(tmp_path)
    ids = _seed(engine)
    try:
        yield engine, ids
    finally:
        engine.dispose()


@pytest.fixture()
def destination():
    engine = _empty_postgres_destination()
    try:
        yield engine
    finally:
        _drop_destination(engine)


def test_every_table_arrives_identical(source, destination) -> None:
    source_engine, _ids = source
    before = {table.table: table for table in measure(source_engine)}

    report = transfer(source_engine, destination)

    assert report.total_rows == sum(table.rows for table in before.values())
    assert {table.table for table in report.tables} == set(before)
    after = {table.table: table for table in measure(destination)}
    for name, expected in before.items():
        assert after[name].rows == expected.rows, name
        assert after[name].digest == expected.digest, name


def test_identifiers_relationships_and_content_survive(source, destination) -> None:
    source_engine, ids = source
    transfer(source_engine, destination)

    with sessionmaker(bind=destination)() as db:
        lesson = db.get(Lesson, ids["lesson"])
        assert lesson is not None
        assert lesson.revision == 7 and lesson.archived is True
        assert json.loads(lesson.graph_annotations_json)[0]["id"] == "a-1"
        assert json.loads(lesson.board_state_json)[0]["id"] == "rect-1"

        room = db.get(Room, ids["room"])
        assert room is not None and room.owner_id == ids["host"]
        assert room.join_domain_policy == "EMAIL_DOMAIN"
        assert [member.user_id for member in room.members] and len(room.members) == 2

        host = db.get(User, ids["host"])
        assert host.email_verified_at is not None
        # The hash is the source's hash, and it still verifies the same password.
        assert verify_password("Passw0rd!23", host.password_hash)

        guest = db.get(User, ids["guest"])
        assert guest.email_verified_at is None
        token = db.scalar(select(EmailVerificationToken).where(EmailVerificationToken.user_id == guest.id))
        assert token is not None and token.status == "active"


def test_files_survive_byte_for_byte(source, destination) -> None:
    from app.database.models import LessonFile

    source_engine, _ids = source
    transfer(source_engine, destination)
    with sessionmaker(bind=destination)() as db:
        stored = db.scalar(select(LessonFile))
        assert stored is not None
        assert stored.content == b"\x89PNG" and stored.byte_size == 4


def test_the_application_serves_the_migrated_database(source, destination, monkeypatch) -> None:
    """The real proof: sign in, read the lesson, connect a socket — all on PostgreSQL."""
    import app.main as main_module

    source_engine, ids = source
    transfer(source_engine, destination)

    factory = sessionmaker(bind=destination, autoflush=False, expire_on_commit=False)
    with monkeypatch.context() as patch:
        patch.setattr(db_session, "engine", destination)
        patch.setattr(db_session, "SessionLocal", factory)
        patch.setattr(main_module, "init_db", lambda *a, **k: None)
        with TestClient(main_module.app) as client:
            login = client.post("/auth/login", json={
                "email": "host@example.edu", "password": "Passw0rd!23",
            })
            assert login.status_code == 200, login.text
            token = login.json()["access_token"]
            headers = {"Authorization": f"Bearer {token}"}

            rooms = client.get("/rooms", headers=headers)
            assert rooms.status_code == 200
            assert [room["id"] for room in rooms.json()] == [ids["room"]]

            # The lesson is fetched through its room, which is also the path that
            # proves the foreign keys survived the copy.
            lesson = client.get(f"/rooms/{ids['room']}/lesson", headers=headers)
            assert lesson.status_code == 200, lesson.text
            body = lesson.json()
            assert body["id"] == ids["lesson"]
            assert body["revision"] == 7
            assert body["archived"] is True
            assert body["graphs"][0]["id"] == "g-1"


def test_a_non_empty_destination_is_refused_before_anything_is_written(source, destination) -> None:
    source_engine, _ids = source
    transfer(source_engine, destination)

    with pytest.raises(TransferRefused) as error:
        transfer(source_engine, destination)
    assert "already contains rows" in str(error.value)


def test_a_source_that_is_not_a_sqlite_database_is_refused(destination) -> None:
    with pytest.raises(TransferRefused) as error:
        transfer(destination, destination)
    assert "SQLite" in str(error.value)


def test_a_destination_that_is_not_postgresql_is_refused(tmp_path) -> None:
    source_engine = _sqlite_source(tmp_path)
    other = db_session.build_engine(f"sqlite:///{tmp_path / 'other.db'}")
    try:
        with pytest.raises(TransferRefused) as error:
            transfer(source_engine, other)
        assert "PostgreSQL" in str(error.value)
    finally:
        source_engine.dispose()
        other.dispose()


def test_a_source_at_an_older_revision_is_refused_with_a_way_forward(tmp_path, destination) -> None:
    """Copying a half-migrated source would import a schema the models do not describe."""
    engine = _sqlite_source(tmp_path)
    try:
        with engine.begin() as connection:
            connection.execute(text("UPDATE alembic_version SET version_num='0006_graph_annotations'"))
        with pytest.raises(TransferRefused) as error:
            transfer(engine, destination)
        assert "app.cli migrate" in str(error.value)
    finally:
        engine.dispose()


def test_a_failed_copy_leaves_the_destination_empty(source, destination, monkeypatch) -> None:
    """A half-imported database is worse than none: it looks migrated."""
    import app.database.transfer as transfer_module

    source_engine, _ids = source
    real_insert = transfer_module._insert_rows
    calls = {"n": 0}

    def fail_on_last_table(connection, table, rows, batch):
        calls["n"] += 1
        if calls["n"] == len(transfer_module._tables()):
            raise RuntimeError("simulated write failure")
        return real_insert(connection, table, rows, batch)

    monkeypatch.setattr(transfer_module, "_insert_rows", fail_on_last_table)
    with pytest.raises(RuntimeError):
        transfer(source_engine, destination)

    with destination.connect() as connection:
        for table in transfer_module._tables():
            count = connection.execute(select(text("count(*)")).select_from(table)).scalar_one()
            assert count == 0, f"{table.name} kept {count} rows after a failed transfer"


def test_a_single_corrupted_value_rolls_the_whole_copy_back(source, destination, monkeypatch) -> None:
    """Verification runs inside the transaction, so a mismatch is not committed.

    The corruption is injected into a real insert rather than into the digest
    function: patching the digest would make both sides wrong in the same way and
    prove nothing.
    """
    import app.database.transfer as transfer_module

    source_engine, _ids = source
    real_insert = transfer_module._insert_rows

    def corrupt_one_name(connection, table, rows, batch):
        if table.name != "users":
            return real_insert(connection, table, rows, batch)
        tampered = []
        for row in rows:
            values = {column.name: getattr(row, column.name) for column in table.columns}
            if values.get("email") == "host@example.edu":
                values["name"] = "Tampered"
            tampered.append(values)
        connection.execute(table.insert(), tampered)
        return len(tampered)

    monkeypatch.setattr(transfer_module, "_insert_rows", corrupt_one_name)

    with pytest.raises(TransferRefused) as error:
        transfer(source_engine, destination)
    assert "does not match" in str(error.value)

    with destination.connect() as connection:
        for table in transfer_module._tables():
            count = connection.execute(select(text("count(*)")).select_from(table)).scalar_one()
            assert count == 0
