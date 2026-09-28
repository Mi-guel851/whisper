# Whisper Native — Premium Stability, Performance & UX Repair

**§60 implementation report.** The stability, performance and UX pass (§1–§60)
lives entirely under `whisper-native/`, and the web app was read for behaviour
and never modified for it.

One later batch — the follow-up list below — was asked for **by name** across
both clients, so it also changes web files and adds one Supabase migration. Those
files are listed separately at the end of FILE SCOPE and are the only changes
outside the native app.

Verification run at the end of this pass:

| Check | Command | Result |
| --- | --- | --- |
| Native TypeScript | `npx tsc --noEmit` (in `whisper-native/`) | **exit 0, no diagnostics** |
| Native unit / static tests | `npm test` | **49/49 pass** (42 before the two suites added in the latest batch) |
| Web TypeScript | `tsc --noEmit -p tsconfig.json` | **exit 0, no diagnostics** |
| Web production build | `npx next build` (full install, placeholder env) | **exit 0 — every route compiled, including the new `GET /api/feed/photo`** |
| Web static suites | the 25 suites in the root `npm test` chain, run individually with dependencies installed | **22 pass, 5 fail — every failure reproduces identically on `origin/main` in a clean worktree** (see *Web suite status*) |
| Environment audit | `node scripts/check-env.mjs` | runs; **new Google check fires** on the real misconfiguration |
| Diff scope | `git status --short` | native pass: **only `whisper-native/…`**; the follow-up batch adds the web files + migration listed below |

Runtime behaviour on a device is called out per item as *needs device check* —
this environment has no emulator, so typecheck, the test suite and static review
are the evidence here.

---

## FIXED

### 1. Chat re-locked itself after sending (the "Locked · 40 coins" header)

*Root cause was three separate things stacked:*

1. **The send path re-locked on a counter, ignoring the unlock.** `send()` did
   `setSentCount(n => { const next = n + 1; if (next >= FREE_MESSAGE_COUNT) setLocked(true); … })`
   — so an account that had *paid* still locked itself the moment its local
   counter crossed 100. The RLS-refusal branch did the same. Both now test
   `unlockedRef.current` first: an unlocked conversation stays unlocked.
2. **The gate treated "we could not check" as "locked".** `isChatUnlocked` and
   `areFriends` answered `false` when their query failed, and the single
   friendship check only looked in one direction. `lib/dms.ts` now has a
   three-state gate (`chatGate`, `chatUnlocked`, `areFriends`, `pendingRequest`)
   where `null` means *unknown* and can never lock a thread, plus a
   `primeUnlockCache` + `dropCachePrefix` pair so a successful unlock is
   authoritative locally and survives an offline reopen.
3. **The counter latch was a state machine that could not be trusted across a
   reload.** The gate now derives from the same inputs the server's
   `can_send_free_message` uses (friendship in either direction, or a pending
   request the sender opened) and the screen keeps `unlockedRef` in sync with it.

*Files:* `lib/dms.ts`, `app/conversation.tsx`.
*Needs device check:* open a paid thread, send 3–4 messages, header must stay
unlocked.

### 2. The translucent layer stuck over the app (white/dark wash, washed-out feed)

Three independent mechanisms produced it, and all three are closed:

* **A `Modal` whose scrim outlived its content.** Several popups unmounted only
  from an animation completion callback; any interruption (theme change
  re-creating a shared value, a double `visible` flip, the app backgrounded
  mid-fade) left a scrim over the whole app with nothing left to dismiss it.
  `lib/popupAnim.ts#usePopupFade` and `components/Sheet.tsx` now both carry a
  watchdog, and `components/feed/HomeWindow.tsx` was given the same guarantee.
  `components/ShareMessageCard.tsx` gained an unmount-safe close with a
  watchdog and a hardware-back handler.
* **The window-sampling blur.** Every `*_BLUR_METHOD` is now `"none"`. Dimezis
  `dimezisBlurView` samples the whole Android window and re-paints the surface's
  children blurred behind themselves — which is what turned the app milky-white
  in light mode and produced halos around text and the solid black popup
  rectangle. Glass surfaces keep their own fill, border and scrim, so the
  material survives; the window re-processing does not.
* **The friends control deck** painted a hardcoded 82 % white fill over its
  blur (a white slab in light mode). It now uses the shared `GLASS_LEVELS`
  recipe, which is translucent in both themes.

*Files:* `lib/blur.ts`, `lib/popupAnim.ts`, `components/Sheet.tsx`,
`components/ShareMessageCard.tsx`, `components/feed/HomeWindow.tsx`,
`app/friends.tsx`.

### 3. The splash was a flex sibling of the navigator, not an overlay

`app/_layout.tsx` rendered `<BootSplash />` directly into the shell's flex
column, next to `<Stack>` — so the launch art competed with the app for the
screen instead of covering it, and the "fade away" the comment described was a
`setTimeout` with nothing animating. It is now a `LaunchOverlay`: an absolutely
filled, elevated (`zIndex`/`elevation` 1000) layer that owns a real 240 ms
Reanimated fade-out and stops intercepting touches the moment the fade starts.

*Files:* `app/_layout.tsx`.
*Needs device check:* cold start on a 20:9 phone — art must own the whole panel,
no bars, and the reveal must be a fade.

### 4. Country picker black screen

The black rectangle came from the shared `Sheet` stacking a full-card blur, a
92 % wash and an opaque "depth" view behind the dialog; before the content
painted, the three composited to solid black. The stack is gone
(`components/Sheet.tsx` is now one opaque themed surface plus a scrim), and the
picker additionally uses the sheet's own scroller rather than a `ScrollView`
nested inside a fixed-height parent, applies the selection immediately, and
carries proper accessibility state.

*Files:* `components/Sheet.tsx`, `app/complete-profile.tsx`.

### 5. Gradient icons everywhere

`BrandIonicons` used to alpha-mask **every non-neutral glyph** with the brand
ramp — the tab bar, feed actions, sheet rows, settings rows — at the cost of a
`MaskedView` + offscreen pass per icon. It is now flat by default with an
explicit `gradient` opt-in reserved for glyphs sitting on a branded control; the
SVG icon set is flat too because `isGradientIconColor()` now answers `false` for
every colour. The ramp survives where the product wants it: button fills, the
focused tab icon, the active tab underline.

*Files:* `components/BrandIcon.tsx`, `lib/theme.ts`,
`components/icons/Lucide.tsx` (behaviour unchanged — it asks the classifier),
`app/(tabs)/_layout.tsx` (unchanged, already correct).
*Tests:* `tests/brand-gradient.test.mjs` rewritten to assert the new policy from
both sides.

### 6. Google sign-in ("Developer Error")

*Root cause, now detectable at build time:* `google-services.json` belonged to
Firebase project `843868218772` with an **empty `oauth_client` list**, while the
OAuth client the app used (`226343458064-…`) belonged to a different project.
Android therefore sent nothing, or the wrong thing, and Google answered
`DEVELOPER_ERROR (10)`.

* `lib/googleAuth.ts` rewritten: failure taxonomy (cancelled / no Play Services
  / developer error / native module missing / Supabase refused / offline /
  unknown) with the underlying code logged and never shown to the user; both
  client ids read from the environment; a working second door
  (`signInWithGoogleBrowser`, Supabase's hosted OAuth over the system browser,
  gated by `EXPO_PUBLIC_GOOGLE_BROWSER_FALLBACK=1`); and native sign-in falls
  back to it automatically when the native door fails for a configuration
  reason.
* `scripts/check-env.mjs` now compares the two project numbers and asserts the
  Android OAuth client exists, printing the one-line fix. On this repository it
  fails loudly, which is the point.
* **Routing is decided by the profile, never by the door:**
  `destinationAfterAuth(userId)` sends a finished profile to `/(tabs)/feed` and
  an incomplete one to `/complete-profile`; `null` (unknown) routes to the app.
  Both the signup and the login screen use it.
* **The signup gate has one source of truth.** `signup.tsx` read
  `EXPO_PUBLIC_SIGNUPS_CLOSED === "1"` while the web (and the rest of the app)
  reads `EXPO_PUBLIC_SIGNUPS_OPEN === "true"`. Both spellings now resolve inside
  `lib/googleAuth.ts` and every screen imports `SIGNUPS_CLOSED` from there.
* **The login screen has the Google door** (it had none; the web login does).
  While signups are closed it routes to `/signup`, exactly as the web does,
  rather than acting as a side door around the gate.

*Files:* `lib/googleAuth.ts`, `app/(auth)/signup.tsx`, `app/(auth)/login.tsx`,
`scripts/check-env.mjs`, `.env.example`.

### 7. Offline user pushed to Complete Profile

`isProfileComplete` used to answer `false` on any error, so a dead radio rerouted
a finished account into onboarding. It is now `true | false | null`, the index
fork treats `null` as *the app*, a cached answer short-circuits the round trip,
and the network answer is raced against the launch budget so a slow server never
holds the front door. `app/index.tsx` documents the three rules.

*Files:* `lib/profile.ts`, `app/index.tsx`.

### 8. Share-card close crash

Closing the card could race an in-flight capture, and its `onClose` fired only
from an animation callback. It now has an `aliveRef` that makes every async
callback inert after unmount, a close watchdog that guarantees the parent is
told exactly once, guarded post-await state writes, and a hardware-back handler
so Back dismisses the card instead of the screen underneath (which is what
"must return to the exact prior screen" means on Android).

*Files:* `components/ShareMessageCard.tsx`.

### 9. Incoming calls: Answer / Decline from the notification

A `whisper-call` notification category with **Answer** and **Decline** is
registered at module load (`lib/push.ts`), the tap handler now reports which
button was pressed, and the call provider replays that decision once the ring is
up — accepting immediately, or declining through the normal path so the log
records a decline rather than a miss. The provider keeps live refs so the
one-shot subscription can never answer the wrong call.

*Files:* `lib/push.ts`, `lib/calls/pendingRing.ts`,
`components/calls/CallSessionProvider.tsx`.

### 10. Voice notes: hold to record

The mic is now press-and-hold: recording starts on touch-down, stops on release,
and a hold longer than 320 ms locks it hands-free so a long note can be dictated.
The clip always lands in the review panel — nothing is sent without a second
tap. A failed send caused by a dead radio no longer shows an error or loses the
recording: the clip stays in the panel with a plain explanation and goes out
automatically on reconnect.

*Files:* `app/conversation.tsx`.

### 11. Chat header presence

The header shows **Online** (green, from the realtime presence channel),
**Active recently** / **Last seen Nh ago** (from `profiles.last_active_at`, the
documented heartbeat the friends rail already uses), typing… and recording… —
with the old `Locked · N coins` / `Anonymous` fallbacks kept for the states
where presence is not the point.

*Files:* `app/conversation.tsx`.

### 12. Home is the web home, not the public feed

The `(tabs)/feed` route is now the native reading of the web dashboard — hero,
streak, "At a glance", your whisper link, and a four-post preview of the public
feed — while the real timeline moved to `/public-feed`
(`screens/feed/PublicFeedScreen.tsx`, pushed with a back gesture). The preview is
cache-first and every network read on the screen goes through `cached()`.

*Files:* `app/(tabs)/feed.tsx` (new home), `app/public-feed.tsx`,
`screens/feed/PublicFeedScreen.tsx`.

---

## PERFORMANCE

* **Typing no longer repaints the thread.** The composer's text lives in screen
  state, and `renderItem` was an inline arrow closing over it — so every keystroke
  produced a new render function and FlatList re-rendered every mounted cell.
  Rows are now rendered by a memoized `TranscriptRow` fed only by thread data and
  stable `useCallback` handlers; `renderTranscriptItem` is a `useCallback` whose
  dependency list deliberately excludes `draft`. One character now costs one
  text input update.
* **Icon rendering.** Removing the per-glyph `MaskedView` + software offscreen
  pass removes one composited layer per coloured icon — the largest single win
  in long lists (feed, inbox, friends, settings).
* **No stacked full-screen blurs.** Every blur method is `"none"`; glass
  surfaces keep their own fills/borders. This removes a window-sized GPU
  sampling pass per dock, header and sheet on Android.
* **Popup timing centralised** at 110 ms in / 90 ms out with a guaranteed
  unmount, so nothing can hold a surface on screen.
* The launch choreography is a single Reanimated timing on the UI thread; it
  cannot be stalled by a slow query, and the handoff is computed from real
  elapsed time rather than a fixed delay stacked on startup work.

---

## OFFLINE

* **`lib/net.ts`** — one network state machine: `online | offline | reconnecting
  | syncing`, a health probe with backoff, `isTransportError()` to tell a dead
  radio from a server refusal, and `useReconnect()` for screens.
* **`lib/offlineCache.ts`** — namespaced, versioned AsyncStorage cache with
  `cached()` (never erases a good entry on a failed fetch), `readCache`,
  `writeCache`, `dropCachePrefix`, `useCachedResource` and a new
  `useCacheHydrate` for screens that own their rows in `useState`.
* **Cache-first screens:** home preview + wallet, public feed, the inbox (rows,
  previews, unread counts and the paid-unlock set in one bundle), the friends hub
  (roster, both request queues, related ids, block list, country), the activity
  page (whispers, alerts, hint unlocks) and the conversation transcript (last
  120 rows).
* **`lib/outbox.ts`** — the offline message queue. A transport failure is not a
  send failure: the message is queued, appears immediately with a **clock and
  "Queued"**, and is delivered by the root sender when the connection returns.
  A registered sender stack means the open thread can reconcile its own bubble
  while the root handles the no-thread-open case. A server-authored refusal is
  dequeued; only transport failures halt the flush.
* **`components/NetworkChip.tsx`** — one vocabulary
  (`Offline` / `Reconnecting…` / `Syncing…`), worn by home, inbox, activity and
  friends, and silent when the radio is healthy.
* **Profile** reads and writes go through `lib/profile.ts` with a merged local
  cache, so identity survives restart, logout and an offline launch.

---

## CALLS

* Incoming ring → full-screen sheet with Accept / Decline; answered calls stay
  in the same shell; minimising drops to the compact pill with mute, speaker,
  hang-up and message.
* **Answer / Decline actions on the incoming-call notification**, replayed into
  the session (see FIXED §9).
* Push-tap routing for calls goes through the single ring emitter
  (`lib/calls/pendingRing.ts`) with an AsyncStorage stash for cold starts, so a
  tap that launched the app still rings instead of landing on the feed.
* Session health is re-checked on resume and phantom ringing rows are cleared, so
  a call killed by the OS cannot leave the next `startCall` permanently busy.
* No long-lived TURN secret is in the bundle (`lib/calls/iceServers.ts`
  unchanged, credentials fetched through the existing path).

---

## AUTH

* Google: native picker → `signInWithIdToken`, with the browser OAuth door as an
  automatic fallback on configuration failures; every failure classified and
  logged, none shown as "Developer Error".
* Profile-state routing (`destinationAfterAuth`) is the only router after a
  Google success, on both signup and login.
* One signup-gate flag, both spellings honoured, read from one module.
* `npm run check:env` now fails a build whose Firebase project and OAuth client
  disagree, or whose `google-services.json` has no Android client — the exact
  configuration that shipped the bug.

---

## VALIDATION

```
npx tsc --noEmit     → exit 0
npm test             → 42 pass / 0 fail (the icon set is asserted, not eyeballed)
node scripts/check-env.mjs → runs; Google check reports the real mismatch
git status --short   → every path under whisper-native/
```

Tests updated with the code, not around it:

* `tests/brand-gradient.test.mjs` — rewritten to assert the new icon policy
  (ramp on controls and the focused tab; flat everywhere else) instead of the
  removed blanket-gradient behaviour.
* `tests/splash.test.mjs` — rewritten to assert the new launch invariants: the
  launch surface belongs to the root alone, it is an absolutely-filled elevated
  overlay with a real fade, the gate is module state (`5 s` min / `9 s` max), and
  the index route never renders a second splash.

**Not verifiable here (no device/emulator):** visual choreography and timing,
real Google account selection, real FCM delivery, live WebRTC media, and the
screen-reader pass. Those are listed as *needs device check* above.

---

## FOLLOW-UP BATCH (same session, after the §60 review)

The user's next list: posts and replies must land instantly like the web's, a
shared post must preview as a picture, notifications must use the app's gradient
ghost rather than per-type icons, the launcher icon must be the uploaded **W**, a
photo must be ordinary by default with view-once as the deliberate choice, and a
post must be editable for ten minutes after it is written.

### Instant publish — the composer closes on the tap

`lib/ownPosts.ts` was rewritten from a single-slot "own post" payload into a
publish **bus** (`OwnPostEvent`: `created` / `optimistic` / `confirmed` /
`failed`) with a retry registry (`registerPostRetry`, `retryOwnPost`,
`pendingPostId()` → `pending-<t36>-<rand>`). On top of it:

* **Replies from the inline composer** go the same way: the arrow closes the
  composer on the tap, the reply lands in the thread immediately, and a refusal
  keeps the words in place marked *Couldn't post* with a Retry. A reply is never
  broadcast as an optimistic row, because that path prepends to the main
  timeline and a reply belongs in its parent's thread.
* **Root text posts and replies** render immediately with a real temp row, then
  reconcile: the optimistic row is *replaced in place* by the server row when its
  id arrives, so the timeline does not jump. The composer pops the moment the
  row is on screen — no spinner waiting for a round trip.
* **Photo posts** upload first, then publish optimistically, because there is
  nothing honest to show before the bytes exist.
* A post that fails is not dropped and not shown as if it landed: the row keeps a
  send-state strip — *Posting…* — and turns into *Couldn't post · Retry* with a
  working **Retry** that re-sends the identical payload.
* `whisper-detail.tsx` replies go through the same path (optimistic + thread-cache
  hydrate), and `screens/feed/PublicFeedScreen.tsx` reconciles the bus
  (`reconcilePost` / `failPost` / `retryPost`, wired to `FeedCard.onRetryPost`).

### A shared post previews as a picture of the post

Sharing from a feed row now opens the app's `ShareMessageCard` — the same native
card the chat shares use — with the post's image attached (`image_preview`, or
the full public photo for an ordinary one) and its link
(`/public-feed?post=<id>`). WhatsApp therefore renders the post itself instead of
a bare URL bubble. The old dead `Share.share()` text helper was removed with its
now-unused import.

### Notification icon — the app's gradient ghost, in app

`components/NotificationGhost.tsx` draws the Whisper ghost as an SVG with the
brand ramp, and the Activity list uses it for **every** row; `lib/notifications.ts`
keeps its accent colours but no longer picks a per-type Ionicon glyph. The
status-bar icon stays a **monochrome white ghost** (`assets/notification-icon.png`,
rebuilt as crisp geometry): Android tints that one itself, so the gradient cannot
live there — a gradient-on-gradient status icon would read as the app icon, which
is exactly what was reported. Accent colour is `#51A9EF`.

### Launcher icon — the W, from the uploaded artwork

The upload finally landed (committed to `main` as `whisper-native/20260928_113100.png`),
so the art is the real thing, not a rebuild. `scripts/build-app-icon.py` turns it
into the four files that ship, and every one of them is read back and measured by
`tests/app-icon.test.mjs`:

| File | What it is | Why |
| --- | --- | --- |
| `assets/icon.png` | the artwork, **full bleed**, 1024 | a launcher masks the legacy icon — a letterboxed rounded square inside another mask shows black corners |
| `assets/android-icon-background.png` | the gradient field alone, opaque | the adaptive **background**. Without it, API 26–32 paints the mark on `backgroundColor` (`#0B0917`) — a near-black square |
| `assets/adaptive-icon.png` | the mark alone on transparency, sized for the safe zone | clipped to the middle 72dp of the 108dp canvas, so a circular or squircle mask never cuts the W or its outline |
| `assets/adaptive-icon-monochrome.png` | the mark as one solid silhouette | Android 13+ tints themed icons itself; a gradient here would be wrong |

The generator measures rather than guesses: it solves the gradient's two ends
from the artwork's own pixels (`#0089FF → #9E00FF`, a pure horizontal sweep) and
lifts the mark's fill and outline out of the source so no gradient fringe comes
with them. Masked previews (circle and squircle) were checked by eye at 1024 and
at 96px before this went in.

**The stray upload cannot break a build any more.** The artwork lived at
`whisper-native/20260928_113100.png` — a working image in the project root. It is
now `icon-source.png` (named like the two JPG sources above it) and:

* `.easignore` excludes root-level working images by anchored pattern
  (`/2026*.png`, `/icon*.png`, `/*.jpg`, `/*.webp`, `icon-source.png`), so a
  pasted screenshot can never be uploaded or prebuilt against, while
  `assets/*.png` — the files app.json points at — is untouched;
* `tests/app-icon.test.mjs` fails if any **undocumented** image appears in the
  project root;
* `scripts/verify-apk.mjs` now flags `2026<date>_<time>` and `icon-source` as
  stowaways. Its previous pattern (`img_2026…`) would **not** have caught this
  file, which is the gap that let the worry exist at all.

### Photo mode — ordinary by default, view-once on request

The composer now offers **Normal** (pre-selected) and **View once** chips for an
attached photo, each with one line saying what the reader gets. Ordinary photos
render as plain pictures (`PhotoWhisper` returns before the lock/spend state
machine), they are never handed to the one-look claim route, and a shared
ordinary photo previews with the real image. A view-once photo keeps every rule
it had, including never appearing at full size on a share card.

### Editing a post, within ten minutes

The feed's own menu offers **Edit · 9m 40s left**, only to the author and only
while the window is open, and saves through a centred editor dialog that caps the
body at the server's own limit. `lib/feedRules.ts` owns the rule
(`EDIT_WINDOW_MS`, `canEditPost`, `editSecondsLeft`) and `lib/feedCapabilities.ts`
owns the request.

### The server half — built, and gated so nothing pretends

Both features are half client and half database. `public_feed_posts` has **no
client UPDATE policy** (so a client-side edit would be refused by RLS) and had no
`is_view_once` column, and the readers never return a photo address. The server
half is therefore part of this batch:

* **`supabase/migrations/202609280001_feed_photo_mode_and_edit.sql`** adds
  `is_view_once` (default `true`, which is what every existing row already is) and
  `edited_at`, re-creates the three readers — `public_feed_page`,
  `public_feed_thread`, `public_feed_saved` — from their current bodies with
  exactly two additions each (`photo_view_once`, `edited_at`), and adds
  `edit_own_feed_post(uuid, text)`, which enforces the ten minutes, the author and
  the 600-character limit server-side because no UPDATE policy may.
* **`/api/coins/feed-post`** accepts `isViewOnce`. A view-once choice on a
  database without the column degrades to the default; a **normal** photo does
  not — the insert is not retried without the field, the post is refused with 503
  and the coins are never taken. Half-applying this feature must never publish a
  public photo as a secret.
* **`/api/feed/photo`** gains `GET ?post=<id>`: an ordinary photo, publicly and
  cacheably served, with no receipt written. The `POST` claim path now serves an
  ordinary photo record-free too, so a client that has not updated cannot burn a
  look on a photo that has none to spend.
* **The address is the post id, never a path.** `image_path` embeds the author's
  id, so the readers return only the mode and clients build
  `/api/feed/photo?post=<id>` (`lib/feed.ts#publicFeedPhotoUrl` natively,
  `lib/feedPhotoMode.ts` on the web). A view-once photo has no public address at
  all — that route 404s it.
* **Editing turns itself on.** The app asks the database for
  `edit_own_feed_post`; the function existing *is* the switch. Until it does, the
  Edit action is not offered at all and a refusal is remembered for the session.
* **Photo mode is flag-gated** — `EXPO_PUBLIC_FEED_PHOTO_MODE=1` natively,
  `NEXT_PUBLIC_FEED_PHOTO_MODE=1` on the web, both documented. With the flag off
  the field is **omitted from the request entirely** and every photo behaves
  exactly as it does today — no control whose value the server would discard.
  The full deployment note is `docs/feed-photo-mode.md` (web) and
  `whisper-native/docs/FEED-PHOTO-MODE-AND-EDIT.md` (native).

The **offline caches follow the screen**, not just the first load: a save patches
the thread copy already on disk as well as the row on screen, and the feed's own
page is written through after any change (debounced, and never from an empty
timeline), so a cold offline launch shows the post that just landed and the text
the author just corrected rather than the page as it was.

Tests were added, not adjusted: `tests/app-icon.test.mjs` decodes the PNGs that
ship and asserts the full-bleed legacy icon, the safe-zone foreground, the opaque
gradient background, the single-colour monochrome, and that no stray image sits
in the project root; `tests/feed-edit-photo.test.mjs` locks the ten
minutes and its boundary, author-only editing, refusal of temp/failed rows, the
"ordinary only when the server says so" rule, the RPC-not-UPDATE write, the menu
gate, the composer default and its omission rule, the plain rendering of an
ordinary photo, the reply path's optimism and its deliberate absence from the
optimistic bus, the write-through caches, and the `.env.example` documentation.

---

## GOOGLE SIGN-IN — the console half is done, one file is still the old download

Recorded 2026-09-28, after the console work. The app-side change that goes with
it is in this batch.

**Done in the consoles (outside this repository):** SHA-1
`E2:E2:86:5B:F2:55:13:C0:1F:6A:BE:7B:AA:BF:85:D7:FA:4D:A6:A2` registered on the
Firebase Android app in project 843868218772; a new **web** OAuth client
`843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk` created in that same project;
both client ids added to Supabase's Google provider *Authorized Client IDs*;
`whisper://auth-callback` added to Supabase Redirect URLs;
`EXPO_PUBLIC_GOOGLE_BROWSER_FALLBACK=1` and the new client id set in the local
`.env`.

**Changed here, because the default had to stop pointing at the retired project:**

* `lib/googleAuth.ts` — `WEB_CLIENT_ID_FALLBACK` is now the new web client, so a
  build *without* an env override still requests a token whose `aud` belongs to
  the project that signs the app. The old literal `226343458064-…` was the second
  half of the `DEVELOPER_ERROR`.
* `scripts/check-env.mjs` — same default, kept identical on purpose, and the
  history comment now records the resolution. `npm run check:env` no longer
  reports the project mismatch.
* `.env.example` — names the new client and states that `.env` is gitignored and
  `.easignore`d, so a cloud build reads the default unless the value is in the EAS
  environment.
* `tests/google-signin.test.mjs` (new, 8 tests) — asserts the app's default client
  belongs to the project that owns `google-services.json`, that `check-env`'s
  default has not drifted from the app's, that the retired project appears as no
  value anywhere, that `app.json` wires the file to the right package, and — with
  fixtures — that an empty `oauth_client` is reported as the build-blocking
  `DEVELOPER_ERROR` it causes while a registered type-1 client clears it.
* `BUILD-ANDROID.md` §6c (new) — the procedure: register a fingerprint for
  **every** keystore you build with (debug and EAS differ), re-download
  `google-services.json`, verify the type-1 client is in it, rebuild, then what
  each failure mode means.

**Still outstanding, and it is a download, not code:** the committed
`whisper-native/google-services.json` still reads `"oauth_client": []`. That is
the file as it existed before the fingerprint was registered — the practical
consequence is that the **Android** client id Supabase needs in its allow-list is
not in the repository yet, and a build made from this commit would still fail at
the picker. Re-download it from project 843868218772 *after* the fingerprint was
added, overwrite `whisper-native/google-services.json` (the path `app.json`
points at — not `android/app/`), and `npm run check:env` goes quiet.

## LATEST BATCH — the hint unlock that never unlocked, and the Activity rework

### The hint unlock was calling a function that does not exist

*Reported: "the hint unlocking is not unlocking on the native app."* It was
exactly that: the tap reached the server and came back empty.

The function is `unlock_hint_with_coins(target_message_id uuid)`
(`202607230002`, re-created at 40 coins in `202609190005`). The native client was
calling it with `{ p_message_id }` — the `p_`-prefixed shape most of this schema
uses, but not this one. PostgREST resolves an RPC **by argument name**, so the
call did not bind to the function at all: Postgres answered "could not find the
function … in the schema cache", no coins were spent, no
`anonymous_sender_reveals` row was written, and the panel simply stayed on
*Unlock*. Nothing threw where the UI could see it, and the reveal it then tried
to read was empty — which is why it looked like a button that did nothing rather
than an error.

* **Fixed** in `lib/whispers.ts#unlockHint` — `{ target_message_id: messageId }`,
  with the reason written down at the call site, because this schema's RPC
  argument names are irregular (`target_message_id`, `target_user`, `uname`,
  `transfer_reference`, `coin_amount`, `p_message_ids`) and the next editor will
  guess wrong again otherwise.
* **No SQL change.** The fix is the client's argument, not a new overload: an
  alias in the database would have hidden the same class of bug at every other
  call site. The web client was already correct (`app/notifications/page.tsx`).
* **The tap now reports what it did** — the balance the RPC returns is announced
  (`Hint unlocked · 40 coins · N left`), and a successful unlock whose hint rows
  fail to load says so instead of silently looking locked again.
* **Guarded by a new suite**, `tests/native-rpc-contract.test.mjs`: it reads the
  real parameter names out of `supabase/migrations/*.sql` and checks every
  `.rpc()` call in the native app against them. It is written to survive the
  things that make this naive — `grant execute on function f(uuid, text)` lines
  that look like parameters, `p_message_ids uuid[]` array types, parameters with
  `default`s that may legally be omitted, an apostrophe in a block comment
  (`the sender's real voice`) that swallows code if comments are not stripped,
  and object shorthand (`{ ids }`) versus values (`{ p_user_id: userId }`).
  Verified by mutation: reintroducing `p_message_id` fails three of the six
  tests, one of them naming the argument and the function's real parameters.

*Needs device check:* the unlock against the live database — 40 coins spent, one
`anonymous_sender_reveals` row, the location/time/device panel filled from
`whisper_hints_for`. There is no emulator here, so this is the code path plus the
contract test, not a spent coin.

### A downloaded wheel was sitting in the project root, committed

Housekeeping found while re-checking this batch: `pillow-12.3.0-…whl`, 6.9 MB,
downloaded to `whisper-native/` while generating the launcher art and committed
in the first batch. It is not a source of anything — the icon script uses the
interpreter's own PIL — but it was in the PR and inside the EAS upload set,
because the existing root guard (`tests/app-icon.test.mjs`) only looked at
*images*, and a wheel is not one.

* Removed from the branch and from disk.
* `whisper-native/.gitignore` and `.easignore` now refuse `*.whl`, `*.tar.gz`,
  `*.tgz`, `*.zip`, `*.apk`, `*.aab`, `*.ipa`, `*.jar`, `*.aar` — downloads and
  build outputs, never authored sources.
* The root guard now refuses those extensions too, and asserts both ignore files
  keep refusing them, so the next download cannot repeat this quietly.

### Activity — Whispers and Alerts, as two inboxes in one page

`app/(tabs)/notifications.tsx` was rebuilt around the reference: a heading with
the overflow menu, a segmented control, and a different inbox behind each half.

* **Segmented control** — *Whispers* (default) carries the app's gradient, the
  ghost mark and a red unread count; *Alerts* carries the bell. The heading row
  and the switch are fixed above the list, so changing inbox never depends on
  where the page has been scrolled to; the filter chips scroll with the content.
* **Whispers** — chips *All* (default) / *Unread* / *Today* / *This week*, then
  **NEW · n** with the green dot and **Mark all read**, then **EARLIER**. Unread
  cards carry the two-stop rail, the pink heart avatar with its unread dot, the
  *New Whisper* label with the NEW chip, and the Reply and delete actions; read
  cards drop the rail, the chip and Reply, and show the app's own mark in a
  neutral well instead. Hint is on both, exactly as drawn.
* **Alerts** — every row of `public.notifications`: replies, coins, calls, friend
  requests, verification, whispers and messages, newest first, with
  **Clear all** wired to the previously unused `markAllNotificationsRead`. The
  feed fan-out table is deliberately *not* read here — `lib/notifications.ts`
  explains why: the feed's own realtime channel already surfaces those, and
  reading both shows every event twice.
* **Icons are React Native components, not emoji** — the reference's 👻 / 🔔 / 💡
  became `GhostMark`, Ionicons `notifications` / `notifications-outline` and
  `bulb`, all through `components/BrandIcon.tsx` (`BrandIonicons`), so they take
  the theme's colours and stay crisp at any density. Alert rows keep the app's
  gradient ghost (`NotificationGhost`).
* **The Reply pill does not pretend.** A whisper is stored *without its sender*:
  `public.messages` holds recipient, body and image, `SendWhisperSheet`
  deliberately writes no sender identity, there is no `reply_to` column and no
  replies table — so there is no address a reply could go to. Rather than ship a
  second button that silently does nothing, Reply opens the whisper with the
  actions that do exist (share it back out, unlock the Hint, save the photo,
  delete it) and states why: *"The sender's identity is never stored with a
  whisper, so there is no one to send a reply back to."* **This is the one place
  the reference's design is not implemented literally, and it is a data-model
  limit, not a shortcut.**
* **Every behaviour that was on the page is still on it** — cache hydrate from
  `cacheKey("activity", userId)` (now caching alerts and hints as one bundle),
  the realtime INSERT subscription, `refreshBadges` on focus, long-press
  selection with select-all and multi-delete, the hint unlock, photo save, the
  `ShareMessageCard` viewer, `NetworkChip`, the error and empty states, and the
  pull-to-refresh. Refreshes are also more careful now: a **partial** failure
  keeps the rows it could not replace instead of blanking a tab, the cache read
  can no longer overwrite a faster network response with older rows, and the
  `load` callback no longer depends on list lengths (which would have refetched
  on every arriving whisper).

*Needs device check:* the two-card visual states, the segment transition and the
reply sheet on a real screen.

---

## FILE SCOPE

### The native pass (§1–§60)

29 modified + 6 new files, **all** under `whisper-native/`.

**New:** `scripts/build-app-icon.py`, `tests/app-icon.test.mjs`,
`assets/android-icon-background.png`, `lib/net.ts`, `lib/offlineCache.ts`, `lib/outbox.ts`, `lib/startup.ts`,
`lib/feedRules.ts`, `lib/feedCapabilities.ts`, `components/NotificationGhost.tsx`,
`tests/feed-edit-photo.test.mjs`, `tests/native-rpc-contract.test.mjs`,
`docs/FEED-PHOTO-MODE-AND-EDIT.md`,
`components/NetworkChip.tsx`, `app/(tabs)/feed.tsx` (new home; the old feed
screen moved to `screens/feed/PublicFeedScreen.tsx` and is bound by
`app/public-feed.tsx`).

**Modified (app):** `_layout.tsx`, `index.tsx`, `public-feed.tsx`,
`create-whisper.tsx`, `whisper-detail.tsx`,
`conversation.tsx`, `complete-profile.tsx`, `friends.tsx`, `(auth)/login.tsx`,
`(auth)/signup.tsx`, `(tabs)/dms.tsx`, `(tabs)/notifications.tsx`.

**Modified (components):** `BootSplash.tsx`, `BrandIcon.tsx`, `Sheet.tsx`,
`ShareMessageCard.tsx`, `feed/HomeWindow.tsx`, `feed/FeedCard.tsx`,
`feed/PhotoWhisper.tsx`, `calls/CallSessionProvider.tsx`.

**Modified (lib):** `blur.ts`, `popupAnim.ts`, `theme.ts`, `dms.ts`,
`googleAuth.ts`, `profile.ts`, `push.ts`, `calls/pendingRing.ts`, `ownPosts.ts`
(rewritten as the publish bus), `feed.ts`, `notifications.ts`, `types.ts`.

**Modified (meta):** `scripts/check-env.mjs`, `.env.example`, `app.json`,
`assets/icon.png`, `assets/adaptive-icon.png`, `assets/adaptive-icon-monochrome.png`,
`assets/notification-icon.png`,
`tests/brand-gradient.test.mjs`, `tests/splash.test.mjs`.

### The follow-up batch (asked for across both clients)

These are the **only** changes outside `whisper-native/`, and each one exists
because the request named the web app:

**New:** `lib/feedPhotoMode.ts`, `components/feed/FeedOrdinaryPhoto.tsx`,
`supabase/migrations/202609280001_feed_photo_mode_and_edit.sql`,
`docs/feed-photo-mode.md`.

**Modified:** `app/api/coins/feed-post/route.ts`, `app/api/feed/photo/route.ts`,
`app/public-feed/page.tsx`, `app/saved-posts/page.tsx`, `app/creator/page.tsx`,
`components/feed/FeedComposer.tsx`, `components/feed/FeedPostCard.tsx`,
`components/feed/types.ts`, `lib/feed.ts`, `app/globals.css`.

No web test was modified — the root suites are read-only for this work, as
instructed.

### Web suite status

Run individually, because the chained `npm test` stops at the first failure
(the chain itself passes its own first five suites and then dies inside
`feed-replies`, which is one of the pre-existing failures below): **22 pass, 5
fail.**

All five were re-run against a clean `origin/main` worktree with the same
dependencies and **fail there identically**, so none of them is caused by this
batch. Each one has a named cause:

| Suite | Cause |
| --- | --- |
| `feed-replies` | The harness controller omits `replyAnonymous`. `FeedPostCard` reads `controller.replyAnonymous[node.id]` (reply identity shipped earlier), so the first post throws `Cannot read properties of undefined (reading 'root')` — `'root'` is the harness's post id, which is what made the message look unrelated to the code. **Verified fix:** adding `replyAnonymous: {}` to the harness controller makes the suite print both PASS lines. Test-only drift; the app is fine. |
| `feed-profile-routing` | Its first assertion (`feed-avatar-link` href) no longer matches how the card renders the avatar link. Same harness vintage as above. |
| `native-flat-controls` | `whisper-native/components/OverlayHost.tsx` declares `zIndex: 120, elevation: 120`; the test expects `90`. Unchanged from `main`. |
| `notification-targeting` | Asserts web/native content that has since moved on (`lib/calls/callFormat.ts`, `supabase/functions/notify-on-notification`, the Android Kotlin package). Unchanged from `main`. |
| `feed-drawer-native` | Parses `lucide-react`'s compiled `__iconNode`; lucide's build no longer matches the regex. Dependency-version drift, not source. |

**Not changed here:** the two harness fixes are one-line edits to web test files.
The native brief forbids touching tests outside `whisper-native/`, and the later
lift covered only the photo-mode feature, so they are reported rather than
quietly fixed. They are independent of this work and will keep failing on `main`
until someone adds the missing key.

### Known gaps / next device pass

1. **Google Sign-In still needs the Firebase project repaired** — the code now
   falls back to the browser door and fails the build check, but no code change
   can create the missing Android OAuth client. The fix is: register the
   release + debug SHA-1 in the Firebase project that owns
   `226343458064-…` (or point `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` at project
   `843868218772`), then re-download `google-services.json`.
2. **Voice-note uploads are not queued in the background** — deliberately: the
   clip stays local and sends on the next tap/reconnect instead. A silent
   background upload of a view-once voice note is the wrong default.
3. **Message read receipts / per-row delivery ticks** are unchanged from the
   previous behaviour; only queued rows gained the clock.
4. **Photo mode and post editing still need the migration applied and the two
   flags set** — the code is written, but the deployment is the other half:
   `202609280001_feed_photo_mode_and_edit.sql`, then
   `EXPO_PUBLIC_FEED_PHOTO_MODE=1` and `NEXT_PUBLIC_FEED_PHOTO_MODE=1`. Editing
   needs no flag at all. The web link preview (Open Graph) for a shared post is
   the one piece still outstanding, and `docs/feed-photo-mode.md` says exactly
   what it needs.
5. Everything marked *needs device check* above.
