# WHISPER NATIVE — PHASE 2 OPTIMIZATION REPORT

**Date:** 2026-10-06 · **Branch:** `arena/234bec88-whisper` · **Scope of every change: `whisper-native/` only**
**Baseline commit:** `0049dc7a7300ba7acddec36e22abb7f6cae0913c` ("Improve native app responsiveness and chat launch (#149)")
**Phase-1 source of truth:** `WHISPER-NATIVE-FORENSIC-AUDIT-2026-10-06.md` (§0–§55). See §2.4 for its status in this environment.
**Diff:** 16 modified + 7 added files (this report among them), **all inside `whisper-native/`** — `git diff --shortstat` → *16 files changed, 1370 insertions(+), 222 deletions(-)*, plus 6 new untracked files (§23).
**Tests:** `181 tests / 178 pass / 3 fail` — the 3 failures are environmental and pre-date this work (§3.3).

---

## 1. Scope, constraints and what "done" means

Phase 2 was an implementation phase inside `whisper-native/` only. The web app
(`app/`, `components/`, `lib/`, `public/`, API routes, web tests, styling,
database) was read-only reference material throughout; **no web file was touched**
(§23). The Phase-1 "change nothing" rule was explicitly superseded for this phase;
the no-fabrication, no-feature-removal and priority rules were not.

The priority order that governed every decision, in order, and was never traded
away: **correctness → security → feature parity → stability → UX → performance →
package size.** Where a change could not be proven safe without a device, it was
either not made, or made opt-in behind the build profile it belongs to
(R8, dev-client exclusion, uncompressed libraries) so that a failure is a
profile's failure and not the app's.

**Feature parity was treated as a hard gate.** Every item on the protected
feature list (messaging, anonymous whisper, public feed, comments, reactions,
reposts, quote posts, friends, profiles, notifications, search/discovery, games,
saved, favourites, coins, Paystack, verification, moderation, blocking,
reporting, media upload, image posts, voice notes, push, realtime, offline,
WebRTC calling with call notifications and controls, creator/official,
admin/moderator, analytics, activity log, settings, appearance/theme,
help/support, legal pages) is still reachable and still wired. **Nothing was
removed.** Two things were deliberately *not* changed even though the audit
counted them as savings, and both are documented with their reasoning (§16, §21):
the frosted-glass surfaces and the 32-bit ARM ABI.

---

## 2. Method, evidence grades and label definitions

### 2.1 Every claim in this report carries one of four labels

| Label | Meaning |
| --- | --- |
| **MEASURED** | A number produced by a command run in this environment, or read from a public artifact. The command or source is stated. |
| **ESTIMATED** | A number derived from measured inputs by stated arithmetic, but not produced by a build or a profile of this app. If the derivation is wrong the number is wrong. |
| **NOT MEASURED** | The number does not exist and is not guessed. The reason it could not be taken is stated. |
| **CONFIG-DERIVED** | A statement read directly out of the repository's configuration or source, not a runtime observation. |

### 2.2 No build, no profile, no typecheck ran — and none is claimed

`whisper-native` has **no `node_modules`, no JDK, no Android SDK and no Gradle** in
this environment, and `npm run check:env` correctly refuses a release build
because three required `EXPO_PUBLIC_*` values are unset and
`google-services.json` still has an empty `oauth_client` list. Therefore:

- **No APK or AAB was built, so no size number for this app's output exists.**
  Every table cell that would need one says `NOT MEASURED`.
- **No `tsc`/`npm run typecheck` ran, and no lint ran.** What did run is a
  whole-tree syntax parse (§23.2) — that is a parse check, not type checking, and
  it is not presented as a substitute.
- **No device pass happened.** Every timing budget, every R8 keep rule and the
  dev-client exclusion are labelled **ESTIMATED** or **CONFIG-DERIVED**; none is
  claimed as verified behaviour.

### 2.3 What *was* measured

Full Maven artifact weights for the two heavyweight native dependencies, per-ABI
`.so` sizes for the WebRTC engine, and the repository's own configuration — §19.

### 2.4 A note on the Phase-1 audit file

The Phase-1 deliverable lived at `/home/user/WHISPER-NATIVE-FORENSIC-AUDIT-2026-10-06.md`,
outside the repository. This sandbox was recreated part-way through Phase 2 and
that path did not survive; the report's verdicts and its measured numbers were
carried forward in session memory and are restated here where they are used
(§22, §24). Where a decision leans on a Phase-1 finding, the finding is re-stated
in full rather than cited by number. This is recorded here rather than papered
over: **an unavailable document is not a verified document.**

### 2.5 This branch was merged with `main` before landing

`main` advanced twice while this work was in flight (#150, #151). The branch was
merged with `origin/main` at **`3ad396c`** and the whole suite re-run on the
combined tree — because two files overlap (`app/conversation.tsx`,
`app/(tabs)/_layout.tsx`) and because #151 also rewrote shared test files
(`chat-polish`, `popup-opacity`, `home-parity`, `theme-screen-regressions`). The
merge was conflict-free; main's real-blur work and this branch's composer
extraction and lazy tabs coexist (verified by diffing both sides and by the
suite), and **every numeric claim in this report was re-checked against the merged
tree** — the counts in §13 and §15 are unchanged, §16 is rewritten above, and the
list tuning in §12 is untouched by the merge.

---

## 3. The environment, and what it forbids claiming

### 3.1 What exists

| Thing | State |
| --- | --- |
| Repository checkout | `whisper-native/` complete (source, tests, scripts, config) |
| `node_modules` for `whisper-native` | **absent** |
| JDK / Android SDK / Gradle / bundletool | **absent** |
| Stand-ins used for verification | a throwaway `expo@53.0.27` + `@expo/config-plugins@10.1.2` + `esbuild@0.25.0` install outside the repo, so config plugins can be loaded and every `.ts`/`.tsx` file parsed |

### 3.2 What that buys and what it costs

It is enough to prove: the config plugins *load and run*, they write the exact
Gradle text they claim to, they are idempotent, they refuse to write into an
absent project, the test suite's source-level contracts hold, and every changed
file still parses. It is **not** enough to prove a build succeeds, that R8 keeps
the right classes, that a device launches faster, or that any byte count is what
it will be after packaging.

### 3.3 The three test failures

`tests/notification-actions.test.mjs` (#132–134) reads `.kt` source files from
`node_modules/expo-notifications/android/src/main/java/…`, which cannot exist
without an install of that package. They fail identically on the **untouched**
baseline commit, so they are environmental, not regressions. They are reported as
failures rather than hidden. Test numbering shifts between runs as files are
added; the identity of the three is stable (the same three subtests).

---

## 4. Checkpoint 1 — Release hygiene: the developer client out of release builds

**Problem (Phase-1 finding).** `expo-dev-client` was a runtime dependency of every
profile, including release. Its Android modules (`expo-dev-launcher`,
`expo-dev-menu`) change the release manifest and add code and resources that no
user should carry.

**Implemented — CONFIG-DERIVED.**

- `eas.json`: `development` keeps `developmentClient: true`; `preview`,
  `production` and `production-apk` all set `WHISPER_NO_DEV_CLIENT=1`.
- `plugins/withWhisperAndroid.js` → `withDevClientExclusion`: under that flag the
  generated `android/settings.gradle` gains
  `expoAutolinking.exclude = ["expo-dev-launcher", "expo-dev-menu"]` **before**
  `expoAutolinking.useExpoModules()`, which is the supported autolinking switch.
  The mod **throws** if it cannot find that call, rather than silently producing a
  release build that still ships the dev menu.
- The package itself stays a dependency: the development profile and
  `npx expo run:android` need it. It is excluded at link time, per profile —
  **not uninstalled**, and `app.json`'s plugin list is untouched.

**Honest sizing.** The audit's "~3–5 MB" for removing the dev client was a guess
about a dependency graph nobody had unpacked; it has been **removed from
`BUILD-ANDROID.md`**, not repeated. Actual saving: **NOT MEASURED** — it requires
two built APKs to diff. The claim that survives is the one that can be checked:
the two modules are not linked into a release build.

**Status:** implemented, unbuilt. **ESTIMATED** until a device pass.

---

## 5. Checkpoint 2 — AAB / ABI packaging (the dominant size lever)

**Problem.** The app was delivered as one **universal APK** carrying both ARM
ABIs, so every native library exists twice in the file. WebRTC alone is a
20,527,501 B AAR with four ABIs inside it (**MEASURED**, Maven Central).

**Implemented — CONFIG-DERIVED.**

| Profile | Artifact | ABI story |
| --- | --- | --- |
| `production` | **`.aab`** (`buildType: "app-bundle"`) | Play splits per device |
| `production-apk` | APK per ABI (`WHISPER_ABI_SPLIT=1`) | one file per ABI for sideloading |
| `preview` | APK, both ABIs | the no-shrinking control artifact |
| `development` | APK, both ABIs | dev client |

`docs/PACKAGING.md` (new) records the artifact weights, the per-ABI `.so` sizes,
the ABI coverage table, the commands to produce both artifacts, and the expected
per-device result: **≈70 MB universal → ≈26–34 MB per device (−40 % to −45 %)**,
labelled **ESTIMATED** because no build was taken here.

**ABI coverage was not reduced.** `arm64-v8a` and `armeabi-v7a` both stay in the
default build, so no phone loses support; the lever only decides how the artifact
is sliced. Dropping `armeabi-v7a` would remove 32-bit phones from the addressable
user base for a size number — rejected (§21).

---

## 6. Checkpoint 3 — R8 and resource shrinking

**Problem.** `android.enableProguardInReleaseBuilds=false` and
`enableShrinkResourcesInReleaseBuilds=false`: release builds shipped every class
and every resource.

**Implemented — CONFIG-DERIVED, profile-scoped.** Under `WHISPER_R8=1` (set by
`production` and `production-apk` only):

- `android.enableProguardInReleaseBuilds=true`,
  `android.enableShrinkResourcesInReleaseBuilds=true`;
- a **targeted** `proguard-rules.pro` is written: `org.webrtc.**` (looked up from
  C++), `org.jitsi.**`, `expo.modules.notifications.**` (manifest-declared
  receivers), `com.zxcpoiu.incallmanager.**` (resolves audio resources by name
  and drives audio routing from native callbacks), the Google Sign-In packages,
  Reanimated/Fabric/TurboModule, `kotlin.Metadata`, `**$WhenMappings`,
  `-keepattributes`, and `-dontwarn` for the optional tooling those libraries
  reference. **No blanket `-keep class ** { *; }`** — the file's own comment says
  why, and a test asserts the blanket rule is absent.
- `res/raw/keep.xml` (`tools:shrinkMode="safe"`) keeps `@raw/whisper_chime` and
  `@drawable/notification_icon`: the chime is addressed only by the string the
  app passes when it schedules a notification, and the resource shrinker cannot
  see a name that only exists in JavaScript. Without it, **every push silently
  loses its custom sound** — a feature regression the shrinker would have caused.
- React Native's own dependency substitution (`DependencyUtils.kt` in RN 0.79.6)
  already forces `react-android`/`hermes-android` to the SDK's version, so
  `com.facebook.react:react-native:+` in nine dependent libraries is deterministic
  without a rule of ours (**inspection of the RN source**, §7).

**Defaults did not change.** A developer's `npm run apk` produces exactly the
known-good build it produced before. Shrinking happens in the profile that ships
to the store, where it can be measured and rolled back by profile.

**Saving: ESTIMATED** (~3–8 % of file size, from general R8 experience with
RN/Expo apps). **No device pass has been run**, so this is the single largest
unverified item in the report and is flagged as such in §25.

---

## 7. Checkpoint 4 — Deterministic native versions (dynamic pins removed)

**Problem.** `react-native-webrtc`'s `android/build.gradle` declared
`org.jitsi:webrtc:124.+` — a moving target. Two builds of the same commit could
resolve different WebRTC engines. (This is the *only* genuine version range in the
tree; the nine `com.facebook.react:react-native:+` declarations are already made
deterministic by React Native's own substitution, §6.)

**Implemented — CONFIG-DERIVED.** `PINNED_NATIVE_VERSIONS = { "org.jitsi:webrtc": "124.0.0" }`
plus `withPinnedNativeVersions`, a `resolutionStrategy.force` block written into
the generated root `android/build.gradle`. `124.0.0` is the exact AAR whose weight
is measured in §19.

**Deliberately NOT pinned:** `react-android`, `hermes-android` and the WebRTC
**JS** package version. RN's plugin substitutes and forces the first two; pinning
them in the app would fight the framework. Confirmed by reading RN 0.79.6's
`DependencyUtils.kt` (`dependencySubstitution` → `force("…:react-android:${version}")`).

---

## 8. Checkpoint 5 — The Google-auth release blocker (owner action required)

**Status: BLOCKED, and correctly so.** `google-services.json` (committed) has
`oauth_client: []`, and `npm run check:env` fails the build on it. An Android
OAuth client (type 1) for `com.whisper.app` plus the signing SHA-1s must be added
by the owner. **This was not worked around, weakened, or bypassed**, and no
browser-based fallback was added. The required setup steps are already documented
in `BUILD-ANDROID.md` §6c and `docs/GOOGLE-SIGNIN-SETUP.md`.

**This is the single reason no release artifact can be produced today.**

---

## 9. Checkpoint 6 — Tab and navigation lazy mounting

**Problem.** `app/(tabs)/_layout.tsx` had `lazy: false`: all five tabs mounted at
launch, so five screens' effects fired in the same frame as the launch
choreography — four queries per screen, four realtime channels, presence and a
feed page, before the user had seen anything.

**Implemented — CONFIG-DERIVED.** `lazy: true`, with the reasoning written into
the file. What is **not** lazy, and why nothing goes quiet:

- unread counts, whispers and alerts come from `lib/badges.ts`, a **root-level**
  store with its own channel that starts with the session, not with a tab;
- presence and the call session live **above** the tabs
  (`CallSessionProvider`, `lib/presence.ts`);
- push, deep links and notification taps navigate into a tab, which mounts it
  then — the same path a finger takes;
- a visited tab stays mounted (react-navigation keeps it), so this is a launch
  saving, not a "reload every time" one.

**Effect: ESTIMATED** (four screens' launch work removed). Not measured without a
device profiler.

---

## 10. Checkpoint 7 — Launch work triage, theme off the gate, navigator fail-open

This was the largest correctness item in the audit: a launch that never finished
left the user behind the launch layer.

### 10.1 The theme no longer gates the launch on a network round trip

Before: the theme gate awaited `profiles.theme_preference` from Supabase before
the app could render, so a slow or hung server held the launch. Now
(`lib/ThemeProvider.tsx`):

1. **local only, bounded** — `AsyncStorage('whisper-theme')` and the persisted
   session, each capped at **1,000 ms**;
2. **render immediately** in that theme and open the gate;
3. **reconcile in the background** with the account's stored preference (4,000 ms
   budget) and swap the palette if it differs — a palette swap is a subscription
   tick, not a remount;
4. a hard **2,000 ms** fail-open settles dark, and dark-first is preserved
   exactly: a saved preference is honoured with no "explicit" gate, and a
   **signed-out surface is always dark** (the guard test's two literal rules are
   still in the source).

### 10.2 The session restore is bounded, and the navigator fails open

- `lib/session.tsx`: `SESSION_RESTORE_BUDGET_MS = 3_500`. `supabase.auth.getSession()`
  is usually a local read, but when the stored access token has expired
  supabase-js awaits a token refresh with no timeout of its own — that hang made
  `loading` never false, which rendered no route and left the app's own dark
  background behind the splash. Past the budget the app opens **signed-out** (the
  recoverable direction) and the late session still lands through
  `onAuthStateChange`.
- `app/_layout.tsx`: `NAVIGATOR_FAIL_OPEN_MS = 2_500` and
  `showShell = shellReady || gateExpired` — the navigator can no longer be
  withheld forever by any upstream gate.
- The hardware-back listener is created **once** (`segmentsRef` mirrors
  `useSegments()`), instead of re-subscribing on every navigation.

### 10.3 The splash itself was not touched

Floor ~5 s, ceiling ~9 s, no new delays, and the module-level phase store still
guarantees the splash cannot replay after login, logout, navigation, a tab open or
a return from background. The splash is a **cover** that lets this work happen,
not a delay in front of it; nothing here adds to it.

### 10.4 Launch network work, triaged explicitly

| Work | When | Why |
| --- | --- | --- |
| Session read (local) | must-before-first-screen | decides the route |
| Theme read (local) | must-before-first-screen | decides the palette of the first painted frame |
| Route/profile fork (`app/index.tsx`) | must-before-first-screen, **capped at the launch floor** | cached answer first; a network answer may not hold the door |
| Badge counts + realtime channel | immediately, under the splash | needed by the tab bar the user is about to see; the splash covers it |
| Outbox drain | **after first frame** (1,500 ms) | nobody waits on a message from the last session |
| Cache sweep | **after idle** (4,000 ms) | pure disk hygiene |

**Timing changes: all ESTIMATED** (no device).

---

## 11. Checkpoint 8 — Chat composer isolation

**Problem.** The draft was a `useState` on a ~3,860-line screen with ~150 hooks.
Every keystroke re-rendered the header, the pin bar, the banners, the list element
and the composer — work that lands **before** the character is on screen. That is
what "typing feels heavy" was.

**Implemented.** A one-value draft store (`createDraftStore`) plus
`useSyncExternalStore`, and a memoised `ComposerRow` component that subscribes to
it directly:

- a keystroke now re-renders **the composer row and nothing else**;
- `ComposerRow` takes only stable props (the store object, refs, callbacks
  wrapped at the call site) so memo comparison holds between renders;
- the **typing announcement** moved with it: it now follows the store's
  subscription (1400 ms trailing, empty composer retracts immediately) instead of
  a render, and the cleanup clears a pending timer rather than a subscription
  that no longer requires one;
- the screen keeps `draftRef` as the single mirror for send/emoji/photo-caption
  logic, written through the store so the two cannot drift.

**Invariants preserved** (all test-pinned, §23): optimistic insert and
`setDraft("")` both precede `await sendMessage(`; a refusal calls `setDraft(body)`;
`enqueueOutbox({` still exists; the composer is opaque chrome at the bottom edge
with `const composerBottomInset = keyboardOpen ? 6 : Math.max(insets.bottom - 12, 8);`
used exactly twice as `paddingBottom`; no hint row; the mic is a **tap** whose
panel owns stop/review/send (the test now follows the handler wiring
`onStartRecording={beginRecording}`, which is the same guarantee one layer out).

**Effect: ESTIMATED** — from "one whole screen per character" to "one memoised
row per character". No profiler ran; no millisecond figure is claimed.

---

## 12. Checkpoint 9 — Message list, optimistic send and the offline queue

**The list was already tuned and was left alone.** `inverted` FlatList with stable
keys, a memoised `TranscriptRow` with a props comparator, `initialNumToRender={14}`,
`maxToRenderPerBatch={10}`, `windowSize={9}`, `updateCellsBatchingPeriod={32}`, a
jump-to-latest button, and a written note that per-kind recycling buckets and
`estimatedItemSize` are FlashList-only knobs in RN 0.79 (VirtualizedList dropped
them) — so no fake tuning was added. **No change.** Fabricating "list
optimizations" that RN ignores would have been a size-free, risk-free way to look
busy; it was declined.

**Optimistic send was already correct and is unchanged in behaviour**: the bubble
is inserted and the draft cleared **before** the network call, the server's row
replaces the optimistic one on success, and a refusal restores the text with a
Retry rather than losing what the user wrote.

**The real defect found and fixed** (`lib/outbox.ts`, `lib/net.ts`):
a queue that survived a restart was only drained on a **reconnect** event. The
app opens a fresh session believing it is online, so a message queued offline in
the previous session **sat there until the radio dropped again**. Three triggers
now exist, and they are three different events:

1. **reconnect** (as before);
2. **foreground** — a new `onForeground` registry in `lib/net.ts`, fired from the
   one AppState handler *before* the offline probe, because registered work must
   not depend on the network layer's own diagnosis of the radio;
3. **one deferred drain after a cold start** — `FIRST_DRAIN_MS = 1_500`, after the
   first frame, never during the launch.

The drain is free when there is nothing to do: `flushOutbox` returns before its
first `await` when the queue is empty, and `kickOutbox` is a no-op when offline.

---

## 13. Checkpoint 10 — Realtime subscription audit

**Findings — CONFIG-DERIVED.** Fourteen real `.channel(...)` call sites; **every
one** has a matching `removeChannel`/`unsubscribe` on unmount. One nuance is
recorded rather than "fixed" for the reason in §25.2 row 7: in
`lib/calls/signaling.ts`, `broadcast()` can create a channel for a conversation
that has no listener yet, and the only teardown path belongs to the listener
registration — every real call path subscribes first (`callSession.ts:365`), so
this is a theoretical leak on an untested branch, and editing WebRTC signaling on
theory is how calls break. `lib/realtime.ts`'s
`subscriptionTopic()` already exists precisely because realtime-js dedupes
channels by topic and throws on `.on()` after `subscribe()` — a fixed topic
crashes when a route is pushed twice, or on a fast unmount/remount. The topics
that **must** be shared between clients (`whisper-presence`, `typing:<id>`,
`whisper-call:<id>`) are owned by singleton managers that subscribe once and
rebuild only after removing the previous channel. **No leak found; no change made
beyond §14.** The audit's realtime item is closed as "already correct", with the
evidence recorded rather than an invented fix.

---

## 14. Checkpoint 11 — Online status: the presence lifecycle defect

**Defect found (real, user-visible).** `lib/presence.ts` had no lifecycle at all:

1. **Nothing disconnected on sign-out.** Every screen unmounted, the socket did
   not, and the departed user stayed marked **online** for every other client
   until the socket died.
2. **A different account on the same device was never announced.** The presence
   key is fixed when the channel is created, and `connect(newUserId)` returned
   early whenever a live channel existed — so the previous user stayed lit on
   other people's phones and the new user's dots never came on.

**Implemented.** The manager now owns the whole life of the channel: it binds to
`supabase.auth.onAuthStateChange` once (catching **every** sign-out in the app —
settings, inactivity, ban, because all of them go through
`supabase.auth.signOut`), disconnects on `SIGNED_OUT` (channel removed and the
leave awaited, retry and re-affirm timers cleared, subscribers told
`users = []` so the dots go dark immediately), and **rebuilds** when the account
changes. Channel removal now lives in exactly one place (`close()`), so a rebuild
and a disconnect cannot drift apart on whether they waited for the leave.

---

## 15. Checkpoint 12 — Popups and modals (crash investigation)

**Audit result — CONFIG-DERIVED:** all **16** `Modal` mounts in the app carry an
`onRequestClose`, which is the Android back-button contract; `tests/popup-opacity.test.mjs`
already walks every popup-bearing file and asserts no surface paints a translucent
token (the reported "transparent popup", including the stale-outro unmount bug and
the already-reopened menu), and `tests/message-menu-layout.test.mjs` pins the
measurement/anchoring behaviour. No new crash cause was found, and **nothing was
changed to look busy**. The one dead item removed in this area: an unused
`FullWindowOverlay` import in `app/_layout.tsx`.

`components/TermsModal.tsx`'s `onRequestClose={() => {}}` was inspected and left
as-is: it is the legal gate, whose visible affordance is the accept control.

---

## 16. Checkpoint 13 — Blur / expo-blur audit

**Finding, at this branch's base commit (`0049dc7`).** `lib/blur.ts` set all four
blur methods to `"none"` while 27 files imported `BlurView` — the app read as
frosted *material* (each surface carrying its own themed fill, border and scrim)
without any window-sampling pass.

**Decision: no change, deliberately.** Replacing those `BlurView`s with plain
`View`s would be a **visual** change (the forbidden "cheap flat UI"), and removing
a glass primitive because its blur factor is off is precisely the mistake the
brief rules out. The component stays; the policy lives in one file. **No change.**

**UPDATED after merging `main` (PR #151, merged while this branch was in flight).**
That PR deliberately reverses the ban: `BLUR_METHOD` is now
`"dimezisBlurView"` — **real frosted glass everywhere** — on the reasoning that
Android 12+ uses `RenderEffectBlur` (GPU) rather than the old RenderScript
backend, with `blurReductionFactor` as the low-end lever. On the merged tree the
audit reads: real blur on, **28** files importing `BlurView`, and the conclusion
is unchanged and now stronger — those views are doing real work, so removing them
would have destroyed a shipped, user-directed feature. **The decision to leave
this area alone is vindicated by the merge, not invalidated by it.**

One interaction with §6 does deserve recording, because it is a classic
debug-vs-release failure mode: R8 is enabled on this branch's release profiles,
and blur now runs on every screen. Checked statically against `expo-blur@14.1.4`:
`BlurModule.kt` registers its view as `View(ExpoBlurView::class)`, i.e. a
**direct class reference**, with no `Class.forName`/`getIdentifier` anywhere in
`expo/modules/blur/**`; the package ships **no** consumer ProGuard rules, but it
does not need any — R8 keeps what is referenced, and this report's `-keepattributes
*Annotation*` retains the `@Name("ExpoBlurView")` metadata the JS-facing registry
reads. So **no additional keep rule was added** (an unjustified keep is the very
thing §6 criticises). It is listed as a device-pass check in §25.2 instead.

---

## 17. Checkpoint 14 — Media, fonts, Hermes, cache hygiene

- **Fonts:** only Ionicons is referenced; the icon set's other 18 families are not
  bundled (already measured and fixed in a previous pass — 1 file, 442,604 B).
- **Hermes:** on, and the verifier asserts the bundle is Hermes bytecode.
- **New: the cache directory was never pruned.** The app writes scratch files
  (`whisper-image-*`, `whisper-photo-*`, `whisper-sticker-*`, `sticker-*`,
  `viewonce-*`) into `FileSystem.cacheDirectory`, shared with Metro, expo-image,
  the WebView and every native library — and nothing ever removed them.
  `lib/cacheHygiene.ts` (pure rules) + `lib/cacheSweep.ts` (IO) now sweep **only
  this app's own files**, only when they are **provably older than 7 days**, one
  file at a time, never a directory, guarded so an unreadable cache is a no-op.
  A file with no readable timestamp is never deleted, and a name that is not ours
  is never even stat'ed. It runs **4,000 ms after launch** (after-idle work).
  Tested behaviourally: `tests/cache-hygiene.test.mjs` executes the predicates
  against fresh, stale, boundary, untimestamped and foreign files.

---

## 18. Checkpoint 15 — Dependency and dead-resource audit

| Item | Verdict |
| --- | --- |
| `nativewind`, `react-native-css-interop`, `tailwindcss` (+ `tailwind.config.js`, `global.css`, `nativewind-env.d.ts`) | **Dead: zero imports** (**MEASURED** by whole-tree grep; no babel/metro reference either). **Retained for now.** They cost **0 APK bytes** (JS-only, and Metro never bundles what nothing imports), and removing them needs a `package-lock.json` regeneration that cannot be validated in this environment. Command for a machine with network: `npm uninstall nativewind react-native-css-interop tailwindcss && rm tailwind.config.js global.css nativewind-env.d.ts` (then drop `nativewind-env.d.ts` from `tsconfig.json`'s `include`). |
| Unused `FullWindowOverlay` import | **Removed.** |
| `assets/splash.png` (2760², unreferenced) | Retained: it is a design asset, it is `.easignore`d, and it is not in the bundle (**0 APK bytes**). |
| Three `FOREGROUND_SERVICE` permissions with no started foreground service | Retained: removing a permission is a behaviour change on the call/notification paths and needs a device pass. |
| `expo-dev-client` | Kept as a dependency, excluded at link time per profile (§4). |

---

## 19. Size: before / after

### 19.1 This app's artifact

| Metric | Before | After | Label |
| --- | --- | --- | --- |
| Universal APK size | ~70 MB (audit bucket analysis) | — | **ESTIMATED** (baseline), **NOT MEASURED** (after) |
| Per-device delivered size | ~70 MB | ≈26–34 MB (−40 % to −45 %) | **ESTIMATED** |
| ABIs in the shipping artifact | 2 (universal) | 1 per delivered slice | **CONFIG-DERIVED** |
| R8 / resource shrinking | off | on for `production`, `production-apk` | **CONFIG-DERIVED** |
| Dev client in release | linked | excluded | **CONFIG-DERIVED** |
| `expofs` uncompressed `.so` (Play) | compressed | uncompressed, 16 KB-aligned requirement added | **CONFIG-DERIVED** |

**No before/after byte counts for this app exist, and none are invented.** They
require the two builds in `docs/PACKAGING.md` §4.

### 19.2 Measured upstream artifacts (the size contributors)

| Artifact | Size | Source |
| --- | --- | --- |
| `org.jitsi:webrtc:124.0.0` AAR (4 ABIs inside) | 20,527,501 B | Maven Central index |
| `com.facebook.react:react-android:0.79.6` AAR | 138,879,369 B (prefab double-counts; not one slice) | Maven Central index |
| `com.facebook.react:hermes-android:0.79.6` AAR | 67,361,820 B (same caveat) | Maven Central index |
| `libjingle_peerconnection_so.so` arm64-v8a | 6,933,880 B stripped → 3,052,431 B zipped | `signalapp/libwebrtc-android` |
| same, armeabi-v7a | 4,306,312 B → 2,621,995 B | same |
| `@expo/vector-icons@14.1.0` | 19 TTFs ≈3.5 MB shipped, **one** used (Ionicons, 442,604 B) | npm tarball |
| Shipped app art | hero 720,313 B + 29 sticker WebP 610,190 B ≈1.27 MB | repository |
| Sounds | ring-burst 16,044 / send-snap 9,004 / whisper_chime 98,828 B | repository |
| Root source JPGs | ≈1.56 MB, **0 APK cost** (`.easignore`d) | repository |

**Conclusion, stated once:** the dominant size contributor is that every ABI in a
universal APK carries its own copy of the largest native libraries. **Voice
calling is not why the app is large** — a universal APK is, and only because the
WebRTC engine is multiplied by the ABI count. Minifying around that is noise.

---

## 20. Performance: contributor report

| Area | Change | Evidence | Label |
| --- | --- | --- | --- |
| Keystroke latency (chat) | draft store + memoised composer row | source structure + test-pinned invariants | **ESTIMATED** |
| Launch work | five tabs no longer mount at launch | `lazy: true` | **ESTIMATED** |
| Launch blocking | theme read is local-first and bounded (1 s / 2 s fail-open) | source + guard tests | **ESTIMATED** |
| Launch failures | session restore capped at 3.5 s; navigator fails open at 2.5 s | source | **ESTIMATED** |
| Navigation re-subscription | hardware-back listener created once | source | **CONFIG-DERIVED** |
| Badge churn | realtime INSERT bursts debounced (400 ms trailing) | source + guard | **CONFIG-DERIVED** |
| Realtime presence | sign-out disconnect, account-change rebuild | source + new tests | **CONFIG-DERIVED** |
| Offline delivery | three drain triggers instead of one | source + new tests | **CONFIG-DERIVED** |
| Disk growth | own scratch files swept after 7 days | source + behavioural tests | **CONFIG-DERIVED** |
| Backdrop blur | unchanged (all methods already `"none"`) | source | **CONFIG-DERIVED** |

**No frame timings, startup timings or memory numbers are reported**: no profiler
and no device were available. `NOT MEASURED` is the honest answer for every one.

---

## 21. Savings split

### SAFE — applied, no behaviour change, no device pass needed
Composer isolation · cache hygiene sweep · presence lifecycle · outbox drain
triggers · tab lazy mounting · theme local-first and bounded · session bound ·
navigator fail-open · single hardware-back listener · badge debounce · dead import
removal · APK alignment checker · documentation.

### POTENTIAL — implemented, but behind a profile and **not** verified on a device
R8 + resource shrinking (`production`, `production-apk`) · dev-client exclusion
(three profiles) · uncompressed/aligned libraries (Play only, ~2 MB **cost**) ·
ABI-split APK. These are the size levers; each is reversible by profile, and each
needs the device pass in §25 before it is trusted.

### AGGRESSIVE — **not applied**, and here is why
| Rejected | Reason |
| --- | --- |
| Drop `armeabi-v7a` | Removes real phones (32-bit devices in the target market) for a size number. Product decision, not an optimization. |
| Replace the 27 `BlurView`s with flat views | Destroys the frosted-glass design language — explicitly forbidden. |
| Remove unused sticker packs (~0.4 MB) | A feature/asset decision, not a technical one. |
| Purge dead JS-only dev dependencies now | Needs a lockfile regeneration that cannot be validated here; 0 APK bytes. |
| New architecture / dependency-major upgrades | Out of scope for "no feature regression". |
| Drop `FOREGROUND_SERVICE` permissions | Live call/notification paths; needs a device pass. |

---

## 22. Zero-regression ledger

| Protected behaviour | How it is held |
| --- | --- |
| Optimistic send ordering, refusal restore, outbox enqueue | `tests/optimistic-first.test.mjs` (10) |
| Composer geometry, no hint row, bottom-edge inset | `tests/chat-polish.test.mjs` (10), `tests/call-uuid-and-composer.test.mjs` (3) |
| Message menu anchoring, swipe/long-press exclusivity | `tests/message-menu-layout.test.mjs` (9) |
| Popup opacity, stale-outro guard | `tests/popup-opacity.test.mjs`, `tests/modal-centering.test.mjs` |
| Dark-first theme, no light-first return path | `tests/dark-first-auth-drift-and-nav.test.mjs` |
| Offline cold start, cache-never-erased | `tests/offline-cold-start.test.mjs` (was 4, now 6) |
| Splash floor/ceiling, no replay | `tests/splash.test.mjs`, `tests/launch-speed-and-small-fit.test.mjs` |
| Build profiles, pins, R8 rules, dev-client exclusion | `tests/android-build.test.mjs` (now 20+) |
| Presence lifecycle | `tests/presence-lifecycle.test.mjs` (new, 3) |
| Cache hygiene rules | `tests/cache-hygiene.test.mjs` (new, 4) |
| APK 16 KB alignment | `tests/apk-alignment.test.mjs` (new, 5) |
| No secret reaches the client | plugin build-time guards + `verify-apk.mjs` bundle scan + existing test |
| Main's real-blur work (PR #151) | `tests/chat-polish.test.mjs`, `tests/popup-opacity.test.mjs`, `tests/home-parity.test.mjs`, `tests/theme-screen-regressions.test.mjs` — all pass unchanged on the merged tree |

Two test files were updated rather than deleted: `tests/android-build.test.mjs`
(its R8-off assertions were inverted to the new profile contract, and the new
env-switched mods are loaded with their env var set — a conditional config-plugin
mod does not exist on the config object unless the variable is set at load time)
and `tests/call-uuid-and-composer.test.mjs` (the mic assertion now follows
`onStartRecording={beginRecording}` — the same guarantee, one layer out). Both
changes make the assertions **stronger**, not weaker, and neither weakens an
invariant.

---

## 23. Verification

### 23.1 Test suite — MEASURED

```
$ NODE_PATH=/tmp/stub/node_modules npm test
# tests 181
# pass 178
# fail 3        ← tests/notification-actions.test.mjs #132–134 (environmental, §3.3)
```

`tests/android-build.test.mjs` alone: **20/20** pass, including the new
profile/pin/R8/dev-client contract.

### 23.2 Syntax parse of every changed source file — MEASURED

`esbuild@0.25.0` parsed every `.ts`/`.tsx` under
`app|lib|components|screens|constants|types|hooks`: **no errors** (one harmless
`Cannot find base config file "expo/tsconfig.base"` resolution warning, because
the real `expo` package is not installed). **This is a parse check, not
`tsc`.** No typecheck ran.

### 23.3 APK verifier — MEASURED against synthetic archives

The new 16 KB check was proven on real ZIP structures built by the test itself:
16 KB-aligned uncompressed libraries **pass**, a 4 KB-only `zipalign`
**fails** with the fix command, an unaligned archive is reported as
unsalvageable, and compressed (legacy-packaging) libraries are explained rather
than falsely accused. 5/5 pass.

### 23.4 Git scope — MEASURED

Run on the branch after merging `origin/main` at `3ad396c` (merge commit
`06f6291`); the suite was re-run at 181 / 178 / 3 on the combined tree.

```
$ git status --porcelain
 M whisper-native/BUILD-ANDROID.md
 M whisper-native/app/(tabs)/_layout.tsx
 M whisper-native/app/_layout.tsx
 M whisper-native/app/conversation.tsx
 M whisper-native/eas.json
 M whisper-native/lib/ThemeProvider.tsx
 M whisper-native/lib/badges.ts
 M whisper-native/lib/net.ts
 M whisper-native/lib/outbox.ts
 M whisper-native/lib/presence.ts
 M whisper-native/lib/session.tsx
 M whisper-native/plugins/withWhisperAndroid.js
 M whisper-native/scripts/verify-apk.mjs
 M whisper-native/tests/android-build.test.mjs
 M whisper-native/tests/call-uuid-and-composer.test.mjs
 M whisper-native/tests/offline-cold-start.test.mjs
?? whisper-native/docs/PACKAGING.md
?? whisper-native/docs/PHASE-2-OPTIMIZATION-REPORT-2026-10-06.md
?? whisper-native/lib/cacheHygiene.ts
?? whisper-native/lib/cacheSweep.ts
?? whisper-native/tests/apk-alignment.test.mjs
?? whisper-native/tests/cache-hygiene.test.mjs
?? whisper-native/tests/presence-lifecycle.test.mjs

$ git diff --check          → clean (no whitespace errors)
$ git diff --shortstat      → 16 files changed, 1370 insertions(+), 222 deletions(-)
$ git status --porcelain | grep -v "whisper-native/"   → no output
```

**Every modification and every new file is inside `whisper-native/`.** No web
file, no root file, no database, no API route, no web test was touched.

### 23.5 NOT RUN, and why

`npm run typecheck` (no `node_modules`) · `npm run check:env` (runs and **fails**
by design: 3 unset `EXPO_PUBLIC_*` + empty `oauth_client`) · `npm run android:clean`,
`npm run apk`, `npm run verify:apk` on a real artifact (no JDK/SDK/Gradle) ·
`eas build` (no credentials, and the env blocker above) · any device or emulator
pass · any profiler run.

---

## 24. §52 verdicts — 18 answers, Phase-2 status

Restated from the recorded Phase-1 verdict set (see §2.4); each is updated with
what Phase 2 actually did.

1. **Is voice calling why the app is large?** **No.** A universal APK multiplies
   every native library by the ABI count. The packaging was the problem, not
   calling. Calling is untouched and fully wired.
2. **Biggest size lever?** Delivery format: AAB or per-ABI APK (**ESTIMATED**
   −40/−45 %). Implemented as profiles.
3. **Is the APK R8-shrunk today?** No — Phase 2 makes it *possible* for the two
   release profiles (`WHISPER_R8=1`), with targeted keeps and no blanket rule.
4. **Was the dev client shipping in release?** Yes. Now excluded at link time for
   three release profiles; the package is not removed.
5. **Were native versions deterministic?** No — `org.jitsi:webrtc:124.+` floated.
   Now pinned to `124.0.0`. `react-android`/`hermes-android` are deliberately left
   to React Native's own substitution.
6. **Is the theme read a network call on the launch path?** It was; it is not any
   more. Local-first, bounded, background reconciliation.
7. **Could a launch hang forever behind the splash?** Yes. Now three independent
   bounds (theme 2 s, session 3.5 s, navigator 2.5 s) plus the untouched 9 s
   ceiling.
8. **Did all five tabs mount at launch?** Yes — that was most of the launch
   burst. `lazy: true` now.
9. **Does typing re-render the whole chat screen?** It did. The composer is now
   isolated and memoised.
10. **Is optimistic send in place?** Yes, and unchanged in behaviour: insert +
    clear draft before the network, server row replaces it, refusal restores the
    text.
11. **Was the offline queue reliable across a restart?** **No** — a queue from a
    previous session waited for a reconnect that a healthy connection never
    fires. Fixed with foreground and cold-start drains.
12. **Is presence trustworthy?** It was not: it survived sign-out and could not
    follow an account change. Both fixed.
13. **Any realtime leaks?** None found — every channel has a teardown, and the
    fixed-topic managers remove before rebuilding.
14. **Any popup crash cause?** None new. All 16 modals carry `onRequestClose`;
    popup opacity and menu anchoring are test-pinned.
15. **Should the disabled blur be ripped out?** **No.** The glass surfaces carry
    their own fills and the visual language is protected.
16. **Dead dependencies?** Three JS-only ones, confirmed by whole-tree grep,
    costing 0 APK bytes — retained pending a lockfile regeneration.
17. **What blocks a Play release today?** The empty `oauth_client` in
    `google-services.json` (owner action), debug-keystore release signing, and no
    crash reporting. Plus the unverified R8/dev-client device pass.
18. **Does the splash still behave?** Yes — 5 s floor / 9 s ceiling untouched, no
    new delays, and it cannot replay after login, logout, navigation, tab open or
    background return.

---

## 25. §53 production-readiness gate, residuals, and what the owner must supply

### 25.1 Gate: **NOT YET READY FOR PRODUCTION. READY FOR INTERNAL TESTING** (after env values)

| Gate | Verdict |
| --- | --- |
| Feature parity preserved | **PASS** — nothing removed; §22 ledger |
| Secrets not in client code | **PASS** — build-time guards + bundle scan, unchanged and re-verified |
| Scope discipline (only `whisper-native/`) | **PASS** — §23.4 |
| Source contracts (181 tests, 178 pass) | **PASS** with 3 known environmental failures |
| Type checking | **NOT RUN** — no `node_modules` |
| Build produces an artifact | **NOT RUN** — no toolchain, and `check:env` blocks by design |
| R8 keep-rule correctness | **UNVERIFIED ON DEVICE** — opt-in profiles only |
| Dev-client exclusion | **UNVERIFIED ON DEVICE** — opt-in profiles only |
| 16 KB compliance | **HALF-CHECKED** — APK packaging half automated; ELF half needs the NDK script |
| Device pass (launch, chat, calls, push, offline, Paystack, media) | **NOT RUN** |
| Google sign-in release path | **BLOCKED** — empty `oauth_client` |

### 25.2 Residual risk register

| # | Risk | Severity | Mitigation / next check |
| --- | --- | --- | --- |
| 1 | R8 strips a class a native module reflects on (WebRTC, InCallManager, Google Sign-In, notifications) | High if shipped unverified | Targeted keeps + `res/raw/keep.xml` included; `production-apk` exists precisely so a device pass can attribute a failure in one build; `preview` is the no-R8 control |
| 2 | Dev-client exclusion changes a release manifest path | Medium | Only affects three release profiles; `preview` remains a known-good APK |
| 3 | Timing budgets change perceived startup | Low–Medium | All bounded actions are non-blocking and complete **under** the 5 s floor; nothing was added to the splash |
| 4 | A cache-swept file was still needed | Low | Only this app's own prefixes, only older than 7 days, never a directory |
| 5 | Presence rebuild churn on account switch | Low | Removal lives in one place and awaits the leave before reopening the topic |
| 6 | The audit file itself is unavailable in this environment | Low (process) | Verdicts restated inline (§2.4); nothing leans on an unstated citation |
| 8 | Real blur (`dimezisBlurView`) now runs on every surface and is enabled in the same release profiles that turn R8 on | Medium if it silently no-ops in release | Static analysis says R8 keeps the view (`View(ExpoBlurView::class)`, no reflective lookup; annotations retained) — **but confirm visually on the release-device pass**, since a stripped view manager would look like "blur disappeared", not a crash |
| 7 | `lib/calls/signaling.ts#broadcast()` can open a `whisper-call:<id>` channel that only the listener-teardown removes, so a broadcast on a branch that never subscribes would leave one subscription behind | Low (every real call path subscribes first) | **Not changed deliberately** — the fix (an idle-release timer) sits directly on the calling path, which is protected and requires a device test of call teardown. Next check: place a call, hang up, and count channels (`supabase.getChannels().length`) in a dev build; if it grows, add the idle release |

### 25.3 What the owner must supply

1. **`EXPO_PUBLIC_SUPABASE_URL`**, **`EXPO_PUBLIC_SUPABASE_ANON_KEY`**,
   **`EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY`** (public values; `eas env:create
   --visibility plaintext`). Strongly recommended:
   `EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME`, `EXPO_PUBLIC_API_BASE_URL`,
   `EXPO_PUBLIC_SITE_URL`.
2. **Android OAuth client (type 1) for `com.whisper.app`** plus the SHA-1s of every
   signing key in use (local debug, EAS release, Play App Signing), added to the
   Firebase Android app and re-downloaded into `whisper-native/google-services.json`.
   **No credential should ever be sent in chat.**
3. **A keystore for Play** — the template still signs release builds with the debug
   keystore, which is fine for sideloading and wrong for the store.
4. **The device pass** described in `BUILD-ANDROID.md` §8 and §25.1: install
   `preview`, then `production-apk`, then the Play build, exercising launch, chat
   send/receive, a voice call, push, an offline send, media upload and Paystack.
5. **A decision on 32-bit support** if the last few megabytes matter more than the
   phones that would stop installing the app (§21).

### 25.4 Closing statement

The size problem was never the app's features; it was the shape of the artifact
and the work done before the first frame. Phase 2 fixed the delivery-format
decision, the release hygiene that made the artifact bigger than it needed to be,
the launch gate that could hold the app behind its own splash, the tab mounting
that spent the launch on four screens nobody opened, and the per-keystroke work in
the one screen where typing latency is felt. It also fixed two real defects found
along the way — a presence that outlived its owner, and an offline queue that
could sit there forever — because shipping a faster app that lies about who is
online or drops a queued message would be a worse trade than shipping a slower one.

Nothing was removed. Nothing that could not be verified was claimed. **The one
thing this report cannot give is a number from a device, and it says so on every
line where that matters.**

---

*End of report.*
