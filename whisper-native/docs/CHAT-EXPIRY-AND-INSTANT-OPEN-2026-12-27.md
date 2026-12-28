# 24-hour expiry for call history, and a chat that opens on its first frame

**Date:** 2026-12-27 · **Branch:** `arena/351fe59c-whisper` · **PR:** #400
**Scope:** `whisper-native/` (chat), `supabase/migrations/`, `shared/chatExpiry.ts`,
and the web thread *only* for the expiry rule the two clients share.

Two reports, one pass:

1. *"Disappearing messages must fully match WhatsApp — call logs in the thread
   must expire on the same 24-hour clock as text."*
2. *"Opening a particular chat in the native app isn't still instant — it still
   waits for network fetching instead of local first."*

---

## 1. Call history now expires with the chat

### What was true before

`direct_messages` were hidden by a **restrictive** SELECT policy and hard-deleted
by `sweep_expired_direct_messages_core()` (migration `202612240001`). `call_logs`
was in neither: it had its own permissive "Participants can view call logs"
policy, nothing swept it, and the native thread and the web thread both
interleaved call cards into the message timeline. So a 24-hour chat could empty
itself of text while keeping every "Missed voice call" row forever — visibly
inconsistent *inside one thread*, and the opposite of WhatsApp, where a call
entry is a row in the conversation that disappears with the conversation.

### Server (source of truth)

`supabase/migrations/202612270001_call_logs_24h_expiry.sql`

* **Restrictive SELECT policy** `"Call logs expire after 24 hours"` — the same
  construct the messages use, so it ANDs with the existing membership policy
  instead of replacing it:

  ```sql
  started_at > clock_timestamp() - interval '24 hours'
    or not public.conversation_auto_delete_24h(conversation_id)
  ```

* **`sweep_expired_direct_messages_core()` replaced** — it now deletes call rows
  under the same predicates (`chat_auto_delete_24h` on **both** participants, so
  one participant opting out keeps the history for both) and returns
  `messages + calls`. The call DELETE runs **before** the `v_doomed` early return,
  which is the case that mattered: a chat whose only activity was a call had no
  expired messages and used to skip the sweep entirely.
* No new index: a partial index cannot express "within 24 hours of now"
  (`now()`/`clock_timestamp()` are not immutable). The existing
  `call_logs_conversation_idx (conversation_id, started_at desc)` already serves
  both the policy and the delete.
* `notify pgrst, 'reload schema'` so PostgREST sees the new policy immediately.

**Proof:** `tests/sql/call-log-24h-expiry.check.mjs` runs the real migrations in
PGlite as `anon` / `authenticated` / `service_role` and asserts, as both
participants: the aged call is unreadable, the fresh one is readable; an opted-out
pair keeps everything; a call-only conversation is emptied by the sweep; another
pair's expired call is untouched by a user-scoped sweep. Wired into the root
`npm test` chain.

### Clients

| Client | Change |
| --- | --- |
| `shared/chatExpiry.ts` | New `CALL_LOG_RETENTION_MS`, `isOnChatExpiryClock`, `isCallEntryVisible`, `pruneExpiredCallEntries` — one predicate for the timeline, the cache and the copy. Unknown timestamp / unknown clock ⇒ **keep**, because guessing "expire" would hide history from someone who opted out. Copy now says call history is deleted too. |
| Web `app/chat/[conversationId]/page.tsx` | Reads `conversation_auto_delete_24h(id)` for the thread and filters `visibleTimeline`'s call cards. Also fixes a real bug this work exposed: the realtime handler built its identity from `payload.new`, which is empty on DELETE, so **expired-call deletions were silently dropped** and the card stayed on screen. |
| Native `app/conversation.tsx` | Filters the cached page as it loads, and the merged timeline through `pruneExpiredCallEntries`. `callExpiryOn` comes from the session clock (hydrated on cold start) and is refreshed when `chat_expiry_conversation_ids()` answers. |
| Native `lib/chatExpiry.ts` | Remembers the clock set in memory **and** on disk (`chat-expiry:conversations`), `hydrateExpiryClock()` for a cold deep-link, and `purgeExpiredLocalCallHistory()` rewrites the `call-logs:<id>` KV copy so the phone cannot resurrect calls the server deleted. The sweep now purges messages, call KV and the RAM snapshot together. |

Live removal works through the path messages already use: the sweep's DELETEs
broadcast on the `call_logs` realtime channel, the open thread removes the card in
the handler, and the next sweep pass removes it from every client's cache.

---

## 2. A chat opens on its first frame

### What was true before

`app/conversation.tsx` *did* prefer the cache, but the first render began from an
**empty** transcript: rows appeared only after `loadTranscript()` resolved out of
SQLCipher, `openSkeleton` started `true` on every open, and
`CHAT_OPEN_BUDGET_MS` (4 s) guarded a skeleton that was already up. That is
"eventually, from disk" — and it is exactly what "still waits for network
fetching" feels like, because a cold SQLite open plus any hydration work can hold
an empty screen for as long as a request.

### What happens now

`lib/transcriptMemory.ts` (new) keeps a **process-only** snapshot per account:
8 conversations × 160 rows, 200 call entries, LRU, cleared on account change and
on sign-out. It is not a cache tier and never touches disk — SQLite stays the
only authority; this is just the object graph the next render needs, already
parsed.

* **First render paints the thread.** State initialisers read
  `peekConversation` / `peekTranscript` / `peekCallEntries` synchronously in the
  component body; `loading` and `openSkeleton` start `!warmAtOpen`, and the
  hydration baseline is the snapshot, so disk reconciliation cannot read the warm
  rows as deletions.
* **The screen is not gated on the network.** Disk and network reconcile behind a
  usable thread; the 4-second budget now only raises a non-blocking `historyError`
  hint for a genuinely cold conversation.
* **Something has to be warm.** The inbox warms the six newest threads on the
  first idle slot after the list paints (`scheduleIdleTask`, bounded, once per
  refresh), the row press still calls `prewarmConversation`, and
  `prewarmConversation` now seeds the snapshot as well as SQLite's page cache —
  reading the call page from the *same* connection, because `getLocalValue()`
  would queue a second `withAccountDb` task behind the serial queue we are
  already inside (a deadlock, not a cache miss).
* **Expiry never resurrects an expired row.** The snapshot is filtered by the same
  `isCallEntryVisible` rule, and purged with the database.

---

## Verification

| Check | Result |
| --- | --- |
| `node tests/sql/call-log-24h-expiry.check.mjs` (PGlite, real migrations) | pass |
| `whisper-native`: `tsc --noEmit` | clean |
| `whisper-native`: `npm test` | **1850 pass / 3 fail** — the 3 are pre-existing at HEAD (payment-checkout ×2, AGP 7.2.1 assertion), reproduced in a clean worktree |
| Root: `tsc --noEmit` | clean |
| Root: `npm test` (whole chain, includes the new SQL check) | exit 0 |
| `npx expo export --platform android` | exit 0 |
| New native tests | `tests/transcript-memory.test.mjs` (9), `tests/chat-expiry-call-history.test.mjs` (6), `tests/conversation-first-frame.test.mjs` (6) |
| Updated | `tests/skeleton-system.test.mjs` — the signed-off "skeleton on EVERY open" contract is now "skeleton only when there is nothing to paint", at the product owner's direction |
| Updated | `docs/GLASS-COVERAGE.md` regenerated (`npm run glass:coverage`) |

**Not claimed:** real-device confirmation. The instant-open path is exercised by
render tests with real `conversation.tsx` and a real snapshot module, but the
end-to-end feel on a phone (cold start, deep link, airplane mode) still needs a
device run.
