# Whisper Native — offline-first re-audit and repair (2026-12-26)

**Scope:** `whisper-native/` only. The Next.js application, the Supabase schema,
RLS policies and the call/notification native modules are untouched.

**Baseline:** branch `arena/351fe59c-whisper`, from `main` @ `5d6cea1`.
`tsc --noEmit` clean, `npm test` 1806/1809 before this pass (the three failures
are pre-existing and unrelated: two payment-WebView render suites and the
Android Gradle-plugin check).

---

## 1. The reported symptom, and what the audit found

> "Some screens show cached SQLite information briefly, then behave as though
> the data has to be fetched again."

The local-first architecture from the 2026-11-29 delivery is present and, on
inspection, the named suspects in the brief are **not** the cause any more:

| Suspect from the brief | State in this tree | Evidence |
| --- | --- | --- |
| Screens reading from different data sources | Single account-scoped SQLCipher DB; inbox, thread, profile, whispers, media and outbox all read it | `lib/localFirst/{database,repository,sync,media}.ts` |
| Components depending on Supabase responses | Inbox and thread paint from `localInbox` / `loadTranscript` before any query; a network failure leaves rows on screen | `app/(tabs)/dms.tsx:216-260`, `app/conversation.tsx:1276-1340` |
| React state used instead of durable storage | Every painted row is written back through `saveTranscript` / `saveInbox` with tombstones and monotonic receipt merges | `lib/messageStore.ts:24-49`, `lib/localFirst/repository.ts:30-190` |
| Cache invalidation at startup | Nothing clears the database on launch; `sweepScratchFiles` only touches disposable scratch files | `lib/cacheSweep.ts`, `lib/cacheHygiene.ts` |
| Auth restore requiring the network | Stored session is read from SecureStore first and the shell opens signed-in; the network refresh has a 3.5 s budget and only a definitive server rejection clears the session | `lib/session.tsx:150-260`, `lib/sessionRestore.ts` |
| Network blocking navigation | Splash floor is a deadline, not a delay; the fork routes on the cached profile answer | `lib/startup.ts`, `app/index.tsx` |
| Realtime overwriting local state | Realtime events are persisted to SQLite and merged, then re-read; a slow refresh cannot roll back a newer event | `lib/inboxLiveCore.ts`, `lib/localFirst/sync.ts:328-390` |
| Full-history refetch on open | Cursor-gated incremental fetch; a fully synced thread skips the network entirely | `app/conversation.tsx:1378-1420` |

What the audit **did** find were three defects that each produce the reported
behaviour in a narrower case, plus one policy mismatch. All four are fixed in
this pass.

### 1.1 Offline search was two unindexed scans (fixed)

`searchMessages` and `searchConversationIds` each ran
`json_extract(m.body,'$.content') COLLATE NOCASE LIKE '%term%'` across every
cached message — two full table scans per keystroke, with JSON parsing per row.
No index can serve a leading-wildcard LIKE, so the cost grew with history and
paid out on the screen people use *because* they are offline.

**Fix:** an FTS5 index (`message_search`) with a plain `search_docs` mapping
table, maintained by SQLite triggers on `messages`, built lazily after launch
and checkpointed by `messages.rowid`. The literal scan remains as the recovery
path and as the semantic floor (mid-word matches, untokenisable queries, and any
build whose SQLite has no FTS5).

### 1.2 Cache reconciliation audited only the bottom of a page (fixed)

`reconcileCachedRange` deleted every cached row above the page's oldest row that
the page did not contain. A message that arrived over Realtime *while the page
request was in flight* is newer than every row in that page, so it was deleted
**and tombstoned** — the arrival vanished from the thread (and the tombstone
then blocked it from being re-saved). That is a textbook "message disappears and
comes back" flicker, and a tombstone makes it a data-loss bug, not just a
rendering one.

**Fix:** reconciliation now takes the page's newest cursor as an upper bound
(`newest`), so only rows the page actually covered can be judged missing. The
same bound is applied in the injected store (`messageStoreCore`) and passed from
both call sites (`localFirst/sync.ts`, `app/conversation.tsx`).

### 1.3 Profile pictures were not persisted on mobile data (fixed)

Avatar downloads were gated by the chat-media auto-download policy, whose
default is Wi-Fi-only. A person reading their inbox on mobile data therefore had
**no** face written to disk, and the same inbox reopened offline as a column of
grey placeholders — visually indistinguishable from "the cache was lost".

**Fix:** avatars have their own policy (`cacheAvatars`, default on) and their own
gate (`avatarCacheAllowed`), independent of the megabyte-scale media policy.
The prefetch in `syncPrivateData` uses it, the `Avatar` component uses it, and
Storage & Data exposes the switch. Chat photos, video and voice notes keep the
existing Wi-Fi/mobile rules untouched.

### 1.4 The index had no warm-up point (fixed)

Building the index on the first keystroke would move the cost into the
interaction that has to feel instant. `warmSearchIndex` is queued on the same
serialized connection after `prewarmLocalDatabase` resolves and is scheduled
from an idle slot in `LocalFirstRuntime`, so neither the first paint nor the
first query pays for it.

---

## 2. What was verified rather than changed

| Requirement | Verified behaviour |
| --- | --- |
| Local DB is the rendering source | Inbox paints from `localInbox`; thread paints from `hydrateCachedTranscript` + `loadTranscript`; profile paints from `readCachedProfile`; whispers from `readLatestWhispers` |
| Startup never waits on Supabase | Session → SecureStore; profile answer → cached; sync starts after the shell |
| Chat open does not refetch history | Cursor comparison (`getConversationSyncCursor` vs newest local row) short-circuits to zero requests; otherwise one incremental `fetchMessagesAfter` |
| Scroll position preserved | Saved anchor restored via `loadTranscriptAround`; incremental merges never replace the window |
| Outbox durability | Written to SQLite before the composer clears, retried with backoff, idempotent `client_id`, positive receipts in `outgoing_receipts` |
| Tombstones | Deleted messages cannot be resurrected by a late snapshot; revalidation windows catch deletions missed while offline |
| Realtime → DB → UI | `subscribeInboxLive` events are persisted by `startPrivateSync` before `notifyLocal` wakes readers |
| Feature-level connectivity | `connectivityCore` matrix separates local features from Discover/feed/games and supplies per-feature copy |
| Account isolation | Guest access is generation-gated; logout drops the in-memory account immediately; per-account databases are never opened for another account |

---

## 3. Files changed

New:

- `whisper-native/lib/localFirst/searchIndexCore.ts` — DDL, trigger bodies,
  match-expression builder, query SQL (pure, unit-tested).
- `whisper-native/lib/localFirst/searchIndex.ts` — creation, checkpointed
  backfill, readiness state, graceful degradation, per-process memoisation.
- `whisper-native/tests/local-first-search.test.cjs` — 11 assertions against a
  real SQLite engine.
- `whisper-native/tests/local-first-reconcile-bound.test.cjs` — the upper-bound
  regression, both through `lib/messageStore` and the injected store.

Modified:

- `whisper-native/lib/localFirst/repository.ts` — indexed search with scan
  fallback for both entry points.
- `whisper-native/lib/localFirst/database.ts` — `warmSearchIndex`, cache
  invalidation on account change/close.
- `whisper-native/lib/localFirst/media.ts` — `cacheAvatars` preference and
  `avatarCacheAllowed`.
- `whisper-native/lib/localFirst/sync.ts` — avatar prefetch under the new policy;
  page upper bound passed to reconciliation.
- `whisper-native/lib/messageStore.ts` — bounded reconciliation.
- `whisper-native/lib/messageStoreCore.ts` — same bound in the injected store.
- `whisper-native/app/conversation.tsx` — hint carries the page's newest cursor.
- `whisper-native/components/Avatar.tsx` — avatar gate.
- `whisper-native/components/LocalFirstRuntime.tsx` — idle index warm-up.
- `whisper-native/app/storage-data.tsx` — "Save profile pictures on mobile data".
- `whisper-native/docs/GLASS-COVERAGE.md` — regenerated (script output).

---

## 4. Validation performed in this environment

| Check | Result |
| --- | --- |
| `./node_modules/.bin/tsc --noEmit` | 0 errors |
| `npm test` (full native suite) | 1817 passed, 3 failed — the same three pre-existing, unrelated suites |
| `npm run test:local-first` + the two new suites | all pass |
| `expo export --platform android` (Hermes) | 12 MB HBC bundle produced; new modules included |
| `glass:coverage` | regenerated and current |

**Not performed (no device, no Android SDK, no signing material here):**
airplane-mode cold start, force-close and reboot persistence, real SQLCipher and
Keystore behaviour, FTS5 availability in the shipped SQLCipher build, background
WorkManager execution, delivery/read receipts against a live project, frame-time
measurements. These remain release gates; nothing in this pass claims them.

The FTS5 dependency is the one new platform assumption: it is detected at
runtime, the index is skipped entirely when absent, and search then uses exactly
the scan it used before — but the shipped binary should be checked once on
device by confirming `PRAGMA cipher_version` and that
`SELECT state FROM sync_state WHERE key='search-index'` reads `ready`.

---

## 5. Known limitations after this pass

- Search matches word prefixes plus a literal substring fallback; there is no
  stemming, and queries of eight or more terms are truncated.
- The message text is stored twice inside the encrypted database (the row body
  and the FTS content). That is a storage cost paid for indexed search, not a
  plaintext exposure: the table lives inside the same SQLCipher file.
- Server-side change tracking is still cursor-plus-rolling-revalidation, not a
  changelog table; deletions made on another device while this one was offline
  are caught by the bounded revalidation window, not instantly.
- Anonymous historical whispers a device never received still cannot be
  back-filled (no authenticated read endpoint exists).
