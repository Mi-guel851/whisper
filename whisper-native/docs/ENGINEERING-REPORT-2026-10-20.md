# Whisper Native — engineering report, 2026-10-20 (pass 2)

Scope: `whisper-native/` only. The web app, `supabase/` functions and
`supabase/migrations/` are untouched in this pass.

This pass is a **defect-fix increment on top of the OS-integration pass** (PR
#181, merged as `eb40e3d`). The audit below says plainly what already existed,
what this pass changed, what was executed, and what still needs a device.

---

## 1. Executive summary

Three classes of defect were found in code that was otherwise complete, and all
three are fixed with tests:

1. **Duplicate writes from fast taps.** Save, repost and poll-vote were
   optimistic but had no in-flight latch. A second tap inside one network round
   trip read the pre-tap state and sent the *same* mutation again — the server's
   toggle then settles in the opposite state to the button, or a repost is
   inserted for one tap. Fixed with a per-key latch (`lib/pendingActions.ts`) and
   synchronous refs so the second tap reads the state the first one produced.
2. **A busy message grew one reaction pill per emoji.** Six reactions meant six
   overlapping pills across a narrow bubble. Fixed with
   `summarizeReactionChips`: at most three pills plus a "+N" person count, and
   the viewer's own reaction is always promoted into view.
3. **The timeline could request the same page twice, and its footer lied.** 
   `onEndReached` fires twice before React commits `loadingMore`, so two fetches
   for the same offset were possible; and the footer rendered "You're all caught
   up." while the next page was still loading, because `!loading` was already
   true. Fixed with a ref latch plus corrected footer ordering, on both the
   public feed and the topic page.

Verification executed in this environment: **TypeScript 0 errors**, **734/734
tests pass**, and **Metro produces a release bundle** (Hermes bytecode, 7.5 MB).
No Android build or device run was possible — see §8.

---

## 2. Files modified

```
lib/pendingActions.ts               (new)  per-key in-flight latch
lib/useFeedEngagement.ts                   save / repost / vote latches + refs
lib/reactions.ts                           summarizeReactionChips (compaction)
app/conversation.tsx                       renders the compacted reaction row
screens/feed/PublicFeedScreen.tsx          pagination latch + footer ordering
app/topic/[topic].tsx                      pagination latch
tests/message-reactions.test.mjs           compaction tests (5 new) + updated assertion
tests/feed-write-safety.test.mjs    (new)  6 tests over the latches and paging
tests/backend-contract.test.mjs     (new)  6 tests: RPCs, args and tables vs migrations
docs/GLASS-COVERAGE.md                     regenerated (line counts moved)

pass 3 (native verification):
lib/systemBars.ts                          lazy, cached expo-navigation-bar (OTA)
lib/calls/signaling.ts                     listener-less channel is replaced
components/calls/CallSessionProvider.tsx   FGS re-asserted on foreground
plugins/withWhisperCallService.js          FOREGROUND_SERVICE_IMMEDIATE (API 31+)
tests/system-integration.test.mjs          assertion follows the lazy load
tests/native-service-contract.test.mjs (new) 6 tests: OTA, FGS, Kotlin balance, signaling
```

No dependency was added or upgraded. `package.json` is byte-identical to `main`.

---

## 3. APIs, libraries and modules involved

Nothing new in this pass; the increment is JavaScript/TypeScript only, so it is
**OTA-deliverable** (see §11).

Already integrated and relied on by the touched code:

| Concern | Implementation |
| --- | --- |
| Lists | RN `FlatList` with `initialNumToRender=8`, `maxToRenderPerBatch=6` (Android), `windowSize=9`, stable `keyExtractor` |
| Images | `expo-image` (disk + memory cache), `expo-image-manipulator` on upload |
| Network/realtime | `@supabase/supabase-js` (PostgREST + RPC + realtime), per-subscription topics |
| Feedback | `expo-haptics` via `lib/haptics.ts` (persisted preference) |
| System bars | `expo-navigation-bar` + `expo-system-ui` (pass 1) |
| Calls | `react-native-webrtc`, `react-native-incall-manager`, `WhisperCallService` |
| Notifications | `expo-notifications` + patched Kotlin (MessagingStyle, channels, full-screen calls) |

---

## 4. Backend changes

**None needed, and none made.** This pass was audited against
`supabase/migrations/` (107 files) rather than assumed, because a client that
calls a function the database does not have fails only on a device.

What was checked, and the result:

| Check | Result |
| --- | --- |
| Every `supabase.rpc("…")` name | **53 distinct functions across 73 call sites — all defined.** No `PGRST202` waiting to happen |
| Every RPC argument name | **All present in the matching signature.** No renamed-parameter call |
| Every required (no-default) parameter supplied | **Yes**, on every statically readable call |
| Every `supabase.from("…")` relation | **All exist**, except five dashboard-era tables listed below |
| RLS on every client-writable table | **15 / 15** migration-created write targets have `enable row level security` *and* policies |
| Sensitive writes | `call_logs` has client INSERT/UPDATE/DELETE **revoked outright** (writes only via definer RPCs); `coins`/`coin_transactions` writes revoked in `202610060003`; `rate_limit_windows` revoked from every client role |

Five relations are **not created by any migration**: `profiles`, `messages`,
`conversations`, `direct_messages`, `profile_views`. They were built in the
Supabase dashboard before `supabase/migrations/` existed, so this repository
cannot rebuild them and cannot verify their policies. That is not a defect in
this pass — `supabase/scripts/rls-audit.sql` and
`supabase/scripts/send-path-audit.sql` exist precisely to check them against
the live project, and both are read-only. **Running them needs database
access, which this environment does not have** (outbound network is limited to
GitHub and the package registries). It is the one verification step in this
report that is blocked by credentials rather than by hardware.

The check above is now a test, so drift fails CI instead of a phone:
`tests/backend-contract.test.mjs` (6 tests). It was mutation-tested — a
deliberately wrong function name, relation and argument list each failed the
suite before the probe was removed.

### Known gap: rate limiting on client writes

`rate_limit_windows` + `rate_limit_consume()` exist (`202609100005`) and are
correct, but the function **refuses every non-`service_role` caller by
design** — "a callable limiter is a self-service bypass" — and nobody calls it:
`grep rate_limit_consume` finds only its own definition and a doc comment.

That is fine for the routes that run server-side (the limiter is used by
`whispers_ai_touch_rate_limit` for the AI endpoint). It leaves **client-direct
writes** — `direct_messages`, `messages`, `message_reactions`,
`public_feed_likes`, `public_feed_reposts`, `public_feed_reports`,
`user_reports`, `user_stickers` — with no per-user write budget. A determined
client can hammer any of them; RLS decides *who* may write, not *how often*.

Closing that needs a design decision, not a patch: a trigger cannot reuse
`rate_limit_consume` (it rejects `authenticated`), so it would take a new
definer counter callable by clients, an explicit budget per bucket, and a
decision on what a refusal looks like in the web app — which shares these
tables. Adding untested SQL to a shared production schema, with no Postgres in
this environment to execute it against, would be exactly the "looks done"
artefact this report is supposed to prevent. It is recorded here as the one
open item under mandate (g), with the shape of the fix, not quietly skipped.

The fixes deliberately *use* existing server guarantees instead of adding new
ones:

- `transfer_whisper_coins` remains the authority for coin movement (transactional,
  row-locked, `idempotency_key`); the sheet already refuses a repeat tap with a
  matching key.
- `public_feed_likes` / `public_feed_reposts` / `public_feed_poll_votes` keep
  their composite keys, so the client-side latch is a *duplicate-prevention*
  measure on top of the server's own key, never a substitute for it.
- `message_reactions` keeps `primary key (message_id, user_id)`; the compaction
  is presentation only and reads the already-deduplicated rows.

---

## 5. Security and permissions

No permission was added. No secret is read, logged or embedded by this pass.

- The feed latches cannot widen access: they only suppress a *repeat* of the
  same user's own mutation.
- Reaction rendering reads rows the existing RLS policies already returned.
- Nothing in the changed files logs message bodies, tokens or credentials.

Pass-1 permission state (still current, verified by `expo prebuild`): no
`SYSTEM_ALERT_WINDOW`, no `READ_MEDIA_*`, storage capped at API 32, battery
exemption permission absent, `BLUETOOTH_CONNECT` requested only at call setup.

---

## 6. Performance

**Measured**

| Metric | Result | How |
| --- | --- | --- |
| Release JS bundle | **7,500,514 bytes** (7.5 MB) Hermes bytecode, 1 file | `npx expo export --platform android` |
| TypeScript | **0 errors** | `./node_modules/.bin/tsc --noEmit` |
| Test suite | **734/734 pass** in ~12 s | `npm test` |

**Optimisations in this pass (static, unmeasured)**

- One fewer bridge round trip per duplicated tap: the latch returns before the
  network call is formatted or sent.
- Reaction row renders at most **4** pills per bubble (3 emoji + "+N") instead of
  one per distinct emoji; a busy message previously rendered unbounded children
  inside an absolutely-positioned overlay.
- Pagination can no longer issue the same offset twice, so no duplicate rows and
  no wasted request.
- `pendingActions` stores are created lazily (no throwaway `Set` per render).

**Not measured (no device/profiler available):** cold start, frame timings, jank,
memory. Any claim about those would be an estimate, so none is made.

---

## 7. Verification run

| Command | Outcome |
| --- | --- |
| `npm install --legacy-peer-deps` | clean; `node_modules` was missing in this workspace after the branch moved to `eb40e3d` |
| `./node_modules/.bin/tsc --noEmit` | 0 errors |
| `npm test` | 734 tests, 734 pass, 0 fail |
| `npm run glass:coverage` | regenerated `docs/GLASS-COVERAGE.md` (71 routes) |
| `npx expo export --platform android` | **succeeded** — Metro bundled the whole app to Hermes bytecode (7.5 MB) |
| `node scripts/apply-native-patches.mjs` | exit 0; idempotent (the three Whisper Kotlin files are already present) |
| `npx expo prebuild --platform android --no-install --clean` | **succeeded**; generated `WhisperCallService.kt` contains `FOREGROUND_SERVICE_IMMEDIATE` |
| `node scripts/check-ota.mjs` | ready; runtime version `1.0.2`, channel `production` |
| Kotlin compilation | **not run** — no JDK, Android SDK or Gradle in this environment |

Baseline note, recorded honestly: before reinstalling dependencies the suite ran
against a **missing `node_modules`** and reported 624/647 (23 failures, all
"module not found" style). With the lockfile installed the pre-existing suite was
711/711 green, which is the correct baseline for this pass.

One pre-existing test failed after my first edit and was expected:
`docs/GLASS-COVERAGE.md is current with the source` — that file is generated, so
it was regenerated rather than hand-edited.

---

## 8. Device and Android-version testing evidence

**None.** This sandbox has no JDK, Android SDK, Gradle, emulator or physical
device, so no APK was built and no runtime flow was executed. Specifically
untested on hardware: notifications on a locked screen, incoming-call full-screen
intent, notification action buttons, audio focus/Bluetooth routing, OEM battery
behaviour, scroll smoothness and memory.

The required device matrix for the merged features is in
`docs/OS-INTEGRATION-2026-10-20.md` §4 and remains the release gate.

---

## 9. Remaining limitations

1. **No device run** (above). Kotlin sources have never been compiled.
2. `expo-navigation-bar` is a native module added in pass 1 and **cannot be
   delivered by OTA** — the binary that contains it must be built by EAS.
3. Custom imported notification sounds depend on Android accepting an
   app-private `file://` URI as a channel sound (patched, unverified on hardware).
4. Android 14+ can deny `USE_FULL_SCREEN_INTENT` per app; a locked device may
   then show a heads-up call notification instead of a full-screen ring.
5. OEM battery managers can delay or drop background pushes.
6. Chat drafts are device-local plain AsyncStorage, like the rest of the offline
   cache.
7. Feed cards are still not memoised: a parent re-render re-renders the visible
   rows. Making that safe needs stable per-card callbacks (the like/repost
   closures capture counts), which is a larger refactor than this pass and would
   risk stale-count bugs if done carelessly.

---

## 10. Release build instructions

```bash
cd whisper-native
# 1. env (EAS supplies these in cloud builds)
#    EXPO_PUBLIC_SUPABASE_URL / _ANON_KEY / _PAYSTACK_PUBLIC_KEY, plus google-services.json
npm ci --legacy-peer-deps
npx expo prebuild --platform android --clean     # regenerates android/ from plugins
eas build --profile production-apk --platform android   # installable APK
eas build --profile play --platform android             # .aab for Play

# local equivalent when the SDK is installed
node scripts/build-apk.mjs && node scripts/verify-apk.mjs
```

`versionCode` is still **5 / 1.0.2**; bump it before shipping a binary.

---

## 11. OTA vs new binary

**Deliverable over OTA** (`eas update --channel production`, same
`runtimeVersion`/appVersion): everything in this pass — the latches, the reaction
compaction, the pagination/footer fixes, their tests, and all JS/TS/asset changes
from pass 1.

**Requires a new native binary**: `expo-navigation-bar` (new module), the
manifest permission changes, the `expo-audio` background-service removal, and
every Kotlin patch (notification builder/channel manager/trigger, call service,
call module).

**Correction to the first draft of this section.** It claimed an OTA update onto
an older APK "will run the JS" and that the missing navigation-bar module was
"guarded and degrades to a no-op". That was wrong, and the code has been fixed:
`lib/systemBars.ts` imported `expo-navigation-bar` statically, and that package's
Android entry calls `requireNativeModule("ExpoNavigationBar")` at module scope,
which throws when the native half is absent. A static import throws while the
bundle is still evaluating — before any `try/catch` — so an OTA landing on an
APK that predates the module would have crashed on launch, not degraded.

`lib/systemBars.ts` now type-imports only and resolves the module inside a
guarded, cached `require`, returning a no-op when it is absent. `check:ota`
confirms the deployment hazard is real: the runtime version is `1.0.2`, so a
published update goes to **every** installed 1.0.2 build, including one built
before the module existed.

**Therefore: the next binary must carry the same `1.0.2` runtime version only if
it contains every native module the bundle may touch.** If a build without
`expo-navigation-bar` can still exist in the field, publishing this JS is safe
(it no-ops), but the navigation-bar fix will not appear until a new binary is
installed. Bumping `versionCode` without bumping `version` keeps the runtime
version stable and is the intended path for native additions delivered
alongside JS.

---

## 12. Per-feature classification

| Feature | Class | Evidence |
| --- | --- | --- |
| Duplicate-tap safety on save / repost / poll vote | **Implemented and tested** | `tests/feed-write-safety.test.mjs`, `tests/optimistic-first.test.mjs` |
| Compact reaction summary with "+N" | **Implemented and tested** | `tests/message-reactions.test.mjs` (5 new) |
| Feed pagination latch + honest footer | **Implemented and tested** (logic) | `tests/feed-write-safety.test.mjs` |
| Topic pagination latch | **Implemented and tested** (logic) | same file |
| Optimistic like / save / repost / vote with rollback | **Implemented, testing incomplete** | unit/source tests pass; no device |
| Feed: infinite scroll, pull-to-refresh, sorting, search, empty/error states | **Implemented, testing incomplete** | pre-existing code + tests; no device |
| Messaging: send/receive, receipts, typing, replies, reactions, drafts | **Implemented, testing incomplete** | pre-existing + pass-1 drafts; no device |
| Attachments (photo/voice) with upload progress, cancel, retry | **Implemented, testing incomplete** | `lib/uploads.ts`, outbox; no device |
| Notifications: channels, preview privacy, actions, grouping | **Implemented, testing incomplete** | patched Kotlin; never compiled here |
| Incoming calls: push → full-screen → answer/decline, state machine | **Implemented, testing incomplete** | source + contract tests; no device |
| Call log in inbox with real events | **Implemented, testing incomplete** | `call-log-*` tests; no device |
| System bars / edge-to-edge / haptics (pass 1) | **Implemented, testing incomplete** | mapping unit-tested; visual result needs a device |
| Least-privilege manifest (pass 1) | **Implemented and tested** (generated manifest inspected) | `system-integration.test.mjs`, `expo prebuild` |
| Backend contract (53 RPCs, 73 call sites, 28 relations) | **Implemented and tested** | `tests/backend-contract.test.mjs`, mutation-tested |
| RLS and grants on client-writable tables | **Implemented and tested** (static, from migrations) | 15/15 write targets carry RLS + policies |
| RLS on the 5 dashboard-era tables | **Blocked** | policies live only in the live DB; needs `supabase/scripts/rls-audit.sql` run with credentials |
| Per-user write rate limiting (`rate_limit_consume` is unused) | **Partially implemented** | limiter exists and works for service-role routes; client-direct writes have no budget — design decision recorded in §4 |
| OTA safety: a native module added after a binary | **Implemented and tested** | `native-service-contract.test.mjs` (lazy, cached, no-op fallback) |
| FGS under Android 12+ restrictions (refused start, deferred notification) | **Implemented and tested** (static) | re-assert on foreground; `FOREGROUND_SERVICE_IMMEDIATE` |
| Call signaling channel lifecycle | **Implemented and tested** (static) | a listener-less channel is replaced, never adopted |
| Kotlin compilation, device call behaviour | **Blocked** | no JDK/SDK/Gradle/device in this environment |
| Performance profiling (cold start, jank, memory) | **Blocked** | no device/profiler in this environment |
| Android Telecom / ConnectionService evaluation | **Blocked / deliberately not adopted** | conflicts with the existing WebRTC call model; documented, not forced |
| Any C++/Rust addition | **Not applicable** | no `.rs`, `Cargo.toml`, `CMakeLists.txt`, `.cpp` or JNI source exists in the app; no measured bottleneck; the native code that does exist is the Kotlin patches plus prebuilt engines (Hermes, WebRTC, Reanimated worklets) |

---

## 13. Resolution of pre-existing failures

| Failure seen | Cause | Resolution |
| --- | --- | --- |
| 23 test failures on first run | `node_modules` absent in the refreshed workspace | `npm install --legacy-peer-deps` from the committed lockfile |
| `docs/GLASS-COVERAGE.md is current with the source` | generated doc counts source lines that changed | `npm run glass:coverage` |
| `message-reactions` assertion on the old chip row | the old row was intentionally replaced by the compacted one | assertion updated to the summary row, plus 5 new tests |

---

## 14. Native integration verification (pass 3)

Scope: the Android integration itself — the four config plugins, the Kotlin they
generate, the patched `expo-notifications`, the foreground call service, and the
JS bridges. Every claim below is either (a) asserted by a test that runs here,
(b) checked against the installed package sources, or (c) explicitly marked as
requiring a device. There is still **no JDK, Android SDK, Gradle or device** in
this environment, so no Kotlin has been compiled and no behaviour has been
observed on hardware.

### Defects found and fixed

| # | Defect | Why it mattered | Fix |
| --- | --- | --- | --- |
| 1 | `lib/systemBars.ts` imported `expo-navigation-bar` statically | That package calls `requireNativeModule("ExpoNavigationBar")` at module scope; the import throws while the bundle evaluates, so an OTA onto an APK without the native module **crashed on launch** — the try/catch around the call could not run | type-only import + cached, guarded `require`, no-op when absent |
| 2 | The Kotlin bridge promised "the notification will appear when the app is next in the foreground" after a refused background start; nothing implemented it | A call lasting through a background FGS refusal had no ongoing notification, i.e. no way back into the call | the provider re-asserts the service on every `AppState` → `active` while a call is live (idempotent: native treats start-after-start as an update) |
| 3 | The ongoing-call notification did not set `FOREGROUND_SERVICE_IMMEDIATE` | Android 12+ may defer a background-started FGS notification for up to ten seconds — during a live call, that is the only route back into the app | builder sets the flag on API 31+ (guarded by `Build.VERSION.SDK_INT >= S`) |
| 4 | `CallSignaling.subscribe()` reused a channel created by `broadcast()` | A broadcast with no listeners creates a channel **without** the `call-signal` handler; if `subscribe()` later adopted it, listeners filled but no signal arrived — the call would ring and never connect, permanently, for that conversation | a channel with no handler is torn down before the listening one is created (`listening` set) |

Each fix is covered by `tests/native-service-contract.test.mjs` (6 tests), which
also checks the generated Kotlin is structurally balanced — a cheap guard
against template corruption in code that has never been compiled here.

### What was checked against the installed packages, not assumed

- `expo-notifications@57.0.22` resolves a push's identifier from
  `remoteMessage.data["tag"] ?: messageId ?: UUID` (`FirebaseMessagingDelegate.kt:151`),
  and the server stamps `tag: callId` (`notify-on-notification/index.ts:117`).
  Dismissing a ringing call by call id is therefore correct.
- `ExpoNotificationBuilder` is patched to set `CATEGORY_CALL`, `ongoing`,
  `autoCancel=false`, `setTimeoutAfter(60_000)` and `FLAG_INSISTENT | FLAG_NO_CLEAR`
  for ringing calls; the ringtone is the channel's, resolved by the patched
  channel manager from `Settings.System.DEFAULT_RINGTONE_URI`.
- The incoming-call channel is `MAX` importance, `NOTIFICATION_RINGTONE` usage,
  `VISIBILITY_PUBLIC`, `showBadge=false`, with `bypassDnd` only when
  `isNotificationPolicyAccessGranted` (guarded against `SecurityException`).
- Every terminal path (answer, decline, cancel, expiry, failure) runs
  `teardownMedia()` → `dismissRingingNotification()` → the notification is
  dismissed, which is what stops the ringtone on Android.
- Notification actions are all `opensAppToForeground: true`; there is no claim
  that Answer/Decline run headless. Cold-start taps are covered by
  `getLastNotificationResponseAsync` + `clearLastNotificationResponseAsync`,
  with a de-duplication set so one tap is handled once.
- Only one `addNotificationResponseReceivedListener` exists in the app.

### Verified here

`tsc --noEmit` 0 errors · `npm test` **734/734** (6 new) · `apply-native-patches`
exit 0 and idempotent · `expo prebuild --clean` succeeds, generated
`WhisperCallService.kt` contains the new FGS behaviour · `expo export --platform
android` produces the 7.5 MB Hermes bundle · `check:ota` ready on runtime
version 1.0.2.

### Not verified — needs hardware

Foreground, background and locked-screen ringing; Answer/Decline from the shade;
Do Not Disturb bypass; the ringtone that actually plays on an OEM device; audio
focus and routing (earpiece / speaker / Bluetooth); the FGS surviving Doze and
OEM battery managers; notification previews under each privacy mode; inline
reply; and everything about process death. Also **nothing has been compiled**:
no Kotlin has seen `kotlinc`, and no Gradle release build has run.
