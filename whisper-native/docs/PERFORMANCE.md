# Whisper Native — performance audit, baseline and optimization record

Scope: `whisper-native/` only. The web app was **not modified** in this pass
(read-only reference, per mission). Stack at audit time: Expo SDK ~57.0.27,
React Native 0.86.3, Reanimated 4.5.1, Gesture Handler ~2.32, New
Architecture enabled (`app.json: newArchEnabled`), production target a
release Android APK via EAS (`eas.json`, apk + app-bundle profiles).

## Honesty box — what was and was not measured

- **Measured in this environment (real numbers, reproducible):** JS-logic
  wall-clock timings via `scripts/perf-bench.mjs` (Node v22, linux x64);
  the full automated test suites; TypeScript; static code-path inventory.
- **NOT measured here:** FPS, frame times, cold/warm startup, touch latency,
  memory on device. This sandbox has no Android device or emulator, and no
  figure of that kind is claimed anywhere in this document. Section 6 is
  the exact on-device protocol the numbers must come from. Any
  "WhatsApp-level" claim before that protocol runs would be fiction.

## 1. Baseline (code-level, before this pass)

Measured with `node --experimental-strip-types scripts/perf-bench.mjs`:

| Hot-path logic | Result |
| --- | --- |
| verifiedCore `idsNeedingVerification`, 10k ids | 1.20 ms/op |
| verifiedCore `chunkIds`, 10k ids @200 | 0.010 ms/op |
| feedSearchCore `filterFallbackRows`, 2k posts | 0.133 ms/op |
| Notifications hint lookup (old `find()` per row, 300 rows) | **0.190 ms/pass** |
| Notifications hint lookup (new `Map.get`, 300 rows) | **0.003 ms/pass (~63×)** |

Static inventory of the surfaces that carry frames:

| Surface | State found |
| --- | --- |
| Public feed list | Memoized `FeedRow`, one stable actions object, once-per-post entrances, tuned windowing (prior pass) |
| Conversation transcript | Inverted FlatList, memoized rows, stable `renderItem`, once-per-conversation hygiene; idempotent sends via `client_id` + persistent outbox (`lib/outbox.ts`, `lib/dms.ts`) |
| Inbox (DMS) | Memoized `ChatCard`, hoisted `keyExtractor`, `windowSize 7` |
| Notifications | **Not memoized, inline renderItem minting ~9 closures/row, `hints.find()` O(rows×hints) per render, index-staggered spring entrances replaying on recycle, untuned SectionList defaults (windowSize 21)** ← the outlier |
| Tab bar | Render-derived single-source highlight; screens freeze on blur (`react-native-screens`) |
| Startup | 5 s designed splash floor (preserved by requirement), local-first session/profile restore, boot overlay non-blocking; crash recorder armed at entry |
| Realtime | Singleton channel managers with topic dedupe (`lib/realtime.ts`), broadcast delivery helper, presence owned centrally |
| Media | `expo-image`; view-once bytes memory-only (never disk-cached); gallery uploads sequential under one signature (prior pass) |

## 2. Bottlenecks found, with evidence, in priority order

1. **Notifications list re-rendered wholesale on any state tick.**
   `app/(tabs)/notifications.tsx` built ~9 fresh closures per row inside an
   inline `renderItem`, resolved each row's hint with a linear scan, and
   replayed a staggered spring entrance on recycled rows. Any realtime
   whisper landing re-rendered every mounted card. Fixed (§3).
2. **No shared View Once glyph.** The single-view indicator was a generic
   `image-outline` icon plus a loose "1" text badge on photos, and nothing
   at all on playable voice notes — four near-misses instead of one sign.
   Fixed (§4).
3. SectionLists ran with React Native's default windowing (21 screens of
   rows mounted) on both notification tabs. Fixed with the same tuning the
   feed uses (windowSize 9, batching 6/50 ms).
4. Everything else audited — feed, transcript, inbox, startup, realtime,
   outbox — already implements the WhatsApp-pattern (optimistic +
   idempotent + memoized + frozen background screens) and was left alone.
   Changing working, measured-fine code is how perf passes create bugs.

## 3. Changes implemented in this pass

- `app/(tabs)/notifications.tsx`
  - `WhisperRow` / `AlertRow` are `React.memo` cells receiving only their
    own primitives + row data; all callbacks flow through ONE stable
    `rowActions` object dispatching via a latest-ref (the established
    FeedRow pattern — no new state manager, no new networking).
  - Hints resolve through a `Map` built once per hints change
    (0.190 → 0.003 ms per 300-row pass, §1).
  - Entrance animation fires **once per whisper id** (`enteredIds`);
    recycled rows mount still. The index-staggered `.springify()` replay
    is gone.
  - Hoisted `keyExtractor`; both SectionLists tuned
    (`windowSize 9`, `initialNumToRender 8`, `maxToRenderPerBatch 6`,
    `updateCellsBatchingPeriod 50`).
- `components/ViewOnceMark.tsx` (new) + integrations (§4).
- `scripts/perf-bench.mjs` (new) — the baseline above, re-runnable.
- `tests/view-once-mark.test.mjs` (new) — §4/§5 pins.

## 4. View Once indicator (mission §6)

One component, `components/ViewOnceMark`: an SVG ring (stroke 1.8/24) with
a path-drawn bold "1" at ~52% of ring diameter — WhatsApp's single-view
dialect, Whisper's ink (the caller passes the bubble's text colour), no
font glyph, no emoji. `opened` renders the hollow ring (consumed state).
It now appears, identically, on:

- the conversation **photo pill** (replacing `image-outline` + the loose
  "1" badge; hollow when opened);
- the **locked voice pill** (mic + mark; hollow once played);
- the **voice player** (`components/VoiceNotePlayer`) — trailing slot,
  never overlapping play target, waveform or duration; hollows + dims
  when consumed;
- the **composer**: photo-send preview chip ("View once") and the voice
  recorder review hint row;
- the **inbox conversation list**, as a prefix on view-once previews.

Functional integrity (verified by inspection + pins in
`tests/view-once-mark.test.mjs`): the indicator always derives from the
persisted row (`is_view_once` on `direct_messages`; photo insert and the
`send_voice_note` RPC both carry it), so it survives restart/realtime
reconciliation; the player still refuses a second play of a consumed
note; claimed bytes stay memory-only; ordinary (non-view-once) media —
stickers, GIFs, feed photos — never wear the mark. Honest limits, as
required: no client can promise screenshot prevention on Android, and
nothing here claims it; single-view enforcement lives in the claim
endpoints (`/api/photos/view`, `/api/audio/view`), unchanged.

## 5. Native Android modules

**None added.** Every candidate was checked against the rule "measured
bottleneck or missing capability first": lists, gestures (Reanimated
worklets already), audio (expo-audio behind `lib/audioPlayer`), uploads
and notifications are all served by supported Expo modules already in
the tree. Custom Kotlin would add EAS/prebuild maintenance for no
measured gain. Revisit only if the §6 protocol shows a specific native
gap (e.g. notification presentation) with numbers attached.

## 6. On-device verification protocol (to run on the release APK)

Not yet executed — requires hardware this environment does not have:

1. Build: `eas build --profile production` (or `npm run apk`), install on
   one low-end (≤3 GB RAM, 60 Hz) and one mid/high-refresh device.
2. Cold start ×10 (force-stop between), warm start ×10 — logcat
   `ActivityTaskManager: Displayed` + time to first interactive feed.
3. Scroll: 500-post feed + 300-message transcript + 300-row notifications,
   Perfetto/`gfxinfo framestats` — target 60 FPS sustained on the 60 Hz
   device, P95 frame < 16.7 ms.
4. Tap-to-feedback: high-speed camera or `input` latency sampling on tab
   switches and Send — targets: feedback ≤ 100 ms P95, optimistic bubble
   ≤ 100 ms P95, local navigation usable ≤ 300 ms P95.
5. Message ack: send on 3G-throttled profile; optimistic render vs server
   confirmation timed separately; kill network mid-send, restore, verify
   outbox retry dedupes (one row, one `client_id`).
6. Memory: 30 min mixed navigation, Android Studio Profiler heap trend —
   no monotonic growth across repeated tab cycles.
7. View Once matrix (§4 surfaces × incoming/outgoing × light/dark ×
   consumed/unconsumed) with screenshots at 100% for ring/numeral
   alignment against the reference proportions.

## 7. Regression status

- `npx tsc --noEmit`: clean.
- Native suite: see the commit message for the count; known pre-existing
  failure is the AGP 7.2.1 pin in a vendored native module, untouched.
- Behaviour contracts preserved: auth/session restore, anonymous
  identities, chat unlock + coin gates, view-once claim flow, receipts,
  uploads, notifications, calls, themes, reduced motion (entering
  animations still respect the app's reduced-motion paths where they
  existed; the notifications entrance now matches the feed's
  FadeInDown-once pattern).

## 8. Unresolved / next evidence to gather

- All §6 device numbers (blocking any WhatsApp-equivalence claim).
- Whether Discover's ScrollView sections need virtualization — only if a
  §6 trace shows jank there; its lists are short rails today.
- FlashList was evaluated and **not** adopted: no measured deficit in the
  current FlatList cells after this pass, and swapping list engines
  without a deficit trades known behaviour for unknown edge cases.

## 9. Addendum (2026-10-22): FlashList, MMKV, SQLite — adopted with constraints

Supersedes §8's FlashList note. The renderer/storage swap shipped here is
justified by architecture, not by a device trace (none exists yet — §6
still applies before any frame-rate claim):

**New native modules — and why each earned its place:**

| Module | Role | Why not the existing foundation |
| --- | --- | --- |
| `@shopify/flash-list` 2.3.3 | The four hot lists (chat, inbox, home, public feed): per-kind cell recycling via `getItemType`, `maintainVisibleContentPosition` instead of JS stick-scrolls | RN 0.86's FlatList does not recycle by kind, so a fling pays every mounted row's re-layout; this is the frame path, exactly where a native-backed renderer belongs |
| `react-native-mmkv` 4.3.2 (+ `react-native-nitro-modules` 0.37.1) | `lib/storage.ts`: synchronous hot key-value state (Supabase session, offline cache, outbox) | AsyncStorage is async + serialized JSON on the native bridge; the session restore, cache hydration and outbox writes are all startup/scroll-adjacent. MMKV reads are synchronous memory-mapped IO |
| `expo-sqlite` 57.x | `lib/messageStore.ts`: row-level transcript cache (`whisper.db`, `PRIMARY KEY (conversation_id, id)`) | The JSON blob cache rewrote the whole conversation per message and parsed it whole to render; the table upserts O(1) per row and reads one indexed range |

Design constraints that keep this safe:

- **MMKV is a hot-path layer, not a rewrite.** One adapter surface
  (`kvGet/kvSet/kvDelete/kvKeys`); cold one-off flags stay on
  AsyncStorage. If the native module is absent (Expo Go, web, an
  older binary receiving JS first), the layer degrades to an in-memory
  map instead of crashing.
- **Sessions migrate, never evaporate.** The Supabase storage adapter
  reads the legacy AsyncStorage token once, copies it into MMKV, and
  the upgrade does not sign anyone out.
- **SQLite is a cache, not a source of truth.** Server stays
  authoritative; the blob cache remains behind every SQLite miss, and
  every SQLite failure is swallowed into the old path.
- **Chat semantics preserved.** The transcript keeps `inverted` (all
  index/anchor math unchanged); FlashList's promise-based
  `scrollToIndex` rejections get the same bounded retry + honest toast
  FlatList's `onScrollToIndexFailed` used to provide.
- **The public feed's blur header** was the sticky list row; FlashList
  has no `stickyHeaderIndices`, so it is now a fixed sibling above the
  list — same pixels, and a full-width `BlurView` leaves the recycle
  path entirely (also cheaper under the blur discipline).

**Release discipline (important):** these are native modules, so this
bundle **must ship as a new binary** (`version` bumped 1.0.2 → 1.1.0,
which starts a new OTA runtime). Do not publish it as an EAS Update to
the 1.0.2 channel — old binaries would run JS that degrades (falls back
per above) but never gains the speed, and mixing runtimes helps no one.
After the 1.1.0 APK exists, run §6 step 2/3 against the old §2 baseline
before claiming any number moved.
