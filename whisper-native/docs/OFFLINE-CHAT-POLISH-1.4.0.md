# Offline chat corrections for APK 1.4.0

This change addresses the supplied 1.4.0 screenshots and keeps all edits inside `whisper-native/`. The web app, dependencies, native configuration, payment flows and database schema are unchanged.

## Behaviour

- Conversation hydration no longer mistakes a slower encrypted disk read for missing offline history. Existing messages remain visible during refresh; the large offline panel and synchronization labels have been removed from the transcript/composer.
- Older history reads SQLite first, even when online. Once saved history ends offline, scrolling stops requesting absent pages; reconnect reconciliation continues through the existing history loader.
- Inbox hydration waits for the account storage gate to activate and coalesces local change notifications into one active read plus one follow-up. A known offline refresh clears the loading state without waiting for a radio request.
- Chat profiles first check the account-scoped, non-revoked local conversation. Previously saved peer details are restored locally. Online RLS validation and revocation handling remain authoritative. New/uncached conversations still require a connection.
- Cached bubble-style grants permit local selection of previously confirmed available colours. Premium/Gold grants require an unexpired server expiry for new choices. Legacy owned styles remain supported. New purchases and new grants cannot be established offline.
- Bubble choices use a persistent, account-scoped latest-choice queue. Reconnect sends the existing zero-price RPC. An old response cannot erase a newer choice; transport failures retain the queue and server refusals reconcile against authoritative state.
- Exact verified badge colour and expiry are persisted in encrypted account storage. Restarted offline sessions restore eligible badges; expired badges and another account's snapshot are excluded. This display cache grants no permissions.
- Sent/received ordinary voice notes already in persistent storage resolve directly into the player. Legacy `is_view_once: null` voice notes are treated as ordinary, matching the server. Hydrating a saved player does not auto-play it. A remote-only voice note fails clearly offline rather than buffering indefinitely.
- View-once/consumed media remain excluded from reusable media storage. The photo-claim API and its authorization rules are unchanged.
- Text receipts use a bottom-right footer, independent of wrapping. Existing media corner receipts remain; bare emoji/sticker receipts align right.
- Public/feed avatars use the existing image cache instead of initiating managed persistent downloads for every rendered author. Own pictures and known conversation peers retain offline support. Valid managed files remain deduplicated by the existing media resolver.
- Storage and Data lists downloaded chat media rather than dozens of individual avatar entries. Actual storage totals still count avatar bytes; no user files are silently deleted.
- Anonymous name consumers share one initial encrypted profile read per account and write changed names only, reducing contention for inbox/chat reads.
- Profile tab chrome responds urgently while list replacement uses React's transition scheduling. Media row grouping is memoized and decorative like-state synchronization uses the existing nonurgent work gate.
- Username editing remains in Edit Profile, including validation, uniqueness handling and shared identity updates; its duplicate Settings editor is removed.
- Public profile posts remain network-backed and are not included in private-message restoration.

## Storage and migration

The existing account-isolated SQLCipher database, secure keys, paged transcript tables, media records and durable outgoing-message queue are reused. No schema migration is added and no existing data is reset.

Badge snapshots are stored under `verified-badges:v1` in encrypted `sync_state`. Chat-profile details use `chat-profile:<conversation>`. Bubble grant/choice metadata use account-prefixed lightweight preference keys; no chat content is stored in these preference entries. Queue mutations are serialized to protect newer choices from late acknowledgements.

Normal text/voice/image outgoing operations continue to use the existing durable outbox, server authorization, stable identifiers, retry and receipt reconciliation. Removing visible synchronization copy does not stop synchronization.

## Validation

Executed in the development workspace:

- Native TypeScript: `npx tsc --noEmit`.
- Full native suite: `npm test`: **1,517 passed, zero failures, cancellations or skipped tests**.
- Focused actual-screen tests cover cached offline voice playback without autoplay, cached membership without live profile queries, delayed cache hydration, paging/realtime deletion races, and existing message rendering.
- Additional behavioural tests cover grant expiry/account isolation, persisted offline colour changes, latest-choice acknowledgement races, exact offline badge colour/expiry after module restart, and 100 concurrent anonymous-name consumers sharing one disk read.
- Android Metro/Hermes export succeeds. This is structural validation, not a production release: production public environment values are unavailable in the workspace export.
- `npm run check:ota` confirms project runtime `1.4.0` and channel `production`.
- Glass coverage regenerated; `git diff --check` is clean.

Existing source fixtures were updated where the requested design intentionally removes the duplicate Settings editor, chat sync labels or offline panel. Behavioural race and authorization assertions remain enabled.

No physical Infinix/Pixel tests, airplane-mode device restart, audio hardware check, long-session memory/FPS measurement, authenticated production payment test or OTA installation was executed. No guarantee of WhatsApp-equivalent performance or crash-free operation is made.

## Release and acceptance

These changes introduce no native modules, configuration changes or new schema. They are compatible in source with the existing 1.4.0 runtime; a new APK is not required solely for this patch. Devices on older runtimes still need the matching offline-enabled binary. No production OTA/APK was published.

Before release, use the production EAS environment and verify on a 3–4 GB Android device:

1. Open a previously downloaded chat/inbox, force-close, enable airplane mode, restart and reopen.
2. Scroll saved history, open the chat profile, confirm badge colour and change an eligible bubble colour.
3. Play previously downloaded ordinary voice notes, including legacy notes. Confirm no automatic playback and no view-once reuse.
4. Queue text/voice offline, restart, reconnect and confirm one server message per operation with real receipts.
5. Revoke access/delete messages online and confirm reconciliation; switch accounts and log out to verify isolation.
6. Check timestamp placement for wrapped text, replies, emoji, voices and images at large font sizes.
7. Exercise profile tabs and long inbox/feed sessions while measuring touch latency, memory and dropped frames.

Development checks:

```sh
cd whisper-native
npx tsc --noEmit
npm test
npm run check:ota
EXPO_NO_TELEMETRY=1 npx expo export --platform android --max-workers 2 --output-dir /tmp/whisper-offline-polish-export
```

Never publish the workspace export with missing production values. Use the existing reviewed production release workflow after device validation.

## Files in this change

- `app/(tabs)/dms.tsx`
- `app/conversation.tsx`
- `app/settings.tsx`
- `app/storage-data.tsx`
- `components/Avatar.tsx`
- `components/MessagingStatus.tsx`
- `components/VoiceNotePlayer.tsx`
- `components/chat/ChatProfilePage.tsx`
- `components/profile/ProfileTabBar.tsx`
- `docs/GLASS-COVERAGE.md`
- `docs/OFFLINE-CHAT-POLISH-1.4.0.md`
- `lib/bubbleEntitlements.ts`
- `lib/bubblePreference.ts`
- `lib/bubbleStyle.ts`
- `lib/dms.ts`
- `lib/identity.ts`
- `lib/localFirst/sync.ts`
- `lib/verified.ts`
- `lib/verifiedSnapshot.ts`
- `screens/profile/ProfileScreen.tsx`
- `tests/account-identity.test.mjs`
- `tests/conversation-render.test.mjs`
- `tests/helpers/chat-harness.cjs`
- `tests/membership-badge-cache.test.cjs`
- `tests/offline-chat-polish.test.cjs`
- `tests/responsiveness-regressions.test.mjs`
- `tests/session-growth.test.mjs`
- `tests/settings-copy.test.mjs`
- `tests/skeleton-system.test.mjs`
- `tests/unlock-ceremony-username.test.mjs`
