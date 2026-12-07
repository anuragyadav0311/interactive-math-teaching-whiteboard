"""Move a SQLite lesson database into PostgreSQL without guessing.

The application has run on SQLite for local development and on PostgreSQL in
deployment, and the two schemas are the same models at the same revision, so this
is a row copy rather than a translation: no JSON is rewritten, no identifier is
regenerated, no timestamp is reinterpreted. What makes it safe is everything
around the copy — the order, the guards, the single transaction and the
comparison afterwards.

Rules this module follows:

* **Nothing is printed that could be a credential.** Row digests hash sensitive
  columns instead of rendering them, and the only per-table numbers reported are
  counts and digests.
* **The destination must be empty.** A partial import into a database that
  already has rows is indistinguishable from a successful one, so it is refused
  before the first insert.
* **One transaction.** Every row is written inside a single transaction and the
  comparison runs *inside* it, so a mismatch rolls the whole thing back rather
  than leaving a database that looks migrated and is not.
* **Dependency order comes from the models.** ``MetaData.sorted_tables`` already
  knows the foreign keys; a hand-written list would be a second source of truth
  that goes stale the first time a table is added.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timezone
import hashlib
from typing import Any, Iterable

from sqlalchemy import Boolean, DateTime, Engine, LargeBinary, Table, func, select
from sqlalchemy.engine import Connection

from app.database.models import Base

# Columns whose values are secrets or bulk content. They are hashed for the
# digest so a mismatch is still detectable, and never rendered.
SENSITIVE_COLUMNS = frozenset({"password_hash", "token_hash", "content"})


class TransferRefused(RuntimeError):
    """The transfer would be unsafe or meaningless, so it did not start."""


@dataclass
class TableResult:
    table: str
    rows: int
    digest: str


@dataclass
class TransferReport:
    source: str
    destination: str
    revision: str | None
    tables: list[TableResult] = field(default_factory=list)

    @property
    def total_rows(self) -> int:
        return sum(table.rows for table in self.tables)


def _canonical(value: Any, column_type: Any) -> str:
    """One text form per value, so two engines hash the same row the same way."""
    if value is None:
        return "\x00null"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(column_type, Boolean):
        # SQLite hands back 0/1 for a boolean column; PostgreSQL hands back a
        # bool. Comparing the raw values would report a false mismatch.
        return "1" if value else "0"
    if isinstance(value, (bytes, bytearray, memoryview)):
        return "sha256:" + hashlib.sha256(bytes(value)).hexdigest()
    if isinstance(value, datetime):
        # SQLite stores a naive timestamp; PostgreSQL returns one with an offset.
        # Comparing the rendered strings would report a difference that is only a
        # timezone annotation, so both are normalised to UTC.
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc).isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(column_type, LargeBinary):
        return "sha256:" + hashlib.sha256(bytes(value)).hexdigest()
    return str(value)


def _row_digest(table: Table, row: Any) -> str:
    parts: list[str] = []
    for column in table.columns:
        value = getattr(row, column.name)
        if column.name in SENSITIVE_COLUMNS and value is not None:
            # Hash the secret rather than render it: the digest still changes if
            # the value changes, and the value never reaches a terminal.
            rendered = "sha256:" + hashlib.sha256(_canonical(value, column.type).encode()).hexdigest()
        else:
            rendered = _canonical(value, column.type)
        parts.append(f"{column.name}={rendered}")
    return "|".join(parts)


def _table_digest(connection: Connection, table: Table) -> str:
    """A digest of the whole table, read in primary-key order.

    Ordered so the digest is a property of the data rather than of the order the
    engine happened to return rows in.
    """
    digest = hashlib.sha256()
    statement = select(table).order_by(*table.primary_key.columns)
    for row in connection.execute(statement):
        digest.update(_row_digest(table, row).encode("utf-8"))
        digest.update(b"\n")
    return digest.hexdigest()


def _count(connection: Connection, table: Table) -> int:
    return int(connection.execute(select(func.count()).select_from(table)).scalar_one())


def _tables() -> list[Table]:
    return list(Base.metadata.sorted_tables)


def _coerce(value: Any, column_type: Any) -> Any:
    """Make a SQLite value acceptable to PostgreSQL without changing what it means.

    Two conversions matter, and one of them is not obvious:

    * SQLite stores booleans as integers, which a PostgreSQL boolean column
      rejects.
    * SQLite returns a *naive* timestamp. Handing that to a ``timestamptz``
      column makes the driver interpret it in the server's local timezone, so
      every stored instant moves by the server's UTC offset. This rehearsal
      caught exactly that: the same row read back 5 hours 30 minutes earlier.
      The value is therefore pinned to UTC before it is written.
    """
    if value is None:
        return None
    if isinstance(column_type, Boolean) and not isinstance(value, bool):
        return bool(value)
    if isinstance(column_type, DateTime) and isinstance(value, datetime) and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    if isinstance(column_type, LargeBinary) and not isinstance(value, bytes):
        return bytes(value)
    return value


def _insert_rows(connection: Connection, table: Table, rows: Iterable[Any], batch: int) -> int:
    written = 0
    chunk: list[dict[str, Any]] = []
    for row in rows:
        chunk.append({column.name: _coerce(getattr(row, column.name), column.type)
                      for column in table.columns})
        if len(chunk) >= batch:
            connection.execute(table.insert(), chunk)
            written += len(chunk)
            chunk = []
    if chunk:
        connection.execute(table.insert(), chunk)
        written += len(chunk)
    return written


def _empty_destination(connection: Connection) -> list[str]:
    occupied = []
    for table in _tables():
        if _count(connection, table):
            occupied.append(table.name)
    return occupied


def _revision(engine: Engine) -> str | None:
    from app.database.migrations import current_revision

    return current_revision(engine)


def _head(engine: Engine) -> str:
    from app.database.migrations import config_for, head_revision

    return head_revision(config_for(engine.url))


def measure(engine: Engine) -> list[TableResult]:
    """Counts and digests for every table, read in one transaction."""
    results: list[TableResult] = []
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            for table in _tables():
                results.append(TableResult(table.name, _count(connection, table),
                                           _table_digest(connection, table)))
        finally:
            transaction.rollback()
    return results


def transfer(source: Engine, destination: Engine, *, batch: int = 500) -> TransferReport:
    """Copy every row from ``source`` into an empty ``destination``.

    Refuses before writing anything if the source is not a SQLite database at this
    build's revision, if the destination is not PostgreSQL, or if the destination
    already holds rows. Verification happens inside the write transaction, so a
    mismatch leaves the destination as empty as it was.
    """
    from app.database.migrations import ensure_current

    if source.dialect.name != "sqlite":
        raise TransferRefused(
            f"the source must be a SQLite database (this one is {source.dialect.name})"
        )
    if destination.dialect.name != "postgresql":
        raise TransferRefused(
            f"the destination must be PostgreSQL (this one is {destination.dialect.name})"
        )

    head = _head(source)
    revision = _revision(source)
    if revision != head:
        raise TransferRefused(
            f"the source database is at revision {revision or 'unstamped'}, this build "
            f"expects {head}. Open it with this version of the application first "
            "(for example `DATABASE_URL=sqlite:///... python -m app.cli migrate`), "
            "then transfer again."
        )

    # The destination schema is the application's, not the copy's: create it with
    # the same migrations, then prove it is empty before writing a row.
    ensure_current(destination)
    with destination.connect() as connection:
        occupied = _empty_destination(connection)
    if occupied:
        raise TransferRefused(
            "the destination already contains rows in: "
            + ", ".join(occupied)
            + ". Transfer only into an empty database; refusing to merge."
        )

    before = measure(source)
    report = TransferReport(
        source=f"{source.dialect.name}:{source.url.database}",
        destination=f"{destination.dialect.name}:{destination.url.database}",
        revision=revision,
    )

    with destination.begin() as connection:
        # Written in dependency order so a child never precedes its parent.
        with source.connect() as reader:
            transaction = reader.begin()
            try:
                for table in _tables():
                    written = _insert_rows(
                        connection,
                        table,
                        reader.execute(select(table).order_by(*table.primary_key.columns)),
                        batch,
                    )
                    report.tables.append(TableResult(table.name, written, ""))
            finally:
                transaction.rollback()

        # Compare inside the transaction: a mismatch must roll back, not leave a
        # database that is almost migrated.
        mismatched = []
        for index, table in enumerate(_tables()):
            expected = before[index]
            actual_count = _count(connection, table)
            actual_digest = _table_digest(connection, table)
            report.tables[index] = TableResult(table.name, actual_count, actual_digest)
            if actual_count != expected.rows or actual_digest != expected.digest:
                mismatched.append(table.name)
        if mismatched:
            raise TransferRefused(
                "the copied data does not match the source in: "
                + ", ".join(mismatched)
                + ". Nothing was written."
            )

    return report
