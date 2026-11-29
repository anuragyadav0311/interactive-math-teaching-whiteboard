# Interactive Mathematics Teaching Whiteboard

A real-time collaborative mathematics teaching platform built with **React**, **TypeScript**, **Excalidraw**, **MathLive**, **KaTeX**, and **FastAPI**. It combines an educator-controlled 2D whiteboard with live mathematical equation editing, non-destructive student highlighting, classroom waiting rooms, and WebRTC voice audio.

---

## Features

### Collaborative Whiteboard & Accounts
- **Embedded 2D Excalidraw Board** (`frontend/src/components/Whiteboard/ExcalidrawWrapper.tsx`): Freehand drawing, shapes, arrows, text, pan/zoom, undo/redo, and automatic view-only locking when write permission is disabled.
- **Role-Based JWT Authentication** (`/login`, `backend/app/auth/`): Register and sign in as an **Educator** or **Student** with JWT bearer tokens (`/auth/register`, `/auth/login`, `/auth/logout`, `/auth/me`), plus an offline Demo Mode when unauthenticated.
- **Classroom Directory & Invite Links** (`/`, `/dashboard`, `/join/:roomId`): Create rooms (educators only), search classrooms, inspect active writer/student counts via shared `RoomCard` tiles across Home and Dashboard, and share copyable invite codes/links (`ShareRoomDialog`).
- **Real-Time WebSocket Sync & Presence** (`/ws/rooms/{room_id}`): Live Excalidraw scene snapshots and incremental updates (`BOARD_SNAPSHOT`, `BOARD_UPDATE`), live online/offline member indicators (`USER_PRESENCE`), and real-time permission broadcasts (`PERMISSION_CHANGED`). See [docs/websocket-events.md](./docs/websocket-events.md).

### Classroom Moderation & Permissions
- **Waiting Room Flow**: Joining students wait in a dedicated waiting room screen until admitted individually (`admit`) or in bulk (`Admit All`) by the educator host.
- **Student Removal & Rejoin**: Educators can remove a student from the active classroom (`MEMBER_REMOVED`); removed students can request to rejoin and re-enter the waiting room queue.
- **Per-Student Write & Highlight Permissions** (`PermissionPanel`): Educators can grant/revoke `Write` access per student or run `Revoke All Write` globally. Every HTTP and WebSocket write operation is re-verified against the database (`FORBIDDEN_WRITE` on unauthorized writes).
- **End Meeting Control** (`EndMeetingDialog`): Educators can explicitly end an active session, broadcasting `MEETING_ENDED` to connected clients and updating cards across Home and Dashboard to the ended state.

### Mathematics & Annotation Tools
- **MathLive Equation Editor & KaTeX Rendering** (`frontend/src/components/Equation/`):
  - Open `+ Add Equation` in the classroom toolbar (for writers) to compose formulas in a `<dialog>` modal with a **MathLive** visual editor, 18 quick-insert mathematical symbol presets (fractions, roots, integrals, limits, summations, derivatives, Greek letters, matrices), synced LaTeX source input, and a live **KaTeX** preview.
  - Validates and normalizes expressions via `POST /equations/validate` before placing them on the board.
- **Movable Scene-Anchored Board Equations** (`EquationBoardLayer.tsx`):
  - Equations stay anchored to Excalidraw scene coordinates when panning or zooming.
  - Writers can drag equations via the move handle, nudge with arrow keys (`Shift + Arrow` for larger steps), scale up/down (`0.6x`–`3.0x`), edit LaTeX, or delete equations — synced live (`EQUATION_CREATED`, `OBJECT_MOVED`, `OBJECT_DELETED`).
- **Non-Destructive Student Highlight Layer (Layer 2)** (`HighlightOverlay.tsx`):
  - Separate SVG overlay anchored to Excalidraw scene coordinates so students can annotate/point with color swatches (`HIGHLIGHT_UPDATE`) without modifying the educator's main board elements. Includes `Undo Highlight`, `Clear Mine`, `Show/Hide Class Highlights`, and educator `Clear All` (`HIGHLIGHT_CLEAR_ALL`).

### Live Voice Audio (WebRTC)
- **Classroom Audio Controls** (`ClassroomHeader.tsx`, `AudioSink.tsx`, `services/audioRTC.ts`):
  - Microphone toggle, local speaker mute toggle, live mic-active badges in the participant roster, peer-to-peer WebRTC offer/answer/ICE relay over WebSockets, and educator host mute controls (`Mute` student or `Mute All`).

---

## Project Structure

```text
.
├── backend/
│   ├── app/
│   │   ├── auth/          # JWT auth dependencies, security, /auth routes
│   │   ├── core/          # Env settings (DATABASE_URL, JWT, CORS)
│   │   ├── database/      # SQLAlchemy models & session management
│   │   ├── equations/     # LaTeX validation (/equations/validate)
│   │   ├── permissions/   # Room permission helpers & schemas
│   │   ├── rooms/         # Room CRUD, join, waiting room, moderation routes
│   │   ├── websocket/     # WebSocket connection manager & event router
│   │   └── main.py        # FastAPI app entrypoint & router wiring
│   ├── tests/             # Pytest suite (auth, rooms, WS, highlights, audio, equations)
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── Classroom/ # Header, Roster, PermissionPanel, RoomCard, Dialogs, AudioSink
│   │   │   ├── Equation/  # EquationEditor (MathLive), EquationRenderer (KaTeX), EquationBoardLayer
│   │   │   └── Whiteboard/# ExcalidrawWrapper, HighlightOverlay, whiteboardSync
│   │   ├── pages/         # Home, Dashboard, Login, ClassroomPage
│   │   ├── router/        # Client-side router & links
│   │   ├── services/      # REST API clients, WebSocket client, WebRTC audio manager
│   │   ├── store/         # Classroom context & state management
│   │   └── types/         # TypeScript board & classroom models
│   └── package.json
├── docs/
│   └── websocket-events.md
└── docker-compose.yml
```

---

## Prerequisites

- **Node.js** (18+ or 20+ recommended) & **npm**
- **Python** 3.12+
- **Docker & Docker Compose** *(optional — needed only if running PostgreSQL + backend via containers; local Python uses SQLite automatically if `DATABASE_URL` is unset)*

> **Note on `@excalidraw/excalidraw`**: [frontend/package.json](./frontend/package.json) currently points `@excalidraw/excalidraw` to `file:../../../../../../tmp/excalidraw.tgz`. On a fresh machine without that local tarball, run `npm install @excalidraw/excalidraw` inside `frontend/` before running `npm install`.

---

## Installation & Running

### Option 1: Local Development (SQLite + Python + Vite) — Fastest

1. **Start the Backend (`http://localhost:8000`)**

   ```bash
   cd backend
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173" \
     .venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
   ```

2. **Install & Start the Frontend (`http://localhost:5173`)**

   Open a second terminal:

   ```bash
   cd frontend
   npm install
   npm run dev -- --host 127.0.0.1 --port 5173
   ```

3. Open [http://localhost:5173](http://localhost:5173) in your browser, register an **Educator** account (and a **Student** account in an incognito/second browser window to test live collaboration).

---

### Option 2: Docker Compose (PostgreSQL + Backend) + Local Frontend

1. **Start PostgreSQL and FastAPI Backend**:

   ```bash
   docker compose up -d --build
   ```

   This starts `postgres:16-alpine` on port `5432` and the FastAPI backend on port `8000`.

2. **Start the Frontend**:

   ```bash
   cd frontend
   npm install
   npm run dev
   ```

---

### Environment Variables

| Scope | Variable | Default | Purpose |
| --- | --- | --- | --- |
| Backend | `DATABASE_URL` | `sqlite:///./mathclass_dev.db` | SQLAlchemy DB URL (PostgreSQL in Docker Compose) |
| Backend | `JWT_SECRET_KEY` | dev fallback string | Signing key for JWT tokens (set a strong secret in prod) |
| Backend | `JWT_EXPIRE_MINUTES` | `1440` | Token expiration in minutes |
| Backend | `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed browser origins |
| Frontend | `VITE_API_URL` | `http://localhost:8000` | Backend HTTP/WS base URL |

---

## Testing & Verification

Run the backend pytest suite (uses isolated temporary SQLite databases):

```bash
cd backend
.venv/bin/pytest -v
```

Run frontend linting (`oxlint`), TypeScript type-checking (`tsc -b`), and production bundling (`vite build`):

```bash
cd frontend
npm run lint && npm run build
```

---

## API & WebSocket Endpoints

- **Health**: `GET /health`
- **Auth**: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- **Rooms & Moderation**:
  - `GET /rooms`, `POST /rooms`, `GET /rooms/{room_id}`, `POST /rooms/{room_id}/join`
  - `GET /rooms/{room_id}/members`, `DELETE /rooms/{room_id}/members/{user_id}`
  - `POST /rooms/{room_id}/members/{user_id}/admit`, `POST /rooms/{room_id}/waiting/admit-all`
  - `PATCH /rooms/{room_id}/members/{user_id}/permissions`, `POST /rooms/{room_id}/permissions/revoke-all`
  - `POST /rooms/{room_id}/end`
- **Equations**: `POST /equations/validate`
- **WebSocket**: `WS /ws/rooms/{room_id}?token=<jwt>` — protocol documented in [docs/websocket-events.md](./docs/websocket-events.md)

---

## Roadmap

See [interactive-math-teaching-platform-implementation-plan_1.md](./interactive-math-teaching-platform-implementation-plan_1.md) for upcoming phases:

- **Phase 10–14**: Three.js 3D workspace, mathematical function sampling pipeline, SymPy 3D calculus visualizations (tangent planes, partial derivatives, gradients, double integrals, vector fields), and real-time 3D object sync.
- **Phase 15–16**: Lesson persistence (`POST /lessons`, `GET /lessons/{lesson_id}`).
- **Phase 17–20**: Extended security hardening, multi-user/performance testing, and production deployment.
