# Whisper Native — what works offline, screen by screen

**Audited:** 2026-12-27, at `main` @ `1af96af` (after PR #399); chat-open row
re-measured 2026-12-28 (brand + instant-open pass, PR #401).
**Method:** every route in `whisper-native/app/` was traced to the code that
feeds it — SQLite (`lib/localFirst/*`), the MMKV read cache
(`lib/offlineCache.ts`), Expo Image's disk cache, or a live Supabase/REST read.
Nothing here is inferred from the brief; each row cites the mechanism.

Three storage tiers exist, and the tier decides the answer:

| Tier | What it holds | Survives restart | Survives OS cache eviction |
| --- | --- | --- | --- |
| **SQLCipher DB** (`lib/localFirst`) | conversations, messages, profiles, reactions, drafts, pins/prefs, outbox, media index, call logs, whispers | yes | yes |
| **MMKV read cache** (`lib/offlineCache`) | last page of secondary lists (friends, saved, blocklist, activity log, feed history, discover people, wallet) | yes | yes |
| **Expo Image disk cache** | feed photos rendered previously | yes | not guaranteed (OS/app may evict) |

---

## A. Fully usable offline — reads *and* the writes it supports

| Route | Offline behaviour | Mechanism |
| --- | --- | --- |
| `/` (fork) | Routes on the cached session + cached profile-complete answer; never waits for Supabase | `lib/session.tsx`, `lib/sessionRestore.ts`, `app/index.tsx` |
| `/(tabs)/dms` — Inbox | Paints the whole inbox from SQLite; a failed refresh changes nothing on screen | `localInbox`, `repository.ts` |
| Inbox search | Searches cached message text (FTS5 index, LIKE fallback) | `searchMessages`, `searchConversationIds` |
| Inbox row actions | Pin, archive, mark unread/read all work offline (device-local list state) | `conversation_preferences`, `lib/chatListActions.ts` |
| `/conversation` (and `/chat/:id`) | Paints the thread on the first frame from the RAM snapshot (no disk or network prerequisite), then reconciles from SQLite; paginates cached history, restores scroll anchor; no transcript refetch when already synced | `lib/transcriptMemory.ts`, `peekTranscript` / `peekConversation` / `peekCallEntries`, `hydrateCachedTranscript`, `loadTranscript*`, `getConversationSyncCursor` |
| Chat — sending text/replies | Written to the outbox before the composer clears, delivered on reconnect, de-duplicated by `client_id` | `lib/outbox.ts`, `lib/localFirst/sender.ts` |
| Chat — voice notes, chat photos, stickers | Staged to persistent storage, queued, uploaded on reconnect | `lib/localFirst/media.ts` + outbox |
| Chat — reactions | Optimistic + queued | outbox `kind: "reaction"` |
| Chat — read receipts | Queued (`read` / `whisper-read`) | outbox |
| Chat — delete **for me** | Device-local tombstone, works offline | `hideMessageForMe` |
| Chat — draft | Persisted per conversation | `drafts` table |
| Chat — call history strip | Last known call log rows read locally, and expired ones dropped on the same 24-hour clock as the messages (`202612270001`) | `call-logs:*` in `sync_state`, `lib/chatExpiry.ts` |
| Chat — downloaded voice notes / attachments | Played/opened from persistent local files; undownloaded ones say so | `localMedia`, `resolveMedia` |
| `/chat-profile` (in-chat profile sheet) | Opens from the local conversation row; tab intents queue | `ChatProfilePage`, `chatProfileIntent` |
| `/(tabs)/profile` (own profile) | Header, bio, avatar and own timeline paint from cache | `readCachedProfile`, `readCachedMyPosts` |
| `/(tabs)/notifications` (Whispers) | Cached whispers + alerts render; mark-as-read queues | `readLatestWhispers`, outbox `whisper-read` |
| `/settings` | Every device setting applies immediately; the few account switches apply locally and queue for sync with an explicit "queued" message | `lib/profile.ts` `flushPendingAccountPrefs` |
| `/appearance`, `/notification-sounds` | Theme, bubble style and sound choices are device state | `lib/theme`, `lib/notificationSounds` |
| `/storage-data` | Usage, limits, media clearing and sync status are all local (restoration itself needs a connection) | `lib/localFirst/media.ts` |
| `/help`, `/legal` (`/privacy`, `/terms`, `/community-guidelines`), `/support`, `/contact-support`, `/feedback` | Static copy and mailto links | source text in `lib/legal.ts` / `app/support.tsx` |
| `/favorites`, `/pinned-messages`, `/blocked-keywords`, `/picker-test` | Static "coming soon"/fixture screens | `ComingSoonScreen` |

## B. Offline: last-seen content readable, new content and changes need a connection

| Route | Readable offline | Needs a connection |
| --- | --- | --- |
| `/u/:id` — another person's profile | Name, handle, bio, verification, avatar (persistent file) | Their posts timeline, metrics, follow/message/block actions |
| `/friends` (`/active`) | Cached roster, incoming/outgoing requests | Accept/decline/cancel/unfriend, discover scan |
| `/saved` (also `/saved-posts`, `/saved-messages`) | Cached saved posts | Saving/unsaving a post |
| `/blocklist` | Cached blocked list | Block/unblock |
| `/activity-log` | Cached entries | New page loads |
| `/coins` (also `/premium`) | Cached wallet balance + ledger | Buying coins, gifts, unlocks, verification purchase |
| `/public-feed` and feed cards | Up to 300 previously loaded posts (≤7 days); likes apply optimistically and sync | Compose/reply, repost, poll vote, save, view-once photo open, translations |
| `/whisper-detail` (also `/post/:id`) | Cached root post + replies | Replies, likes beyond the queued set, new replies |
| `/(tabs)/feed` — Home dashboard | Header, profile card, cached stats | The feed preview itself — deliberately shows `OfflineReconnectCard` instead of a stale feed |
| Chat — everything above | — | Editing a message, delete-for-everyone, pinning, typing indicators, attaching a **new** photo requires upload (the message is queued, the upload happens on reconnect) |

## C. Connection required — deliberate, with an explicit surface

| Route | Offline surface |
| --- | --- |
| `/(tabs)/discover` | `ConnectionRequired feature="discover"` — "Connect to the internet to explore Discover." |
| `/games` | `ConnectionRequired feature="games"` |
| `/create-whisper`, `/whisper`, `/u/:username` send | Anonymous whisper send is a server insert |
| `/feed-search` | Generic error/empty state — **the one surface not yet using the connection-required component** |
| `/topic/:topic` | Generic error/empty state (same gap) |
| `/analytics`, `/creator` | Creator dashboard reads are live-only |
| `/coin-history` | Live-only (the cached ledger lives on `/coins`) |
| `/verification` | Server-side eligibility and purchase |
| `/premium` (checkout), coin purchase | Paystack + server settlement |
| `/complete-profile`, `/setup`, `/change-password`, `/(auth)/*` (login, signup, forgot password) | Auth and account writes |
| `/call`, `/call/:conversationId` | Calls are live media |
| `/banned` | Ban status is a server read |

## D. Media honesty

- **Avatars**: persistent files for anyone whose face has been seen online (now including mobile data), and a deliberate neutral glyph when no file exists.
- **Chat voice notes**: persistent local copies; playable offline once downloaded (auto-download obeys the Wi-Fi/mobile policy in Storage & Data).
- **Chat photos are view-once by product rule** — they are never kept for replay, so "open it again offline" is not a supported behaviour by design.
- **Feed photos** use Expo Image's disk cache: usually still there after a restart, but the OS may evict it. They are not part of the verified media store.
- **View-once media** is deliberately excluded from every reusable cache and from restoration.

## E. What this means in one sentence

Open the app with no signal: it unlocks, shows the inbox, opens any chat you have
ever opened, reads its history, plays its downloaded voice notes, shows avatars
and profiles you have visited, searches your cached messages, and lets you write,
react and reply — those queue and leave when the radio returns. Discover, games,
creator analytics, public-feed writing, coin purchases, calls and account changes
ask for a connection in their own words; the rest of the app keeps working.
