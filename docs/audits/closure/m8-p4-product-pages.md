# M8.P4 — Product pages and invitations

## Product changes

- Home keeps the original mathematics backdrop. The foreground uses the M8.P2 workspace palette, typography, surface and control tokens. The preview shows an actual classroom with a graph and equation in both themes. Create room, Join room, Sign in and registration lead to working flows.
- Dashboard puts recent rooms first, with a separate Saved boards view and a shared search field. Room status filtering, owner invitation controls and confirmed deletion are available in the room list. Saved boards retain their open and duplicate actions. Verification appears as a contextual account link.
- Account settings show the signed-in email and verification state, allow editing the display name, and expose the existing send, resend, refresh and sign-out actions. The appearance choice persists on the current browser. The authenticated profile endpoint updates the caller's name only.
- Opening an invite dialog reads the owner-only status. Link creation, regeneration and revocation each require an explicit action. Active link addresses can be shown again while their issuing view still holds the matching token. After a reload or navigation, the status remains visible and previously shared links remain valid. Regeneration explains that it invalidates older links and asks for confirmation.
- Invitation mutations serialize per room and compare the displayed version before changing it. Copy rechecks status and offers a selected-text fallback. Only the token hash is stored in the database, and application audit events carry identifiers. Email restrictions, waiting-room admission and board permissions use the existing server rules.
- The production preview images were captured from the live classroom using a disposable room. Password change, email change, hosted providers and account roles were outside the implementation. Neon and Brevo were left deferred.

## Local verification

| Check | Result |
| --- | --- |
| Frontend unit suite | 1,681 passed across 69 files |
| Frontend lint and production build | Passed. Existing workspace lint and bundle size warnings remained. |
| SQLite backend suite | 1,222 passed, 18 PostgreSQL-specific tests skipped |
| PostgreSQL 16 backend suite | 1,240 passed on an isolated local cluster |
| Migrations | Both backend suites exercised fresh and legacy-schema migrations. The profile and invitation work uses the current schema. |
| Security and regressions | Backend auth, permission, invitation hash and logging tests passed. Backend and mathematics regression probes passed. Production npm audit reported zero known advisories. |
| LAN origin | In-app browser created a link from a loopback-host page using a configured LAN frontend origin. The link showed the same-network notice and rendered Join a room when opened over that address. A second authenticated account reached the waiting room over the LAN and received the board when the host admitted them. |

The browser scenarios verify rendered route identity and cover independent host and participant accounts, a second session for the same host, profile and verification persistence, saved-board duplication and reopening, admission and write permissions, link status across navigation, regeneration, revocation, expiration, and clipboard fallback. The LAN check used the host machine's LAN interface. A second physical device was outside the test environment.

The focused product browser scenario passed all checks, including its eight theme and viewport overflow checks. The focused policy browser scenario passed verification and domain admission checks, and the six landing and dashboard contrast samples exceeded 7:1. In-app browser checks also confirmed that the account theme survives a reload and sign-in reopens the dashboard after sign-out.

Re-verification on `f780bdc` with the dashboard-filter wait: the full browser gate passed 309 of 309 checks, the product scenario passed 16/16 in two consecutive standalone runs, the frontend unit suite passed 1,681 tests in three runs, `tsc -b` and lint exited 0, and the SQLite backend suite passed 1,222 tests with 18 PostgreSQL-only skips.

## Visual evidence

Local screenshots are under [docs/evidence/m8-p4](../../evidence/m8-p4/). They cover Home, Dashboard, Account, Create room, Join room, the active invitation dialog, sign-in and registration at 390, 768, 1280 and 1440 CSS pixels in both themes. The screenshot fixture redacts the disposable invitation credential. Reproduce the matrix with `M8_P4_SCREENSHOTS` pointing to a local directory when running `node e2e/run.mjs`.

Manual review covered the navigation at the narrow breakpoint, the original backdrop around the foreground, both authentic board previews, room and board hierarchy, the account control layout, and invitation URL wrapping. The link field wraps on narrow screens and the modal actions stay within the viewport.

## Hosted validation

The [main branch CI workflow](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/workflows/ci.yml?query=branch%3Amain) runs the backend SQLite and PostgreSQL suites, fresh Compose startup, frontend checks and browser integration. Match the run's head SHA to the pushed M8.P4 commit.

The [first exact-SHA run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/49136594697) passed the backend, frontend and Compose gates. Its browser job stopped when the existing 3D annotation scenario could not find Undo mark in the main rail. The browser harness now exercises the same history action through Board options when the rail is compact and runs the M8.P4 product scenario before the graph scenarios.

The [second exact-SHA run](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/49137161005) passed all 16 M8.P4 browser checks and reached the next 3D assertion. The 3D persistence check now accepts a confirmed autosave when there is no manual Save now action and still verifies the persisted mark through the lesson API.

The [full browser run on the next SHA](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/49137544379) completed 307 of 309 checks. Two existing geometry assertions observed a 44 px viewport displacement between snapshots. The revised assertions measure both snapshots from the observed board or annotation-layer origin, keep the original pixel tolerances, and retain the independent checks for stored coordinates and scene anchoring.

The [geometry rerun](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/49138645796) confirmed that the board origin moved by 44 px while the graph placement itself followed the gesture. The desktop classroom header now stays on a single row as the save controls change width. Annotation browser checks wait for the particular mark to be present in the saved lesson and confirm graph buttons are under the pointer before acting.

The [run on the header fix](https://github.com/anuragyadav0311/interactive-math-teaching-whiteboard/actions/runs/49140093161) (`f780bdc`) passed the backend SQLite, PostgreSQL, Compose, frontend and dependency-drift jobs; its browser job failed after 10 m 16 s. Signed-out access to the repository shows the job list but not the step log, so the failing assertion could not be read from this machine without a GitHub token.

The product browser scenario on `f780bdc` failed intermittently at the dashboard filter check: it typed into the room filter right after a full reload of `/dashboard`, before the room list request had rendered the created room, so the filtered empty state ("No matching rooms") could not appear and the wait timed out. Two of four full-gate runs on this machine stopped there; the scenario passed when run alone. `e2e/product-pages.spec.mjs` now waits for the room row to show the created room before typing the filter; the filtering assertion itself is unchanged.
