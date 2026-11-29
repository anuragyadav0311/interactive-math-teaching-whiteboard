# Interactive Mathematics Teaching Whiteboard

A browser-based collaborative mathematics teaching platform built with **React**, **TypeScript**, and **Excalidraw**, designed to combine controlled live whiteboarding with mathematical equation tools and interactive 3D calculus visualization.

## Implemented So Far

- **Embedded 2D Whiteboard (`frontend/src/components/Whiteboard/ExcalidrawWrapper.tsx`)**: Full Excalidraw canvas with drawing, shapes, text, undo/redo, zoom/pan, and view-only locking.
- **Classroom UI (`frontend/src/pages/`, `frontend/src/components/Classroom/`)**:
  - **Home & Invite Join (`/`, `/join/:roomId`)**: Create classrooms, join via room code or shareable URL, and jump into active sessions.
  - **Classrooms Directory (`/dashboard`)**: Searchable room list with student counts, active writers, and invite sharing.
  - **Profile & Role Preview (`/login`)**: Switch between Educator and Student personas locally before backend auth is connected.
  - **Classroom Workspace (`/classroom/:roomId`)**: Classroom header, collapsible student roster, educator-controlled `Allow Write` / `Revoke Write` and highlight toggles, view-only Excalidraw enforcement, and native `<dialog>` invite sharing.

## Roadmap

See [interactive-math-teaching-platform-implementation-plan_1.md](./interactive-math-teaching-platform-implementation-plan_1.md) for the full plan:

- FastAPI + PostgreSQL backend & JWT authentication
- Real-time WebSocket board sync & student presence
- Separate student annotation/highlight overlay
- MathLive + KaTeX equation editor and movable board equations
- Three.js 3D surface graphing & SymPy calculus visualizations (partial derivatives, tangent planes, gradients)
- Lesson save/load, security/multi-user testing, and deployment

## Local Development

```bash
cd frontend
npm install
npm run dev
```

Verify lint, types, and production build:

```bash
cd frontend
npm run lint && npm run build
```
