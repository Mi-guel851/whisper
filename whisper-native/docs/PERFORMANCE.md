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

### 6.1 Screen time-to-interactive (the number JS alone knows)

Cold start (§6.2) ends when the *process* paints. It says nothing about whether
the screen the user asked for is usable, which is the only latency they feel:
a conversation that opens in 180ms and hydrates its history for another 700ms
is a stalled app, not a fast one.

Since this pass the app records that itself. `lib/useObserveScreenReady.ts`
already had the correct readiness gate for the observability SDK — session
restored, theme ready, splash faded, screen focused, its own content usable —
and it already marked on the *frame after* the commit rather than at the
commit. Tier 4 wires that same mark into `lib/screenTiming.ts`, a release-only,
bounded ring (40 routes × 20 samples) published on `globalThis`.

**How to read it off a phone**

```
# 1. install the release APK, open it, let the splash finish
# 2. drive one navigation loop, e.g.
adb shell am start -W -n com.whisper.app/.MainActivity   # cold
#    tap through: feed → conversation → back → notifications → back
# 3. read the table (Metro inspector / a dev-menu JS console, or the harness)
__WHISPER_SCREEN_TIMINGS__
```

Each row is `{ route, samples, medianMs, p90Ms, lastMs }`. `medianMs` is the
number to quote — a single open is noise. `p90Ms` is the number that decides
whether the screen "feels" fast on a slow phone. A route with `samples: 0` was
mounted but never reached readiness, which is itself a finding.

**What "ready" excludes, deliberately**

It is not "the first render" and not "the data arrived". A cached, offline or
error state counts as usable (that is what the user sees and can act on), while
a skeleton does not. Both the SDK mark and the ring share the gate, so the two
can never disagree about the same open.

**Targets, once measured**

| Screen | median | p90 |
| --- | --- | --- |
| Feed, warm start | ≤ 400 ms | ≤ 800 ms |
| Conversation (cached history) | ≤ 300 ms | ≤ 700 ms |
| Notifications | ≤ 400 ms | ≤ 900 ms |
| Any pushed settings-style page | ≤ 250 ms | ≤ 600 ms |

These are targets, not results. No number in this table has been observed on
hardware yet.

### 6.2 Named checkpoints (Phase 5)

`node scripts/measure-android.mjs --checkpoints` prints this list; the same
names live in `CHECKPOINTS` (`lib/screenTiming.ts`) and in every report JSON,
so a report is self-describing. Nothing here adds production work: cold starts
are adb's, route opens reuse the existing bounded release-only ring (now
re-armed on refocus, so warm opens sample too), and sheet/sync marks are
explicit `beginCheckpoint`/`endCheckpoint` calls a harness may wire — unwired,
they cost nothing.

| Checkpoint | Capture |
| --- | --- |
| `cold-start-logged-in` | `am start -W` ×N, force-stop between, `--auth-state logged-in` |
| `cold-start-logged-out` | same, signed out, `--auth-state logged-out` (welcome screen) |
| `cold-start-direct-dm` | VIEW intent on `https://whi-sper.me/chat/<id>` (`--dm-id`), force-stop between |
| `tab-switch-warm` | ring row per tab route; ≥10 warm switches, worst tab quoted |
| `sheet-open` | ring row `checkpoint:sheet-open` around a sheet presentation |
| `chat-open` | conversation route ring row; ≥10 open/back with cached history |
| `sync-burst` | ring row `checkpoint:sync-burst` around one sync drain |
| `feed-warm-paint` | feed route ring row on refocus; ≥10 leave/return cycles warm |
| `feed-scroll` | `gfxinfo framestats` over the scripted scroll: fps, janky %, frame p90 |

Each checkpoint carries a WhatsApp-class budget in the script registry
(`--budgets` prints them; targets, not results). The one-command release
profile — `npm run measure:profile -- --label <build> --auth-state logged-in
--dm-id <uuid>` — runs the adb captures, pauses for the manual tab/sheet/
chat/sync loops, and `--ingest-ring <report> ring.json` merges the ring
export and computes PASS/FAIL verdicts. `docs/DEVICE-PROFILING.md` is the
full user checklist; `docs/perf-results-template.json` is the blank report
shape. `--compare` diffs checkpoints (median and p90), feed fps and direct-DM
cold start, prints the after-report's budget verdicts, and warns if the two
reports' auth states differ.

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
| `@shopify/flash-list` 2.3.3 | Inbox, home and public feed use recycling; chat intentionally returned to normal-flow `FlatList` after dynamically sized bubbles overlapped | Recycling helps the non-chat lists; chat retains correct geometry until a device-tested variable-height alternative is available |
| `react-native-mmkv` 4.3.2 (+ `react-native-nitro-modules` 0.37.1) | `lib/storage.ts`: synchronous hot key-value state (Supabase session, offline cache, outbox) | AsyncStorage is async + serialized JSON on the native bridge; the session restore, cache hydration and outbox writes are all startup/scroll-adjacent. MMKV reads are synchronous memory-mapped IO |
| `expo-sqlite` 57.x | `lib/messageStore.ts` and `lib/messageStoreCore.ts`: asynchronous, ordered row-level transcript cache (`whisper.db`, `PRIMARY KEY (conversation_id, id)`) | Bounded multi-row transactions replace synchronous JS-thread per-row writes; the table reads an indexed range and the blob remains a fallback |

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


## 10. Follow-up (2026-10-29): chat hangs and intermittent screen error

### Confirmed in the code, not yet measured on a phone

- Opening a chat mounted the closed `MediaPicker` and its full `EmojiPanel`;
  this parsed the dataset, initialized effects and built initial list rows even
  if the picker was never opened. The photo editor also set up gestures,
  shared values and keyboard listeners while `photo` was null. Both are now
  mounted on demand. After its first open the picker stays mounted during
  closing and reopening, preserving tab/search state and the close animation.
- The globally mounted Whispers AI panel also initialized its modal tree and
  animation state before first use. It is now created on first use, retained
  across routes, and reset for a different/signed-out account.
- Transcript SQLite opened, queried, transacted and wrote every row using
  synchronous calls on the JS thread. The cache now uses async APIs, a single
  ordered queue, bounded multi-row transactions and validated cache rows. The
  server and outbox remain authoritative. Async cache writes can still be
  interrupted by process termination; the blob cache and server refresh remain
  fallback paths. If SQLite is slow, hydration can fall back to the blob without
  holding up the network; late cache/network answers are guarded by route and
  refresh sequence. Startup realtime inserts, edits and deletes are reconciled
  with cached rows even if they arrive before hydration. When the server wins
  the race, a queued range repair removes stale SQLite rows only inside the
  fetched range, preserves older pages and concurrent live IDs, and treats a
  sub-millisecond timestamp boundary conservatively. A failed batch is rolled
  back and the queue continues.
- Paging used to save the raw older page immediately and again through the
  reconciled message effect. A concurrent realtime delete could therefore be
  reinserted in the cache by a stale raw page. Only reconciled rows are saved.
  Outbox deduplication now uses a set instead of scanning the full history for
  each queued row.
- A deliberate 450 ms minimum hid ready chat content, and the offline skeleton
  timer cleared `openSkeleton` without clearing the separate `loading` gate.
  Ready data now appears immediately; an offline/stalled first load exposes a
  retry rather than waiting indefinitely, and a late success still reconciles.
- JSON cache rows previously accepted shapes that could throw during render
  even when their JSON parsed successfully. Both SQLite and blob hydration now
  skip malformed rows and let the network refill them. This is a defensible
  crash prevention, **not proof** that it caused the reported screenshot.

### Unknowns and device verification

The screenshot is the generic per-screen React error boundary; it contains no
exception or component stack. The cause of that specific crash is **unknown**.
The boundary continues to log the full error as `[whisper] screen crashed` in
Android logcat. In the updated client, **Copy error details** copies an
opt-in, privacy-filtered report (error category, component names and bundle
positions, without raw message content, URLs, paths or account IDs); nothing
is sent automatically. The report can be insufficient for an unclassified
exception, in which case capture the original logcat around reproduction and
review it for private information before sharing.

No device frame, memory or navigation timings have been measured for this patch.
Live Android blur remains a plausible GPU cost, especially on older hardware,
but the existing real-glass policy and scrolling backdrop were retained; do not
claim it is or is not the cause without a trace. Verify on low-end and newer
Android devices: cold open and rapid navigation, long history with pending
outbox items, offline/slow network and recovery, typing/scrolling, emoji
open/close, photo pick/crop/send, AI open/close, and repeated calls. Record JS
and UI frame times, memory and Android version/device model, and compare before
and after using the protocol in section 6. Tests with mocked native modules and
local SQLite do not prove actual GPU behavior, APK compatibility or backend
synchronization.

## 11. Bare workflow migration (2026-12-05): managed abstractions replaced

The app is still built by EAS with the same `eas.json`; what changed is which
layer executes each of the heavy abstractions. Nothing here is measured on a
phone — the sandbox has no Android device, emulator or CocoaPods — so this
section states exactly what the code now does and what the device protocol in
§6 must confirm.

### Replaced

| Managed abstraction | Now | Why |
| --- | --- | --- |
| `expo-blur` (`BlurView`, Dimezis snapshot blur) | the app's own `NativeBlurView` (`RenderEffect.createBlurEffect` on API 31+, `UIVisualEffectView` material on iOS, solid plate below 31) | a snapshot blur copies the window and blurs the copy on every re-blur. `RenderEffect` runs on the render thread over the live backdrop and never touches JS or bitmaps. |
| Expo Router JS tab bar (`<Tabs>`, JS highlight, `GlassSurface` backdrop) | `expo-router`'s `NativeTabs` → `UITabBarController` / `BottomNavigationView` | the OS control does the swap without JS, keeps one selection by construction, and its material is the platform's own. |
| core `Image` for remote photos | `expo-image` (`TimelineImage`, `LoadingImage`) | memory+disk cache, background decode, recycling keys. |
| core `Image` for the home hero backdrop | `expo-image` | same reason: a full-bleed JPEG re-decoded per mount. |
| core `TouchableOpacity` (none remained) / JS-responder `Pressable` | RNGH `Pressable` inside `components/SpringPressable` | press feedback on the UI thread; one primitive, one import. |
| `console.log` narration in release | stripped by `transform-remove-console` (production Babel env) | a release APK should not pay for log formatting; `console.error`/`warn` are kept because the crash recorder forwards them. |
| quoted-card frosted glass | an opaque nested plate | it was one GPU blur *per quoted post, per recycled row* — the single clearest per-card blur in the audit. |
| `setTimeout` re-targeting the screen-rescue animation | `withSequence(withDelay(...))` on the UI thread | the rescue now shares the animation's timeline instead of the JS queue's. |

### Added

- `lib/blurhash.ts` — the reference blurhash encoder over raw RGBA, plus
  `lib/blurhashPng.ts`, a 120-line 8-bit PNG decoder (pako + no Node builtins).
  Both are pure and unit-tested against reference vectors.
- `lib/blurhashUpload.ts` / `lib/blurhashStore.ts` — the hash is computed from
  the exact prepared bytes that were uploaded, and cached per Cloudinary public
  id in MMKV, so the photo's placeholder exists on the uploader's own device
  immediately. `PhotoWhisper` feeds it to `TimelineImage` when there is no
  server thumbnail.
- `plugins/withWhisperNativeChrome.js` — writes the Kotlin and Objective-C
  views into the generated projects at prebuild (they cannot be checked into
  `android/`/`ios/`: those folders are `.easignore`d and rebuilt from scratch).

### Budgeted

- First-paint entrance stagger: 5 cards (`STAGGER_LIMIT`), not 8. Everything
  past the fifth card paints at rest.

### Still open, and honest about it

- §6's device protocol (cold start, scroll FPS, tab-switch latency, memory)
  has **not** been run against these changes.
- On a device that has never seen a photo, its blurhash is unknown and the card
  shows the same solid plate as before. Propagating hashes across devices would
  need a server-side column, which is out of scope for this migration.

## 12. Tier 1–4 pass (2026-12-05): battery, timers, popup backdrop, gates

### The EAS build failed first — and that is now impossible to repeat

The first cloud build of the migration failed with:

```
NativeBlurView.kt:136:3 'addView' overrides nothing.
NativeBlurView.kt:142:3 'onRemoveView' overrides nothing.
```

Both are my bugs, both the same shape: an `override` that does not match a real
framework signature.

- `ViewGroup.addView(View, int, LayoutParams)` declares the **parent** type.
  Inside a `FrameLayout` subclass the bare name `LayoutParams` resolves to
  `FrameLayout.LayoutParams`, so the short form overloads nothing.
- `onRemoveView` does not exist on `ViewGroup` at all — it is a
  `ViewGroupManager` hook (the RN side). The `ViewGroup` equivalents are
  `removeViewAt` / `removeAllViews`.

Fixed. More importantly: `npm run native:check` now compiles the app's Kotlin
against faithful Android SDK stubs, and a test **mutates the source back to the
broken form** to prove the gate fails. `npm run verify` = typecheck + Kotlin +
full suite, so this class of error cannot reach a cloud build again.

### Tier 1 — the battery rule is now structural

`lib/foregroundInterval.ts` is the only sanctioned repeating timer, in two
flavours: `useForegroundInterval` (hooks) and `armForegroundInterval`
(services). It disarms on `background`, ignores iOS's transient `inactive`,
re-arms with **one** catch-up read on return, and swallows task failures.

Moved onto it: ban status, feed view counts, Paystack reconciliation, the terms
gate, the greeting clock, the in-call clock, and the hourly session heartbeat.
`bans.ts` was the worst case — a 60-second poll with **no `AppState` guard at
all**.

`tests/foreground-timers.test.mjs` executes the helper against a fake `AppState`
and fake timers, then audits every remaining `setInterval(` in `app/` and `lib/`
against an allow-list where each entry states why it is safe to keep ticking.

### Tier 2 — the leftovers

- `PopupBackdropHost`: core `Animated` + `setTimeout` watchdog → Reanimated with
  a UI-thread completion callback. No timer owns the fade any more.
- `KeyboardAvoidingView` (create-whisper, creator, whisper-detail, AuthShell) →
  `KeyboardShift`. KAV's Android `height` mode double-shrinks the composer and
  `undefined` leaves the caret under the keys on edge-to-edge devices;
  KeyboardShift measures the real overlap.

### Tier 4 — measurement, so the next claim is a number

- `npm run measure:android -- --label before` runs the §6 protocol on a
  connected phone: cold start ×N (`am start -W` with force-stop between runs),
  PSS after start and after a scripted scroll, janky-frame % and p90 from
  `dumpsys gfxinfo framestats`, and battery mAh over a 5-minute **foreground**
  window and a 5-minute **background** window — that second window is where an
  unguarded timer shows up.
- `npm run measure:compare -- before.json after.json` prints the deltas with a
  ±3% noise floor, so a single-phone difference cannot be mistaken for a result.
- With no device attached it exits 2 and says so. It never invents a number.

## 13. Tier 1–4 completed (2026-12-05, second pass)

The first pass left five items unmeasured. This one finished them, and each
entry below names the cost that was actually removed rather than the API that
was adopted.

### Tier 1 · sheets — the JS engine is gone

**Every pop-up now has a written verdict**, and `tests/popup-surface-verdicts.test.mjs`
fails on any new bare `<Modal>` that has not been classified as a sheet, card,
viewer, banner, side panel or third-party window. The reason is that "still a
`Modal`" reads like an unfinished item, and the tidiest-looking fix is to turn
a working centred dialog into a bottom sheet — which is a different control, not
a faster one. Five centred cards, two finger-anchored menus, one side panel and
seven immersive viewers stay where they are on purpose; the test makes that
decision visible instead of leaving it to whoever opens the file next.


`@gorhom/bottom-sheet` (and its `@gorhom/portal` dependency) is **removed from
`package.json` and the lockfile**, not merely unused. Every `<Sheet>` in the app
now animates one `translateY` spring on the UI thread
(`components/NativeSheet.tsx`):

| removed | why it cost the user |
| --- | --- |
| snap-point sort after mount | ran in the frame after the tap |
| `enableDynamicSizing` re-measure | a second layout pass once content measured |
| `forceClose` + JS callback | exit start and end both waited on JS |
| second gesture root | an extra tree around every sheet |
| `BottomSheetTextInput` registration | an input that could not focus until the JS sheet said so |

What is **kept, deliberately**: the modal window. A sheet is raised from inside
a screen, and the tab bar is drawn *over* every scene in the tab stack, so an
in-tree panel on a tab would slide up underneath the dock. The web's answer is
`createPortal(…, document.body)`; the native equivalent is a window.

What is **not** used, and why: `FormSheet` from `react-native-screens/experimental`
is a real `BottomSheetBehavior` dialog on Android and `UISheetPresentationController`
on iOS, and it is the right destination — but it is only compiled when RNScreens
is built with `RNS_GAMMA_ENABLED=1`, which Expo prebuild does not set. Rendering
it today would resolve a `codegenNativeComponent` with no view manager and throw
on the first tap. `lib/nativeSheet.ts` holds that verdict as a single boolean
with the reason next to it, and `tests/native-sheet.test.mjs` fails if someone
flips it without doing the build work first.

Centred dialogs (`variant="center"`, 5 sites) stay on the measured FLIP path: a
centred card that scales in from the pressed point is what the web draws, and a
bottom sheet would be a different control.

### Tier 2 · lists and images

- `notifications.tsx` — both panes (whispers, alerts) recycle. FlashList 2 has
  **no `sections` prop**, so `lib/sectionRows.ts` flattens sections into typed
  heading/item rows; empty sections contribute nothing at all.
- `chat/EmojiPanel.tsx` — same flattening. Sticky headings are row indices now
  (`stickyHeaderIndices`), and a category jump is an exact `scrollToIndex`, so
  the estimated jump and its 80ms settle timer are deleted.
- `conversation.tsx` — **still a FlatList, on purpose.** It positions each row
  from a measured height, and a row that grew after measurement (voice duration,
  quote wrap) left its neighbours on stale offsets and bubbles overlapped. A
  test asserts that reason is still written down, so a future "finish the
  migration" cannot silently reintroduce the defect.
- `LoadingImage` — `recyclingKey` (the native view is reused across recycled
  cells), `allowDownscaling` (a 4000px photo is never decoded in full to fill a
  56px avatar), and no skeleton pulse on a memory hit, because a pulse exists to
  cover a fetch and a memory hit has no fetch.

### Tier 3 · bundle splitting

`app.json` sets `extra.router.asyncRoutes` to `{ android: true, ios: true,
default: false }`. The router context is then generated with `importMode:
'lazy'`, so each route module becomes its own async require instead of being
linked into the 12 MB initial bundle. Verified against Expo's own resolution
function (`getAsyncRoutesFromExpoConfig`), not against the presence of a key.

**Honest limit:** this controls *whether route modules are split*, not how the
0.1 MB-per-route chunks are grouped. On native there is no `splitChunks` — the
export path hard-codes `splitChunks: false` for native — so the win is "routes
load on demand", not "a smaller Hermes bytecode file". The bytecode size will
only move once `expo export` emits per-route `.hbc`, which it does not yet.

### Tier 4 · screen TTI

`lib/screenTiming.ts`: a release-only, bounded ring (40 routes × 20 samples)
fed by the same readiness gate the observability SDK already used — session
restored, theme ready, splash done, screen focused, its own content usable —
and marked on the **frame after** the commit, not at the commit. It is published
on `globalThis.__WHISPER_SCREEN_TIMINGS__` as `{ route, samples, medianMs,
p90Ms, lastMs }` per route and is specified end to end in §6.1 below.

Cost per screen open: one Map read and one object write. No timer, no listener,
no subscription. Dev builds record nothing.

### What is still unmeasured, and why

Everything in §6 that needs a device: cold start, FPS, memory trend, battery
mAh, and the TTI numbers themselves. The tooling is committed and tested
(`npm run measure:android`, `npm run measure:compare`, §6.1). No phone exists in
this environment, so no number is claimed.

The 7 `createContext` sites also stay as they are until a measurement says the
provider re-renders are visible; merging contexts without evidence is churn.

## 14. What can and cannot go out over the air

`expo-updates` ships JS to an **already installed** APK, and that APK decides
which native view managers, modules and effects exist. So "is this OTA-safe?"
has nothing to do with how big the diff is and everything to do with what the
installed binary contains.

Run the guard before believing any answer:

```bash
eas build:list --platform android --channel production --status finished --limit 50 --json > /tmp/builds.json
node scripts/auto-ota-compatibility.mjs /tmp/builds.json
```

It compares the file manifest of the APK's source commit against `HEAD` and
refuses the update if anything under `plugins/`, `modules/`, `android/`, `ios/`,
`app.json`, `package.json`, `package-lock.json`, `eas.json` or
`assets/sounds/` moved.

### The three cases, as of this branch

| Target binary | Verdict | Why |
| --- | --- | --- |
| 1.4.1 as installed today | **NO** | It was built before `plugins/withWhisperNativeChrome.js` existed, so it has no `NativeBlurView` view manager. The whole glass system is native here. |
| A rebuild of `main` without the Kotlin fix | **NO** | `NativeBlurView.kt` changed, and a native input change always needs a new binary. |
| A rebuild *with* the Kotlin fix, same version | **YES** | The only native-input delta on top of it is that Kotlin file, which is now inside the binary. The other 14 changed files are JS. |

### What this means in practice

The UI/behaviour fixes (dead buttons, square corners, the badge, the colliding
cards, the icon set) are all JS and would fly on any correct binary — but the
blur fix is Kotlin, and the guard is deliberately all-or-nothing on a commit
range. So the honest sequence is:

1. **Build `1.4.2`** (versionCode 24) from this branch. This picks up the blur
   fix, the native chrome plugin and the JS.
2. **OTA from that binary onward.** Anything after it that touches only the 14
   JS files is publishable with `eas update`.

### The rule that made case 1 survivable

`components/native/NativeBlurView.tsx` used to call
`requireNativeComponent("NativeBlurView")` unconditionally. On any binary that
predates the plugin that throws
`Invariant Violation: … was not found in the UIManager` on the first screen
that draws glass — an app-wide crash delivered over the air. It now asks
`UIManager` for the view manager first and falls back to the themed plate.
`tests/ota-native-fallback.test.mjs` fails if that check is removed or moved
after the require.

**A missing blur is a flat surface. A missing view manager is a white screen.**
Any future native module must degrade the same way, because the binary that
receives a bundle is always older than the bundle.
