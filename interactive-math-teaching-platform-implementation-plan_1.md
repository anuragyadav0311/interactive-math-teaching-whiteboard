# Interactive Mathematics Teaching Whiteboard
## Detailed Implementation Plan — Excalidraw-Based

**Status:** Implementation blueprint  
**Goal:** Build a browser-based mathematics teaching platform using Excalidraw as the 2D whiteboard foundation, with real-time classroom control, student permissions, mathematical equation tools, and an interactive 3D calculus workspace.

---

## 1. Project Definition

### 1.1 Core idea

The application is an online classroom where an educator can:

- Create a teaching room.
- Share a classroom link with students.
- Teach on an interactive mathematical whiteboard.
- Draw with a pen.
- Use a highlighter.
- Draw geometric shapes.
- Insert mathematical equations and symbols.
- Keep students in view-only mode by default.
- Give selected students permission to write on the main board.
- Revoke that permission at any time.
- Let students highlight or point to content without modifying the teacher's board.
- Enter mathematical equations into a dedicated equation workspace.
- Generate an interactive 3D mathematical diagram/surface.
- Rotate, zoom, pan, resize, and scale the 3D visualization.
- Use the 3D workspace for calculus teaching.

### 1.2 Core differentiator

Do **not** position this as "another online whiteboard." The whiteboard portion already has strong alternatives.

The intended differentiator is:

> **A collaborative mathematics teaching environment that combines controlled live whiteboarding with interactive 3D calculus visualization.**

Example:

```text
Teacher writes:
        z = x² + y²
             ↓
Equation parser
             ↓
3D surface
             ↓
Teacher rotates / zooms / scales it
             ↓
Teacher explains tangent plane,
partial derivative, gradient, etc.
             ↓
Students follow using their own
non-destructive annotation layer
```

---

# 2. Use Excalidraw Instead of Building the Whiteboard From Scratch

Excalidraw is an open-source virtual hand-drawn-style whiteboard. Its editor provides an infinite canvas, free drawing, shapes, arrows, undo/redo, zoom/pan, image support, shape libraries, and export functionality. It is released under the MIT license.

References:

- Repository: https://github.com/excalidraw/excalidraw
- Developer documentation: https://docs.excalidraw.com/
- Integration documentation: https://docs.excalidraw.com/docs/@excalidraw/excalidraw/installation

The current Excalidraw package can be embedded into a React application using:

```bash
npm install react react-dom @excalidraw/excalidraw
```

Excalidraw's package is **not** a complete collaboration backend. Its documentation states that collaboration is implementation-specific to the host application. Therefore, this project should use Excalidraw for the editor/canvas and implement its own classroom, authorization, and synchronization layer around it.

---

# 3. High-Level Architecture

```text
                         ┌───────────────────────┐
                         │       Educator        │
                         │ React + TypeScript    │
                         └───────────┬───────────┘
                                     │
                                     │ HTTPS / WebSocket
                                     ▼
┌───────────────────────────────────────────────────────────┐
│                       Backend API                          │
│                                                           │
│ Authentication │ Rooms │ Permissions │ WebSocket Manager │
│ Equation API   │ 3D API │ Persistence │ Session State    │
└───────────────┬───────────────────────────┬───────────────┘
                │                           │
                ▼                           ▼
        ┌───────────────┐          ┌─────────────────┐
        │ PostgreSQL    │          │ WebSocket layer │
        │ users         │          │ room events     │
        │ rooms         │          │ board events    │
        │ permissions   │          │ permissions     │
        │ lessons       │          │ presence        │
        └───────────────┘          └────────┬────────┘
                                            │
                       ┌────────────────────┼──────────────────┐
                       ▼                    ▼                  ▼
                 Student 1             Student 2          Student N
                 Browser              Browser             Browser

                    Frontend
                       │
        ┌──────────────┼────────────────┐
        ▼              ▼                ▼
   Excalidraw      Math Editor       3D Viewer
   2D board        MathLive/KaTeX    Three.js
```

---

# 4. Recommended Technology Stack

| Layer | Technology | Purpose |
|---|---|---|
| Frontend | React + TypeScript | Main application |
| Whiteboard | Excalidraw | 2D drawing and canvas |
| Styling | Tailwind CSS or CSS Modules | UI |
| Real-time | WebSocket / Socket.IO | Classroom synchronization |
| Backend | FastAPI | API and authorization |
| Database | PostgreSQL | Persistent application data |
| Equation input | MathLive | Interactive equation entry |
| Equation rendering | KaTeX | Mathematical display |
| 3D rendering | Three.js | 3D surfaces and geometry |
| Symbolic mathematics | SymPy | Derivatives and symbolic operations |
| Authentication | JWT/session-based auth | User identity |
| Local development | Docker Compose | PostgreSQL and services |
| Frontend deployment | Vercel or equivalent | Frontend |
| Backend deployment | Render/AWS/etc. | API/WebSocket server |

### Architecture decision

Use Excalidraw for:

- Freehand drawing
- Shapes
- Arrows
- Text
- Canvas navigation
- Board object management

Do **not** fork Excalidraw heavily at the beginning.

Prefer:

```text
Your React application
        │
        ├── Excalidraw component
        ├── Classroom controls
        ├── Student permissions
        ├── Math editor
        └── 3D viewer
```

rather than modifying the whole Excalidraw codebase.

---

# 5. Repository Structure

```text
math-teaching-platform/
│
├── README.md
├── docker-compose.yml
├── .env.example
├── .gitignore
│
├── frontend/
│   ├── package.json
│   ├── vite.config.ts
│   ├── tsconfig.json
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── components/
│       │   ├── Whiteboard/
│       │   │   ├── MathWhiteboard.tsx
│       │   │   ├── ExcalidrawWrapper.tsx
│       │   │   └── whiteboardSync.ts
│       │   ├── Classroom/
│       │   │   ├── Classroom.tsx
│       │   │   ├── StudentList.tsx
│       │   │   └── PermissionPanel.tsx
│       │   ├── Equation/
│       │   │   ├── EquationEditor.tsx
│       │   │   └── EquationRenderer.tsx
│       │   └── Graph3D/
│       │       ├── Graph3D.tsx
│       │       ├── SurfaceMesh.ts
│       │       └── GraphControls.tsx
│       ├── services/
│       │   ├── api.ts
│       │   ├── websocket.ts
│       │   └── auth.ts
│       ├── store/
│       │   └── classroomStore.ts
│       ├── types/
│       │   ├── classroom.ts
│       │   ├── board.ts
│       │   └── permissions.ts
│       └── pages/
│           ├── Home.tsx
│           ├── Login.tsx
│           ├── Dashboard.tsx
│           └── ClassroomPage.tsx
│
├── backend/
│   ├── requirements.txt
│   └── app/
│       ├── main.py
│       ├── auth/
│       ├── rooms/
│       ├── permissions/
│       ├── websocket/
│       ├── mathematics/
│       ├── lessons/
│       └── database/
│
└── docs/
    ├── architecture.md
    ├── api.md
    └── websocket-events.md
```

---

# 6. Phase 0 — Environment Setup

Install:

- Git
- Node.js
- npm
- Python 3.11+
- PostgreSQL or Docker
- VS Code

Verify:

```bash
node --version
npm --version
python --version
git --version
```

---

# 7. Phase 1 — Create the Frontend

```bash
npm create vite@latest frontend -- --template react-ts
cd frontend
npm install
```

Install Excalidraw:

```bash
npm install @excalidraw/excalidraw
```

Install initial supporting packages:

```bash
npm install react-router-dom
npm install axios
npm install socket.io-client
```

---

# 8. Phase 2 — Embed Excalidraw

Create:

```text
frontend/src/components/Whiteboard/ExcalidrawWrapper.tsx
```

Basic structure:

```tsx
import { Excalidraw } from "@excalidraw/excalidraw";

export default function ExcalidrawWrapper() {
  return (
    <div style={{ width: "100%", height: "100vh" }}>
      <Excalidraw />
    </div>
  );
}
```

At this stage verify:

- Drawing
- Erasing
- Shapes
- Text
- Undo/redo
- Zoom
- Pan

Do not add collaboration yet.

---

# 9. Phase 3 — Build the Classroom UI

Create:

```text
/classroom/:roomId
```

Suggested layout:

```text
┌────────────────────────────────────────────────────────────┐
│ Logo   Mathematics Classroom   Room ID   Leave             │
├────────────────────────────────────────────────────────────┤
│                                                            │
│                    EXCALIDRAW BOARD                        │
│                                                            │
├───────────────────────────────┬────────────────────────────┤
│ Pen / Math / 3D / Controls    │ Students                   │
│                               │ ● Student A                 │
│                               │ ● Student B                 │
│                               │ ● Student C                 │
│                               │ [Allow Write]              │
└───────────────────────────────┴────────────────────────────┘
```

---

# 10. Phase 4 — Classroom Data Model

## User

```text
id
name
email
password_hash
role
created_at
```

## Room

```text
id
room_code
name
owner_id
created_at
active
```

## Room Member

```text
id
room_id
user_id
role
can_write
can_highlight
joined_at
```

## Lesson

```text
id
room_id
title
created_by
created_at
```

---

# 11. Phase 5 — Authentication

Implement:

```text
Register
Login
Logout
```

Roles:

```text
EDUCATOR
STUDENT
```

Do not treat frontend button visibility as security.

The backend must validate permissions for every write operation.

---

# 12. Phase 6 — Real-Time Collaboration

When the educator changes the board:

```text
Educator
    │
    │ Excalidraw change
    ▼
Frontend
    │
    │ WebSocket event
    ▼
Backend
    │
    ├──────► Student A
    ├──────► Student B
    └──────► Student C
```

The collaboration layer should transmit board changes/events rather than repeatedly sending screenshots.

---

# 13. Excalidraw Synchronization

Conceptually:

```text
Excalidraw
    │
    │ scene change
    ▼
onChange()
    │
    ▼
Convert to collaboration event
    │
    ▼
WebSocket
    │
    ▼
Other clients
    │
    ▼
Update Excalidraw scene
```

Use Excalidraw's public APIs for scene/state access rather than modifying internal editor code unless necessary.

---

# 14. WebSocket Events

Define a strict event protocol:

```text
JOIN_ROOM
LEAVE_ROOM
USER_PRESENCE
BOARD_UPDATE
BOARD_REQUEST
BOARD_SNAPSHOT
PERMISSION_CHANGED
HIGHLIGHT_UPDATE
EQUATION_CREATED
GRAPH_CREATED
OBJECT_MOVED
OBJECT_DELETED
```

Example:

```json
{
  "type": "BOARD_UPDATE",
  "roomId": "room_123",
  "senderId": "user_10",
  "payload": {
    "elements": []
  }
}
```

Keep the event protocol documented in:

```text
docs/websocket-events.md
```

---

# 15. Collaboration Strategy

For the MVP:

```text
Teacher edits board
       ↓
Broadcast relevant scene update
       ↓
Students update
```

After the basic system works, optimize with:

- Event deltas
- Throttling
- Debouncing
- Snapshots
- Conflict handling
- CRDT/OT only if required

Do not build a sophisticated distributed-state system before the basic classroom works.

---

# 16. Phase 7 — Permission System

Permission states:

```text
Student
│
├── VIEW
├── HIGHLIGHT
└── WRITE
```

Default:

```text
VIEW = true
HIGHLIGHT = true
WRITE = false
```

Educator actions:

```text
ALLOW_WRITE(studentId)
REVOKE_WRITE(studentId)
```

Backend example:

```python
if not member.can_write:
    reject_board_write()
```

This prevents a student from bypassing the frontend and sending unauthorized write events.

---

# 17. Phase 8 — Student Highlight Layer

Do not mix student highlights with the educator's permanent board.

Use:

```text
Layer 1
Teacher / Shared Board

Layer 2
Student Personal Overlay
```

The student's overlay should not mutate the teacher's underlying board objects.

---

# 18. Phase 9 — Mathematical Equation Editor

Install:

```bash
npm install mathlive
npm install katex
```

Workflow:

```text
User types equation
        ↓
MathLive
        ↓
LaTeX / mathematical representation
        ↓
Validation
        ↓
Equation object
        ↓
Whiteboard
```

Example:

```text
Input:
∫ x² dx

Stored:
\int x^2 dx
```

---

# 19. Equation Object

```json
{
  "id": "eq_001",
  "type": "equation",
  "latex": "\int x^2 dx",
  "x": 500,
  "y": 300,
  "scale": 1.2,
  "rotation": 0
}
```

This allows equations to be moved, resized, deleted, saved, and synchronized.

---

# 20. Phase 10 — 3D Workspace

Use Three.js as a separate renderer.

```text
                Classroom
                    │
          ┌─────────┴─────────┐
          ▼                   ▼
      Excalidraw            Three.js
      2D board              3D board
          │                   │
          └─────────┬─────────┘
                    ▼
               Shared lesson
```

Example UI:

```text
┌─────────────────────────────────────────────┐
│ Equation: z = x² + y²                       │
│ [Generate 3D]                               │
├─────────────────────────────────────────────┤
│                                             │
│               3D SURFACE                    │
│                                             │
│                    /\                       │
│                   /  \                      │
│                  /    \                     │
│                 /______\                    │
│                                             │
├─────────────────────────────────────────────┤
│ Rotate | Zoom | Pan | Scale | Axes | Grid   │
└─────────────────────────────────────────────┘
```

---

# 21. Phase 11 — Mathematical Function Pipeline

```text
Equation
    ↓
Parser
    ↓
Validation
    ↓
Function
    ↓
Sampling
    ↓
Vertices
    ↓
Mesh
    ↓
Three.js
```

For:

```text
z = x² + y²
```

sample:

```text
x ∈ [-5, 5]
y ∈ [-5, 5]
```

Calculate:

```text
z = f(x, y)
```

and construct the surface mesh.

---

# 22. Initial Equation Scope

Do not support arbitrary mathematics immediately.

Start with:

```text
x
y
x²
y²
sin(x)
cos(x)
tan(x)
e^x
ln(x)
x*y
x/y
```

Then expand to:

```text
sin(x*y)
e^(-x²-y²)
sqrt(x²+y²)
```

---

# 23. Symbolic Mathematics

For advanced calculus, use a symbolic mathematics engine instead of manually implementing differentiation.

A practical architecture:

```text
FastAPI
    │
    ▼
SymPy
```

Example:

```text
f(x,y) = x² + y²
```

SymPy calculates:

```text
∂f/∂x = 2x
∂f/∂y = 2y
```

The backend sends the result to the frontend.

---

# 24. Phase 12 — 3D Calculus Features

Build progressively:

### Level 1

```text
Equation → 3D surface
```

### Level 2

```text
Rotate / Zoom / Pan / Scale
```

### Level 3

```text
Select point (x,y)
```

### Level 4

```text
Tangent plane
```

### Level 5

```text
Partial derivatives
```

### Level 6

```text
Gradient vector
```

### Level 7

```text
Double integral visualization
```

### Level 8

```text
Vector fields
```

---

# 25. Tangent Plane Example

For:

```text
f(x,y) = x² + y²
```

at:

```text
(x₀, y₀) = (1,1)
```

calculate:

```text
f(1,1) = 2

fx = 2x
fy = 2y

fx(1,1) = 2
fy(1,1) = 2
```

Tangent plane:

```text
z - 2 = 2(x - 1) + 2(y - 1)
```

Render:

```text
Surface
+
Selected point
+
Tangent plane
```

---

# 26. Phase 13 — 3D Object State

```json
{
  "id": "graph_001",
  "equation": "x^2 + y^2",
  "domain": {
    "xMin": -5,
    "xMax": 5,
    "yMin": -5,
    "yMax": 5
  },
  "scale": 1,
  "position": {
    "x": 0,
    "y": 0,
    "z": 0
  },
  "rotation": {
    "x": 0,
    "y": 0,
    "z": 0
  }
}
```

---

# 27. Phase 14 — Synchronize 3D Objects

If the teacher rotates a graph:

```text
Teacher
   │
   │ GRAPH_TRANSFORM
   ▼
WebSocket
   │
   ├──── Student A
   ├──── Student B
   └──── Student C
```

Example:

```json
{
  "type": "GRAPH_TRANSFORM",
  "graphId": "graph_001",
  "rotation": {
    "x": 0.4,
    "y": 1.2,
    "z": 0
  },
  "scale": 1.3
}
```

---

# 28. Phase 15 — Lesson Persistence

Save:

```text
Lesson
 ├── Board state
 ├── Equations
 ├── 3D graphs
 ├── Graph settings
 ├── Notes
 └── Metadata
```

Example lesson:

```text
"Partial Derivatives — Class 12"

Board:
Excalidraw elements

Equations:
f(x,y)=x²+y²

Graphs:
Paraboloid

Annotations:
Teacher notes
```

---

# 29. Phase 16 — API Design

Initial REST API:

```text
POST   /auth/register
POST   /auth/login

POST   /rooms
GET    /rooms/{room_id}
POST   /rooms/{room_id}/join

GET    /rooms/{room_id}/members
PATCH  /rooms/{room_id}/members/{user_id}/permissions

POST   /lessons
GET    /lessons/{lesson_id}

POST   /equations/validate
POST   /graphs/generate
POST   /calculus/differentiate
```

WebSocket:

```text
/ws/rooms/{room_id}
```

---

# 30. Phase 17 — Security

Every protected operation should follow:

```text
User
↓
Room membership
↓
Role
↓
Permission
↓
Action
```

Example:

```text
Student sends BOARD_UPDATE
        ↓
Is user in room?
        ↓
Is user allowed to write?
        ↓
YES → accept
NO  → reject
```

Never trust a role or permission value supplied by the browser.

---

# 31. Phase 18 — Testing

Test:

### Whiteboard

```text
Teacher draws
Student sees drawing
```

### Permissions

```text
Student cannot write
Teacher grants permission
Student can write
Teacher revokes permission
Student cannot write
```

### Highlight

```text
Student highlights
Teacher board remains unchanged
```

### 3D

```text
Teacher creates graph
Students see graph
Teacher rotates graph
Students see rotation
```

### Security

```text
Unauthorized student sends fake WRITE event
Backend rejects event
```

---

# 32. Phase 19 — Performance Testing

Start with:

```text
1 teacher
5 students
```

Then:

```text
1 teacher
10 students
```

Then:

```text
1 teacher
25 students
```

Measure:

```text
WebSocket latency
CPU
memory
message frequency
database load
3D FPS
```

Do not claim scalability until you have tested it.

---

# 33. Phase 20 — Deployment

Development:

```text
Frontend → localhost:5173
Backend  → localhost:8000
Database → PostgreSQL/Docker
```

Production:

```text
                    Internet
                       │
                       ▼
                Frontend Hosting
                       │
                       │ HTTPS
                       ▼
                 FastAPI Server
                       │
             ┌─────────┴─────────┐
             ▼                   ▼
       PostgreSQL            WebSocket
                              Server
```

Make sure the selected backend host supports long-lived WebSocket connections.

---

# 34. Docker Compose

Use Docker for local PostgreSQL.

Example:

```yaml
services:

  postgres:
    image: postgres:16
    environment:
      POSTGRES_DB: mathclass
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
    ports:
      - "5432:5432"

  backend:
    build: ./backend
    ports:
      - "8000:8000"
    depends_on:
      - postgres
```

Run:

```bash
docker compose up -d
```

Then run the frontend:

```bash
cd frontend
npm run dev
```

and backend according to your FastAPI setup.

---

# 35. Git Strategy

Branches:

```text
main
develop

feature/excalidraw
feature/auth
feature/classroom
feature/realtime
feature/permissions
feature/math-editor
feature/3d-graph
feature/calculus
feature/lessons
```

Example:

```bash
git checkout -b feature/excalidraw
```

Commit:

```bash
git add .
git commit -m "feat: integrate Excalidraw whiteboard"
```

---

# 36. Definition of Done

A feature is not complete merely because it works on one laptop.

Use:

```text
Implementation
      +
Unit test
      +
Integration test
      +
Permission test
      +
Error handling
      +
Documentation
```

Example: student write permission is complete only when the backend accepts authorized writes and rejects unauthorized ones.

---

# 37. Recommended 7 Development Sessions

## Session 1 — Whiteboard

Set up:

```text
React
TypeScript
Excalidraw
Git
GitHub
```

Deliverable:

```text
Working Excalidraw inside your application
```

## Session 2 — Classroom

Build:

```text
Home
Login
Dashboard
Create Room
Join Room
```

Deliverable:

```text
Teacher creates room
Student joins room
```

## Session 3 — Real-time

Build:

```text
WebSocket
Room state
Presence
Board synchronization
```

Deliverable:

```text
Teacher draws → student sees it
```

## Session 4 — Permissions

Build:

```text
Roles
Permissions
Write access
Student overlay
```

Deliverable:

```text
Teacher controls who can write
```

## Session 5 — Mathematics

Build:

```text
MathLive
KaTeX
Equation objects
```

Deliverable:

```text
Teacher enters equation → equation appears on board
```

## Session 6 — 3D

Build:

```text
Three.js
Equation parser
Surface generation
```

Deliverable:

```text
z = x² + y² → interactive 3D surface
```

## Session 7 — Integration

Connect:

```text
Teacher
  ↓
Whiteboard
  ↓
Equation
  ↓
3D graph
  ↓
Students
  ↓
Permissions
```

---

# 38. MVP Checklist

```text
[ ] React application
[ ] Authentication
[ ] Room creation
[ ] Shareable room link

[ ] Excalidraw integration
[ ] Pen
[ ] Eraser
[ ] Shapes
[ ] Text
[ ] Undo/redo
[ ] Zoom/pan

[ ] Real-time synchronization
[ ] Student presence
[ ] Student read-only mode
[ ] Teacher write permission
[ ] Permission revocation
[ ] Student highlight layer

[ ] Mathematical equation editor
[ ] Equation rendering
[ ] Equation movement/resizing

[ ] Three.js integration
[ ] Equation → 3D surface
[ ] 3D rotation
[ ] 3D zoom
[ ] 3D pan
[ ] 3D scaling

[ ] Basic calculus visualization
[ ] Partial derivatives
[ ] Tangent plane
[ ] Gradient

[ ] Save lesson
[ ] Load lesson

[ ] Security testing
[ ] Multi-user testing
[ ] Deployment
```

---

# 39. What NOT to Build Initially

Avoid these until the core system works:

- Video conferencing
- Audio calls
- AI teacher
- OCR handwriting recognition
- Automatic theorem proving
- Full symbolic algebra engine
- Mobile apps
- 100+ calculus functions
- Complex CRDT architecture
- Payment system
- Advanced analytics

The first objective is:

> **One teacher + several students + one synchronized mathematical board + controlled writing + basic interactive 3D graph.**

---

# 40. Final Execution Order

```text
Excalidraw
   ↓
Classroom
   ↓
Real-time synchronization
   ↓
Permissions
   ↓
Student annotation
   ↓
Equation editor
   ↓
Three.js
   ↓
Calculus engine
   ↓
Persistence
   ↓
Security + testing
   ↓
Deployment
```

The key design rule is:

> **Excalidraw is the 2D whiteboard engine, not the entire application.**

Keep classroom logic, permissions, mathematics, and 3D visualization as separate modules. This keeps the project maintainable and lets you replace or extend individual components later.

---

## Official Excalidraw References

- Repository: https://github.com/excalidraw/excalidraw
- Developer documentation: https://docs.excalidraw.com/
- Installation/integration: https://docs.excalidraw.com/docs/@excalidraw/excalidraw/installation
- Development guide: https://docs.excalidraw.com/docs/introduction/development

Excalidraw's current documentation confirms that it can be embedded as a React component, while collaboration is implemented by the host application rather than being automatically supplied by the npm package. citeturn331721search1turn331721search2turn331721search0
