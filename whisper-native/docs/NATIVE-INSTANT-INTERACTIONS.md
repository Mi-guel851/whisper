# Native interaction, feed media and chat follow-up

This patch builds on the offline fixes in PR #361. All changes are in `whisper-native/`; web/backend files, navigation, dependencies, native configuration, payment flows and ranking queries are unchanged.

## Causes and changes

### Touch feedback and friend requests

The global native pressable already forwards actions synchronously, uses native Android ripple feedback, and runs springs on the UI thread. This change does not fire actions on finger-down or change gesture ownership, because that could submit while scrolling or break long presses.

Several application handlers still waited for cloud/storage work before changing visible state. Discover and profile friend-request buttons now show pending immediately. The Friends active/discovery/match surfaces share an immediate pending set and avoid holding the busy state through a complete Friends refresh. Refusals restore the prior state; rate limits and duplicate checks remain server-controlled. A request is never represented as an accepted friendship.

No physical tap latency or frame-rate measurement is claimed. Browser/native renderer costs, device CPU/RAM, JS work and network latency all matter; blur alone does not explain these delays.

### Public post identity

Root posts, thread replies and inline feed replies copy the cached account's public username, display name and avatar into optimistic rows only when public identity was explicitly selected. Anonymous optimistic rows contain none of those fields. Pending rows no longer fall back to the anonymous handle merely because author metadata was omitted. A public self-post with temporarily unknown identity uses “You” until authoritative metadata arrives.

### Feed photos

Native previously seeded author-owned view-once posts as already spent and refused their open action. Both the main feed and thread screen now use the existing authenticated photo endpoint, which already exempts authors from writing a viewer receipt. Concurrent claims are deduplicated. Author fullscreen presentation stays behind the screenshot-protection gate and uses memory-only image caching; it never becomes an ordinary public image URL. Other viewers retain their single-look receipts and authorization rules.

Normal-photo timeline prefetch now warms the actual bounded timeline rendition instead of only the tiny blurred preview. Full-resolution prefetch begins on an ordinary photo press, without awaiting it before handling the tap. The fullscreen viewer uses the cached timeline rendition as its placeholder and loads the original through Expo Image's memory/disk cache. It no longer remounts on connectivity changes or hides cached content behind LoadingImage's minimum pulse. Profile photo viewers also request the original, keeping the timeline rendition separate.

This does **not** download every original in an unbounded feed. Timeline renditions are cached as encountered, and originals are cached as requested/opened. Native cache eviction and a first-time network fetch can still occur. View-once bytes are not included in ordinary prefetch or disk caching. The existing double-tap-to-like recognition window is retained so a double tap cannot accidentally spend a view.

### Message send and recovery

An outbox entry is now visible immediately, before SQLite I/O completes. The sender cannot transmit an entry while its initial write is pending. The composer still clears only after durable persistence succeeds, preserving text on storage failure. Hydration merges pending rows without losing durable entries, notification duplicates retain existing failed operations, and deleting a pending bubble waits for its write while excluding it from transmission.

A validated reconnect/resume resets transport-related waiting deadlines so an old exponential backoff cannot delay a recovered radio. It preserves server/rate-limit backoff and permanent refusals. Recovery and active flushing are coordinated so an acknowledged operation cannot be recreated by a stale retry update. Stable identifiers, server entitlement checks and real delivery/read acknowledgements remain unchanged.

The shared private broadcast/WAL message receiver already updates an active transcript directly, deduplicates events and repairs failed channels on reconnect/resume. The patch preserves that architecture and its regression coverage. A network path capable of reaching the server is still required for actual sending/receiving; signal strength alone cannot guarantee delivery time.

Saved voice playback skips another SQLite lookup when supplied an already verified local file from the bubble's media resolver. It still creates audio players lazily, honors call/proximity/audio-mode handling, and releases resources on completion/unmount. An undownloaded remote voice note requires network transfer and audio preparation.

### Receipts and offline history

Text/voice receipts stay in their bottom-right footer; photo receipts retain the bottom-right overlay. Bare incoming emoji/sticker receipts now also align right rather than inheriting the remaining left-aligned chip style.

Older history remains local-first. Reconnect re-enables older-history availability, and forward local pagination re-enables backward pagination when it evicts older rows from the bounded memory window. Users can revisit previously saved history in both directions instead of hitting a false endpoint after reaching the oldest cached message once.

Offline scrolling covers locally downloaded history and is limited by actual available storage/history. Cloud-only pages need to be downloaded while connected, using existing history/restoration flows. No public-feed restoration or new cloud backup is introduced.

## Validation and release

- Final native suite: **1,529 passed; zero failures, cancellations or skipped tests**. TypeScript, glass coverage, OTA readiness and the final Android Metro/Hermes export passed.
- Actual-screen tests traverse **2,400 cached messages backward, forward and backward again**, with **zero network requests** and a retained window of at most **1,200 messages**. The test renderer limits mounted cells to emulate virtualization; this is a paging/state test, not a phone memory/FPS benchmark.
- Behavioural tests cover public/anonymous optimistic metadata, author photo claims and deduplication, ordinary progressive viewers, memory-only protected viewers, immediate outbox visibility before a held write, disk-write failure, notification duplicates, retry deadlines, acknowledgement races and deletion before persistence.
- Existing realtime, outbox, entitlement, photo authorization, ranking and native regression tests remain enabled. Source fixtures changed where the requested viewer/identity design intentionally changes their previous expression.
- No physical Infinix/Pixel, real weak-radio, Bluetooth/speaker, airplane-mode restart or long-session stress test was executed. WhatsApp/X-equivalent latency or crash-free behavior is not claimed.
- No new native modules, config changes or schema migrations. Source remains compatible with runtime **1.4.0**; no new APK is required solely for this patch. No production OTA/APK is published here.
- Android exports in this workspace lack production public environment values and are structural validation artifacts only; do not release them.

Before production, test public/anonymous posts, author/viewer view-once images, ordinary image cache hits/misses, rapid friend requests with refusals, offline sends across force-close, reconnection during uploads, local voice playback, large-font receipt alignment and repeated bidirectional offline paging on a 3–4 GB Android device.

```sh
cd whisper-native
node node_modules/typescript/bin/tsc --noEmit
npm test
npm run check:ota
EXPO_NO_TELEMETRY=1 npx expo export --platform android --max-workers 2 --output-dir /tmp/whisper-instant-final-export
```

## Files in this follow-up

- `app/(tabs)/discover.tsx`
- `app/conversation.tsx`
- `app/create-whisper.tsx`
- `app/friends.tsx`
- `app/whisper-detail.tsx`
- `components/VoiceNotePlayer.tsx`
- `components/feed/FeedCard.tsx`
- `components/feed/PhotoWhisper.tsx`
- `components/profile/ProfileTabBar.tsx`
- `docs/GLASS-COVERAGE.md`
- `docs/NATIVE-INSTANT-INTERACTIONS.md`
- `lib/feed.ts`
- `lib/feedIdentity.ts`
- `lib/outbox.ts`
- `lib/useFeedEngagement.ts`
- `screens/feed/PublicFeedScreen.tsx`
- `screens/profile/ProfileScreen.tsx`
- `tests/conversation-render.test.mjs`
- `tests/feed-double-tap-topic.test.mjs`
- `tests/feed-edit-photo.test.mjs`
- `tests/helpers/chat-harness.cjs`
- `tests/native-instant-interactions.test.cjs`
- `tests/native-regressions.test.mjs`
- `tests/outbox-reconnect.test.mjs`
- `tests/photo-fling.test.mjs`
