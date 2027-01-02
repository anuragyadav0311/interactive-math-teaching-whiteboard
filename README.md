# InkPlot

InkPlot is a live collaborative whiteboard for teaching and working through mathematics. Use it to draw together, write equations, explore interactive 2D and 3D graphs, save lessons, and export the board to PDF.

Any signed-in account can host a room for a class, tutorial, or study group. The host controls admission, writing, and highlighting for that room. The app uses React, TypeScript, Excalidraw, MathLive, KaTeX, Three.js, and FastAPI.

---

## Features

[Local setup](#installation--running) · [Enable AI tools locally](#enable-ai-tools-locally) · [Feature and keyboard inventory](docs/current-feature-inventory.md)

### Collaborative Whiteboard & Accounts
- **Embedded 2D Excalidraw Board** (`frontend/src/components/Whiteboard/ExcalidrawWrapper.tsx`): Freehand drawing, shapes, arrows, text, pan/zoom, undo/redo, and automatic view-only locking when write permission is disabled.
- **Role-Neutral JWT Authentication** (`/login`, `backend/app/auth/`): an account is just an account - there is no teacher or student role. Registration asks for a name, an email and a password; authority comes from your membership of a room. JWT bearer tokens (`/auth/register`, `/auth/login`, `/auth/logout`, `/auth/me`), plus an offline Demo Mode when unauthenticated.
- **Home** (`/`): explore a parabola and its integral directly on the page using the plot or keyboard-accessible slider, then create or join a room. The classroom and its drawing/3D engines load on entry to a room, not on Home.
- **Rooms & invitations** (`/dashboard`, `/join/:token`): open an active room directly from its row, search hosted or joined rooms, see waiting requests, or revisit a saved board. A room host can share the current invitation or intentionally replace or revoke it from the room menu. Reopening Invite does not change the link. A room code is a label, never a credential.
- **Real-Time WebSocket Sync & Presence** (`/ws/rooms/{room_id}`): Live Excalidraw scene snapshots and incremental updates (`BOARD_SNAPSHOT`, `BOARD_UPDATE`), live online/offline member indicators (`USER_PRESENCE`), and real-time permission broadcasts (`PERMISSION_CHANGED`). See [docs/websocket-events.md](./docs/websocket-events.md).
- **Saved lessons and PDF export**: Reopen saved whiteboards from the dashboard. The host can export the whole board or current view, including equations, graphs, and durable annotations. See [lesson storage](docs/lessons.md).

### Room Moderation & Permissions
- **Waiting Room Flow**: joining participants wait on a dedicated waiting room screen until the host admits them individually (`admit`) or in bulk (`Admit All`).
- **Participant Removal & Rejoin**: the host can remove a participant from the active room (`MEMBER_REMOVED`); a removed participant can request to rejoin and re-enters the waiting room queue.
- **Per-Participant Write & Highlight Permissions** (`PermissionPanel`): the host grants or revokes `Write` access per participant, or runs `Revoke All Write` across the room. Every HTTP and WebSocket write operation is re-verified against the database (`FORBIDDEN_WRITE` on unauthorized writes), and the host always keeps write and the laser in their own room.
- **End Room Control** (`EndSessionDialog`): the host can explicitly end the room, broadcasting `MEETING_ENDED` to connected clients and updating the room row on Dashboard to the ended state.
- **Verified email ownership, and an optional per-room domain restriction**: an account can prove control of its mailbox by redeeming a delivered link. A room is `OPEN` by default and admits any signed-in account, verified or not; a host may instead restrict it to verified addresses at chosen domains, and the check runs on every entry path through one function (`backend/app/rooms/policy.py`). Verification proves a mailbox, not an institution — see [docs/pre-m8.3-email-verification-and-domain-policy.md](./docs/pre-m8.3-email-verification-and-domain-policy.md).

### Mathematics & Annotation Tools
- **MathLive Equation Editor & KaTeX Rendering** (`frontend/src/components/Equation/`):
  - Open `+ Add Equation` in the board toolbar (for writers) to compose formulas in a `<dialog>` modal with a **MathLive** visual editor, 18 quick-insert mathematical symbol presets (fractions, roots, integrals, limits, summations, derivatives, Greek letters, matrices), synced LaTeX source input, and a live **KaTeX** preview.
  - Validates and normalizes expressions via `POST /equations/validate` before placing them on the board.
- **Movable Scene-Anchored Board Equations** (`EquationBoardLayer.tsx`):
  - Equations stay anchored to Excalidraw scene coordinates when panning or zooming.
  - Writers can drag equations via the move handle, nudge with arrow keys (`Shift + Arrow` for larger steps), scale up/down (`0.6x`–`3.0x`), edit LaTeX, or delete equations — synced live (`EQUATION_CREATED`, `OBJECT_MOVED`, `OBJECT_DELETED`).
### Interactive 2D Graphing (M7)
- **Cartesian function graphs as board objects** (`frontend/src/components/Graph/`): a `+ Graph` button in the board toolbar opens an editor for mixed `y = f(x)` and `x = f(y)` functions on common axes. Graphs are stored as **versioned specifications**, never as screenshots or flattened images, and are re-drawn from the spec on every client.
- **Restricted expression grammar** (`frontend/src/graph/expr.ts`, mirrored by `backend/app/graphs/parser.py`): `+ - * / ^`, parentheses, implicit multiplication (`2x`, `3(x+1)`), the constants `pi` and `e`, and thirteen functions. There is **no `eval`, `new Function` or generated source** anywhere in the path, on either side.
- **Server-side validation** (`POST /graphs/validate`, `backend/app/graphs/`): every expression is re-parsed by the server before it is accepted or broadcast. A graph of an unknown kind cannot be introduced, and is preserved rather than destroyed when echoed back.
- **Native SVG renderer, no third-party dependency** (`docs/adr/007-graph-renderer.md`): discontinuities are broken with a magnitude cut plus a pole-straddle rule, so `1/x` renders as two branches and `tan(x)` as one per period instead of a line across the asymptote.
- **Live collaboration and recovery**: `GRAPH_CREATED` / `GRAPH_UPDATED` / `GRAPH_DELETED` / `GRAPH_VIEW_PUSH` with per-graph revisions, `STALE_GRAPH` rebasing, and lesson autosave/restore that survives a backend restart. See [docs/graphs.md](./docs/graphs.md).
- **PDF export includes graphs**, re-derived from the spec at export scale so axis labels stay legible.
- **Continuous navigation and coordinate inspection**: drag to pan, scroll to zoom, and the axes, grid and ticks re-derive from the visible range, so the curve keeps drawing in newly visible regions instead of stopping at a screenshot edge. Clicking a curve (or tabbing to the plot and using the arrow keys) pins the nearest *rendered* point and reads out `(x, y)`; blank paper produces no point. A read-only participant keeps the keyboard path, because reading a coordinate is not a write.
- **Marks drawn over a graph** (`GraphAnnotationLayer.tsx`): pen, highlighter, laser, line, arrow, rectangle, ellipse, text and eraser, drawn on a layer above the plot and stored in **graph data coordinates**, so a mark stays attached to the curve through pan, zoom, move and resize. Durable marks require `can_write`; the highlighter stays ephemeral on the existing highlight channel, so `can_highlight` does not become a write permission. See [docs/graphs.md](./docs/graphs.md) §6a.

- **Non-Destructive Participant Highlight Layer (Layer 2)** (`HighlightOverlay.tsx`):
  - Separate SVG overlay anchored to Excalidraw scene coordinates so participants can annotate and point with colour swatches (`HIGHLIGHT_UPDATE`) without modifying the board's own elements. Includes `Undo Highlight`, `Clear Mine`, `Show/Hide Highlights`, and the host's `Clear All` (`HIGHLIGHT_CLEAR_ALL`).

### Interactive 3D Graphing (M8)
- **Surfaces, curves, points and planes as board objects** (`frontend/src/components/Graph3D/`): `z = f(x, y)`, parametric curves `(x(t), y(t), z(t))`, fixed points, and planes. A `scene-3d` is a **versioned specification** in the same lesson collection as a 2D graph, dispatched by kind — never a screenshot, never a stored mesh. See [docs/graph3d-expressions.md](./docs/graph3d-expressions.md).
- **Implicit surfaces**: Plot an equation such as `x^2 + y^2 + z^2 = 1` as one object. The 3D editor includes a Sphere example and controls for its sampling box and mesh resolution. See [implicit equation syntax and limits](docs/graph3d-expressions.md#2-what-may-be-typed).
- **One grammar, explicit variable sets** (`frontend/src/graph/expr.ts`, `backend/app/graphs/parser.py`): the same restricted parser that draws `y = f(x)` and `x = f(y)` draws `z = f(x, y)` and `x(t)`. Still no `eval`, `new Function`, `exec` or attribute access anywhere in the path, asserted by AST-walking tests on both sides.
- **Three.js renderer**: The 3D engine loads on demand and renders when the scene or view changes. See [renderer design](docs/adr/008-3d-renderer.md).
- **Camera** (`graph3d/camera.ts`): orbit, pan, zoom, reset, top/front/side/isometric presets, and perspective or orthographic projection. The camera is per-client view state; a host may share theirs with the room, and a participant follows until they take control.
- **Cross-sections and 3D calculus**: Explore axis slices and approximate level sets, and add supported constructions such as double integrals, volumes, surfaces of revolution, and tangent planes. See [3D views and constructions](docs/graph3d-views.md).
- **Coordinate picking**: a raycast against the rendered geometry returns a point on the surface, re-evaluated at the hit so it sits on the mathematics rather than on a triangle. Clicking empty space produces nothing.
- **Collaboration and persistence**: `GRAPH_CREATED` / `GRAPH_UPDATED` / `GRAPH_DELETED` / `GRAPH_CAMERA_PUSH` with per-graph revisions and `STALE_GRAPH` rebasing. See [docs/graph3d-sync.md](./docs/graph3d-sync.md).
- **PDF export includes 3D scenes**: a real render at print resolution from the scene's spec and the exporting user's camera, with the equation, parameter values and range printed beneath it. A scene that cannot be drawn is reported by name rather than silently dropped.

### Private maths assistance

The **AI tools** button opens a private workspace for the host of an active room when assistance is enabled.

- Type a formula or use the **Scientific keypad** below it for operators, powers, roots, constants, logs, and trig functions. Review the formula, operation, and domain before running the check.
- Solve supported real equations, simplify, evaluate, differentiate, find critical points, and preview 2D or 3D graphs. InkPlot uses exact algebra and SymPy for checked calculations, with no model connection required.
- Use the built-in word-problem reader for supported wording, or review a formula manually. Review and confirm separately before adding an answer, graph, or selected steps to the shared board.
- Optional features include private image and ink review, stroke smoothing, reviewed typeset copies, practice generation, and a textbook question library. **AI settings** manages optional readers and per-request approval. Reader availability depends on the deployment configuration.

See [local setup](#enable-ai-tools-locally), the [AI tools guide](docs/assistance-ai-tools-hub.md), and the [support matrix](docs/assistance-m9-support.md).

### Voice and video

Use an external call, such as Google Meet, alongside the shared board.

---

## Project Structure

```text
.
├── backend/
│   ├── app/
│   │   ├── assistance/    # Private maths, graph previews, readers, practice
│   │   ├── auth/          # JWT auth dependencies, security, /auth routes
│   │   ├── core/          # Env settings (DATABASE_URL, JWT, CORS)
│   │   ├── database/      # SQLAlchemy models & session management
│   │   ├── equations/     # LaTeX validation (/equations/validate)
│   │   ├── graphs/        # Math grammar and graph validation
│   │   ├── graph3d/       # 3D graph validation
│   │   ├── lessons/       # Lesson versions, files, autosave, and archives
│   │   ├── permissions/   # Room permission helpers & schemas
│   │   ├── rooms/         # Room CRUD, join, waiting room, moderation routes
│   │   ├── websocket/     # WebSocket connection manager & event router
│   │   └── main.py        # FastAPI app entrypoint & router wiring
│   ├── alembic/           # SQLite and PostgreSQL migrations
│   ├── tests/             # Backend pytest suites
│   ├── Dockerfile
│   └── requirements.lock # Hashed Python dependencies
├── frontend/
│   ├── src/
│   │   ├── assistance/   # Private tools and reader settings
│   │   ├── components/
│   │   │   ├── Classroom/ # Header, Roster, PermissionPanel, RoomCard, Dialogs
│   │   │   ├── Equation/  # EquationEditor (MathLive), EquationRenderer (KaTeX), EquationBoardLayer
│   │   │   └── Whiteboard/# ExcalidrawWrapper, HighlightOverlay, whiteboardSync
│   │   ├── graph/         # 2D graphs and calculus
│   │   ├── graph3d/       # 3D graphs and calculus
│   │   ├── pages/         # Home, Dashboard, Login, ClassroomPage
│   │   ├── router/        # Client-side router & links
│   │   ├── services/      # REST API clients, WebSocket client
│   │   ├── store/         # Classroom context & state management
│   │   └── types/         # TypeScript board & classroom models
│   └── package.json
├── local-companion/       # Optional reader on the host's device
├── e2e/                   # Isolated browser and deployment checks
├── docs/                  # Product, protocol, and deployment guides
├── docker-compose.yml     # Development API and PostgreSQL
└── docker-compose.prod.yml
```

---

## Prerequisites

- **Node.js** 22.12 or newer in the 22.x line, 24.x, or 26+ with npm. CI uses Node 22.
- **Python** 3.12 is the CI and production baseline.
- **Docker with Compose** for the PostgreSQL and Nginx configurations. The local Python setup uses SQLite by default.

> **Dependency pinning.** The frontend installs `@excalidraw/excalidraw` at the
> exact version `0.18.1` from the public npm registry — no local archive or
> machine-specific path is used. Backend dependencies are fully pinned with
> hashes in [`backend/requirements.lock`](./backend/requirements.lock). See
> [Dependency management](#dependency-management) for how to update either lock.

---

## Browser requirements

| Requirement | Why |
| --- | --- |
| **WebGL 2** for 3D cards | The renderer is Three.js on a WebGL context. A browser without WebGL still shows 2D graphs, equations and the board; a 3D card reports itself unavailable instead of failing silently. |
| A current browser | Automated browser checks cover Chromium and managed WebKit. The app uses `<dialog>`, `ResizeObserver`, and `structuredClone`. |
| Content Security Policy | The supported frontend policy permits WebAssembly for the image pipeline and blocks JavaScript string evaluation. See [security configuration](docs/security.md). |

A 3D card degrades rather than breaks: without WebGL the card shows "3D view unavailable on this device" and the rest of the lesson — including the equation, parameters and range in its accessible description — is unaffected.

## Performance budgets

Measured on this machine and asserted in `graph3d/performance.test.ts` (loose bounds, to catch an order-of-magnitude regression rather than police milliseconds):

| Work | Budget |
| --- | --- |
| One 96² surface, full rebuild | 40 ms |
| Three 96² surfaces | 120 ms |
| A parameter change (same as any rebuild) | 40 ms |
| Idle 3D card | **0 frames** — the renderer draws on demand |
| 3D viewer | Lazy-loaded when the classroom needs it |

GPU-side measurements (frame times, picking latency, resolution sweep) are in [docs/m8-1-security-and-performance.md](./docs/m8-1-security-and-performance.md) and were taken with a pipeline flush — `render()` alone reports submit time and is ~58× too optimistic.

## Installation & Running

### Option 1: Local development with SQLite

1. **Start the Backend (`http://localhost:8000`)**

   ```bash
   cd backend
   python3 -m venv .venv
   .venv/bin/pip install --require-hashes -r requirements.lock
   # The API refuses to start without a signing secret. Generate one per
   # environment and never commit it.
   export JWT_SECRET_KEY="$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))')"
   CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173" \
     .venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
   ```

2. **Install & Start the Frontend (`http://localhost:5173`)**

   Open a second terminal:

   ```bash
   cd frontend
   npm ci
   npm run dev -- --host 127.0.0.1 --port 5173
   ```

3. **Create an account.** Register in the browser - any valid email works and
   there is no role to pick. Creating a room makes that account its host.

   To seed an account from the command line instead (same shell as the backend,
   with `JWT_SECRET_KEY` still exported):

   ```bash
   cd backend
   .venv/bin/python -m app.cli provision-account \
     --email you@example.com --name "Your Name"
   ```

4. Open [http://localhost:5173](http://localhost:5173), sign in, and create a
   room. Register a second account in an incognito window to test the join flow:
   share the invite link, wait to be admitted, then grant writing from the
   participant's row menu.

   **One canonical local URL.** Use `http://localhost:5173` for every tab and
   window on this machine. `http://localhost:5173` and
   `http://127.0.0.1:5173` are different browser origins with separate
   `localStorage` (and therefore separate sessions), so opening an invitation
   link on the other hostname looks like a different account. The app keeps one
   active account per origin and browser profile and synchronizes sign-out or
   account replacement across ordinary tabs; a private window or a separate
   browser profile is an independent session and is the supported way to test
   two accounts at once. Invitation links use the origin shown in the host's
   browser; set `VITE_INVITE_ORIGIN=http://localhost:5173` when you need links
   to always carry that canonical origin.

### Enable AI tools locally

A fresh checkout starts with maths assistance off. To try the built-in tools,
add these settings to `backend/.env.local`:

```dotenv
ASSISTANCE_CORE=1
ASSISTANCE_EXACT=1
ASSISTANCE_CHECKED=1
ASSISTANCE_PLOT=1
ASSISTANCE_RECHECK=1
ASSISTANCE_PLACE=1
ASSISTANCE_WORD_PROBLEM=1
```

Add this setting to `frontend/.env.development.local`:

```dotenv
VITE_INKPLOT_ASSISTANCE_UI=1
```

Restart both development servers, create or open a room you host, and click
**AI tools** beside **Add graph**. Try `(x^2 - 1)/(x - 1)` with **Simplify**,
variable `x`, and **All real numbers**. Choose **Review interpretation**, then
**Simplify**. The checked result is `x + 1` with `x = 1` excluded.

Both local settings files are ignored by Git. See [`.env.example`](.env.example)
for optional features and the [provider settings guide](docs/assistance-provider-settings.md)
for reader configuration.

---

### Local startup on macOS, Linux and Windows

The same steps run everywhere; only the virtualenv's executable path differs.

| Step | macOS / Linux | Windows (PowerShell) |
| --- | --- | --- |
| Create the venv | `python3 -m venv .venv` | `py -3.12 -m venv .venv` |
| Install locked dependencies | `.venv/bin/pip install --require-hashes -r requirements.lock` | `.venv\Scripts\pip install --require-hashes -r requirements.lock` |
| Run the API | `.venv/bin/uvicorn app.main:app --reload` | `.venv\Scripts\uvicorn app.main:app --reload` |
| Install and run the frontend | `npm ci`, then `npm run dev` | `npm ci`, then `npm run dev` |

A first start creates `backend/mathclass_dev.db`, applies every migration and then serves. Later starts verify the recorded revision and change nothing, so stopping and restarting the API is safe and repeatable. `GET /health` reports the process; `GET /health/ready` answers `503` until the database is reachable and at this build's revision (`DB_AUTO_MIGRATE` defaults to on in development, off in production).

**Existing development databases.** Preserve a backup before migrating a database from an older checkout. The migrator recognizes supported schemas and upgrades them while preserving their records. For example, it accepts both SQLite date-time column spellings used by past InkPlot builds. Run these commands from `backend/` with the same settings as the API:

```bash
.venv/bin/python -m app.cli check-schema
.venv/bin/python -m app.cli migrate
```

If migration reports an unsupported schema, keep the original database and set
`DATABASE_URL=sqlite:///./mathclass_new.db` to start a fresh local workspace.
`migrate-sqlite` requires a source already at this build's schema revision. An
unsupported database needs a separate recovery path before it can be transferred.

**Email in development.** `EMAIL_DELIVERY_MODE=console` (the development default) prints verification links to the API log and sends nothing off the machine. It does not relax verification: the account still needs a verified address wherever the product requires one, exactly as in production. Set `EMAIL_DELIVERY_MODE=disabled` to refuse mail entirely.

**Testing from another device on the LAN.** The API listens on 127.0.0.1 and the browser loads the API from `VITE_API_URL` directly — there is no dev proxy. To use a phone on the same network, listen on all interfaces and point both sides at this computer's address:

```bash
# backend/ — replace 192.168.1.20 with this machine's LAN address
CORS_ORIGINS="http://192.168.1.20:5173" \
  .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
# frontend/ — in a second terminal
VITE_API_URL="http://192.168.1.20:8000" npm run dev -- --host 0.0.0.0
```

WebSocket URLs are derived from `VITE_API_URL` (`ws://` or `wss://`), and the API admits a socket with a short-lived ticket sent as its first frame rather than a cookie, so there is no websocket origin list to maintain. The production Content-Security-Policy is only injected when `VITE_CSP=1`, so the dev server needs no exception for a LAN address.

Open the frontend at its LAN address before creating an invitation link. The link uses the address in the host's browser by default. Deployments with a separate canonical frontend address can set `VITE_INVITE_ORIGIN` when building or starting the frontend. For example, set it to `http://192.168.1.20:5173` when hosting the frontend on that LAN address. Add the canonical frontend origin to `CORS_ORIGINS` and serve `/join/...` through the frontend's SPA fallback. `APP_PUBLIC_BASE_URL` configures email verification links separately.

---

### Option 2: Docker Compose (PostgreSQL + Backend) + Local Frontend

1. **Start PostgreSQL and FastAPI Backend**:

   ```bash
   # Docker Compose requires JWT_SECRET_KEY; there is no fallback value.
   export JWT_SECRET_KEY="$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))')"
   docker compose up -d --build
   ```

   This starts `postgres:16-alpine` on port `5432` and the FastAPI backend on port `8000`.

2. **Start the Frontend**:

   ```bash
   cd frontend
   npm ci
   npm run dev
   ```

---

### Option 3: Docker Compose with Nginx and a single browser origin

`docker-compose.prod.yml` runs a same-origin InkPlot deployment: Nginx is the only published service, FastAPI serves the locked frontend build plus the API and WebSockets, and PostgreSQL has no public port. FastAPI applies the same browser headers on direct and proxied pages. The default binding is `127.0.0.1:8080`: it is a local private hop, not a public HTTP endpoint.

Set `JWT_SECRET_KEY`, `APP_PUBLIC_BASE_URL` (the public HTTPS origin), and a URL-safe `POSTGRES_PASSWORD` for the bundled database DSN. **Select the database transport explicitly before starting:** the stock bundled PostgreSQL has no TLS configured, so the production guard rejects it by default. If the operator accepts plaintext only on this same-host, dedicated internal database network (no published DB port), explicitly set `DB_ALLOW_LOCAL_PLAINTEXT=1`. `INKPLOT_DATABASE_SUBNET` and `INKPLOT_DATABASE_IP` select a non-overlapping RFC 1918 network and literal IP on it; defaults are `172.30.92.0/29` and `172.30.92.2`. The application rejects remote/DNS plaintext even with this opt-in. Prefer encrypted transport: configure `INKPLOT_DATABASE_URL` to a TLS-enabled database URL with `sslmode=verify-full` and the trusted CA (or `sslmode=require` if the provider documents it), keeping `DB_ALLOW_LOCAL_PLAINTEXT=0`. The bundled container is still part of this Compose recipe; an external DB operator can use a deployment override to omit that unused dependency. The default without either a valid TLS URL or explicit private-only opt-in deliberately refuses to start. See [managed PostgreSQL](docs/deployment-postgresql.md). To send verification mail, configure `EMAIL_DELIVERY_MODE=smtp` and the `SMTP_*` values. Port 587 usually uses STARTTLS; when using implicit TLS set `SMTP_USE_TLS=true` and `SMTP_USE_STARTTLS=false`. Keep `DB_AUTO_MIGRATE` off in production and run the explicit migration:

```bash
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d --wait postgres
docker compose -f docker-compose.prod.yml run --rm backend python -m app.cli migrate
docker compose -f docker-compose.prod.yml up -d
curl --fail http://127.0.0.1:8080/health/ready
```

**External HTTPS and real client addresses.** Keep the Docker-published gateway private. A TLS terminator must forward the original Host and WebSocket upgrades, strip incoming forwarding headers, and write its own one-address `X-Forwarded-For`. For a trusted TLS terminator, mount a read-only directory at `/etc/nginx/inkplot-tls-peers` in the `frontend` service using a Compose override. Pin its **exact immediate peer IP as seen by Nginx** in two files (addresses below are examples only):

- `edge.trust`: `set_real_ip_from 192.0.2.10;`
- `edge.geo`: `192.0.2.10/32 1;`

Apply both files together, never set a broad range/wildcard, and restrict that hop to the operator-controlled terminator; if the mapped Docker port hides identities behind a shared address, place the terminator on a dedicated private network instead of trusting that shared address. Nginx otherwise ignores incoming client-address and scheme headers. Only the fixed Nginx address on `proxy_link` is trusted by Uvicorn. If the default subnet overlaps an existing route, set `INKPLOT_PROXY_SUBNET`, `INKPLOT_EDGE_IP`, and `INKPLOT_API_IP` together; keep the addresses distinct. Enable `ENABLE_HSTS=true` only after the real HTTPS origin is verified.

The shipped proxy logs only fixed route categories, status, elapsed time and edge-generated request ID; it does not log request URLs, referrers or free-form error context. Apply equivalent redaction at the separate TLS terminator and any log collector, especially for invitation and verification links. Verify HTTPS, redirects/deep links, `wss` and independent client address handling at the actual deployment before serving a class. The CI deployment job covers the included proxy and database using disposable fixtures, not your external terminator or SMTP.

### Environment Variables

| Scope | Variable | Default | Purpose |
| --- | --- | --- | --- |
| Backend | `DATABASE_URL` | `sqlite:///./mathclass_dev.db` | SQLAlchemy DB URL (PostgreSQL in Docker Compose) |
| Backend | `JWT_SECRET_KEY` | **required — no default** | HMAC signing key. Must be at least 32 characters and cryptographically random. The API refuses to start if it is missing, too short, or set to a previously published default. |
| Backend | `JWT_EXPIRE_MINUTES` | `480` | Access-token lifetime in minutes (8 hours). |
| Backend | `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed browser origins |
| Backend | `APP_ENV` | `development` | Set to `production` to disable API docs by default |
| Backend | `ENABLE_API_DOCS` | on in dev, off in production | Explicit opt-in for `/docs`, `/redoc`, `/openapi.json` |
| Backend | `ENABLE_HSTS` | `false` | Emit `Strict-Transport-Security` (only enable behind HTTPS) |
| Backend | `INVITATION_TTL_HOURS` | `24` | Invitation link lifetime |
| Backend | `WAITING_ROOM_CAPACITY` | `50` | Maximum participants queued for admission |
| Backend | `WAITING_ENTRY_TTL_MINUTES` | `30` | How long a waiting entry survives |
| Backend | `APP_PUBLIC_BASE_URL` | first `CORS_ORIGINS` entry, else `http://localhost:5173` | Base URL used to build the link in a verification email |
| Backend | `EMAIL_DELIVERY_MODE` | `console` in development, `disabled` in production | `smtp`, `console`, or `disabled` — see below |
| Backend | `SMTP_HOST` | unset | Relay host; required when `EMAIL_DELIVERY_MODE=smtp` |
| Backend | `SMTP_PORT` | `587` (`465` with `SMTP_USE_TLS`) | Relay port |
| Backend | `SMTP_USERNAME` | unset | Relay username; omit for an unauthenticated relay |
| Backend | `SMTP_PASSWORD` | unset | Relay password. Never logged. |
| Backend | `SMTP_FROM` | unset | Envelope/From address; required when `EMAIL_DELIVERY_MODE=smtp` |
| Backend | `SMTP_USE_TLS` | `false` | Implicit TLS (usually port 465) |
| Backend | `SMTP_USE_STARTTLS` | `true` unless `SMTP_USE_TLS` | Upgrade an existing connection (usually port 587) |
| Backend | `SMTP_TIMEOUT_SECONDS` | `10` | Relay timeout, 1–120 seconds |
| Backend | `SMTP_ALLOW_PLAINTEXT` | `false` | Permit an unencrypted relay. Development and test only; refused in production |
| Frontend | `VITE_API_URL` | `http://localhost:8000` in development, same origin in a build | Backend HTTP and WebSocket base URL |
| Frontend | `VITE_INVITE_ORIGIN` | Browser's current origin | Optional absolute HTTP(S) frontend origin for room invitations. Supply only the scheme, host, and optional port. |
| Frontend | `VITE_CSP` | unset | Set to `1` to inject the SPA Content-Security-Policy into the production build (see [docs/security.md](./docs/security.md)) |

### Database

SQLite (`sqlite:///./mathclass_dev.db`) is the zero-setup local option. A
deployed instance uses PostgreSQL over `postgresql+psycopg://`, with TLS on by
default at the provider.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `sqlite:///./mathclass_dev.db` | Connection URL. Production refuses an explicit `sslmode` of `disable`, `allow` or `prefer` |
| `DB_AUTO_MIGRATE` | on in dev, off in production | Whether starting the API may run migrations |
| `DB_POOL_SIZE` | `5` | Connections kept per process |
| `DB_MAX_OVERFLOW` | `5` | Extra connections under load |
| `DB_POOL_TIMEOUT_SECONDS` | `5` | How long a request waits for a free connection |
| `DB_POOL_RECYCLE_SECONDS` | `1800` | Recycle before a pooler or an idle-suspending provider drops it |
| `DB_PREPARE_STATEMENTS` | `true` | Set `false` behind a transaction-mode pooler |
| `DB_CONNECT_TIMEOUT_SECONDS` | `5` | TCP/authentication timeout |
| `DB_STATEMENT_TIMEOUT_MS` | `30000` | Server-side statement timeout |
| `DB_APPLICATION_NAME` | `mathclass` | Session label in `pg_stat_activity` |

**Migrations are a deployment step in production.** Startup checks the recorded
revision and refuses to serve a schema this build does not expect; it never
migrates on its own, because several replicas booting together would race through
the same change. Run once, before rolling out:

```bash
python -m app.cli migrate        # safe to repeat, serialised by an advisory lock
python -m app.cli check-schema   # exit 0 when current, 1 when not (read-only)
```

`GET /health/ready` answers `503` until the database is reachable *and* the
schema matches, so a load balancer holds traffic until the migration has landed.
`GET /health` still reports only that the process is alive.

Moving an existing SQLite database to PostgreSQL:

```bash
python -m app.cli migrate-sqlite --source ./mathclass_dev.db --dry-run   # counts and digests
python -m app.cli migrate-sqlite --source ./mathclass_dev.db             # into DATABASE_URL
```

It refuses a destination that already holds rows, requires the source to be at
this build's revision, copies in dependency order inside one transaction, and
compares every table before committing. Details, including backup and the
single-process deployment contract, are in
[docs/deployment-postgresql.md](./docs/deployment-postgresql.md).

> **Session behaviour.** Access tokens are bearer JWTs carrying a `ver` claim that
> must match the user's `token_version` column. `POST /auth/logout` increments
> that version, which immediately invalidates every outstanding token for that
> user on both the HTTP and WebSocket paths. There are no refresh tokens: a
> session lasts at most `JWT_EXPIRE_MINUTES` (8 hours by default, long enough for
> a teaching day) and signing out ends it early. Token version bumps also happen
> on any future password-change feature.

### Payload budgets, rate limits, and audit logging

Every threshold is an environment variable, so limits can be tuned per deployment
without code changes.

**Board payload budgets** (WebSocket):

| Variable | Default | Applies to |
| --- | --- | --- |
| `WS_MAX_MESSAGE_BYTES` | `2000000` | Largest accepted WebSocket frame |
| `BOARD_UPDATE_MAX_BYTES` | `1000000` | Largest single `BOARD_UPDATE` |
| `BOARD_MAX_ELEMENTS` | `5000` | Element count per board update |
| `ROOM_SNAPSHOT_MAX_BYTES` | `4000000` | Aggregate room state (board + equations + highlights) |
| `WS_MESSAGE_RATE_PER_SECOND` | `30` | Sustained messages per socket |
| `WS_MESSAGE_BURST` | `60` | Burst allowance per socket |

These numbers come from measured payloads, not guesswork: a typical 100-element
board is ~57 KB, a heavy lesson board (606 elements including six freehand
strokes) is ~363 KB, and an extreme 1,510-element board is ~890 KB. The 1 MB
per-update budget sits ~12% above that extreme case, and the 2 MB frame budget
guarantees a legal board update always fits inside one frame.

**Request throttling** (HTTP, token buckets returning `429` with `Retry-After`):

| Variable | Default | Applies to |
| --- | --- | --- |
| `LOGIN_ATTEMPTS_PER_WINDOW` | `10` | Sign-in attempts per address + account |
| `LOGIN_IP_ATTEMPTS_PER_WINDOW` | `30` | Sign-in attempts per address, any account |
| `REGISTER_ATTEMPTS_PER_WINDOW` | `10` | Registrations per address |
| `JOIN_ATTEMPTS_PER_WINDOW` | `20` | Room joins per account |
| `ROOM_LOOKUP_ATTEMPTS_PER_WINDOW` | `120` | Single-room reads per account |
| `WS_TICKET_ATTEMPTS_PER_WINDOW` | `30` | Socket ticket requests per account |

Throttle responses are identical whether or not the account exists, so they leak
no account-existence signal.

Exceeding a WebSocket limit returns an `ERROR` event and **keeps the socket
open**, so one oversized or rapid frame never drops a participant. Budgets are
checked *before* shared state is touched: a rejected frame is discarded whole and
never partially applied. Rejections are logged to `mathclass.protocol` with the
code, event type, measured size, and identifiers — never the payload.

> **Single-process limitation.** Counters and budget checks use in-process state,
> exactly like room state. That is correct for the current single-worker
> deployment, but under `uvicorn --workers N` each worker keeps its own buckets,
> so effective limits become roughly N times larger and rooms are partitioned.
> Multi-worker scaling requires a shared store and must be revisited first.

Security-relevant actions emit structured audit records on the `mathclass.audit`
logger, for example `action=member_admitted room_id=… actor_id=… target_id=…`.
The audit path accepts identifiers and actions only — never tokens, passwords, or
request headers. Set `LOG_LEVEL` to change verbosity.

---

## Access Model

Any account can create a **room** and becomes its host; everyone else joins
through an **invitation**, then waits to be admitted. There is no teacher or
student account: what you may do is decided by your membership of a room.

1. Any signed-in account can create a room, and creating it makes them the host.
   `room_code` (`MATH-1234`) is a label, **not** a credential.
2. **Invite** lets the host share the current invitation. The token is stored
   as a hash and expires after `INVITATION_TTL_HOURS` (24 by default).
   The host can explicitly replace or revoke it from the room menu.
3. Someone opening the link lands in the **waiting room**. They cannot read the
   board, roster, or equations until admitted.
4. The host admits or denies. Denied participants leave the queue **and stay
   denied for the life of the room**, even if they request entry again with a
   still-valid invitation. Removing an admitted participant is different: they
   may rejoin and wait again.
5. The host can remove admitted participants and end the room; ending it
   invalidates any outstanding invitations, closes every connected socket, and
   releases the room's in-memory board.

Host powers apply only to rooms you own. One account can host its own room and
be an ordinary participant in someone else's at the same time.

### Optional: limit a room to one email domain

By default any invited account may be admitted. A host can instead restrict a
room to verified addresses at chosen domains, either when creating it or later
from **Who can join** in the roster panel:

1. The joiner must have **confirmed their email address** — a link sent to that
   address and opened. Unverified accounts are refused with a message saying so.
2. Their address must be **exactly** on the allowlist. `school.edu` does not
   admit `school.edu.attacker.com`, and it does not admit `cs.school.edu`.
3. The host is always exempt, and tightening the rule never removes anyone
   already in the room.

Confirming an address proves the person can read mail there. It does **not**
prove enrolment, employment or identity — an alumnus or a shared departmental
inbox satisfies it just as well. Nothing about registration changes: an
unverified account still signs in, hosts rooms and joins unrestricted ones.

This needs a working mail relay (`EMAIL_DELIVERY_MODE=smtp`). Without one the
product still works, but hosts cannot switch the restriction on, because it could
not be enforced. In development the link is printed to the backend console
instead of being emailed. Details in [docs/security.md](./docs/security.md).

#### Relay configuration rules

A verification link is a credential, so the relay path is constrained rather than
merely configurable:

- **Exactly one encrypted transport.** Set `SMTP_USE_TLS=true` (implicit TLS,
  usually port 465) *or* `SMTP_USE_STARTTLS=true` (upgrade, usually port 587).
  Both, or neither, is refused at startup — there is no plaintext fallback, and a
  failed TLS upgrade is an error, not a downgrade.
- **Production requires an https public link.** `APP_PUBLIC_BASE_URL` must be an
  absolute `https` URL that is not a loopback address, otherwise the API refuses
  to start rather than mailing links nobody can open.
- **Plaintext is a development affordance.** `SMTP_ALLOW_PLAINTEXT=true` permits
  an unencrypted relay outside production; inside production it is ignored and
  refused.
- **Credentials are all or nothing.** `SMTP_USERNAME` and `SMTP_PASSWORD` must be
  set together.
- **`console` never runs in production.** A link printed to a server log proves
  nothing about mailbox ownership.

`GET /health/email` reports the delivery configuration with the password and
username removed; add `?probe=true` for one bounded connection test that reports
`reachable`, `auth_failed` or `temporary_failure`. A relay accepting a message is
reported as accepted, never as delivered — the application cannot see an inbox.

A failed resend does not invalidate the link that was already delivered. A new
link is staged, sent, and only then promoted to the account's single live link,
so an outage costs a retry rather than the account.

Waiting entries expire after `WAITING_ENTRY_TTL_MINUTES` (default 30) and the
queue is capped at `WAITING_ROOM_CAPACITY` (default 50).

Absent rooms and rooms you cannot see both answer `404`, so responses cannot be
used to discover which sessions exist.

Full detail, including the threat model and known limitations, is in
[docs/security.md](./docs/security.md).

## Testing & Verification

These are the local checks for the app. [CI](.github/workflows/ci.yml) also runs
PostgreSQL, maths diagnostics and holdouts, compiled browser flows, and deployment
checks with disposable fixtures.

### Backend

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install --require-hashes -r requirements.lock
.venv/bin/python -m pytest -v --db-engine=sqlite
```

`--require-hashes` verifies every downloaded artifact against
`requirements.lock`, so a tampered or incomplete lock fails the install. The
test suite generates its own throwaway JWT signing secret, so no environment
variables are required.

### Frontend

```bash
cd frontend
npm ci          # strict install from package-lock.json
npm run lint    # oxlint
npm test        # Vitest
npm run build   # tsc -b && vite build
```

`npm ci` refuses to run when `package.json` and `package-lock.json` disagree, so
a stale lockfile fails loudly instead of being silently regenerated.

### Browser

Run from the repository root after installing the backend and frontend dependencies:

```bash
node e2e/run.mjs
node e2e/r9-notation-authoring.mjs
node e2e/implicit-surfaces.mjs
```

The focused scripts cover the AI formula keypad, notation review, and implicit
surface authoring, synchronization, and export.
The checks start isolated local servers and use disposable classrooms. See the
[browser test guide](e2e/README.md) for Chrome/Chromium and PDF verification tools.

### Dependency management

| File | Role | How to update |
| --- | --- | --- |
| `frontend/package.json` | Direct frontend dependencies. `@excalidraw/excalidraw` is pinned to an exact version. | Edit, then run `npm install` to refresh the lockfile |
| `frontend/package-lock.json` | Exact frontend dependency tree. Committed. | Generated by npm — do not hand-edit |
| `backend/requirements.txt` | Direct backend dependencies, as readable ranges | Edit this file |
| `backend/requirements.lock` | Fully pinned backend tree with per-artifact hashes. Committed. | Regenerate (below) |

Regenerate the backend lock after changing `requirements.txt`:

```bash
cd backend
uv pip compile --universal --generate-hashes --python-version 3.12 \
  --output-file requirements.lock requirements.txt
```

`--universal` resolves markers and hashes for every platform, so the same lock
installs on macOS during development and on the Linux CI runner. The lock is
generated with `uv`; install it with `pip install uv` if it is not already
available.

---

## API & WebSocket Endpoints

- **Health**: `GET /health` for liveness, `GET /health/ready` for database and schema readiness.
- **Auth**: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- **Email verification**: `POST /auth/email/verification` (send a link to the
  caller's own address), `POST /auth/email/verify` (redeem `{"token": "…"}`; the
  token is the credential, so signing in is optional)
- **WebSocket ticket**: `POST /auth/ws-ticket` — exchanges the bearer token for a
  short-lived, single-use ticket. The socket presents it in its first frame, so no
  credential appears in a WebSocket URL or access log. See
  [docs/websocket-events.md](./docs/websocket-events.md).
- **Rooms & Moderation**:
  - `GET /rooms`, `POST /rooms`, `GET /rooms/{room_id}`
  - `POST /rooms/join` — join with an invitation token (waiting room)
  - `POST /rooms/{room_id}/invitations`, `DELETE /rooms/{room_id}/invitations`, `GET /rooms/{room_id}/invitations`
  - `GET /rooms/{room_id}/members`, `DELETE /rooms/{room_id}/members/{user_id}`
  - `POST /rooms/{room_id}/members/{user_id}/admit`, `POST /rooms/{room_id}/members/{user_id}/deny`, `POST /rooms/{room_id}/waiting/admit-all`
  - `PATCH /rooms/{room_id}/members/{user_id}/permissions`, `POST /rooms/{room_id}/permissions/revoke-all`
  - `GET /rooms/{room_id}/policy`, `PATCH /rooms/{room_id}/policy` — the join
    policy (`OPEN` or `EMAIL_DOMAIN` + allowed domains); the PATCH is host-only
  - `POST /rooms/{room_id}/end`
- **Equations**: `POST /equations/validate`
- **Graphs**: `POST /graphs/validate` — parses one restricted expression and returns a
  canonical form plus structured errors. Graph specifications themselves are stored
  in the lesson and synchronized over the socket; see
  [docs/graphs.md](./docs/graphs.md) for the contract and
  [docs/m7-4-graph-editor.md](./docs/m7-4-graph-editor.md) for the editor and
  [docs/m7-5-integration-report.md](./docs/m7-5-integration-report.md) for its
  integration with sync, recovery and PDF export.
- **Lessons**: `GET /lessons`, `GET|PUT|PATCH|DELETE /rooms/{room_id}/lesson`,
  `POST /rooms/{room_id}/lesson/duplicate`, `POST /rooms/{room_id}/lesson/archive`,
  `POST /rooms/{room_id}/lesson/files`, `GET /rooms/{room_id}/lesson/files/{file_id}`.
  Lesson payloads carry `elements`, `equations`, `graphs` and `notes`; see
  [docs/lessons.md](./docs/lessons.md).
- **WebSocket**: `WS /ws/rooms/{room_id}` — authenticate by sending
  `{"type":"AUTH","ticket":"…"}` as the first frame (ticket from `POST /auth/ws-ticket`);
  protocol documented in [docs/websocket-events.md](./docs/websocket-events.md)

---

## Development workflow

- **Branches.** Keep feature and fix work on focused branches. `main` holds
  changes selected for integration.
- **Commit messages.** [Conventional Commits](https://www.conventionalcommits.org/):
  `type(scope): what changed`. The subject states what the commit does
  (`feat(graphs): export graphs to PDF`, not `feat(m7.1): finish the milestone`);
  the body carries the why, the mechanism and the trade-offs. Milestone numbers
  belong in the roadmap, where they can be read in order, not in a subject line.
- **Gates.** A change is done when `pytest`, `vitest`, `tsc -b`, `oxlint`,
  `npm run build` and `node e2e/run.mjs` all pass. CI runs the same set.

---

## Roadmap

- **M1–M8** cover accounts, room collaboration, saved lessons, PDF export, and interactive 2D and 3D maths.
- **M9** implements private maths assistance behind feature flags. Classroom and device acceptance, live reader qualification, and the independent study remain open. See the [M9 verification record](docs/audits/m9-hardening-local-verification.md).
- The [master roadmap](interactive-math-whiteboard-master-roadmap-v2.md) tracks later milestones.

## Licensing

InkPlot's original software is proprietary. Third-party software and
educational materials are governed by their respective terms. See the
[repository license notice](./LICENSE.md).
