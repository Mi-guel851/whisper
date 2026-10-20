# Call logs inside the conversation — web and native

Date: 2026-10-21. Scope: `app/chat/[conversationId]/page.tsx`,
`components/chat/CallEntryRow.tsx`, `lib/calls/*` (web) and
`whisper-native/app/conversation.tsx`, `whisper-native/lib/calls/*`,
`whisper-native/lib/push.ts`, `whisper-native/lib/missedCallActions.ts`,
plus one migration: `supabase/migrations/202610210001_call_type_and_timeline.sql`.

This sheet separates **what was executed** from **what was only read**. The
call engine itself is unchanged: it already reserved rows through
`start_call_log` / `end_call_log`, and that part was not rebuilt.

---

## 1. What was already true, and what was missing

The record already existed. `public.call_logs` is written by a single definer
RPC at the start of a call and settled by another at the end, the timeline on
both platforms already read it, and RLS already limited it to the two
participants. Rebuilding any of that would have been a second source of truth.

Three real gaps were left, and all three made the card say something untrue:

| Gap | Consequence |
| --- | --- |
| No call kind on the row | A call where someone turned their camera on was rendered "Voice call" on both platforms. There was no way to be right later: the row is the record. |
| The web timeline requested the **oldest** 120 calls | Past the 120th call, the calls a user most needs (the recent ones) were the ones that silently vanished. |
| The duration was `mm:ss`, and "Call back" dialled straight past the seven-day rule | `12:34` next to a time of day reads as another timestamp; a locked callback produced a refusal toast instead of the reason. |

Everything below is about closing those, not replacing the log.

---

## 2. Lifecycle and persistence

```
caller                                   database                                  callee
  │  start_call_log(call_id, conv)          │                                        │
  │────────────────────────────────────────►│ insert(ringing, call_type='audio')      │
  │                                         │  on conflict (call_id) do nothing      │
  │                                         │  (a retry replays; it cannot double)   │
  │◄──────── {status,id,call_id,replayed} ──│                                        │
  │  offer {callId} over the call topic ────┼───────────────────────────────────────►│
  │                                         │                                        │
  │  (camera on) set_call_video(call_id)    │  audio → video, live calls only        │
  │────────────────────────────────────────►│  participant only, once                │
  │                                         │                                        │
  │                                         │◄──────── end_call_log(call_id,'answered')
  │                                         │  answered_at = now() (first answer)    │
  │                                         │                                        │
  │  end_call_log('completed')              │                                        │
  │────────────────────────────────────────►│  ended_at = now(), status = completed  │
```

* **One call, one row.** `call_id` is the client-minted session id, unique
  (`call_logs_call_id_key`). Both ends finalize the same row: the caller sends
  `callId` in the offer, the callee adopts it (`incomingCallId`), and the
  engine finalizes a call id at most once (`finalizedCallIds`).
* **Only the database writes.** `revoke insert, update, delete on table
  public.call_logs from public, anon, authenticated` (202609100006). The two
  legacy fallbacks in the engine exist only for a database that has not run
  the migrations, and neither can write `answered_at` or `call_type`.
* **Only a participant can change the kind**, only while the call is
  `ringing` or `answered`, and only `audio → video`. A finished call keeps the
  type it ended with.
* **Durations are the connected interval** (`answered_at → ended_at`). Rows
  written before `answered_at` existed get no duration at all — an absent
  number is honest, an invented one is not.
* **Nothing is cached locally.** Reopening the app, signing out and back in, or
  switching device re-reads the same rows, so the history is identical
  everywhere.

### Per-participant wording (executed, `tests/call-log-cards.test.mjs`)

| `status` | caller sees | recipient sees |
| --- | --- | --- |
| `completed` / `answered` | Outgoing · the connected duration | Incoming · the connected duration |
| `missed` / `expired` | No answer | Missed (red) |
| `declined` | Declined (red) | You declined |
| `canceled` | Cancelled | Cancelled (not "missed" — the caller ended it) |
| `busy` | Busy | You were busy |
| `failed` | Couldn't connect (no duration) | Couldn't connect (no duration) |
| `ringing` (live) | Calling… | Ringing… |
| `ringing` past its window | No answer | Missed |

---

## 3. The card

Both platforms render the same four facts, from the same formatter contract
(`lib/calls/callFormat.ts` and its native twin):

```
┌──────────────────────────────────────────────┐
│ ( 🎥 )  Video call                 [ Call back ] │   outgoing → right
│         Missed · 9:41 PM                        │
└──────────────────────────────────────────────┘
```

* **icon** — `videocam` for a video call, `call`/`call-outline` for a voice
  call, with a small up/down arrow for direction (outgoing right, incoming
  left, both platforms).
* **title** — "Voice call" / "Video call", from `call_type`.
* **status** — one word: Missed, No answer, Declined, You declined, Cancelled,
  Busy, Couldn't connect, Calling…
* **duration** — connected time only, as a sentence: "12 min 34 sec",
  "47 sec", "1 hr 5 min". Never the ring.
* **time** — the start time in the reader's own clock format.
* **action** — Call back (unanswered incoming calls inside an accepted
  friendship), or Details. The body opens **Details** on both platforms: the
  exact server timestamps (started / answered / ended), the outcome, and the
  duration or "Not connected". The compact line never has to be taken on
  trust.
* **colour** — red only for a call nobody answered; green for a connected
  call; neutral for cancelled/busy/declined-by-you. The card is a solid
  `--theme-surface-solid` surface (opaque in both themes, per the overlay
  rules in `globals.css`), not a gradient floating over live content.
* **size** — `max-w-[86%]` on a phone, `sm:max-w-[68%]` on a wide screen; the
  native card is `maxWidth: "86%"`. Two lines, no wrapping titles.

### Web

`components/chat/CallEntryRow.tsx` is still a row inside the existing
timeline: the chat page merges `call_logs` rows into `visibleTimeline` as
carrier `Message`s with a stable id (`call:<row id>`), sorted by
`started_at` with the id as a tie-break. Realtime (`postgres_changes` on
`call_logs`, filtered to the conversation) writes into the same id-keyed map,
so an echo of an already-rendered row is a structural no-op. The initial read
is the newest 120.

### Native

`app/conversation.tsx` keeps its `CallLogRow` inside the FlatList: same
`callEntries` map, same realtime refetch (`CALL_LOG_LIMIT = 200`, newest
first), same ids as keys. The details panel expands in place with the
`LayoutAnimation`-free, restrained default; nothing about the call surface,
the ring, the audio routing or the notification path was touched.

---

## 4. Call back and the seven-day rule

The rule is the server's (`start_call_log` raises `WH100`). The client side is
a courtesy layer that now exists in all three places a call can start from:

* the thread header (already),
* the card in the timeline (new: the callback is rendered locked, and the
  lock states the real progress),
* the missed-call notification action (new: the gate is read before the
  engine dials, and a refusal leaves the notification in place).

When the gate cannot be read (RPC missing, offline, still loading) the call is
attempted and the server decides — an unreachable truth must not mute a
working feature.

---

## 5. Notifications: what changed here

| Change | Why |
| --- | --- |
| Missed-call notification gained a **View** action (Call back / View / Mark as read) | View is navigation, Call back is a call, Mark as read is a write. Three different jobs, and the shade is not a place to expect people to know that tapping the body opens the thread. |
| `detachNotifications()` now dismisses presented alerts and clears the stored tap | It used to clear only the badge. Turning chat pushes off (or leaving the account) left every already-delivered alert in the shade — on a signed-out device, that is the previous person's messages still readable on the lock screen. |
| Call back from the shade reads the seven-day gate first | A button that dials into a refusal and then shows a toast is a worse answer than one that says how many mutual days are missing. |

The View action resolves to the generic navigation path (which validates the
conversation id before it becomes a route parameter). It is deliberately not
routed through the action router: nothing is written, so there is nothing to
authorize beyond the read that opening the thread already does.

---

## 6. What was run

| Check | Command | Result |
| --- | --- | --- |
| Web types | `npx tsc --noEmit` (repo root) | **0 errors** |
| Web production build | `npm run build` | **succeeded**, all routes compiled (44 s) |
| Web test suite | `npm test` | **green** (exit 0; includes the new `tests/call-log-cards.test.mjs`) |
| Web SQL checks | `npm run test:sql` | ran the new check against PGlite — **14/14 assertions** |
| Native types | `npx tsc --noEmit` (`whisper-native/`) | **0 errors** |
| Native tests | `npm test` | **638 tests, 633 pass, 5 fail** |
| Call formatter (native) | `node --experimental-strip-types --test tests/call-log-format.test.mjs` | **9/9** |
| Call card wiring (native) | `… tests/call-log-cards.test.mjs` | **9/9** |
| Notification actions (native) | `… tests/notification-actions.test.mjs` | **12/12** |

The five native failures are pre-existing and unrelated: the coin wallet
gradient and four hero-layout measurements (`not ok 55, 106, 108, 110, 112`).
They are not touched by this change and were not edited to pass.

### The executed SQL check

`tests/sql/call-log-cards.check.mjs` builds the real `call_logs` shape in an
in-process Postgres (PGlite), seeds a pre-migration call, applies the
migration **twice**, and then, as different identities:

1. a pre-existing row survives as `call_type = 'audio'`; new rows default to
   it; the check constraint refuses a third kind;
2. the caller marks a live call as video; the second write is a no-op; the
   callee reads the same fact; the row carries it;
3. a finished call cannot be relabelled by a late packet;
4. an outsider gets the same `Call not found` as an unknown id; a signed-out
   caller gets `Not authenticated`; `authenticated` may execute the RPC and
   `anon` may not;
5. `call_logs_timeline_idx` exists and is `(conversation_id, started_at DESC,
   id)`.

Run it with `npm i --no-save --no-package-lock @electric-sql/pglite && npm run
test:sql` (the check skips with a clear message when PGlite is absent).

---

## 7. Requirement matrix

`PASS` = implemented and exercised by something that ran. `PARTIAL` = code
present, but the last mile needs hardware or a real Postgres deployment.
`BLOCKED` = cannot be done in this environment.

### Part 2 — call logs

| Requirement | Status | Evidence |
| --- | --- | --- |
| Dedicated call-event card per call, no fake chat message | PASS | carrier rows with `call_entry`, one component |
| Audio/video icon + "Voice call"/"Video call" | PASS | formatter tests (both platforms) |
| Meaningful status, time, connected duration | PASS | formatter tests; details panel |
| Missed: restrained red, no duration, Call back when eligible | PASS | `Missed`, `tone: "danger"`, `duration: null` |
| Answered: real connected duration | PASS | `12 min 34 sec` from `answered_at → ended_at` |
| Declined clear; cancelled ≠ missed ≠ declined | PASS | both-sides assertions |
| Failed/busy show the recorded outcome | PASS | `Couldn't connect`, `Busy`, no duration |
| Duration from the connected interval only | PASS | `connectedIntervalMs`; ring excluded and asserted |
| Duplicate reconnects → one card | PASS | `call_id` unique; id-keyed map; `finalizedCallIds` |
| Persistence across restart/logout/device change | PASS (by design) / PARTIAL (device) | server table, no local cache |
| Idempotent finalization, race handling | PASS | unique index + replay-safe RPC (SQL executed) |
| Timeline index | PASS | `call_logs_timeline_idx` (SQL executed) |
| RLS + explicit authorization; no service-role keys in clients | PASS | participant policy; definer RPCs; grant check executed |
| Clients cannot fabricate calls/durations/kinds | PASS | no write grants; `call_type` only via RPC |
| Per-participant labels on the same row | PASS | executed, both sides |
| Call back respects the 7-day rule | PASS | header, card, notification action |
| Correct participant/conversation; mic/camera permission path | PARTIAL | engine unchanged; device run unavailable |
| Web: live update, no duplicates, chat intact | PASS | tsc + `next build` + suite; realtime keyed by id |
| Web: load persisted history on open | PASS | newest-120 fetch (bug fixed) |
| Native: stable keys, chronological, pagination, no duplicates | PASS | id-keyed map + newest-first window |
| Native: call/WebRTC/notification behaviour preserved | PASS (source) / PARTIAL (device) | call surfaces untouched |
| Notification and log share one call-session id | PASS | `callId` rides the offer; push tag is `callId` |
| Survives refresh/restart/login on both platforms | PARTIAL | not device-tested |
| Automated tests on both platforms | PASS | see §6 |

### Part 1 — items touched or re-verified this round

| Requirement | Status | Note |
| --- | --- | --- |
| Missed call → Call back + View | PASS | both registered and routed; Call back gated |
| Actions never decorative | PASS | each of the three does a different thing |
| Logout/account switch leaves nothing on the device | PASS | `releaseDeviceSession` + the stricter `detachNotifications` (source + tests) |
| Call back shows the real reason when restricted | PASS | progress sentence with real mutual-day count |
| Preview policy server-side before the payload | PASS (unchanged) | `_shared/messagePreview.ts`; unknown mode → `sender` |
| Channels stable, never recreated | PASS (unchanged) | Phase B channel ids |
| Grouping by conversation / expanded view / update-in-place | PARTIAL | `MessagingStyle` + `setNumber` + `shortcutId` in the patched builder; no explicit `setGroup` summary, unverified on a device |
| Android conversation bubbles | PARTIAL | `BubbleMetadata` is attached on API 30+; no device to verify |
| Full-screen incoming call | PASS (Phase B) / BLOCKED (device) | generated Kotlin; no Android SDK here |

---

## 8. Environment blockers (unchanged)

* No Android SDK, JDK, adb, emulator or physical device in this environment.
  `npm run apk` / `verify:apk` cannot run; the Kotlin generated by the config
  plugins is not compiled here; no notification, bubble, lock-screen, ring or
  call-surface scenario can be verified on hardware. All `PARTIAL` rows above
  are waiting on that device, not on more code.
* `npx expo export` fails in the Metro serializer on the untouched tree
  (pre-existing, unrelated).
* The five native test failures are pre-existing coin-wallet/hero-layout
  assertions, untouched by this change.

---

## 9. Files changed

Web:

* `supabase/migrations/202610210001_call_type_and_timeline.sql` *(new)*
* `lib/calls/callFormat.ts`
* `lib/calls/callSession.ts`
* `components/chat/CallEntryRow.tsx`
* `app/chat/[conversationId]/page.tsx`
* `tests/call-log-cards.test.mjs` *(new)*
* `tests/call-session.test.mjs`, `tests/notification-targeting.test.mjs`,
  `tests/premium-personalization.test.mjs` (contract updates)
* `tests/sql/call-log-cards.check.mjs` *(new)*
* `package.json` (the two new checks joined `test` / `test:sql`)

Native:

* `lib/calls/callFormat.ts`
* `lib/missedCallActions.ts`
* `lib/push.ts`
* `app/conversation.tsx`
* `tests/call-log-format.test.mjs`, `tests/call-log-cards.test.mjs` *(new)*,
  `tests/notification-actions.test.mjs`, `tests/premium-personalization.test.mjs`
