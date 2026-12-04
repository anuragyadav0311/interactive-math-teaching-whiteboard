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
import sys

from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import select

from app.auth.security import hash_password
from app.database.models import User
from app.database.session import SessionLocal, init_db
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

    args = parser.parse_args(argv)
    if args.command in ("provision-account", "provision-teacher"):
        return provision_account(args.email, args.name, args.password)

    parser.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
