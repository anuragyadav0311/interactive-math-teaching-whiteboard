"""Administrative CLI.

Teacher accounts cannot be created through the public API: registration always
produces a student. This module is the controlled provisioning path, run by
someone with access to the deployment environment.

Usage::

    python -m app.cli provision-teacher --email teacher@school.edu --name "A. Teacher"

The command creates the account if it does not exist, or promotes an existing
student account. The password is read interactively unless ``--password`` is
passed, and it is never echoed back.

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
# example a `.test` address), leaving a teacher who can never sign in.
_EMAIL_ADAPTER: TypeAdapter[EmailStr] = TypeAdapter(EmailStr)


def _normalize_email(raw: str) -> str:
    try:
        return str(_EMAIL_ADAPTER.validate_python(raw.strip().lower()))
    except ValidationError as exc:
        raise SystemExit(
            f"Invalid email address {raw!r}: the API would reject it at sign-in. "
            "Use a real address such as teacher@school.edu."
        ) from exc


def _prompt_password() -> str:
    password = getpass.getpass("Password: ")
    confirm = getpass.getpass("Confirm password: ")
    if password != confirm:
        raise SystemExit("Passwords do not match.")
    if len(password) < 8:
        raise SystemExit("Password must be at least 8 characters.")
    return password


def provision_teacher(email: str, name: str, password: str | None) -> int:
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
                role="EDUCATOR",
            )
            db.add(user)
            db.commit()
            audit("teacher_provisioned", user_id=user.id, created=True)
            print(f"Created teacher account for {normalized_email}.")
            return 0

        if user.role == "EDUCATOR":
            print(f"{normalized_email} is already a teacher. Nothing to do.")
            return 0

        user.role = "EDUCATOR"
        if password:
            user.password_hash = hash_password(password)
        # Bump the token version so existing sessions must re-authenticate with
        # the new privileges.
        user.token_version += 1
        db.add(user)
        db.commit()
        audit("teacher_provisioned", user_id=user.id, created=False)
        print(f"Promoted {normalized_email} to teacher.")
        return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    subparsers = parser.add_subparsers(dest="command", required=True)

    teacher = subparsers.add_parser(
        "provision-teacher",
        help="Create a teacher account or promote an existing account",
    )
    teacher.add_argument("--email", required=True)
    teacher.add_argument("--name", required=True)
    teacher.add_argument(
        "--password",
        help="Password to set (omit to be prompted; never logged)",
    )

    args = parser.parse_args(argv)
    if args.command == "provision-teacher":
        return provision_teacher(args.email, args.name, args.password)

    parser.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
