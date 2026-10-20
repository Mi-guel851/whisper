# Navigation, identity, copy, calls and reactions — stabilisation pass

Date: 2026-10-20 · Branch `arena/2b593f62-whisper` · Scope: `whisper-native/` only.
The web app and `supabase/migrations/` were not modified (`git diff --stat -- . ':!whisper-native'` is empty).

This pass starts from the state left by `docs/AUDIT-2026-10-20.md` (navigation
highlight, cached identity, settings copy, call pill, grouped reactions). It
audits each area against the reported symptoms, fixes what was still wrong, and
adds guards. What was already correct is named as such rather than rewritten.

---

## 1. Root causes found in this pass

| # | Symptom in the brief | Actual technical cause | Where |
|---|---|---|---|
| 1 | "Both the old and new tab highlighted", blank pages after coming back | **Eight call sites pushed a tab destination** (`router.push("/(tabs)/feed")`) from screens that sit *on top of* the dock. Each push adds a second `(tabs)` navigator to the root stack: two mounted copies of the screen, two docks, a highlight whose route is no longer the visible one, and a Back gesture that lands on a stale scene. The previous pass fixed this for the feed drawer only. | `app/analytics.tsx`, `app/feed-search.tsx`, `app/topic/[topic].tsx` (×2), `app/(tabs)/notifications.tsx`, `app/_layout.tsx` (×2), `components/feed/WhoToFollowModule.tsx`, `screens/profile/ProfileScreen.tsx`, `app/settings.tsx` |
| 2 | "I can't use the app during a call" | The full call sheet is a `Modal` — a full-screen native window — while a live call is expanded. Leaving it required finding the minimize control; a route change arriving from a notification tap, deep link or call-log row could not happen at all. | `components/calls/CallSessionProvider.tsx` |
| 3 | "The drawer shows default/outdated profile first" | Identity was hydrated by whichever component mounted first, in an effect — so the first frame after a cold start had no profile, no badge and no balance. Nothing persisted an optimistic edit, and a **failed** reconcile still advanced `syncedAt`, marking empty data as fresh for 60 s and suppressing the retry. | `lib/account.ts`, `lib/session.tsx` |
| 4 | Settings showed an invented balance | `app/settings.tsx` ran its own `fetchProfile` + `fetchWallet` on every mount and wrote `wallet?.balance ?? 0` — a failed (or offline) read rendered **0 coins** as if it were the user's balance. | `app/settings.tsx` |
| 5 | Redundant sub-descriptions | Settings rows and four screens carried sentences that restated the heading or explained a familiar control. | `app/settings.tsx`, `app/help.tsx`, `app/feedback.tsx`, `app/analytics.tsx`, `app/blocklist.tsx` |

### Verified as already correct (no change made)

* **Dock highlighting** — one `activeTabFor({pathname, navigatorTab})` value drives every button; `usePathname()` is the source of truth; a press on the focused tab is a no-op; a 320 ms same-destination guard coalesces rapid taps; the indicator animation is one shared value per button (not `withTiming` inside a style worklet).
* **Blank-screen containment** — a root boundary plus one boundary per pushed scene and per tab, with "Try again" / "Go home"; `+not-found` recovers unknown links; `app/index.tsx` holds the route until the profile check settles.
* **Verified badges** — `true` only from the `verified_author_ids` SECURITY DEFINER function; unknown is `null`, never `false` and never a client flag.
* **Android call backgrounding** — `plugins/withWhisperCallService.js` generates the foreground service (`whisper_active_call`, id 7411, `START_NOT_STICKY`, native chronometer) and `lib/calls/callForeground.ts` is the only JS caller, guarded for iOS/Expo Go.
* **Grouped reactions** — `lib/reactions.ts` is keyed by `(message_id, user_id)`; counts are derived from deduplicated rows, never incremented per event; writes are `upsert(..., {onConflict:"message_id,user_id"})`, serialised per message; realtime INSERT/UPDATE/DELETE apply by key; the database already has `primary key (message_id, user_id)`, participant RLS and publication membership. The pass confirmed the transcript renders `key={chip.emoji}` with `count`, so two hearts can only ever be one chip reading 2.

## 2. Fixes implemented

### 2.1 Navigation — one verb per destination

* `lib/navigation.ts` — new pure `tabTransitionFor({ pathname, tab })` returning
  `noop` (already there), `switch` (another tab is showing) or `return` (a pushed
  screen is on top).
* `lib/navigationActions.ts` — new `openTab(tab, { pathname, params })` and
  `returnToTab(tab, params)`. A `switch` is `router.navigate`; a `return` is
  `router.dismissTo` (POP_TO), which pops back to the existing group and only
  pushes when the group is genuinely absent (a deep link straight into a pushed
  screen). An empty params object is never sent, so a tab's own params survive.
* All eight call sites now use it. No `router.push` of a tab destination remains
  anywhere in the app (asserted by test).

### 2.2 Calls — the call follows the user

* `lib/calls/callSurfacePolicy.ts` (new, pure) — `callSurfaceFor({status, minimized})`
  returns `none | ring | sheet | pill`, and `shouldMinimizeOnRouteChange(...)`
  states when navigation must shrink the call.
* `CallSessionProvider` now derives **both** surfaces from that one value (so the
  pill and the sheet cannot co-exist) and minimizes a live, expanded call on the
  first route change. A ring is exempt — an incoming call must stay answerable.
  The session, mute state, timer and foreground service are untouched: only the
  surface changes.

### 2.3 Identity — warm, durable, honest

* `lib/offlineCache.ts` — new synchronous `peekCache<T>(key)` for the in-process
  mirror. `readCache` is async even when the answer is already in memory, which is
  why the first frame after a remount could not use it.
* `lib/account.ts` —
  * one `account:<userId>` snapshot (profile + verified + balance) is written on
    every accepted change, including optimistic edits, so an edited username or a
    confirmed transfer survives a cold start;
  * the snapshot is seeded synchronously from memory when the process has seen it,
    and from disk otherwise; the three older keys are still read, so an upgrading
    device keeps its handle and badge;
  * a cache entry fills only values the store does not already know — it never
    overwrites a fresher server answer;
  * `syncedAt` now advances only when the server actually answered, so an offline
    start no longer suppresses the retry for a minute.
* `lib/session.tsx` — the account store is hydrated with the session, so identity
  exists before the first screen that reads it.

### 2.4 Settings — reads the shared store, keeps its own job

* Profile and balance come from `useAccount(userId)`; the screen's own loader now
  fetches only the notification preferences and the wallet address, and a failed
  wallet read leaves the address hidden instead of inventing a balance.
* The username edit writes through `patchAccountProfile`, so the feed hero and the
  drawer show the new handle without a refetch.

### 2.5 Copy

Removed or condensed, with the material facts kept:

| Screen | Removed | Kept, deliberately |
|---|---|---|
| Settings | "Notifications and full-screen alerts." (named the settings page it opens); "Your theme and settings stay on the phone" (a preference, not a fact about signing out) | the Android lock-screen fact (now one sentence, both facts), the bubble permission note, "Choose Unrestricted…" and the OEM battery note, "By country only — never your location", the privacy footer, the username validation hint |
| Blocked accounts | three sentences ("You control who can reach you…") → one | that a block pauses messages and calls and is reversible |
| Help Center | "Guides and answers to get the most out of Whisper." | — |
| Feedback | "Tell us what's working and what could be better." | — |
| Analytics | "Your activity and engagement overview" | — |

Every accessibility label, error message and toast is unchanged.

## 3. Database and Android changes

**None.** No migration, no manifest change, no new permission, no new dependency.
`expo config --type public` still resolves (exit 0) with the existing plugins.
Grouped reactions needed no schema change: `message_reactions` already has the
composite primary key, RLS and publication membership.

## 4. Verification — what actually ran

| Check | Command | Result |
|---|---|---|
| Native typecheck | `./node_modules/.bin/tsc --noEmit` | **0 errors** |
| Native test suite | `npm test` | **698 pass / 0 fail** (was 684; +14) |
| New: navigation decisions | `node --test tests/navigation-actions.test.mjs` | 6/6 |
| Extended: call continuity | `node --test tests/call-continuity.test.mjs` | 11/11 |
| Extended: identity | `node --test tests/account-identity.test.mjs` | 14/14 |
| Updated: settings copy | `node --test tests/settings-copy.test.mjs` | 5/5 |
| Glass coverage doc | `npm run glass:coverage` | regenerated (71 routes), suite green |
| Expo config | `npx expo config --type public` | resolves (exit 0) |
| Web untouched | `git diff --stat -- . ':!whisper-native'` | empty |
| Web typecheck / tests | `./node_modules/.bin/tsc --noEmit` · `npm test` | 0 errors · exit 0 |

**Not run, and not claimed:**

* **No Android build, emulator or device.** There is no Android SDK, JDK or adb in
  this environment, so `expo prebuild` / `gradlew assembleRelease` cannot run and
  the generated Kotlin is uncompiled. The behaviour of the foreground service,
  the notification actions and audio focus therefore remains source-verified.
* **No live Supabase project.** Realtime delivery, RLS and the reaction uniqueness
  constraint are verified against the migrations and the client code, not by
  driving two authenticated devices.
* No iOS build.

The device checklist for calls is still `docs/CALL-NOTES.md`; section 3a now
documents the automatic shrink.

## 5. Remaining blockers

1. **Device verification** (as above) — the only way to confirm a call survives
   Home, airplane-mode transitions, lock/unlock and an OEM battery manager.
2. **OEM battery policies and force-stop** remain outside any app's control; the
   app asks for Unrestricted and documents it, and no claim is made beyond that.
3. **Navigation on a physical device** — the fixes are structural (fewer stack
   entries, one highlight source, no duplicate group), but a rapid-tap trace on a
   mid-range phone would be the definitive proof.

## 6. Release readiness

Ready for internal testing. Typecheck, the full native suite (698), the web suite
and the configuration all pass, the change set is confined to `whisper-native/`,
and no feature, payment flow, auth path or database contract was altered. Release
to production should wait for the device checklist above — chiefly the call
continuity cases — because that is the one area this environment cannot execute.
