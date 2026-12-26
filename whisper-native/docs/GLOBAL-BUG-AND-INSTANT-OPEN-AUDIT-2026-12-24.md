# Whisper Native — Global Route/Bug Audit & Instant Openings

**Date:** 2026-12-24 · **Branch:** `arena/e81917c5-whisper`

## The reported bug: Settings from Profile wasn't instant

**Root cause (verified in installed `react-native-screens` 4.x):**
- `app/_layout.tsx` registered `settings` with `MODAL_TRANSITION = { presentation: "modal", animation: "slide_from_bottom", animationDuration: 180 }`.
- `react-native-screens` v4 **ignores `animationDuration` on Android** (`ScreenViewManager.kt` has no duration prop). `rns_slide_in_from_bottom.xml` uses `@android:integer/config_mediumAnimTime` = **400 ms** on AOSP, plus modal-window presentation overhead.
- `screenWithAssistant` then added a JS `SpringScreen` entrance (12 dp `withSpring` on mount) on top of the native slide, and `RouteTransitionWork` held the idle-work queue for 350 ms.

**Fix:**
- `lib/transitions.ts`: `MODAL_TRANSITION` → `{ animation: "fade", animationDuration: 120, gestureEnabled: true, fullScreenGestureEnabled: false }` (plain push, no separate modal window; `rns_fade_in.xml` is **150 ms** on Android, 120 ms on iOS).
- `FAST_ANDROID_PUSH_TRANSITION` (`animation: "fade"`) used for all Android pushes, including `conversation`; iOS keeps its native 220 ms `slide_from_right`.
- `components/SpringScreen.tsx`: new `instant` prop; pushed scenes paint in final position on frame 1 (tab first-mount entrance and the documented cold-launch rescue timer stay).
- `app/_layout.tsx`: `RouteTransitionWork` watchdog 350 → 180 ms; `platformPush` = fade on Android, slide on iOS.

## Global route & half-implemented feature audit

| Check | Result |
|---|---|
| `app/**` route files | 76 `.tsx` files, 72 route files (plus `_layout`, `+not-found`, `+html`) |
| `tests/route-targets.test.mjs` | 7/7 pass — **180 static destinations resolve**, 34/34 `ROUTES` constants valid, `/guidelines` absent and pinned |
| `TODO` / `FIXME` / "not implemented" in app code | None (only one comment in `lib/swipeBack.ts` documenting the v5 predictive-back blocker) |
| `ComingSoonScreen` / null / `<Redirect>` routes | Intentional: `blocked-keywords`, `pinned-messages`, `picker-test` (web-only fixtures), `favorites` (web parity), legacy alias redirects, and `app/call.tsx` deep-link drain with `canGoBack()` escape |
| JS `pressDelay` / `delayPressIn` | None anywhere |
| Global test suite | **1,786 passed, 0 failed, 0 skipped**; `tsc --noEmit` 0 errors; `glass:coverage -- --check` current; Android Hermes export ~12 MB; `check:ota` runtime `1.4.1` / channel `production` |

**Real bugs found and fixed:** three call sites pushed the tab destination `ROUTES.WHISPERS` from inside the tab group, which stacks a duplicate `NativeTabs` navigator (two docks, stale highlight, wrong Back):
- `app/(tabs)/feed.tsx` — header bell "Open whispers" (also changed avatar `openTab("profile")` to pass live `pathname`)
- `components/home/AppHomeDetails.tsx` — "View all" latest whispers
- `components/home/HomeHero.tsx` — "Open whispers" CTA

All three now call `openTab("notifications", { pathname })` (switch within the one native dock). A new regression test in `tests/navigation-actions.test.mjs` scans every `app/**` and `components/**` source so a tab push cannot return.

**Documented, intentional non-implementations (not half-done):** A3 Android Predictive Back blocked by `react-native-screens` v4 + `hardwareBackPress`; A1 full GPU blur unification blocked by `View.setRenderEffect` semantics and upstream Dimezis `BlurView` 2.0.4 (no `setFrameRate`); 5 s splash floor and typing sparks preserved by explicit request; A4 press-origin measurement kept for `MorphSheet` / `CoinBurst`.

## Instant openings across all pages

| Surface | Before | Now |
|---|---|---|
| Modal routes (`settings`, `coins`, `create-whisper`, `change-password`, `whisper`) | `slide_from_bottom` 400 ms Android + modal window + JS entrance | Native fade 150 ms Android / 120 ms iOS, plain push, content painted on frame 1 |
| All other pushed pages | `slide_from_right` 400 ms Android + JS entrance | Native fade 150 ms Android, 220 ms native slide on iOS, content painted on frame 1 |
| Tab switches | `animation: "none"` (already instant) | Unchanged — native dock selection |
| Buried screens | `enableFreeze(true)`, `freezeOnBlur: true` | Unchanged — no background reconciliation contention |
| Settings data | Cached `lib/account` store; nonurgent reads deferred to idle | Unchanged — page paints immediately from cache |

## Swipe exits — Snapchat-style where possible

| Gesture | Where | Implementation |
|---|---|---|
| Swipe left/right (edge corridor) | Between the five top-level tabs | `lib/tabSwipe.ts` + `components/TabSwipeNavigator.tsx` (added earlier this session) |
| Swipe right (left edge) / native pop | Back from any eligible pushed page | iOS UIKit interactive pop; Android `components/SwipeBackScreen.tsx` |
| **Swipe down from top edge (new)** | Modal pages: `settings`, `coins`, `create-whisper`, `change-password`, `whisper` | `lib/swipeDown.ts` + `components/SwipeDownDismiss.tsx` — bounded UI-thread pull, distance/flick thresholds, `claimSwipeBack()` shared lock so no double pop, overlay gate (`swipeBackGate`), reduced-motion respect, interrupted-gesture settle |

Swipe-down is restricted to a 44 dp top band (below status bar, inside 28 dp side margins) so vertical ScrollViews, lists and Android's edge-back strip keep their touches. Verified by 6 new tests in `tests/swipe-down-dismiss.test.mjs`.

## Honest limits & release

- These are **verified static/native-API facts**, not device-measured touch-to-photon latency. There is no JDK/adb/device in this sandbox; run `node scripts/measure-android.mjs --label before --runs 5` and `--label after --runs 5 --compare` on a phone for real cold-start/PSS/framestats numbers.
- Instant navigation cannot remove Supabase/Paystack network latency for actions that wait on the server; the page opens immediately and data settles from cache or loads asynchronously.
- Transitions are JS navigator options (OTA-compatible on matching runtime `1.4.1`); B6 (`checkAutomatically: "MANUAL"`) and E2 (dependency graph) still require a new EAS native build with an `appVersion` bump.
