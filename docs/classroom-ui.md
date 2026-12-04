# Classroom workspace UI

Behaviour contract for the classroom chrome introduced in M4 Batch 02. Scope is
deliberately narrow: **how the workspace is organised and dismissed**, not how the
board works. Board sync, permissions, and the WebSocket protocol are unchanged.

Roadmap basis: M4 — "reduce clutter, clarify roles and controls, improve
responsive layout, keyboard navigation, focus, labels, and contrast", plus the
progressive-disclosure rule in the simplification strategy ("place session/access
controls … in clearly labeled secondary panels or menus; make teacher-only
controls visibly distinct").

## Header control model

The header keeps three primary controls and discloses the rest.

| Control | Audience | Notes |
| --- | --- | --- |
| Students (online/admitted) | everyone | Toggles the roster; carries the "N waiting" chip for educators. Online count comes from `store/presence.ts`, never from the HTTP roster. |
| Session ▾ | educators only | Labelled disclosure holding the teacher-only session actions. Not rendered at all for students. |
| Leave | everyone | Direct navigation back to `/dashboard`. Students have no Session menu, so this must stay primary. |

Inside **Session**:

- `Share invite link` — opens the share dialog (issues/rotates the invite URL).
- `End session` — opens the end-session confirmation. Only present while the room
  is still active.

The rule lives in `buildSessionActions()` (`components/Classroom/classroomChrome.ts`)
so it is asserted without a DOM: an educator on an active room gets both actions,
an educator on an ended room gets only sharing, and a student gets none.

**Why this replaced peer buttons:** Share Link and End Session previously sat in
the header next to Students and Leave, so the educator saw four peer buttons plus
the sync pill and role badge. They now sit behind one labelled disclosure, which
is what the roadmap asks for.

## Roster panel

The panel is the existing `PermissionPanel` — no second roster, no duplicated
permission logic. Only its framing changed.

| Viewport | Behaviour |
| --- | --- |
| ≥ 901 px | Docked column beside the board, **open on first load**. |
| ≤ 900 px | Absolute overlay over the board (`App.css` media query), **closed on first load**, with a backdrop. |

The 901 px boundary mirrors the existing CSS breakpoint; `SIDEBAR_DOCKED_MIN_WIDTH`
in `classroomChrome.ts` documents the coupling. Opening the panel by default on a
narrow screen used to hide the board the teacher had just created.

Dismissal paths (all three exist so the panel is never a dead end):

1. **Close button** in the panel header (`aria-label="Close participant panel"`).
2. **Backdrop** — mouse dismissal for the overlay; decorative and `aria-hidden`,
   since keyboard users have the other two paths.
3. **Escape** — only while the panel is an *overlay*. On wide screens Escape is
   left to Excalidraw, which uses it to cancel the current draw. Escape is also
   ignored while a modal dialog is open, so the dialog keeps ownership.

Every dismissal returns focus to the Students toggle, so keyboard users are never
stranded on a removed element.

## Join policy and email verification

Two surfaces were added for the optional domain restriction. Both are quiet by
design: an unverified account can use everything except a room that chose to
limit itself.

| Surface | Where | Who sees it |
| --- | --- | --- |
| **Who can join?** (create form) | Home page, under the room name | Anyone creating a room. The restricted option is disabled, with a reason, when the server cannot confirm addresses. |
| **Who can join** (roster panel) | `PermissionPanel`, under *Share Invite Link* | The host, while the room is live. Opens `RoomPolicyDialog`. |
| **Confirm your email address** | Dashboard, above the room list | Signed-in, unverified accounts on a server that can send mail. Dismissible with *Not now*. |
| **`/verify-email?token=…`** | Its own route | Anyone opening a link. The token stays in the query string, never in the path, so it cannot end up in a shared screenshot of the address bar. |

The policy dialog reports `admitted_outside_policy` rather than acting on it:
people already in the room keep their access when a host tightens the rule, and
the host decides whether to remove anyone. The roster flags the two facts a host
needs (`email_verified`, `domain_matches_policy`) on each row, and only for the
host.

Verification is deliberately not a modal, not a banner across the board, and not
a blocker. It is one card that can be dismissed, because the product works
without it.

## Keyboard map

| Key | Where | Effect |
| --- | --- | --- |
| `Tab` (first press) | any page | Reveals the **Skip to main content** link, which moves focus to `#main-content`. |
| `Tab` / `Shift+Tab` | everywhere | Standard order; the disclosure panel follows its toggle in DOM order. |
| `Enter` / `Space` | Session button | Opens/closes the session actions. |
| `Escape` | Session menu open | Closes the menu, returns focus to the Session button. |
| `Escape` | Roster overlay open (≤900 px) | Closes the panel, returns focus to the Students toggle. |
| `Escape` | Any modal dialog | Closes the dialog (native `<dialog>` behaviour, unchanged). |
| `←` `→` `↑` `↓` | Graph move handle (focused) | Nudges the card 8 px; `Shift` makes it 24 px. |
| `←` `→` `↑` `↓` | Graph resize handle (focused) | Resizes by 8 px; `Shift` 24 px, clamped to the minimum size. |
| `Cmd/Ctrl+Z` | Focus inside a graph card | Undoes that graph's last change **only**. The event is swallowed before Excalidraw's document-level handler sees it, so a graph undo never reverts a stroke and a board undo never reverts a graph. |
| `Cmd/Ctrl+Shift+Z`, `Cmd/Ctrl+Y` | Focus inside a graph card | Redoes that graph's last change. |
| `←` `→` `↑` `↓` | Graph plot (focused) | Moves the inspection cursor in data space and runs the same hit test as the pointer. A viewer with no write permission keeps this path: their card is click-through, so it is the only one they have. |
| `Enter` / `Space` | Graph plot (focused) | Pins the coordinate under the cursor. |
| `Escape` | Graph plot (focused) | Clears the cursor and the pinned coordinate. |
| `Enter` | Annotation label input | Commits the label. |
| `Escape` | Annotation label input | Discards it. |

A read-only card's plot is still a tab stop, because reading a coordinate is not a
write. Drawing mode is the one state that removes it from the tab order, since the
annotation layer takes the pointer and the keys.

Focus rings come from one global `:where(a, button, input, select, textarea, summary,
[tabindex]):focus-visible` rule (3 px `#4f46e5`, 2 px offset), so every interactive
surface shows a ring without per-component styling. The only `outline: none`
suppressions are the programmatic `<main>` target and the MathLive field, both
asserted by `src/a11y.test.ts`.

## Contrast

Measured on the rendered pages, not inferred from source: `/`, `/login`, and
`/dashboard` have **zero** WCAG AA failures; the classroom has zero failures in
app-owned UI. The 10 remaining failures are Excalidraw's own keybinding hints and
canvas hint text (1.98:1), which are third-party styles inside the board engine —
restyling them would mean overriding Excalidraw internals, so they are documented
rather than changed.

## Intentionally not in this batch

- **Excalidraw's `main-menu-trigger`** has no accessible name; that is upstream
  markup. Every app-owned control on the classroom page does have one.
- **Auto-closing the roster after admitting** on narrow screens. The teacher can
  dismiss it in three ways, which is the gap that was fixed.
- **Frontend component test harness** — no jsdom/testing-library setup, so chrome
  and accessibility rules are covered by pure-function tests, source guards, and a
  real-browser run rather than rendered component tests.
- **The "voice and video happen in your own meeting app" note** is unchanged; it is
  product copy pending a decision, not a defect.

## Empty, loading, and error states

Unchanged by this batch: the waiting room, removed-from-room, session-ended, and
join screens keep their existing explicit copy. The roster keeps its empty state
("No students in this session yet") and its waiting-room group with per-student
Admit/Decline. Students never see the roster, the board, or teacher controls
before admission — that gate is enforced server-side and was not touched.

## Intentionally not in this batch

- **Global focus system** — only the new chrome controls are styled. A site-wide
  `:focus-visible` pass across tool pills, nav links, and form controls is still
  open.
- **Skip link** — nav and header still precede the board for screen-reader users.
- **Contrast measurement** — no rendered-page audit has been run; the earlier
  static sweep produced only parsing artifacts, not real violations.
- **Auto-closing the roster after admitting** on narrow screens. The teacher can
  now dismiss it in three ways, which is the gap that was fixed.
- **Frontend component test harness** — this repo has no jsdom/testing-library
  setup, so chrome rules are covered by pure-function tests plus a browser run.
