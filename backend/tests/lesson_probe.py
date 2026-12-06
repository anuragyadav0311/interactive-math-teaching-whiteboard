"""Standalone probe used by the restart test.

Runs in a *fresh* interpreter against the same isolated database, so the assertions in
``test_lesson_restart.py`` prove the board reached disk rather than a process
dictionary. Invoked as::

    python lesson_probe.py save|load with DATABASE_URL set

It prints a single JSON line on stdout and exits non-zero on failure.
"""

import base64
import json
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
    {"id": "img-1", "type": "image", "fileId": "probe-file", "x": 10, "y": 10, "width": 4, "height": 4},
]

# A real 1x1 PNG: the probe proves the *bytes* survive a process restart, not
# just the element that references them.
PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)
PNG_DATA_URL = "data:image/png;base64," + base64.b64encode(PNG_1X1).decode()


def main() -> int:
    from fastapi.testclient import TestClient

    from app.database.session import engine
    from app.main import app

    with TestClient(app) as client:
        if MODE == "save":
            registered = client.post(
                "/auth/register",
                json={"name": "Restart Teacher", "email": EMAIL, "password": PASSWORD},
            )
            if registered.status_code != 201:
                print(json.dumps({"error": registered.text}), flush=True)
                return 1

            # No promotion step: any account may create a room, and creating it
            # makes this account the host.
            login = client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD})
            token = login.json()["access_token"]
            headers = {"Authorization": f"Bearer {token}"}

            room = client.post("/rooms", json={"name": ROOM_NAME}, headers=headers)
            assert room.status_code == 201
            code = room.json()["room_code"]

            saved = client.put(
                f"/rooms/{code}/lesson",
                json={"elements": ELEMENTS, "equations": [], "notes": "", "base_revision": 0},
                headers=headers,
            )
            assert client.get(f"/rooms/{code}/lesson").status_code == 401
            outsider = client.post(
                "/auth/register",
                json={"name": "Outsider", "email": "outsider@example.net", "password": PASSWORD},
            )
            assert outsider.status_code == 201
            outsider_headers = {"Authorization": f"Bearer {outsider.json()['access_token']}"}
            assert client.get(f"/rooms/{code}/lesson", headers=outsider_headers).status_code == 404
            uploaded = client.post(
                f"/rooms/{code}/lesson/files",
                json={"file_id": "probe-file", "data_url": PNG_DATA_URL},
                headers=headers,
            )
            print(
                json.dumps(
                    {
                        "dialect": engine.dialect.name,
                        "room_code": code,
                        "revision": saved.json().get("revision"),
                        "status": saved.status_code,
                        "file_status": uploaded.status_code,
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
            stored = client.get(
                f"/rooms/{match['room_code']}/lesson/files/probe-file", headers=headers
            )
            print(
                json.dumps(
                    {
                        "status": lesson.status_code,
                        "revision": body.get("revision"),
                        "elements": body.get("elements"),
                        "file_status": stored.status_code,
                        "file_bytes": len(stored.content),
                        "file_mime": stored.headers.get("content-type"),
                    }
                ),
                flush=True,
            )
            return 0

    print(json.dumps({"error": f"unknown mode {MODE}"}), flush=True)
    return 1


if __name__ == "__main__":
    sys.exit(main())
