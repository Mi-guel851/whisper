# Known gaps + scale readiness — next-phase chunks D+E (2026-12-31)

Base `origin/main` `0d023e6` (PR #411). Branch `perf/next-d`, local commits
only. No new dependencies, no binary changes; everything JS/OTA-safe unless
explicitly flagged **native-required** / **server-required** below.

## Manual-apply order (all outstanding migrations)

Apply in version order; every client below falls back until its migration
lands, so OTA and SQL can ship in either order within a row, but rows must
not be reordered relative to each other.

| # | Migration | Client fallback while unapplied |
| --- | --- | --- |
| 1 | `202612300001` inbox cursor | offset/page path |
| 2 | `202612300002` anon epoch 2 | epoch-1 handles, `Ghost.<n>` past span |
| 3 | `202612310001` feed identity in RPC | `public_feed_search` + client hydration |
| 4 | `202612310002` presence scoping | global `whisper-presence` (unchanged by apply) |
| 5 | `202612310003` VoIP push tokens (D1) | upload disabled for session |
| 6 | `202612310004` generated-face tuples (D3) | v1 seed derivation for everyone |
| 7 | `202612310005` feed-search aggregation bound (E2) | old unbounded aggregation (cost only) |

## D1 — iOS CallKit VoIP token upload

**Implemented (JS + SQL):**

- `202612310003`: `voip_push_tokens` table (separate from `device_tokens`:
  PushKit tokens target the `<bundle>.voip` APNs topic and sandbox/production
  split), own-only RLS, definer `register_voip_push_token` /
  `revoke_voip_push_token` assigning only to `auth.uid()`.
- `whisper-native/lib/calls/voipPushToken.ts` (+ pure core): guarded upload
  wired into the idle push-registration slot in `session.tsx`, rotation
  watcher, sign-out revoke. Missing RPC disables for the session; token is
  never logged; session re-checked before upload.

**Flagged blockers (exact):**

1. **Native-required:** no JS bridge exposes the PushKit token. The registry
   exists (`plugins/callKeepPatches.js` stores hex in UserDefaults
   `whisper.voipToken`, reports incoming VoIP pushes to CallKit), but a
   `WhisperVoipToken` native module must expose
   `getToken() -> {token, environment}` plus `onToken`/`onInvalidate`
   events (invalidation delegate is also unimplemented). Client is a no-op
   until that binary ships; no JS change needed then.
2. **Server-required:** no APNs VoIP sender. Needs APNs `.p8` key, topic
   `com.whisper.app.voip`, `apns-push-type: voip`, priority 10, payload
   carrying `callUUID`/`callerName`/`handle` (the keys the native delegate
   reads), 410-token pruning, sandbox/production routing by the stored
   `environment`. Until then iOS rings use the existing alert-push path.

## D2 — Headless notification actions

**Implemented (Android, JS/OTA):** `lib/headlessNotificationActions.ts`
registers an expo-task-manager task with
`Notifications.registerTaskAsync` at bundle evaluation (`index.js`, before
the router entry). Message Mark-as-read/Mute, missed-call Mark-as-read,
friend Accept/Decline and generic Mark-as-read now run headlessly through
the existing `notificationActionRouter` (same ownership proofs) with
`opensAppToForeground: false` **on Android only**
(`HEADLESS_WRITE_OPENS_APP` in `lib/push.ts`). Session resolved headlessly
(stored session + `getSession`), payload parsed by the pure
`parseHeadlessNotificationAction`.

**Flagged blockers (exact):**

1. **iOS native-required:** expo-notifications' background task fires on
   silent-push receipt, not action taps, so iOS pills keep opening the app.
   True iOS headless needs a native `UNUserNotificationCenter` delegate
   path in the next binary.
2. **Device-verification gate:** Android write pills no longer open the app;
   if task registration fails on a given binary/OEM, the OS could drop the
   tap. Verify on the current production binary (killed-process Mark as
   read / Accept) before OTA rollout; rollback is flipping
   `HEADLESS_WRITE_OPENS_APP` to `true`.
3. Reply keeps its dedicated Android headless service (not routed here, to
   avoid double-send); call Answer/Decline, View, Call-back stay foreground
   by design.

## D3 — Whispmoji DB-assigned face tuples

**Implemented (SQL + JS):** `202612310004` adds `avatar_version` +
`(generated_avatar_style, generated_avatar_seed)` with a unique index,
sequence+scatter assignment trigger for **new profiles only** (existing
accounts stay v1 forever; nobody's face changes), immutable tuples, bounded
`generated_avatars_for(uuid[])` read RPC (≤200 ids). Space 4 styles × 2³¹
seeds = 8.59B tuples, injective by construction (odd multiplier mod 2³³).
Styles restricted to adventurer/lorelei/notionists/micah (≥1.6B option
spaces; personas/open-peeps caused ~98% of v1 identical pairs). Native
batch-fetches tuples alongside anon names with negative caching and v1
fallback; web gains tuple registration + builder support (fetch wiring on
web surfaces is incremental — unregistered ids keep v1 faces).

**Honest limit / flagged follow-up:** zero **tuple** duplication is
guaranteed; zero **pixel** duplication is not — different seeds can render
the same face inside DiceBear's finite option space (expected identical
pairs at 1M v2 users ≈80, down from ≈701). Eliminating that needs
option-level tuples (explicit per-style option indices), which requires
measuring the pinned DiceBear 9 option cardinalities first. Do not claim
"no two users share a face" until that lands.

## D4 — Presence rollout readiness

**Verified:** `202612310002` applies idempotently on a reduced-schema
PGlite fixture (`tests/sql/presence-scoping.check.mjs`): owner parser,
track-own/read-peers policies, restrictive guards scoped to `presence:*`
only — applying it does **not** disturb current global-channel clients.
`lib/presenceTopicCore.ts` mirrors the SQL parser and holds the
`SCOPED_PRESENCE_ENABLED = false` gate; native tracks via the core
constant, web still hardcodes `whisper-presence`.

**Coordinated flip sequence (do not shortcut):**

1. Apply `202612310002`; verify policies in the real project
   (`pg_policies` on `realtime.messages`) and that global presence still
   syncs web↔native.
2. Ship web + native builds that track on `presence:<own_id>` **and**
   subscribe to peer/friend topics, dual-reading the global channel during
   transition (a client that only reads scoped topics sees nobody until
   peers upgrade).
3. Flip `SCOPED_PRESENCE_ENABLED` (native) and the web equivalent in the
   same release window; monitor dot accuracy + Realtime message volume.
4. After adoption threshold, remove global-channel track/subscribe;
   keep the restrictive guards permanently.
5. Rollback at any step before 4: flip the gate back — global channel is
   untouched by the migration.

## E1 — Sync amplification caps (implemented)

`lib/localFirst/syncCapsCore.ts` + wiring in `sync.ts`: evidence reasons
(push/event/coalesced) capped at one full cycle per 15s since last success
with a single coalesced trailing run (bursts no longer chain full syncs;
realtime already persisted arrivals, this cycle is catch-up); routine
reasons 60s (now including `resume`); explicit refresh and OS background
runs always sync; rolling 100-id revalidation windows at most every
10 min/account. Per-cycle bounds already present: 100-conversation page,
≤8×60 recent, 300 whispers, preview-gated fetches.

## E2 — Feed-search aggregation bound (implemented)

`202612310005` redefines `public_feed_search` with `like_metrics` and the
reply `descendants` recursion restricted to candidate ids (previously:
whole-table like grouping + all-thread recursion per page). Semantics
preserving — PGlite equivalence check vs the `202610210002` original across
sorts/filters. Adds `public_feed_likes(post_id, created_at desc)` index
(pre-create CONCURRENTLY if the table is large; migration is then a no-op).
`public_feed_search_v2` wraps this function and inherits the bound.

## E3 — Scale/readiness verification checklist (operator, not code)

Nothing below is verified by this branch; each item needs the real Supabase
project / devices. Do not claim 100k-simultaneous readiness until checked.

**Indexes / query plans**

- [ ] `EXPLAIN (ANALYZE, BUFFERS)` on `public_feed_search` (new/trending/
      for_you, with search term) before/after `202612310005`; confirm
      `public_feed_likes_post_created_idx` is used and no seq-scan grouping.
- [ ] Same for `inbox_conversations_page` (`202612300001`), feed identity
      RPC (`202612310001`), `generated_avatars_for`, `chat_identities_for`.
- [ ] `pg_stat_user_indexes`: unused/duplicate indexes (several migrations
      re-create same-name indexes); index bloat on `direct_messages`,
      `public_feed_posts`, `notifications`.
- [ ] Slow-query log / `pg_stat_statements` top-20 by total time at peak.

**Connection pooling**

- [ ] Confirm PostgREST pool size vs Supabase plan limits; transaction-mode
      pooler (Supavisor) port for server-side clients; no session-mode
      assumptions (advisory xact locks are fine, session locks are not).
- [ ] Edge Functions + Next.js routes: service-role client reuse, no
      per-request client construction storms.
- [ ] `max_connections` headroom during deploy + migration windows
      (non-concurrent index builds hold locks).

**Realtime quota / fan-out**

- [ ] Current plan concurrent-connection + messages/sec limits vs peak;
      presence is still one global channel (every join/leave fans out to
      every client) until D4 flip — this is the first quota wall.
- [ ] Count channels per client session (presence + inbox live + postgres
      dispatch + call signaling + typing); confirm dispatch sharing holds
      (no duplicate per-screen channels) on device.
- [ ] `message_reactions` subscription is unfiltered (RLS-scoped delivery);
      measure its message volume vs filtered tables.
- [ ] Broadcast/presence payload sizes; `realtime.messages` RLS policy cost
      after `202612310002` (conversations/friends EXISTS per subscribe).

**Load / soak**

- [ ] Staging load test: concurrent presence + inbox sync + feed pages at
      target concurrency; watch DB CPU, pool wait, Realtime lag.
- [ ] Push burst test: FCM/APNs send rate, edge-function concurrency,
      headless-action task behaviour under Doze/OEM killers (D2 gate).
- [ ] Cold-start + sync timing on low-end Android after E1 caps.
