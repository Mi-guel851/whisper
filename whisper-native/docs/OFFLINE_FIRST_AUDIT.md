# Whisper Native — Offline-First Audit (2026-12-26)

Written before modifications, per directive §2. Evidence is source-level
(file:line references are to the pre-change tree at 271c88d).

## What already existed (verified, not assumed)

- Per-account **SQLCipher** SQLite (`lib/localFirst/database.ts`): SecureStore
  key per account, WAL, foreign keys, `PRAGMA user_version` migration loop,
  legacy imports. One serial queue per account; account-generation gate.
- Schema v1 (`lib/localFirst/schema.ts`): messages (JSON body + generated
  columns + indexes), conversations, snapshots, whispers, reactions, drafts,
  conversation_preferences, profiles, sync_state, tombstones, outbox,
  outgoing_receipts, media, downloads. Indexes are appropriate.
- Outbox (`lib/outbox.ts` + `localFirst/outboxStore.ts` + `sender.ts`):
  SQLite-persisted, client-id idempotency → deterministic server UUID,
  exponential backoff, ack receipts, stable upload paths. Strong.
- Media manager (`lib/localFirst/media.ts`): persistent per-account files,
  MD5 integrity, LRU eviction with limits, download states tracked in DB.
- Sync service (`lib/localFirst/sync.ts`): preview-gated recent-60 fetch
  (`recent60:{id}` marker), rolling id-cursor revalidation (100 ids/cycle),
  realtime → DB → notify, restoration flow.
- Session restore (`lib/session.tsx` + `sessionRestore.ts`): stored session
  read locally first; only definitive server revocation signs out.
- Inbox (`app/(tabs)/dms.tsx`): hydrates from `localInbox()` before network;
  offline search via `searchConversationIds`.
- Net layer (`lib/net.ts`): native connectivity callbacks + bounded probes +
  validated-internet flag (internal only).

## Actual defects found (the "cached, then it asks for network" behaviour)

1. **Chat open unconditionally refetches.** `app/conversation.tsx` `load()`
   runs `fetchConversation` + latest 60 (`fetchMessages`, always network in
   `lib/dms.ts`) + gate/wallet/blocks on every open, foreground and
   reconnect, regardless of cache freshness. Cache only races the network.
   `lib/net.ts` also starts in optimistic `"online"` state before any probe.
2. **Three competing sync paths** (root `syncPrivateData`, inbox `load()`,
   chat `load()`) each fetch conversations/previews/messages; dedupe is only
   the 600 ms `coordinated()` window. Chat/inbox realtime handlers also
   manipulate React state directly alongside DB writes.
3. **Profiles live outside the authoritative DB.** `profiles` table is only
   written by `identity.ts` with `INSERT OR REPLACE` of `{anon_name}` bodies,
   which clobbers any full profile row. Full profiles live in the shared
   MMKV/KV cache (`profile:safe:v2:`, not a private-snapshot key).
   `fetchProfile()` awaits `supabase.auth.getSession()` before any cache
   read, so a cold/hung auth delays the cached answer. Own-profile mode in
   `ProfileScreen` never calls `readCachedProfile`.
4. **Avatars flash/fall back to the network.** `Avatar.tsx` resets the local
   URI to `null` on every identity change and renders the remote URL through
   expo-image's HTTP cache when no persistent file is registered; download
   is gated to `persistent || own` profiles only.
5. **Cloud settings are neither local-first nor queued.** Settings
   (`verified_only_dms`, 24h auto-delete, notification prefs) are read from
   Supabase; offline shows defaults (wrong values),
   `fetchNotificationPrefs` returns defaults on error, and writes revert on
   failure with no deferred queue.
6. **No feature-level connectivity system.** No shared availability API or
   connection-required UI; Discover blanks its rail offline, Games still
   runs its username fetch and shows the wrong notice, each screen improvises.
7. **No incremental after-cursor message fetch.** Only `before`-cursor
   paging exists, so "fetch only newer than local" was impossible; cursors
   lived as ad-hoc `sync_state` keys (`recent60:*`, `revalidate-after`).
8. **Search is conversation-level only.** `searchConversationIds` filters
   inbox rows; there is no message-level result or jump-to-message wiring.
9. **No OS background sync.** All flushing is foreground/reconnect driven.

## Fix strategy (implemented in this change)

Local DB remains the single rendering source; fixes are at the data layer:
structured `sync_cursors` (schema v2, additive), cursor-gated incremental
chat sync (`fetchMessagesAfter`), DB-backed profiles merged safely,
local-first + queued account prefs flushed by `syncPrivateData`, a pure
`connectivityCore` + `useFeatureAvailability` + `ConnectionRequired` UI,
avatar no-flash/offline-placeholder behaviour, message-level search, and a
guarded optional background-task registration (activates only in a binary
that ships `expo-background-task`; foreground/reconnect sync stays primary).
