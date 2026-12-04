# PRE-M8.2 — role-neutral accounts and general room hosting

The product is a general-purpose collaborative mathematics workspace, not a
classroom. Anyone can register, create a room, invite people, and collaborate.
There is no permanent teacher or student identity: authority belongs to a room,
and the account that creates a room is its host.

Commits: `ae05835` (the batch), `018f201` (copy pass). Both pushed to
`origin/abhijai`; CI green on both.

## 1. The authorization model, before and after

### Before

Two independent sources of authority, one of them wrong:

| Question | Answered by |
| --- | --- |
| May this account create a room? | `users.role == "EDUCATOR"`, checked in `POST /rooms` |
| May this account host *this* room? | `Room.owner_id == user.id`, via `require_room_educator()` |
| May this account write on the board? | `room_members.role == "EDUCATOR"` **or** `can_write` |
| May this account use the laser? | `room_members.role == "EDUCATOR"` **or** `can_highlight` |

The first and third rows are the problem. Registration hard-coded
`role="STUDENT"`, so creating a room required an administrator to provision a
teacher account first. More seriously, `can_member_write()` short-circuited on
the *member row's* label: any row labelled `EDUCATOR` could write and use the
laser regardless of `can_write`, and that label was writable through the
database, the CLI, and `lessons/service.py`'s duplicate-room path.

### After

One source of authority, per room:

| Question | Answered by |
| --- | --- |
| May this account create a room? | any authenticated account |
| May this account host *this* room? | `Room.owner_id == user.id`, via `require_room_host()` |
| May this account write on the board? | `can_member_write(room, member)` = admitted **and** (owner **or** `can_write`) |
| May this account use the laser? | `can_member_highlight(room, member)` = admitted **and** (owner **or** `can_highlight`) |

Consequences, all pinned by tests:

- Any account can create a room and becomes its owner and host.
- Hosting one room grants nothing in anyone else's room: every host action is
  authorized against the room in the path.
- The same account can host one room and be an ordinary participant in another.
- A participant is an admitted member who is not the host.
- Host status is a property of the membership, not of the account. It is
  reported on the wire as `is_host`, computed as `member.room.owner_id ==
  member.user_id`.

## 2. Every role dependency: removed, retained, or replaced

### Removed

| Location | What it was |
| --- | --- |
| `auth/schemas.py` | `UserRole = Literal["EDUCATOR", "STUDENT"]`; `UserResponse.role` |
| `auth/security.py` | the `"role"` claim in the JWT payload |
| `auth/router.py` | `role="STUDENT"` on registration; role in the `login_succeeded` audit line |
| `rooms/schemas.py` | `RoomMemberResponse.role: UserRole` |
| `rooms/router.py` | the `current_user.role != "EDUCATOR"` gate on `POST /rooms` |
| `permissions/service.py` | the `member.role == "EDUCATOR"` short-circuit in both predicates |
| `permissions/service.py` | `require_room_educator` (renamed to `require_room_host`) |
| `lessons/service.py` | `role="EDUCATOR"` on the duplicate room's owner row |
| `cli.py` | role assignment; the command is now `provision-account` |
| `frontend/src/types/permissions.ts` | `UserRole`, `DEFAULT_STUDENT_PERMISSIONS`, `EDUCATOR_PERMISSIONS` |
| `frontend/src/types/classroom.ts` | `UserSession.role`, `RoomMember.role` |
| `frontend/src/store/*` | `switchRolePreview`, `JoinRoomInput.role`, role in `updateSession` |
| `frontend/src/store/lessonPersistence.ts` | role in `canPersistLesson` (now `{isAuthenticated, isOwner}`) |

### Retained, and why

| Location | Status |
| --- | --- |
| `users.role` | **legacy, non-authorizing.** Migration 0004 rewrites every value to `MEMBER`. Nothing reads it. Retained because dropping it destroys data (section 3). |
| `room_members.role` | **legacy, non-authorizing.** Same treatment. |
| `provision-teacher` (CLI alias) | kept so existing scripts keep working; it assigns no role. |
| `StudentList.tsx`, `StudentRowMenu.tsx`, `studentName`/`student` locals, the `classroom` route name | internal identifiers. Renaming them would churn the diff without changing behaviour. |

A test writes `EDUCATOR` directly onto a non-owner's `room_members.role` and
onto `users.role` and proves it confers nothing
(`test_role_neutral_hosting.py::test_a_legacy_role_value_no_longer_controls_authorization`).

## 3. Migration 0004: data-only, on purpose

`0004_role_neutral_accounts` performs **no DDL**:

```python
def upgrade() -> None:
    op.execute("UPDATE users SET role = 'MEMBER'")
    op.execute("UPDATE room_members SET role = 'MEMBER'")
```

The first design dropped both columns. It was abandoned because of what was
observed on a seeded legacy database:

```
before: users 3, rooms 2, members 4, lessons 1
after:  users 3, rooms 0, members 0, lessons 0
```

SQLite implements `ALTER TABLE ... DROP COLUMN` by rebuilding the table, and
rebuilding `users` fires the `ON DELETE CASCADE` foreign keys on
`rooms.owner_id` and `room_members.user_id`. Every room and every membership was
deleted.

Evidence that the shipped migration preserves everything
(`test_migrations.py`):

- `test_role_neutral_migration_keeps_every_row` — users, rooms, room_members and
  lessons all survive; both labels become `MEMBER`.
- `test_role_neutral_migration_downgrade_reconstructs_labels_from_ownership` —
  downgrade rebuilds `EDUCATOR`/`STUDENT` from `rooms.owner_id`, so the schema
  round-trips.
- `test_existing_accounts_can_still_sign_in_after_the_migration` — the scrypt
  hash still verifies, `token_version` is preserved (no session is revoked by the
  upgrade), and the label becomes `MEMBER`.

Because a data-only revision has no schema footprint, `detect_revision()` cannot
tell it from its parent. `migrations.py` gained an explicit allow-map:

```python
DATA_ONLY_REVISIONS = {"0004_role_neutral_accounts": "0003_lesson_files"}
```

`ensure_current()` consults it instead of raising `SchemaMismatch`. Teaching
`detect_revision()` to sniff the role data was tried first and rejected: it broke
the fresh-process probe in `test_lesson_restart`.

## 4. Files changed

57 files in `ae05835`, 7 in `018f201`.

- **Backend (13 app files)** — `auth/{router,schemas,security}`, `cli`,
  `database/{models,migrations}`, `lessons/{router,service}`, `permissions/service`,
  `rooms/{router,schemas}`, `websocket/router`, plus `alembic/versions/0004`.
- **Backend tests (9)** — new `test_role_neutral_hosting.py` (13 tests); updated
  `test_migrations.py`, `test_websocket.py`, `test_access_policy.py`,
  `test_auth.py`, `test_auth_hardening.py`, `test_rooms_permissions.py`,
  `api_helpers.py`, `lesson_probe.py`.
- **Frontend (26)** — types, services, store, 6 classroom components, 4 pages,
  the whiteboard wrapper and toolbar, and 7 test files. New
  `store/roleNeutral.test.ts` (11 tests).
- **Browser (5)** — new `e2e/hosting.spec.mjs` and `e2e/lib/pageHelpers.mjs`;
  `e2e/run.mjs` and `e2e/lib/stack.mjs` lost the teacher-provisioning step;
  `e2e/README.md` updated.
- **Docs** — `docs/security.md` (role-neutral accounts, host-only actions, board
  permissions, the snapshot contract) and this report.

## 5. Security properties and the tests that hold them

`backend/tests/test_role_neutral_hosting.py` (13 tests) pins:

1. any account creates a room and becomes its host;
2. two accounts each host their own room, independently;
3. a host of one room is refused admit, deny, permission change, blanket revoke,
   end and delete in another host's room, and cannot revoke that room's
   invitations;
4. a host can run their own room, and a blanket revoke leaves their write intact;
5. `PATCH .../permissions` refuses to revoke either flag from the host (400 each);
6. a waiting participant cannot read the roster (403);
7. admission grants the laser and not writing;
8. no self-escalation;
9. raising a hand grants nothing;
10. registration needs no role and no institutional domain, and `role` is absent
    from `/auth/me`;
11. a legacy `EDUCATOR` label confers nothing;
12. invitations require the host;
13. the host can deny an access request.

`test_auth_hardening.py` keeps its impostor test and strengthens it: with a
granted flag, `can_member_write(room, impostor)` follows the flag while
`can_member_write(room, owner)` stays true even with `can_write=False`.

`test_websocket.py` adds
`test_reconnect_snapshot_recovers_a_permission_granted_while_offline`, which
grants writing with no participant socket open, then connects and asserts both
the snapshot's `viewer` block and a real accepted `BOARD_UPDATE`.

`frontend/src/store/roleNeutral.test.ts` (11 tests) pins the client half:
membership not the account carries authority; a host is admitted with host
permissions; a participant starts waiting with participant defaults; the same
account has different standing in different rooms; permission objects are never
shared; storage written before the change is read by ownership and ignores a
stale label; the snapshot's viewer block is adopted verbatim and never invents a
member.

Authentication was not weakened to simplify the UI: password hashing (scrypt),
token revocation (`token_version`), session expiry and single-use WebSocket
tickets are untouched, and no endpoint lost an authorization check.

## 6. Browser evidence

`e2e/hosting.spec.mjs`, two isolated Chrome browser contexts, 12 checks:

1. a brand-new account registers with no role and no institutional email
2. the account that creates a room is its host — badge reads "Host · Full board"
3. the host can issue an invitation link (from the real share dialog)
4. a second account registers independently
5. an invitation puts the participant in the waiting room, with no board
6. the host sees the access request
7. only the host can admit, and the roster reflects it
8. admission opens the board for the participant, without a reload
9. admission grants the laser but not writing — "Participant · View only"
10. the host can grant writing permission
11. the participant receives the grant live — "Participant · Can edit"
12. the participant is not offered host controls

**A real bug was found and fixed here, not papered over.** Check 11 failed in
about three runs out of eight. Instrumenting the connection manager showed the
grant broadcast going to a room that no longer contained the participant: the
UI unlocks on the *REST* response from `/admit`, which can be a moment before
the new socket is registered, so a `PERMISSION_CHANGED` inside that gap reached
nobody and the badge stayed stale.

The fix is in the product, not the test: every `BOARD_SNAPSHOT` now carries a
`viewer` block — the server's own answer about the connection receiving it,
computed by the same helpers that authorise the events — and the snapshot is
sent *before* the socket joins the broadcast set. A missed frame is therefore
recovered on connect, and a frame that does arrive can never be overwritten by
an older snapshot. After the fix: six consecutive full runs, 26/26 each.

## 7. Results

| Gate | Result |
| --- | --- |
| `pytest` (backend) | 388 passed |
| `vitest run` (frontend) | 665 passed, 45 files |
| `tsc -b --force` | clean |
| `oxlint` | 1 warning, pre-existing (`wsClientRef` immutability in `ClassroomPage.tsx`) |
| `npm run build` | clean (chunk-size advisory only) |
| `node e2e/run.mjs` | 26/26 checks, six consecutive runs |
| CI `47402471626` (ae05835) | backend, frontend, browser, drift — all green |
| CI `47402944381` (018f201) | backend, frontend, browser, drift — all green |

## 8. Remaining compatibility issues

- **Two dead columns.** `users.role` and `room_members.role` remain in the schema
  and are written by nothing that matters. Removing them needs a migration that
  rebuilds both tables *with* their foreign keys recreated afterwards, or a
  SQLite-independent strategy. Doing it inside this batch would have meant
  risking the data it was meant to preserve.
- **`provision-teacher` still exists** as a CLI alias. It is documented as
  deprecated, and it grants nothing, but it is still the name in older runbooks.
- **Docstrings and internal identifiers** still say student/teacher in places
  (`lessons/router.py`, `graphs/*`, `websocket/manager.py`, the `classroom` route
  name, `StudentList`/`StudentRowMenu`). They describe history or name a
  component; none of them affects behaviour.
- **Optional email-domain restriction** was explicitly out of scope for this
  batch. There is no domain check anywhere today, so nothing needs removing when
  that work starts.
- **The `viewer` block is additive.** An older client that ignores it keeps
  working; it simply does not get the reconnect recovery.
