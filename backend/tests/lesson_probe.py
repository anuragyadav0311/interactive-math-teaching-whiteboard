"""Standalone probe used by the restart test.

Runs in a *fresh* interpreter against the same SQLite file, so the assertions in
``test_lesson_restart.py`` prove the board reached disk rather than a process
dictionary. Invoked as::

    python lesson_probe.py save|load <database-url>

It prints a single JSON line on stdout and exits non-zero on failure.
"""

import json
import os
from pathlib import Path
import sys

# Run as a script, so the backend package root is not on sys.path by default.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

MODE = sys.argv[1]
EMAIL = "restart@mathclass.edu"
PASSWORD = "StrongPassword123!"
ROOM_NAME = "Restart Room"

ELEMENTS = [
    {"id": "rect-1", "type": "rectangle", "x": 40, "y": 60, "width": 180, "height": 90},
    {"id": "text-1", "type": "text", "x": 80, "y": 200, "text": "f(x) = x^2"},
]


def main() -> int:
    from fastapi.testclient import TestClient

    from app.database.models import User
    from app.database.session import SessionLocal
    from app.main import app

    with TestClient(app) as client:
        if MODE == "save":
            registered = client.post(
                "/auth/register",
                json={"name": "Restart Teacher", "email": EMAIL, "password": PASSWORD},
            )
            if registered.status_code not in (201, 409):
                print(json.dumps({"error": registered.text}), flush=True)
                return 1

            # Public registration only yields students; promote directly, which is
            # what the admin CLI does in a real deployment.
            with SessionLocal() as db:
                user = db.query(User).filter(User.email == EMAIL).one()
                user.role = "EDUCATOR"
                db.commit()

            login = client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD})
            token = login.json()["access_token"]
            headers = {"Authorization": f"Bearer {token}"}

            room = client.post("/rooms", json={"name": ROOM_NAME}, headers=headers)
            code = room.json()["room_code"]

            saved = client.put(
                f"/rooms/{code}/lesson",
                json={"elements": ELEMENTS, "equations": [], "notes": "", "base_revision": 0},
                headers=headers,
            )
            print(
                json.dumps(
                    {
                        "room_code": code,
                        "revision": saved.json().get("revision"),
                        "status": saved.status_code,
                    }
                ),
                flush=True,
            )
            return 0

        if MODE == "load":
            login = client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD})
            token = login.json()["access_token"]
            headers = {"Authorization": f"Bearer {token}"}

            rooms = client.get("/rooms", headers=headers).json()
            match = next((r for r in rooms if r["name"] == ROOM_NAME), None)
            if match is None:
                print(json.dumps({"error": "room not found after restart"}), flush=True)
                return 1

            lesson = client.get(f"/rooms/{match['room_code']}/lesson", headers=headers)
            body = lesson.json()
            print(
                json.dumps(
                    {
                        "status": lesson.status_code,
                        "revision": body.get("revision"),
                        "elements": body.get("elements"),
                    }
                ),
                flush=True,
            )
            return 0

    print(json.dumps({"error": f"unknown mode {MODE}"}), flush=True)
    return 1


if __name__ == "__main__":
    sys.exit(main())
