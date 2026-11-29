# Interactive Mathematics Teaching Whiteboard

A browser-based collaborative mathematics teaching platform built with **React**, **TypeScript**, and **Excalidraw**, designed to combine controlled live whiteboarding with mathematical equation tools and interactive 3D calculus visualization.

## Implemented So Far

- **Embedded 2D Whiteboard (`frontend/src/components/Whiteboard/ExcalidrawWrapper.tsx`)**: Full Excalidraw canvas with drawing, shapes, text, undo/redo, zoom/pan, and view-only locking.
- **Classroom UI (`frontend/src/pages/`, `frontend/src/components/Classroom/`)**:
  - **Home & Invite Join (`/`, `/join/:roomId`)**: Create classrooms, join via room code or shareable URL, and jump into active sessions.
  - **Classrooms Directory (`/dashboard`)**: Searchable room list with student counts, active writers, and invite sharing.
  - **Account & Auth (`/login`)**: Register, sign in, and sign out against FastAPI JWT auth (with an offline demo mode fallback when unauthenticated).
  - **Classroom Workspace (`/classroom/:roomId`)**: Classroom header, collapsible student roster, educator-controlled `Allow Write` / `Revoke Write` and highlight toggles, view-only Excalidraw enforcement, and native `<dialog>` invite sharing.
- **Backend, Auth & Room Permissions (`backend/app/`)**:
  - FastAPI + SQLAlchemy (`users`, `rooms`, `room_members`, `lessons`) with Docker Compose + PostgreSQL (`docker-compose.yml`).
  - JWT auth (`/auth/register`, `/auth/login`, `/auth/logout`, `/auth/me`) and server-enforced room/permission endpoints (`/rooms`, `/rooms/{id}/join`, `/rooms/{id}/members/{user_id}/permissions`).
- **Real-Time WebSocket Sync & Presence (`backend/app/websocket/`, `frontend/src/services/websocket.ts`, `frontend/src/components/Whiteboard/whiteboardSync.ts`)**:
  - Live Excalidraw scene synchronization (`BOARD_SNAPSHOT`, `BOARD_UPDATE`), live student online/away presence (`USER_PRESENCE`), real-time permission updates (`PERMISSION_CHANGED`), and database-verified write enforcement on every WebSocket update. See [docs/websocket-events.md](./docs/websocket-events.md).
- **Separate Student Highlight Layer (`frontend/src/components/Whiteboard/HighlightOverlay.tsx`)**:
  - Non-destructive Layer 2 SVG overlay anchored to Excalidraw scene coordinates (`HIGHLIGHT_UPDATE`, `HIGHLIGHT_CLEAR_ALL`), letting students highlight and point without mutating the teacher's main board.
- **Mathematical Equation Editor & Movable Board Equations (`frontend/src/components/Equation/`, `backend/app/equations/`)**:
  - MathLive visual equation editor + quick math symbol palette + server-validated LaTeX (`POST /equations/validate`) + crisp KaTeX rendering anchored to Excalidraw scene coordinates (`EQUATION_CREATED`, `OBJECT_MOVED`, `OBJECT_DELETED`), with drag, arrow-key nudging, scale, edit, and delete controls synced over WebSockets.

## Roadmap

See [interactive-math-teaching-platform-implementation-plan_1.md](./interactive-math-teaching-platform-implementation-plan_1.md) for the full plan:

- Three.js 3D surface graphing & SymPy calculus visualizations (partial derivatives, tangent planes, gradients)
- Lesson save/load, security/multi-user testing, and deployment

## Local Development

Start PostgreSQL and the FastAPI backend via Docker Compose:

```bash
docker compose up -d
```

Or run the backend locally with Python:

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload --port 8000
```

Run backend tests:

```bash
cd backend
.venv/bin/pytest -v
```

Start the frontend:

```bash
cd frontend
npm install
npm run dev
```

Verify frontend lint, types, and production build:

```bash
cd frontend
npm run lint && npm run build
```
