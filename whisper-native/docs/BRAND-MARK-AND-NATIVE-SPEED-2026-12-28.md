# The premium brand mark, and a native app that opens like the web

**Date:** 2026-12-28 · **Branch:** `arena/351fe59c-whisper` · **PR:** #401
**Both clients**, one asset, one rule about avatars.

---

## 1. One mark, everywhere it stands for the brand

`/ghost.png` (web) and `assets/ghost-mark.png` (native) were an illustrated 3D
ghost: a character, not a mark. They are replaced by the uploaded logo — a
gradient speech-bubble with the ghost inside, transparent field, no plate — at
`public/brand-mark.png` (1024), `public/brand-mark-256.png` (notifications,
service worker shell) and `assets/brand-mark.{png,192.png}`.

The source upload is kept at `design/brand-mark-source.png`, and the derived
assets are its alpha-bbox trimmed to a square with a 6% optical margin, so the
mark fills its box the way the old silhouette did rather than floating in the
upload's generous canvas.

| Where it appeared | Now |
| --- | --- |
| `components/Logo.tsx` (marketing header/footer) | brand mark + wordmark |
| `components/SplashScreen.tsx`, `BrandedLoader.tsx` | brand mark (**the loader**) |
| `components/feed/FeedTopBar.tsx` (**top of the public feed**) | brand mark, both guest and signed-in bars |
| `components/auth/AuthShell.tsx` | brand mark, **no tile** |
| `components/Footer`, `DashboardHeader`, `TermsModal`, `SocialFollowPrompt`, `WhisperPresenceMark`, `ErrorScreen`, `not-found`, `ClosingCTA`, `WhisperPhoneMockup` | brand mark |
| `lib/creator.ts` — the official Whisper account's avatar | brand mark |
| native `components/Logo.tsx` → `BrandMark`, `Avatar` (official face), `Spinner` (**the loader**), `PublicFeedScreen` (**top of the public feed**), `app/(tabs)/feed.tsx`, `creator.tsx`, `TermsModal`, `SocialFollowPrompt`, `WhisperPresenceMark` | brand mark |
| native `components/ui/AuthBrand.tsx` | brand mark, **no tile** |

**Not changed, on purpose:**
* the app icon — `public/favicon.ico`, `app/manifest.ts`, `assets/icon.png`,
  `adaptive-icon*`, `notification-icon.png`, and the native splash (`WHISPER`
  lettering, not a ghost). "Don't change the App's icon" is honoured literally:
  nothing icon-shaped was repointed.
* the **badge** in `public/sw.js` and `assets/notification-icon.png`. Android
  draws a badge as a white stencil; a two-colour gradient bubble flattens to a
  blob there. The notification *body* icon does use the new mark.

### Two things a bitmap cannot do

1. **It cannot be tinted.** Row glyphs that must inherit an ink — the activity
   medallions (pink/muted/`contrast`), the notifications tab icon, small
   in-button spinners — now use the existing vector `NotificationGhost`, which
   gained a `color` prop. `BrandMark` accepts no `tintColor` at all, so a future
   call site cannot silently paint a flat silhouette of the bubble.
2. **It needs no container.** The auth lockups used a 42px gradient-bordered
   rounded square with a `#0b0716` inner plate — a frame built for the old
   illustration. Both clients now draw the mark plain (44px web / 46px native),
   wordmark underneath, nothing behind it.

## 2. Profile pictures are plain — the ring is reserved for stories

"The gradient circle round a user's profile picture" is gone on both clients,
globally. The 1.5–3px inset is **kept** so no face moves and so a story ring has
a slot to fill when it exists; only the paint changed.

| Surface | File |
| --- | --- |
| Feed / replies / dashboard preview | `app/globals.css` `.feed-avatar-ring`, `.home-feed-avatar-ring` |
| Identity chips, discover, friends | `.avatar-ring` (and its `[data-online]` conic state) |
| Official chip | `.feed-avatar-official` — the mark itself, no gradient plate |
| Own profile header | `components/profile/ProfileShared.tsx` |
| In-chat profile sheet | `.chat-profile-avatar` |
| Discover rail | `app/discover/page.tsx` |
| Native identity chip | `components/Avatar.tsx` (gradient → same-size plain box) |
| Native profile header | `screens/profile/ProfileScreen.tsx` |
| Native people rail | `components/home/HomePeopleRail.tsx` (`storyRingPlain`) |
| Native drawer avatar | `components/feed/FeedAvatar.tsx` |

Presence is still stated — by the live dot and the online label, which were
always the readable signal. Controls keep the brand ramp: the change-photo
button, the camera badge, primary CTAs.

## 3. "Does a chat open instantly?" — measured, not asserted

A new test renders the **real** `app/conversation.tsx` through the shared harness
and looks at the tree after **one commit**, with the disk read and the network
request both held open forever:

`whisper-native/tests/conversation-instant-open.test.mjs`

* a warm chat shows its message text on that first frame,
* **no** skeleton is ever mounted,
* the cold chat invents nothing (no phantom rows, no other chat's history).

That is the difference between "reads the cache first" (what the code already
did) and "paints before the cache answers" (what the report asked for).

### Why the native app still *feels* slower than the web

The honest answer, in the order that matters. (1) is fixed in this PR; (2)–(4)
are structural and need device profiling, not guesswork, to change safely.

1. **The first frame used to be empty.** Every open began with
   `openSkeleton = true` and an empty transcript; rows appeared after SQLCipher
   answered. A web page that has already been visited paints its DOM from the
   HTTP cache and hydrates — so the site *looked* instant while the app was
   showing a skeleton. This PR's snapshot paints the thread on frame one, but the
   screenshot-level gap was always this, not the network.
2. **The open path is longer on native.** `openChat` awaits metadata, a scroll
   anchor, the transcript, and a transcript-around window — four serial SQLCipher
   round-trips — then the effect graph (46 `useEffect`s in `conversation.tsx`)
   adds drafts, pins, reactions, hidden ids, call page, gate and trial reads. The
   web's chat is a server-rendered page plus one query. Each of those reads is
   cheap; the *serialisation* is what makes the JS thread busy right after paint.
3. **Blur over the whole thread.** `conversation.tsx` wraps the entire transcript
   in `BlurTargetView` and draws `BlurView` chrome over it. On Android every blur
   surface is a render-effect pass; on the web the same look is a
   `backdrop-filter` the compositor handles off the main thread. This is the most
   likely cause of scroll-time jank, and it cannot be judged from a desk.
4. **Realtime work on mount.** A thread joins a Supabase channel, connects
   presence and starts typing/receipt subscriptions as it mounts. The web page
   does much of this too, but on a device it competes with the same JS thread that
   is drawing the opening transition.

What would settle (2)–(4): a Hermes CPU profile of an open and a scroll on a
physical phone (`expo start --profile`), which is the one thing this pass cannot
do from here — no device in this environment. The matrix in
`docs/OFFLINE-ACCESS-MATRIX.md` and the tests below are the evidence for what
changed; the device run is the next step, not a claim being made.

## Verification

| Check | Result |
| --- | --- |
| web `tsc --noEmit` | clean |
| native `tsc --noEmit` | clean |
| web `npm test` (whole chain) | exit 0 — plus `tests/animated-emoji-benchmark.test.mjs` re-run separately, which fails intermittently *at the previous head too* on this machine (501–521 ms against a 400 ms budget; measured 513 ms at HEAD in a clean worktree) |
| native `npm test` | 1858 pass / 3 fail — the same three that fail at the previous head (payment-checkout ×2, AGP 7.2.1 assertion) |
| `npx expo export --platform android` | exit 0 |
| new tests | web `tests/brand-mark.test.mjs` (7), native `tests/brand-mark.test.mjs` (6), native `tests/conversation-instant-open.test.mjs` (2) |
| updated contracts | `auth-redesign`, `friends-hub`, `feed-drawer-native`, `activity-header-parity`, `home-parity`, `responsiveness-regressions`, `login-terms-lifecycle` — each re-stated around the new rule instead of deleted |
