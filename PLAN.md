# M8.Q7 — Final product-page refinement and safe room management

## Goal and users

For classroom teachers who host live math sessions and their students. Working means: a signed-out visitor who clicks Create room lands on one central sign-in/register page, signs in, and arrives at the create form with no duplicate login form; a signed-in owner manages every room from a compact three-dot menu with explicit, safe consequences for ending and permanent deletion; and working pages (home, dashboard, account, dialogs) feel calmer under the accepted Q6 design system.

## Scope

In scope:
- One central auth journey for Create room and invitation joins, with validated same-origin continuation and safe back/forward.
- Owner-only room action menu on the dashboard: Open, Share invitation, Room access, End session, Delete permanently.
- B-17 explicit deletion consequences (room + saved lesson + stored image files) and Q3-safe termination before deleting an active room.
- Targeted visual refinement under existing Q6 tokens; softer mathematical backdrop; softer light surfaces; remove developer-facing copy and inconsistent labels.
- Invite-origin honesty and pending/success/expiry/denial/retry states in invite and room-access dialogs.
- Tests, screenshots in both themes at mobile/desktop, defect register, closure report.

Out of scope:
- Product rename or new promotional imagery; new features beyond the above; redesign from scratch; changing MathLive/KaTeX; backend schema migrations (not needed); M9.

## Architecture

- Frontend: React + Vite, History router (`frontend/src/router/routes.ts`), `navigateTo` with pushState. Login already supports `?next=`; continuation validation lives in one helper used by Login.
- Auth boundary: `ClassroomProvider` owns session state; create/join submit handlers route signed-out users to `/login?next=<encoded same-origin path>`. No guest login form under the hero.
- Backend: FastAPI + SQLAlchemy. `DELETE /rooms/{room_id}` stays ended-only (no bypass). The dashboard runs the existing Q3 lifecycle sequence (`prepare END` → `confirm END`, using `discard_unsaved` only after an explicit UNSAVED_WORK guard and user acknowledgement) before deleting an active room. Lesson and LessonFile rows cascade from `rooms.id` via FK (`ON DELETE CASCADE`), so no migration is needed.
- Dashboard dialogs: existing `ShareRoomDialog` and `RoomPolicyDialog`, plus new end-session and delete dialogs; one shared owner action menu using `IconMenu`.
- Design direction: existing Q6 tokens in `App.css`; no new palette. Design brief:
  - Who: teachers hosting live math lessons, on phone or laptop.
  - Job of each screen: home convinces and starts; auth gets in once; dashboard manages rooms without surprises; account keeps profile/settings quiet.
  - Mood: calm, precise, trustworthy.
  - Direction: Q6 accepted product-led workspace with soft ink-paper surfaces and low-intensity math backdrop.
  - Memorable: the math backdrop receding behind crisp working surfaces, and destructive dialogs that state consequences plainly.

## Risks and assumptions

- Assumption: ending an active room from the dashboard cannot know live client state; it uses the server guard (UNSAVED_WORK) and only discards after explicit user acknowledgement. The saved board is preserved.
- Assumption: deleting an active room requires explicit acknowledgement for ending and permanent deletion; no backend bypass is added.
- Risk: stale dashboard room state after another tab changes lifecycle; handled by refetching rooms and surfacing 409s as retryable messages.
- Hosted CI/push depends on GitHub credentials available to this workspace; if unset, recorded as pending with exact command.

## Phase 1: Central auth, safe room management, visual refinement

Goal: ship the complete Q7 slice across routes, dashboard APIs/UI, dialogs and styling, verified end to end.

- [x] Signed-out `/create` and `/join` route to the central `/login?next=…`; no duplicate hero+login page; continuation is same-origin validated (no open redirects, no auth loops); invitation context survives sign-in; browser back/forward stays coherent.
- [x] Owner-only three-dot room menu on the dashboard with Open, Share invitation, Room access, End session (active), Delete permanently (ended, and active via Q3-safe end flow); unauthorized actions hidden.
- [x] B-17 deletion dialog states room, saved lesson and stored image files are removed; explicit confirmation; archive/saved-board behaviour presented separately; stale/repeated requests handled.
- [x] Targeted visual refinement: softer backdrop on working pages, softer light surfaces, home headline spacing, dashboard header/rows, account heading/settings, consistent nav/active states, forms/buttons/destructive dialogs, loading/empty/error states, verification notice placement, invite/room-access dialog states, remove developer-facing terminology and inconsistent labels.
- [x] Invite links use configured reachable origin when set, loopback explained honestly, CORS/WS origin validation unchanged.
- [x] Tests updated/added, browser + e2e checks on production preview in both themes at 390/1280, defect register + `docs/audits/closure/m8-q7-product-refinement.md` written, committed.

Acceptance: A signed-out visitor on Home → Create room reaches `/login?next=%2Fcreate`, signs in once and sees the create form; a signed-out invite link round-trips through sign-in back to the invitation. An owner sees a three-dot menu per owned room; students/non-owners do not. Active-room Delete permanently ends through the safe flow and removes room+lesson+files; ended-room delete removes them after explicit confirmation; another account's room is untouched. Screenshots at 390 and 1280 in light/dark show softer backdrop and no overflow.
