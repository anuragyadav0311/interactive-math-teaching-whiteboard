# Interactive Mathematics Teaching Whiteboard

A real-time collaborative mathematics teaching platform built with **React**, **TypeScript**, **Excalidraw**, **Three.js**, **MathLive**, **KaTeX**, **FastAPI**, and **SymPy**. It combines an educator-controlled 2D whiteboard with live mathematical equation editing, non-destructive student highlighting, an interactive 3D calculus workspace, lesson persistence, waiting rooms, and WebRTC voice audio.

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

### 2D Mathematics & Annotation Tools
- **MathLive Equation Editor & KaTeX Rendering** (`frontend/src/components/Equation/`):
  - Open `+ Add Equation` in the classroom toolbar (for writers) to compose formulas in a `<dialog>` modal with a **MathLive** visual editor, 18 quick-insert mathematical symbol presets, synced LaTeX source input, and a live **KaTeX** preview.
  - Validates and normalizes expressions via `POST /equations/validate` before placing them on the board.
- **Movable Scene-Anchored Board Equations** (`EquationBoardLayer.tsx`):
  - Equations stay anchored to Excalidraw scene coordinates when panning or zooming, can be dragged, nudged with arrow keys, scaled (`0.6x`–`3.0x`), edited, or deleted — synced live (`EQUATION_CREATED`, `OBJECT_MOVED`, `OBJECT_DELETED`).
- **Non-Destructive Student Highlight Layer (Layer 2)** (`HighlightOverlay.tsx`):
  - Separate SVG overlay anchored to Excalidraw scene coordinates so students can annotate/point with color swatches (`HIGHLIGHT_UPDATE`) without modifying the educator's main board elements. Includes `Undo Highlight`, `Clear Mine`, `Show/Hide Class Highlights`, and educator `Clear All` (`HIGHLIGHT_CLEAR_ALL`).

### 3D Calculus Workspace & Real-Time Sync (Three.js + SymPy)
- **Dedicated 3D Board & Split 2D + 3D Mode** (`frontend/src/components/Graph3D/Graph3DWorkspace.tsx`):
  - Switch between `2D Board`, `3D Graph`, and `Split 2D + 3D` right from the classroom toolbar.
  - Interactive Three.js controls: `Rotate`, `Pan`, `Pick Point`, `Zoom + / −`, `Reset View`, `Scale` (`0.4x`–`2.5x`), `Axes`, `Grid`, and `Wireframe` toggles.
- **Safe Mathematical Function Pipeline** (`backend/app/graphs/`, `POST /graphs/generate`):
  - Pre-evaluation SymPy AST sandboxing parses and samples bivariate functions `z = f(x, y)` (e.g. `x^2 + y^2`, `sin(x*y)`, `e^(-x^2-y^2)`, `sqrt(x^2+y^2)`, `tan(x)`, `ln(x)`, `x/y`) while safely handling singularities and rejecting code-injection or exponential blowup attempts.
- **3D Calculus Features (Levels 1–8)** (`backend/app/calculus/`, `POST /calculus/differentiate`):
  - **Point Selection**: Click directly on the 3D surface (`Pick Point` or `Shift + Click`) or type `(x₀, y₀)` coordinates.
  - **Partial Derivatives & Tangent Plane**: SymPy computes symbolic `∂f/∂x`, `∂f/∂y` (rendered with KaTeX) and renders the tilted tangent plane plus directional slope tangents at `(x₀, y₀)`.
  - **Gradient Vector**: Renders `∇f(x₀, y₀)` on the `z = 0` plane and steepest-ascent vector on the surface.
  - **Double Integral Visualization**: Renders 3D Riemann midpoint prisms over `[xMin, xMax] × [yMin, yMax]` with approximate volume readout.
  - **Vector Fields**: Plots either the gradient vector field `∇f(x, y)` or custom `F(x, y) = (P, Q)` vector arrows.
- **Real-Time 3D Synchronization**:
  - `GRAPH_3D_CREATED`, `GRAPH_TRANSFORM`, and `GRAPH_3D_DELETED` replicate equations, domain bounds, scale, calculus overlays, and camera viewpoint across connected classroom participants with server-enforced write guards (`FORBIDDEN_WRITE`).

### Lesson Persistence & Security
- **Save & Reload Complete Lessons** (`backend/app/lessons/`, `LessonDialog.tsx`):
  - Save (`POST /lessons`), list (`GET /rooms/{room_id}/lessons`), fetch (`GET /lessons/{lesson_id}`), and live-load (`POST /lessons/{lesson_id}/load`) complete classroom snapshots (Excalidraw strokes, equations, 3D graphs, settings, and teacher notes).
- **Security Hardening** (`backend/app/core/rate_limit.py`):
  - Sliding-window rate limiting across auth, SymPy math, and general routes; strict security response headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`); server-derived identity (`senderId`) and DB-verified room/role permissions on every mutation.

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
│   │   ├── calculus/      # SymPy partials, tangent plane, integral & vector fields
│   │   ├── core/          # Env settings & sliding-window rate limiter / security headers
│   │   ├── database/      # SQLAlchemy models & session management
│   │   ├── equations/     # LaTeX validation (/equations/validate)
│   │   ├── graphs/        # Safe SymPy parser & surface sampler (/graphs/generate)
│   │   ├── lessons/       # Lesson snapshot persistence & live room reload
│   │   ├── permissions/   # Room permission helpers & schemas
│   │   ├── rooms/         # Room CRUD, join, waiting room, moderation routes
│   │   ├── websocket/     # WebSocket connection manager & event router
│   │   └── main.py        # FastAPI app entrypoint, middleware & router wiring
│   ├── tests/             # Pytest suite (auth, rooms, WS, highlights, audio, equations, 3D, calculus, lessons, security, 25-user load)
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── Classroom/ # Header, Roster, PermissionPanel, RoomCard, Dialogs, AudioSink, LessonDialog
│   │   │   ├── Equation/  # EquationEditor (MathLive), EquationRenderer (KaTeX), EquationBoardLayer
│   │   │   ├── Graph3D/   # Three.js 3D workspace, Raycaster point picking & calculus overlays
│   │   │   └── Whiteboard/# ExcalidrawWrapper, HighlightOverlay, whiteboardSync
│   │   ├── pages/         # Home, Dashboard, Login, ClassroomPage
│   │   ├── router/        # Client-side router & links
│   │   ├── services/      # REST API clients, WebSocket client, WebRTC audio manager
│   │   ├── store/         # Classroom context & state management
│   │   └── types/         # TypeScript board & classroom models
│   ├── Dockerfile
│   ├── nginx.conf         # Production SPA + WebSocket upgrade reverse proxy
│   └── package.json
├── docs/
│   └── websocket-events.md
├── docker-compose.yml
└── docker-compose.prod.yml
```

---

## Prerequisites

- **Node.js** (18+ or 20+ recommended) & **npm**
- **Python** 3.12+
- **Docker & Docker Compose** *(optional — needed only if running PostgreSQL / production stack via containers; local Python uses SQLite automatically if `DATABASE_URL` is unset)*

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

### Option 2: Docker Compose (Development PostgreSQL + Backend)

```bash
docker compose up -d --build
```

Then run the frontend locally with `cd frontend && npm install && npm run dev`.

### Option 3: Production Deployment (PostgreSQL + FastAPI + Nginx WebSocket Proxy)

```bash
JWT_SECRET_KEY="$(openssl rand -hex 32)" \
CORS_ORIGINS="https://your-domain.example" \
docker compose -f docker-compose.prod.yml up -d --build
```

`frontend/nginx.conf` serves the built React SPA and proxies `/auth`, `/rooms`, `/equations`, `/graphs`, `/calculus`, `/lessons`, `/health`, and long-lived `/ws/` WebSocket connections (`proxy_read_timeout 3600s`, `Upgrade`/`Connection` headers) to the FastAPI backend.

---

### Environment Variables

| Scope | Variable | Default | Purpose |
| --- | --- | --- | --- |
| Backend | `DATABASE_URL` | `sqlite:///./mathclass_dev.db` | SQLAlchemy DB URL (PostgreSQL in Docker Compose) |
| Backend | `JWT_SECRET_KEY` | dev fallback string | Signing key for JWT tokens (required in `docker-compose.prod.yml`) |
| Backend | `JWT_EXPIRE_MINUTES` | `1440` | Token expiration in minutes |
| Backend | `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed browser origins |
| Frontend | `VITE_API_URL` | `http://localhost:8000` | Backend HTTP/WS base URL (use `/` behind `nginx.conf`) |

---

## Testing & Verification

Run the complete backend pytest suite (unit, integration, security, and 5/10/25-student multi-user WebSocket benchmarks):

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
- **Equations, 3D Graphs & Calculus**:
  - `POST /equations/validate`
  - `POST /graphs/generate`
  - `POST /calculus/differentiate`
- **Lessons**:
  - `POST /lessons`, `GET /lessons/{lesson_id}`, `GET /rooms/{room_id}/lessons`, `POST /lessons/{lesson_id}/load`
- **WebSocket**: `WS /ws/rooms/{room_id}?token=<jwt>` — protocol documented in [docs/websocket-events.md](./docs/websocket-events.md)
