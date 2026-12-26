# Whisper Native — Offline-First Delivery Report (§23)

Branch: `arena/7aebfc23-whisper` · Base: `271c88d` (`main`)
Scope: `whisper-native/` only. **No web-app changes, no backend/Supabase changes,
no Kotlin changes.** The pre-change audit is in
[`OFFLINE_FIRST_AUDIT.md`](./OFFLINE_FIRST_AUDIT.md).

Directive applied throughout: **local database first, network synchronization
second.** SQLite (SQLCipher) is the authoritative source for rendering;
Supabase is the cloud sync/persistence layer.

---

## 1. Architecture

The existing local-first core was already sound (per-account encrypted SQLite,
durable outbox, realtime→DB→UI). The defects were wiring and gating, fixed at
the layer that owned them rather than per-screen:

| Layer | Role after this change |
|---|---|
| `lib/localFirst/database.ts` | Per-account SQLCipher DB (`whisper-local-v1-${owner}.db`), SecureStore-held key, WAL, `PRAGMA cipher_version` enforced. Unchanged. |
| `lib/localFirst/repository.ts` | All local reads/writes: profiles (merge-safe), prefs with pending queue, structured sync cursors, message search. |
| `lib/localFirst/sync.ts` | Background reconciler: conversations → previews → transcripts → inbox → prefs flush. Advances cursors; tombstones server-deleted rows. |
| `lib/localFirst/{sender,outboxStore,media,coordinator,messageMerge}.ts` | Durable encrypted outbox (client-ID idempotency, exponential backoff, restart-safe), persistent media files. Unchanged behaviour. |
| `lib/session.tsx` + `lib/profile.ts` | Startup: secure session restore → cached profile/prefs paint immediately; network confirms afterwards. |
| `lib/connectivityCore.ts` + `lib/connectivity.ts` + `lib/net.ts` | Centralized connectivity: transport/internet/backend detail + per-feature availability rules (18 features). |
| `components/ConnectionRequired.tsx` | The one deliberate offline surface for genuinely-live features. |
| `lib/backgroundSync.ts` | Opportunistic OS periodic sync (WorkManager via `expo-background-task`), fully guarded; foreground sync remains primary. |

No second database, no competing state system, no AsyncStorage-as-message-store
was introduced. The web app (`/`) was not modified.

## 2. Database schema, migrations, security

Schema **v1 → v2**, additive only (`lib/localFirst/schema.ts`). Every v2
statement is `IF NOT EXISTS`; a v1 database migrates in place and no local row
is rewritten or lost. `user_version` migration discipline preserved.

v2 adds:

- `sync_cursors(scope, key, cursor_id, cursor_at, reached_start, updated_at)`
  — structured, forward-only synchronization cursors keyed by
  `(conversation, conversationId)`. `cursor_id/cursor_at` are **server**
  values (never a client clock alone); `reached_start` records that a full
  fetch proved the local transcript begins at the conversation's first row.
- Indexes the local-first reads actually use: `profiles_updated`,
  `conversations_peer`, `messages_sender`, `outbox_conversation`,
  `reactions_message`.

Security posture unchanged and still enforced: SQLCipher with a per-account
key in SecureStore (`PRAGMA cipher_version` required at open, unique
per-account files, account generation gate + revocation on logout/switch).
No plaintext passwords ever touch SQLite; no service-role keys in the client;
Supabase RLS still governs all server access (no backend changes were needed
or made). Logout revokes the local account generation and drops access to
that account's database file; **cloud data is never deleted by logout.**

## 3. Messaging

### Cursor-gated chat opening (`app/conversation.tsx`)

Opening a conversation previously fired a full latest-60 fetch on every open
and reset the list while waiting. It now decides from two indexed reads on the
prewarmed database (newest local server row + structured cursor), bounded by
a 600 ms budget after which the original full fetch takes over:

- **Cursor == newest local server row** → fully synced: skip the transcript
  fetch entirely. The painted cache *is* the transcript; realtime/sync own
  anything newer. Nothing is cleared or refetched.
- **Cursor behind local newest** → incremental: `fetchMessagesAfter`
  (`lib/dms.ts`) fetches only rows after the cursor (≤4 pages of 60, ascending,
  `(created_at, id)` tuple cursor), merges them over the painted cache without
  touching history below the cursor, then advances the cursor.
- **No local server rows / any uncertainty** → the original
  `fetchRecentThroughAnchor` full latest-page fetch, unchanged semantics,
  including its anchor behaviour (the anchor is captured synchronously at
  load start, exactly where the old code read it — see §8).

The conversation row itself is read locally first (`localConversation`); the
single-row network fetch is paid only for a thread with no local row.
Hydration paints from SQLite independently of all of this — the network is
never a prerequisite for showing the thread, and an empty/skeleton state never
replaces cached data. Realtime events still land DB-first (`mergeCachedWithLive`
with the startup-change journal), deduped by message id, and stale in-flight
responses still cannot resurrect locally/realtime-deleted rows (pinned by the
render-contract suite).

### Outbox, pagination, search

- Outgoing queue unchanged and still authoritative: durable encrypted outbox,
  client-generated IDs as idempotency keys, exponential backoff (cap 60 s,
  8 attempts), ack receipts; a message is never marked delivered before the
  server confirms. Queued sends survive app restart and account-DB reopen.
- `loadOlder` remains cache-first local pagination; scroll position/identity
  preserved (stable server ids everywhere; local ids only for pending rows).
- **Offline message search**: inbox search now also queries
  `repository.searchMessages` (SQLite substring over non-tombstoned,
  non-pending rows). Tapping a hit persists a scroll anchor
  (`scroll-anchor:{id}`) before navigating, so the chat restores the window
  containing the matched message instead of jumping to the newest page.

## 4. Profiles and settings

- **Profiles are DB-first** (`lib/profile.ts`): `readCachedProfile` paints the
  encrypted `profiles` row with no `getSession()` gate; every network result
  is merge-saved (`saveProfileLocal` read-merge-write — a bare fragment can
  never erase a stored row; `identity.ts` had one such `INSERT OR REPLACE`
  bug, fixed). A cached complete profile never routes offline to
  Complete-Profile (tri-state `isProfileComplete` already prevented this;
  HOME-FIRST startup in `app/index.tsx` unchanged).
- Own-profile cold read in `ProfileScreen.tsx` now falls back to the DB row
  when the snapshot is empty, so a previously synced profile paints instantly
  offline. Avatar (`components/Avatar.tsx`) renders the persistent local file
  or a neutral placeholder offline — never a remote URL riding the ephemeral
  HTTP cache (the old offline flash/404 source).
- **Settings are local-first** (`app/settings.tsx` → `lib/profile.ts`): reads
  come from the local prefs blob (`account-prefs:v1`: `values` + `pending`);
  writes land locally first and flush as pending through `syncPrivateData`.
  Offline toggles now stay flipped with an honest toast — *"Saved on this
  device. It will sync when you're back online."* — instead of reverting.
  Saves return `"saved" | "queued"`; rollback happens only on a definitive
  server refusal, never on a transport failure. All direct Supabase `profiles`
  reads/writes were removed from the settings screen.

## 5. Performance

- Chat open with a synced cursor performs **zero transcript network requests**
  (the common case once a thread has synced once).
- Incremental catch-up fetches only missing rows instead of re-downloading and
  re-rendering the latest page; merging preserves scroll and avoids the
  per-id reset flash.
- Inbox/trending/startup paths already painted from SQLite; prefs/profile
  cold reads are single indexed queries on the prewarmed DB.
- No artificial delays added. No polling added anywhere; background sync is
  OS-scheduled (15-minute minimum interval) and best-effort.
- The cursor decision itself never awaits transcript hydration (that ordering
  hazard is pinned by tests — see §8).

## 6. Connectivity

`lib/net.ts` now also maintains a `ConnectivityDetail`
(`transport` / `internet` / `backend`), distinguishing: no network,
network without internet (captive portal / unvalidated), backend
unreachable, and auth-expired. Association alone never upgrades `internet`;
unvalidated transport + dead backend probe reports as internet `unknown`,
backend `unreachable` (the honest state, pinned by tests). The coarse
`NetworkState` (`online|offline|reconnecting|syncing`) and its existing
consumers are untouched.

`lib/connectivityCore.ts` encodes the feature matrix for 18 features
(startup, inbox, chat, chatHistory, profiles, profilePictures, settings,
voiceNotes, downloads, search, outbox, notifications, discover, publicFeed,
games, uncachedContent, accountChanges, verification). Offline-available
features render from SQLite with no error UI. Connection-required features
get context-specific copy inside the existing `EmptyState` design via
`ConnectionRequired` — no generic app-wide error:

- Discover: offline banner in the top area and in the empty people rail.
- Games: local username from profile cache/DB first (no more false
  "no username" offline); games surface shows `ConnectionRequired`.
- Public feed: existing `OfflineReconnectCard`/`feedOfflineStore` unchanged.

Reconnect button performs a real `checkConnectionNow()` probe rather than
assuming.

## 7. Compatibility

- Package identity unchanged: `com.whisper.app`, version `1.4.2`,
  `runtimeVersion: { policy: "appVersion" }` — **not** modified.
- **OTA-safe**: all JS/TS changes deploy to existing 1.4.2 binaries via the
  production channel (`npm run check:ota` → ✓ Ready). `checkAutomatically`
  remains MANUAL as configured.
- **New native dependency** (the one item that needs a new build):
  `expo-background-task@~57.0.21` + `expo-task-manager@~57.0.21` installed
  (SDK-57 bundled versions), plugin `"expo-background-task"` added to
  `app.json`. The JS registration is lazy and fully guarded — on binaries
  built before this change it silently never registers (foreground/reconnect
  sync is unaffected), so OTA remains safe before and after the next APK.
- Validated here: `npx tsc --noEmit` clean; `npx expo config` resolves;
  `npx expo prebuild --platform android` completes (package
  `com.whisper.app`); `expo-modules-autolinking verify` passes with both new
  modules resolved. Generated `android/` was removed after validation (it is
  gitignored).
- Kotlin/native subsystems (incoming-call stack, permissions, with* plugins)
  untouched. `npm run native:check` could not run in this sandbox (no Kotlin
  compiler available — reported as SKIPPED by the script itself); no Kotlin
  files were modified.

## 8. Testing

All runs in `whisper-native/` on Node's test runner.

| Suite | Result |
|---|---|
| Full suite (`npm test`) | **1809 pass / 0 fail** |
| `tests/conversation-render.test.mjs` | 32/32 |
| `npm run test:local-first` (real SQLite via test host) | 33/33 |
| `tests/offline-first-v2.test.cjs` (new) | 6/6 |
| `tests/offline-first-connectivity.test.mjs` (new) | 7/7 |
| `npx tsc --noEmit` | clean |
| `npm run check:ota` | ✓ Ready (runtime 1.4.2, channel production) |
| `expo prebuild --platform android` + autolinking verify | ✓ |
| `npm run native:check` | SKIPPED — no Kotlin compiler in sandbox (no Kotlin changed) |

New coverage pins: profile merge semantics (no fragment erasure), structured
cursor forward-only advancement + pending/local-id exclusion, prefs
pending→confirm flow, search excluding tombstones, cursor state surviving a
DB restart, the full connectivity feature matrix, and `ConnectivityDetail`
derivation (incl. the captive-portal `unknown`/`unreachable` case).

The suite also caught a real regression during development, fixed before
delivery: the cursor decision's `await` let cache hydration set
`latestLoadedRef` before the fallback fetch read it, which would have made
chat-open page backwards through history. The anchor is now captured
synchronously at load start (the old code's exact semantics), and the
affected render contract passes deterministically.

### §21 device acceptance — NOT performed (disclosed)

No physical-device tests were run: this environment has no Android device or
emulator, and none are claimed. The §21 items requiring a real handset —
cold-start timing on low-end hardware, airplane-mode walkthrough of
inbox/chat/profile/settings/search, outbox flush across a forced kill,
background-task execution under OEM battery restrictions (incl. Infinix/XOS
if available), and account-switch wipe verification on device — remain to be
executed on hardware before rollout. Everything that can be exercised against
real SQLite and the React render harness in CI is exercised above.

## 9. Exact modified paths

New files:

- `components/ConnectionRequired.tsx`
- `lib/backgroundSync.ts`
- `lib/connectivity.ts`
- `lib/connectivityCore.ts`
- `tests/offline-first-connectivity.test.mjs`
- `tests/offline-first-v2.test.cjs`
- `docs/OFFLINE_FIRST_AUDIT.md` (the pre-change audit)
- `docs/OFFLINE_FIRST_DELIVERY.md` (this report)

Modified:

- `app.json` (+1 plugin entry)
- `package.json`, `package-lock.json` (+ background-task deps)
- `app/(tabs)/discover.tsx`, `app/(tabs)/dms.tsx`, `app/conversation.tsx`,
  `app/games.tsx`, `app/settings.tsx`
- `components/Avatar.tsx`, `components/LocalFirstRuntime.tsx`
- `lib/dms.ts`, `lib/identity.ts`, `lib/net.ts`, `lib/profile.ts`
- `lib/localFirst/repository.ts`, `lib/localFirst/schema.ts`,
  `lib/localFirst/sync.ts`
- `screens/profile/ProfileScreen.tsx`
- `docs/GLASS-COVERAGE.md` (regenerated via `npm run glass:coverage`)
- Test harnesses/fixtures only (no assertions weakened):
  `tests/conversation-render.test.mjs` (one test now simulates the
  no-local-row precondition its scenario names),
  `tests/helpers/chat-harness.cjs` (cursor stubs for the new repository
  surface), `tests/helpers/native-design-harness.cjs` (net stub gains the
  render-time connectivity hook).

Untouched: web app at repo root, Supabase backend/schema/RLS, all Kotlin
modules and Android permissions, EAS profiles, runtime-version strategy,
`eas.json`.
