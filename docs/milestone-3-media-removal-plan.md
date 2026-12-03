# Milestone 3 — Media Removal Audit and Plan

**Status:** executed.
**Backend removal (M3-02) and frontend removal (M3-03) are complete.** The server
accepts no media event and stores no media state; the client no longer renders or
sends any media control. Calls happen in Google Meet.

**Goal:** remove the app's built-in audio/video/WebRTC functionality. Calls happen
in Google Meet; this app is the shared whiteboard. Whiteboard collaboration,
classroom access, presence, drawing, math, and teacher controls must survive
unchanged.

Classification used throughout:

- **A — Remove:** exists solely for audio/video/WebRTC.
- **B — Preserve:** required for whiteboard collaboration, membership,
  waiting-room access, or teacher controls.
- **C — Inspect/ambiguous:** do not remove until its role is established.

---

## 1. Inventory

### 1.1 Frontend — media-only (A)

| Item | Reference | Notes |
| --- | --- | --- |
| `ClassroomAudioManager` (whole module) | `frontend/src/services/audioRTC.ts` | `getUserMedia` :42, `RTCPeerConnection` :188, `MediaStream` :18-20, peer map :19, pending ICE :24, `enableMic` :32, `disableMic` :60, `syncOnlinePeers` :76, `handleSignal` :93, `dispose` :149 |
| Hardcoded STUN | `frontend/src/services/audioRTC.ts:11-13` | `stun:stun.l.google.com:19302` — the only browser network dependency outside the API and the font CDN |
| `RemoteAudioStream` type | `frontend/src/services/audioRTC.ts:1-4` | imported by `AudioSink` and `ClassroomPage` |
| `AudioSink` / `RemoteAudioElement` (whole file) | `frontend/src/components/Classroom/AudioSink.tsx` | `<audio>` elements bound to remote `MediaStream`s |
| `AudioStateEvent` | `frontend/src/services/websocket.ts:132-140` | `AUDIO_STATE` |
| `HostMutedEvent` | `frontend/src/services/websocket.ts:142-149` | `HOST_MUTED` |
| `RtcOfferAnswerEvent` | `frontend/src/services/websocket.ts:151-159` | `RTC_OFFER` / `RTC_ANSWER` |
| `RtcIceCandidateEvent` | `frontend/src/services/websocket.ts:161-169` | `RTC_ICE_CANDIDATE` |
| Event-union members | `frontend/src/services/websocket.ts:225-228` | |
| `sendAudioState` | `frontend/src/services/websocket.ts:339-345` | |
| `sendHostMuteUser` | `frontend/src/services/websocket.ts:347-353` | |
| `sendHostMuteAll` | `frontend/src/services/websocket.ts:355-361` | |
| `sendRtcSignal` | `frontend/src/services/websocket.ts:363-372` | |
| `BoardSnapshotEvent.audioStates` | `frontend/src/services/websocket.ts:24` | snapshot field |
| Media imports | `frontend/src/pages/ClassroomPage.tsx:4,20` | `AudioSink`, `ClassroomAudioManager` |
| Media state | `frontend/src/pages/ClassroomPage.tsx:82-86` | `isMicOn`, `isMicBusy`, `isSpeakerMuted`, `audioStates`, `remoteAudioStreams` |
| Audio manager lifecycle | `frontend/src/pages/ClassroomPage.tsx:142-150,354` | constructed per socket effect, disposed in cleanup |
| RTC send callback | `frontend/src/pages/ClassroomPage.tsx:144` | `wsClientRef.current?.sendRtcSignal(...)` |
| Snapshot audio hydration | `frontend/src/pages/ClassroomPage.tsx:185-187` | `setAudioStates(event.payload.audioStates)` |
| `AUDIO_STATE` handler | `frontend/src/pages/ClassroomPage.tsx:277-284` | |
| `HOST_MUTED` handler | `frontend/src/pages/ClassroomPage.tsx:286-293` | |
| RTC relay handler | `frontend/src/pages/ClassroomPage.tsx:295-300` | |
| `handleToggleMic` | `frontend/src/pages/ClassroomPage.tsx:426-455` | includes the offline-demo branch |
| `<AudioSink>` render | `frontend/src/pages/ClassroomPage.tsx:854` | |
| Header media props | `frontend/src/pages/ClassroomPage.tsx:840-846` | `isMicOn`, `isMicBusy`, `isSpeakerMuted`, `onToggleMic`, `onToggleSpeaker` |
| Panel media props | `frontend/src/pages/ClassroomPage.tsx:1030,1047,1050` | `audioStates`, `onMuteMember`, `onMuteAllStudents` |
| Mic button | `frontend/src/components/Classroom/ClassroomHeader.tsx:130-151` | "Mic Live" / "Mic Off" / "Connecting…", mic/mic-off SVG |
| Speaker button | `frontend/src/components/Classroom/ClassroomHeader.tsx:153-160` | "Audio On" / "Audio Muted" |
| Header media props | `frontend/src/components/Classroom/ClassroomHeader.tsx:12-18,51-57` | |
| Roster mic badges | `frontend/src/components/Classroom/StudentList.tsx:7,20,98,147` | `micLive` → badge on educator and student rows |
| Mute controls | `frontend/src/components/Classroom/PermissionPanel.tsx:11,17-18,31,37-38,54,92,97,126-128` | `Mute All (n)`, per-student mute, `activeStudentMicsCount` |
| Media CSS | `frontend/src/App.css:1129-1136` | `.perm-tag-mic-live`, `.audio-sink-hidden` |

### 1.2 Backend — media-only (A)

| Item | Reference | Notes |
| --- | --- | --- |
| Allowlist entries | `backend/app/websocket/router.py:77-82` | `AUDIO_STATE`, `HOST_MUTE_USER`, `HOST_MUTE_ALL`, `RTC_OFFER`, `RTC_ANSWER`, `RTC_ICE_CANDIDATE` |
| Teardown audio broadcast | `backend/app/websocket/router.py:237-246` | inside `_cleanup_admitted_connection`; the `LEAVE_ROOM` / `USER_PRESENCE` broadcasts that follow are **B** |
| Snapshot `audioStates` | `backend/app/websocket/router.py:465, 581` | initial snapshot and `BOARD_REQUEST` |
| `AUDIO_STATE` handler | `backend/app/websocket/router.py:819-841` | |
| `HOST_MUTE_USER` handler | `backend/app/websocket/router.py:843-892` | emits `AUDIO_STATE` + `HOST_MUTED` |
| `HOST_MUTE_ALL` handler | `backend/app/websocket/router.py:894-941` | |
| RTC relay handler | `backend/app/websocket/router.py:943-...` | `send_to_admitted_user` relay |
| `_audio_states` store | `backend/app/websocket/manager.py:24` | |
| `get_audio_states` | `backend/app/websocket/manager.py:121-122` | |
| `set_audio_state` | `backend/app/websocket/manager.py:157-161` | |
| `mute_all_audio` | `backend/app/websocket/manager.py:163-174` | |
| Room teardown pop | `backend/app/websocket/manager.py:191` | `_audio_states.pop` inside `clear_room` |
| Member-removal reset | `backend/app/rooms/router.py:773` | `set_audio_state(room.id, user_id, False)` |

### 1.3 Inspect / ambiguous (C) — do not remove

| Item | Reference | Why it is C |
| --- | --- | --- |
| `send_to_admitted_user` | `backend/app/websocket/manager.py:266` | Its only three call sites are media (mute ×2, RTC relay). After removal it is dead code — but confirm no future whiteboard use before deleting; keeping it is harmless. |
| `MEETING_ENDED` event | `frontend/src/services/websocket.ts:95`, `backend/app/websocket/router.py`, `docs/websocket-events.md` §10 | Ends the **session** (invalidates invitations, closes sockets, clears room state). Name implies a call product; rename to a session term in M3, do not remove. |
| `EndMeetingDialog` | `frontend/src/components/Classroom/EndMeetingDialog.tsx` | Same: teacher session control. Rename file/labels later. |
| "End Meeting" / "Meeting Ended" / "Remove … from meeting" / "No students inside the meeting yet" | `ClassroomHeader.tsx:189`, `ClassroomPage.tsx:605,754`, `StudentList.tsx:140,257`, `EndMeetingDialog.tsx:104,136` | Copy only. Behaviour is **B**; labels are M3 cleanup. |
| Google Meet link/copy | none found | No Meet URL or mention exists anywhere in the repo. Nothing to preserve; whether to *add* "join the Meet" copy is a product decision, out of removal scope. |
| `Permissions-Policy` | `backend/app/core/http_hardening.py:150` | Already denies `camera=()`, does **not** deny `microphone`. After removal it should, as hardening. |
| Room "ended" state | `classroomStore.ts` (`markRoomEnded`), `RoomCard` | Session lifecycle — **B**. |

### 1.4 Dependencies, env, deployment

| Area | Finding |
| --- | --- |
| npm packages | No media library. WebRTC is used through raw browser APIs only; `package.json` needs no dependency removal. |
| Python packages | None (`backend/requirements.txt`, `requirements.lock`). |
| Env vars | None. No STUN/TURN/ICE configuration exists — the single STUN URL is hardcoded in `audioRTC.ts`. |
| Docker / compose | Nothing media-specific. |
| CI | Nothing media-specific. |
| CSP | No `connect-src` entry for STUN/WebRTC (ICE is not governed by CSP), so the policy needs no change when media is removed. |
| Stored state | Audio state is in-memory only (`_audio_states`); nothing in `localStorage`. No migration needed. |

---

## 2. Removal plan — safe batches

Ordering keeps every batch independently reviewable and green.

**Batch 1 — backend protocol (server stops offering media)**
1. Delete the six allowlist entries.
2. Delete the three handlers (`AUDIO_STATE`, `HOST_MUTE_USER`, `HOST_MUTE_ALL`) and the RTC relay branch.
3. Delete the audio block in `_cleanup_admitted_connection` (keep `LEAVE_ROOM` and `USER_PRESENCE`).
4. Drop `audioStates` from both snapshot payloads.
5. Remove `_audio_states`, `get_audio_states`, `set_audio_state`, `mute_all_audio`, the `clear_room` pop, and `rooms/router.py:773`.
6. Delete `backend/tests/test_audio_signaling.py`; adjust `test_snapshot_authority.py`.
7. Add regression tests (see §4).

**Batch 2 — frontend**
1. Delete `services/audioRTC.ts` and `components/Classroom/AudioSink.tsx`.
2. Remove the four event interfaces, four union members, three senders, and `audioStates` from the snapshot type.
3. Remove the five state values, the audio manager, the three handlers, `handleToggleMic`, and `<AudioSink>`.
4. Remove the mic and speaker buttons and their props.
5. Remove roster mic badges and all mute controls, plus the `audioStates` plumbing through `PermissionPanel`/`StudentList`.
6. Delete the two CSS blocks.

**Batch 3 — docs and copy**
1. `docs/websocket-events.md`: allowlist, teardown sentence, §13, §14, snapshot payload.
2. `docs/security.md`: line 78 ("audio flags") and the §8 decision row (move from "deferred" to "removed in M3").
3. `README.md`: lines 3, 31-33, 51, 57, 62.
4. Rename meeting copy to session terminology (C items) — may be split into its own commit.

**Batch 4 — hardening**
Add `microphone=()` to `Permissions-Policy` and assert it.

**Batch 5 — verification**
Backend and frontend suites, production build, browser smoke of the core flows
without any mic permission prompt, and a CSP run to confirm no new origins.

---

## 3. Compatibility impact

- **Protocol is breaking.** Removed events now answer `UNSUPPORTED_EVENT` and the
  socket stays open (documented policy), so an old bundle degrades rather than
  crashing: the mic button appears to do nothing and no audio connects.
- **Snapshot shape changes** (`audioStates` gone). Old clients guard with
  `if (event.payload.audioStates)`, so they tolerate the omission.
- **Existing clients must refresh** to drop the media UI. Recommend a hard
  refresh note in the release description rather than a version handshake.
- **No data migration**: audio state was never persisted.
- **Single deploy is safest**: shipping the frontend first is harmless (it simply
  stops sending media events); shipping the backend first leaves old tabs with
  dead buttons. Either way the whiteboard keeps working.

---

## 4. Tests to update or add

| Action | File |
| --- | --- |
| Delete | `backend/tests/test_audio_signaling.py` (the only media test, 1 test) |
| Update | `backend/tests/test_snapshot_authority.py` — drop the `get_audio_states` assertion in the room-teardown test |
| Update | `backend/tests/test_security_hardening.py` — assert `microphone=()` once added |
| Add | Removed events return `UNSUPPORTED_EVENT` and keep the socket open |
| Add | `BOARD_SNAPSHOT` contains no `audioStates` key |
| Add | Host-only guarantees still hold for the surviving host actions (`HIGHLIGHT_CLEAR_ALL`, `MEMBER_REMOVED`, permissions) |
| Add | `Permissions-Policy` denies camera **and** microphone |
| Keep | Presence/`LEAVE_ROOM`/ghost-presence tests in `test_ws_handshake.py` (they use skip-until-target helpers and are unaffected) |

---

## 5. Preserve list

**Whiteboard and drawing:** `BOARD_SNAPSHOT`, `BOARD_REQUEST`, `BOARD_UPDATE`,
`PING`/`PONG`, snapshot authority (epoch / `stateLost` / server version),
board budgets, `WhiteboardSyncController`, `ExcalidrawWrapper`.

**Math:** `EQUATION_CREATED`, `OBJECT_MOVED`, `OBJECT_DELETED`, `EQUATION_*` error
codes, `EquationEditor`/`EquationBoardLayer`/`EquationRenderer`, KaTeX/MathLive.

**Highlights:** `HIGHLIGHT_UPDATE`, `HIGHLIGHT_CLEAR_ALL`, `HighlightOverlay`.

**Presence and membership:** `JOIN_ROOM`, `LEAVE_ROOM`, `USER_PRESENCE`,
`ADMISSION_DECISION`, `WAITING_STATUS`, `MEMBER_REMOVED`, `PERMISSION_CHANGED`,
waiting-room isolation, invitation join, sticky denial, `close_room` teardown.

**Teacher controls:** `PERMISSION_CHANGED` (write/highlight), revoke-all,
admit/deny/remove, `HIGHLIGHT_CLEAR_ALL`, `MEETING_ENDED` (renamed later),
invitation issue/revoke, ownership-based authorization (`require_room_educator`).

**Session lifecycle:** `Room.active`, `markRoomEnded`, `RoomCard` ended state,
`EndMeetingDialog` behaviour.

---

## 6. What this document does not claim

Both halves are gone. The six event types are rejected with `UNSUPPORTED_EVENT`,
`audioStates` is absent from snapshots, no audio state is retained, and the client
no longer ships `AudioSink`, `audioRTC.ts`, the mic/speaker buttons, roster mic
badges, or the mute controls. The session control was also renamed to
`EndSessionDialog` / "End Session" so the UI no longer implies the app hosts a
call, and a persistent note states that calls happen in the user's own meeting
app. The `microphone=()` follow-up listed below has since been closed.

---

## 7. Post-M3 follow-up closure (pre-M4)

The residuals recorded in §1.3 and §4 were verified against the tree and closed
without starting M4 work.

| Residual | Outcome |
| --- | --- |
| `Permissions-Policy` omitted `microphone` | Now `camera=(), microphone=(), geolocation=(), payment=()` (`backend/app/core/http_hardening.py`). `tests/test_security_hardening.py` asserts the exact value, so a dropped or relaxed directive fails. |
| `send_to_admitted_user` dead code | Removed from `RoomConnectionManager`; it had no call sites. `backend/tests/test_websocket_manager.py` keeps it from returning and checks the live send paths survive. |
| Orphaned CSS | `radio-row`, `radio-option`, `role-fieldset`, `icon-remove-btn`, `member-row-header`, `perm-tag-neutral`, `presence-chip` deleted from `App.css` after confirming no static, dynamic, or test reference. `.room-status-pill` shared a selector with `presence-chip` and was kept. |
| Stale header presence count | Presence moved out of `RoomMember.status` into `frontend/src/store/presence.ts`. Roster payloads carry `status: 'away'` for everyone, so any refresh, permission toggle, or admission used to reset live students. Presence is now re-applied whenever roster data enters state. |
| `MEETING_ENDED` name | **Unchanged.** Renaming it is a wire-protocol change and no approved migration plan exists; the event still ends the session. |

`MEETING_ENDED` therefore remains the only intentional leftover from this list.

