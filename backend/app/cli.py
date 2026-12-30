"""Administrative CLI.

Accounts are role-neutral: there are no teacher or student accounts, so there is
nothing to provision beyond an account itself. Any account can host a room by
creating one. This module is the controlled path for creating an account with a
chosen password outside public registration - useful for seeding a deployment or
a test harness, and for setting a password on an account whose owner has lost it.

Usage::

    python -m app.cli provision-account --email someone@example.com --name "A. Person"

The command creates the account if it does not exist, or resets the password of
an existing one. The password is read interactively unless ``--password`` is
passed, and it is never echoed back.

``provision-teacher`` is still accepted as an alias so existing scripts and
documentation keep working, but it no longer confers anything: the account it
creates has exactly the same authority as any other.

Requires the same environment as the API (notably ``JWT_SECRET_KEY`` and
``DATABASE_URL``), because it imports the application's settings and models.
"""

import argparse
import getpass
from pathlib import Path
import sys

from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import select

from app.auth.security import hash_password
from app.database.models import User
from app.database.session import SessionLocal, init_db, redacted_database_url
from app.core.logging import audit, configure_logging

# The API validates logins with the same EmailStr type. Without this check the
# CLI happily creates an account that /auth/login rejects on validation (for
# example a `.test` address), leaving someone who can never sign in.
_EMAIL_ADAPTER: TypeAdapter[EmailStr] = TypeAdapter(EmailStr)


def _normalize_email(raw: str) -> str:
    try:
        return str(_EMAIL_ADAPTER.validate_python(raw.strip().lower()))
    except ValidationError as exc:
        raise SystemExit(
            f"Invalid email address {raw!r}: the API would reject it at sign-in. "
            "Use a real address such as someone@example.com."
        ) from exc


def _prompt_password() -> str:
    password = getpass.getpass("Password: ")
    confirm = getpass.getpass("Confirm password: ")
    if password != confirm:
        raise SystemExit("Passwords do not match.")
    if len(password) < 8:
        raise SystemExit("Password must be at least 8 characters.")
    return password


def provision_account(email: str, name: str, password: str | None) -> int:
    configure_logging()
    init_db()

    normalized_email = _normalize_email(email)
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == normalized_email))

        if user is None:
            chosen_password = password or _prompt_password()
            user = User(
                name=name.strip(),
                email=normalized_email,
                password_hash=hash_password(chosen_password),
            )
            db.add(user)
            db.commit()
            audit("account_provisioned", user_id=user.id, created=True)
            print(f"Created account for {normalized_email}.")
            return 0

        if password:
            user.password_hash = hash_password(password)
            # Bump the token version so existing sessions must re-authenticate
            # with the new password.
            user.token_version += 1
            db.add(user)
            db.commit()
            audit("account_provisioned", user_id=user.id, created=False)
            print(f"Reset the password for {normalized_email}.")
            return 0

        print(f"{normalized_email} already exists. Pass --password to reset it.")
        return 0


def migrate() -> int:
    """Bring the configured database to this build's revision, once.

    This is the deployment step production uses instead of migrating on startup:
    several replicas booting together must not race through the same schema
    change, and a migration should be something an operator asked for. It is safe
    to run repeatedly and safe to run concurrently — the second caller waits on an
    advisory lock and then finds nothing to do.
    """
    configure_logging()
    from app.database.migrations import (
        config_for,
        current_revision,
        ensure_current,
        migration_lock,
    )
    from app.database.session import engine, redacted_database_url

    print(f"database: {redacted_database_url(engine.url)}")
    with migration_lock(engine):
        before = current_revision(engine)
        after = ensure_current(engine)
    print(f"schema: {before or 'unstamped'} -> {after}")
    return 0


def check_schema() -> int:
    """Report whether this database is at the revision this build expects.

    Exit code 0 means ready, 1 means outdated. Read-only by construction: a
    readiness check that can change the schema is not a readiness check.
    """
    configure_logging()
    from app.database.session import engine, redacted_database_url, schema_state

    state = schema_state(engine)
    print(f"database: {redacted_database_url(engine.url)}")
    print(f"current:  {state.current or 'unstamped'}")
    print(f"expected: {state.head}")
    if state.ready:
        print("schema: ready")
        return 0
    print("schema: OUTDATED — run `python -m app.cli migrate`")
    return 1


def migrate_sqlite(source_path: str, destination_url: str | None, *, dry_run: bool) -> int:
    """Copy a SQLite database into an empty PostgreSQL database.

    Prints counts and digests only. A digest is a hash: it proves the copy is
    identical without putting a password hash or a lesson's content on a
    terminal, in a log or in a CI transcript.
    """
    configure_logging()
    from sqlalchemy.engine import make_url

    from app.database.session import build_engine, engine as configured_engine
    from app.database.transfer import TransferRefused, measure, transfer

    source_file = Path(source_path).expanduser().resolve()
    if not source_file.exists():
        raise SystemExit(f"No such database file: {source_file}")

    destination_url = destination_url or str(configured_engine.url)
    if make_url(destination_url).get_backend_name() != "postgresql":
        raise SystemExit(
            "The destination must be a PostgreSQL URL (postgresql+psycopg://...). "
            "Pass --destination or set DATABASE_URL."
        )

    source = build_engine(f"sqlite:///{source_file}")
    destination = build_engine(destination_url)

    if dry_run:
        print(f"source:      {source_file}")
        print(f"destination: {redacted_database_url(destination_url)}")
        print(f"revision:    {_source_revision(source)}")
        print("")
        for table in measure(source):
            print(f"  {table.table:<28} {table.rows:>7} rows  {table.digest[:16]}")
        print("\nDry run: nothing was written.")
        return 0

    try:
        report = transfer(source, destination)
    except TransferRefused as error:
        print(f"Refused: {error}")
        return 1

    print(f"source:      {report.source}")
    print(f"destination: {report.destination}")
    print(f"revision:    {report.revision}")
    print("")
    for table in report.tables:
        print(f"  {table.table:<28} {table.rows:>7} rows  {table.digest[:16]}")
    print(f"\nCopied {report.total_rows} rows into an empty database and verified every table.")
    return 0


def _source_revision(source) -> str:
    from app.database.migrations import current_revision

    return current_revision(source) or "unstamped"


def provider_accounting_command(args) -> int:
    """Server-operator only, no network, secrets, prompts or raw account IDs."""
    import json
    import os
    from sqlalchemy import func,select
    from sqlalchemy.exc import SQLAlchemyError
    from app.database import session
    from app.database.models import ProviderReservation
    from app.assistance.provider_accounting import AccountingDenied,ProviderAccounting,ProviderLimits,load_provider_limits,capacity_snapshot
    try:
        if not session.schema_state().ready:
            print('Provider accounting schema unavailable; use the reviewed migration workflow.')
            return 1
        if args.command=='provider-accounting-status':
            table=ProviderReservation.__table__
            with session.engine.connect() as conn:
                counts=dict(conn.execute(select(table.c.state,func.count()).group_by(table.c.state)).all())
                pending=list(conn.execute(select(table.c.id,table.c.mode,table.c.price_version,table.c.currency,table.c.max_cost,table.c.state,table.c.expires_ms).where(table.c.state.in_(['unknown','dispatched','reserved'])).order_by(table.c.created_ms).limit(100)).mappings())
            print(json.dumps({'counts':counts,'pending':[dict(row) for row in pending],'pending_limit':100},sort_keys=True))
        elif args.command=='provider-accounting-capacity':
            print(json.dumps(capacity_snapshot(session.engine),sort_keys=True))
        elif args.command=='provider-accounting-reconcile':
            if not args.confirm_invoice:raise AccountingDenied('invalid')
            usage=None
            values=(args.price_version,args.input_units,args.output_units,args.image_units)
            if not args.charge_maximum:
                if any(v is None for v in values):raise AccountingDenied('invalid')
                usage=dict(dispatch_id=args.dispatch_id,price_version=args.price_version,input_units=args.input_units,output_units=args.output_units,image_units=args.image_units)
            elif any(v is not None for v in values):raise AccountingDenied('invalid')
            ProviderAccounting(session.engine,ProviderLimits()).reconcile(args.dispatch_id,usage=usage,charge_maximum=args.charge_maximum,operator_confirmed=True)
            print('Exact provider accounting reservation reconciled; no retry.')
        elif args.command=='provider-accounting-rotate-limits':
            if not args.confirm_all_readers_disabled:raise AccountingDenied('invalid')
            old=load_provider_limits(os.getenv('ASSISTANCE_PROVIDER_ACCOUNTING_JSON'))
            with open(args.next_policy,'rb') as handle:raw=handle.read(4097)
            if not 0<len(raw)<=4096:raise AccountingDenied('configuration')
            new=load_provider_limits(raw.decode('utf-8'))
            ProviderAccounting(session.engine,old).reconfigure(new,operator_confirmed=True)
            print('Accounting policy rotated. Keep readers disabled until every replica has the identical approved configuration.')
        else:raise AccountingDenied('invalid')
    except (AccountingDenied,OSError,UnicodeError,ValueError,SQLAlchemyError):
        print('Provider accounting operation refused; no provider request or retry performed.')
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    subparsers = parser.add_subparsers(dest="command", required=True)

    # `provision-teacher` is kept as an alias: it was the documented way to get a
    # room-creating account, and that job is now done by any account.
    account = subparsers.add_parser(
        "provision-account",
        aliases=["provision-teacher"],
        help="Create an account, or reset an existing account's password",
    )
    account.add_argument("--email", required=True)
    account.add_argument("--name", required=True)
    account.add_argument(
        "--password",
        help="Password to set (omit to be prompted; never logged)",
    )

    subparsers.add_parser(
        "migrate",
        help="Bring the database to this build's schema revision (safe to repeat)",
    )
    subparsers.add_parser(
        "check-schema",
        help="Exit 0 when the schema is current, 1 when it is not (read-only)",
    )

    transfer_parser = subparsers.add_parser(
        "migrate-sqlite",
        help="Copy a SQLite database into an empty PostgreSQL database",
    )
    transfer_parser.add_argument("--source", required=True, help="Path to the SQLite file")
    transfer_parser.add_argument(
        "--destination",
        help="PostgreSQL URL (defaults to DATABASE_URL)",
    )
    transfer_parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Report counts and digests without writing anything",
    )

    subparsers.add_parser('provider-accounting-status',help='Read redacted durable accounting counts and pending opaque dispatch receipts (operator only)')
    subparsers.add_parser('provider-accounting-capacity',help='Read content-free ledger capacity warning and aggregate counts (operator only; no mutation)')
    reconcile=subparsers.add_parser('provider-accounting-reconcile',help='Reconcile one unknown provider dispatch against an independently reviewed invoice or the entire held maximum')
    reconcile.add_argument('--dispatch-id',required=True)
    reconcile.add_argument('--confirm-invoice',action='store_true',help='Explicit operator confirmation of reviewed invoice/maximum and no still-running local inference')
    reconcile.add_argument('--charge-maximum',action='store_true')
    reconcile.add_argument('--price-version');reconcile.add_argument('--input-units',type=int);reconcile.add_argument('--output-units',type=int);reconcile.add_argument('--image-units',type=int)
    rotate=subparsers.add_parser('provider-accounting-rotate-limits',help='Rotate one shared accounting policy while all readers are disabled and no reservation is unresolved')
    rotate.add_argument('--next-policy',required=True,help='Exact bounded operator-reviewed local JSON file, no credentials')
    rotate.add_argument('--confirm-all-readers-disabled',action='store_true')

    args = parser.parse_args(argv)
    if args.command in ("provision-account", "provision-teacher"):
        return provision_account(args.email, args.name, args.password)
    if args.command == "migrate":
        return migrate()
    if args.command == "check-schema":
        return check_schema()
    if args.command == "migrate-sqlite":
        return migrate_sqlite(args.source, args.destination, dry_run=args.dry_run)
    if args.command.startswith("provider-accounting-"):
        return provider_accounting_command(args)

    parser.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
