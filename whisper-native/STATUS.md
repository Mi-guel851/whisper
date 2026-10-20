# whisper-native — where the app stands

The Expo app is a port of the Whisper web app, screen for screen. It talks to the
same Supabase project and the same `/api/*` routes as the site; it creates no
tables, no policies, and no Edge Functions of its own.

```
router   expo-router (file-based), app/ is the route tree
build    ./node_modules/.bin/tsc --noEmit clean · `npm test` 650/650 ·
         `npm run glass:coverage` current (71 routes)
```

> The `npx tsc` lines below are historical. `npx tsc` resolves the unrelated
> `tsc@2.0.4` package from the registry; the local binary in
> `./node_modules/.bin/tsc` is the one that type-checks this app. Every gate
> quoted in this file is re-run with the local binary.

## Verified in this pass (phase D — feed, wallet and onboarding)

Nine defects, one pass, both clients. Details and root causes:
`docs/engineering-summary-phase-d.md` in the repository root.

| Requirement | Result |
| --- | --- |
| Feed search filters | `filter:` / `from:` / `since:` / `until:` / `min_likes:` / `verified:` parsed by `lib/feedSearchFilters.ts` and its native twin, mirrored as chips under the field (`components/feed/FeedSearchFilters.tsx`), applied server-side by migration `202610210002` (`public_feed_search`). The native search screen debounces 350 ms, guards stale responses by sequence, and says when it is showing a filtered *window* rather than a server answer |
| Search honesty | When `public_feed_search` is missing, the filters still run over the loaded page — and the filter row says so (`isSearchFilteringServerSide` + a subscription, so the mounted row updates itself) rather than letting a window pass for a full answer |
| Search refresh | The feed's pull-to-refresh and the search screen's refresh now re-send the current query instead of resetting to the unfiltered first page; a filter toggle re-runs the search rather than re-filtering a stale window |
| Feed thumbnails | Timeline photos are 1:1 (`aspect-ratio: 1 / 1`, `object-fit: cover`) instead of sizing each tile by the file's height; `FeedPhotoViewer` renders the same URL without the thumbnail class, so the full-size view keeps the real ratio |
| Feed photo gallery | Multiple photos per post is a verified-badge entitlement again, enforced in `app/api/coins/feed-post/route.ts` (403, `"Multiple photos come with the verified badge."`) and mirrored in the composer (`canGallery = galleriesOffered && verified`). Guests may read extra-photo *previews* through migration `202610210003` — `image_path` is never granted |
| Comment input | The feed reply box and the whisper-detail composer no longer grow to swallow the thread: `flexBasis: "auto"`, `minHeight: 40`, no `flex: 1`, themed ink |
| Upload batching | `uploadManyToCloudinary` (web) and `uploadManyImages` (native) cap concurrency (4 / 2); a failed batch discards what was already uploaded instead of stranding it |
| Country picker | `components/ui/CountryPickerSheet.tsx` — searchable, opaque, the same 200-country list the profile form uses |
| Onboarding fork | `app/index.tsx` routes nothing while the profile check is `checking`, and treats `unknown` as *not complete*; `/complete-profile` verifies on mount and hands a genuinely finished account back. `rememberProfileComplete` is written by both completion paths |
| Signup | Native signups are open unconditionally (`SIGNUPS_OPEN = true` in `lib/googleAuth.ts`); the two `EXPO_PUBLIC_SIGNUPS_*` variables are gone and `.env.example` says so. The web keeps its own gate |
| Wallet parity | `components/coins/BubbleStyleShelf.tsx` puts chat-bubble styles on the coins screen, server-authoritative; the ledger head is the web's toolbar (tabs + Refresh); `More` is a sheet (copy address / refresh / verified badge); the charge note is the web's sentence |
| Type-check | `./node_modules/.bin/tsc --noEmit` — zero errors |
| Tests | `npm test` — 650 passing, 0 failing (17 suites' worth of new Phase D assertions included) |
| Glass coverage | `npm run glass:coverage` regenerated; `docs/GLASS-COVERAGE.md` is current for all 71 routes |

## Verified in this pass (phase 2 — feature parity)

| Requirement | Result |
| --- | --- |
| Routing structure | 74 native route files in `app/`, including web-shaped aliases, dynamic chat/call/profile paths, and privileged-admin handoffs; all present in the Android export bundle |
| Anonymous send | `whisper.tsx`: the web `/u/[username]` form — sender context from `/api/sender-context`, Cloudinary photo, `sendWhisper` insert; opened from `u.tsx`'s primary button |
| Complete profile | `complete-profile.tsx`: username (web validation), country + phone (`country`/`country_code`/`dial_code`/`phone_number`), consent via `record_consent`, recovery phrase via `/api/set-recovery-phrase`, then `profile_completed = true`. Gated at the `index` fork; `settings` re-checks defensively |
| Friends | `friends.tsx` + `lib/friends.ts`: roster with joins, incoming/outgoing requests, discover scan with friend/pending/blocked exclusion, accept (both rows, `source: "request"`), decline/cancel, unfriend (both rows), start-chat with the 23505 race fallback, pending threads via `ensure_pending_conversation`, realtime on `friend_requests` + `friends` |
| Chat pinning | `conversation.tsx` + `lib/dms.ts`: pin via long-press menu → duration sheet (24 h / 7 d / 30 d / forever), pinned bar under the header with cycle + unpin, pin mark on bubbles, realtime INSERT/DELETE on `pinned_messages`, lazy `sweep_expired_pins` on open |
| Inbox row actions | `dms.tsx` + `lib/chatListActions.ts`: long-press anchored frosted menu for Pin/Unpin, Mark unread/read, and Block/Unblock; pinned ordering, local unread persistence, authorized block RPCs, and destructive confirmation |
| Conversation media | `conversation.tsx` + `VoiceNotePlayer`: native voice recording/send/playback with waveform; voice notes and images claim through the protected view-once routes, render a preview once, then keep a consumed state without replay |
| Legal / help | `legal.tsx` (+ `lib/legal.ts` verbatim text), `help.tsx` (web's 4 guides + 8 FAQs), `support.tsx` and `feedback.tsx` (category/rating + mailto), `favorites.tsx` (the web's Coming Soon, natively) |
| Discover | `discover.tsx`: the web's feature cards + utility list, all routing natively |
| Games + daily | `games.tsx` + `lib/games.ts`: the web's 8 games, share/copy with the user's link; the Daily Whisper pool (42 prompts, categories, seeded rotation ported line for line) and the feed's question of the day |
| Feed spotlight | `(tabs)/feed.tsx`: Daily Whisper card — `dailyQuestionFor` question, `public_feed_spotlight` post, refreshed on pull-to-refresh |
| Type-check | `./node_modules/.bin/tsc --noEmit` — zero errors (was `npx`, which is a different package) |
| Bundle | `npx expo export --platform android` — 1914 modules, route aliases and admin handoff paths compiled into the hbc |
| Placeholders | no accidental TODO/no-op controls; Favorites, Pinned Messages and Blocked Keywords retain the web's explicit Coming Soon state |

Phase 1 (the expo-router migration itself) was verified in the previous pass; see
git history.

## The route tree

```
app/
├── _layout.tsx            providers + root Stack; complete-profile is a full stop,
│                          whisper is a modal, hub pages push
├── index.tsx              the fork: session ? (profile complete ? feed : complete-profile) : login
├── (auth)/                _layout guards: signed-in users are redirected (through the fork)
│   ├── onboarding.tsx     the landing hero · the four steps now on rim-lit glass
│   ├── login.tsx          signInWithPassword · inline errors · forgot-password · Google
│   ├── signup.tsx         Google-first (the site's /signup) · or the Coming Soon gate
│   └── signup-email.tsx   signUp · username in metadata · email-confirmation notice
├── (tabs)/
│   ├── _layout.tsx        floating dark-glass tab bar, gradient pill on the active tab
│   ├── feed.tsx           sorts · topics · search · likes · threads · Daily Whisper card
│   ├── dms.tsx            conversations · previews · unread counts · long-press row actions · the 40-coin lock
│   ├── notifications.tsx  whispers (public.messages) + alerts (public.notifications)
│   └── profile.tsx        avatar upload · whisper link · coin badge · your posts · edit sheet
├── complete-profile.tsx   username · country+phone · consent · recovery phrase (2 steps)
├── coins.tsx              4 packages in ₦ · Paystack popup · verify via /api/paystack/verify
├── create-whisper.tsx     composer · photo or poll · topic chips · anonymous locked on
├── conversation.tsx       chat bubbles · voice notes · view-once · pins
├── whisper-detail.tsx     root card · replies · pinned reply composer · coin tip sheet
├── whisper.tsx            anonymous send to one person · sender context · Cloudinary photo
├── friends.tsx            friends · requests · discover tabs · realtime
├── games.tsx              Whisper Games · share/copy prompt + link
├── discover.tsx           feature cards + utility rows
├── legal.tsx              privacy · terms · guidelines (accordion sections)
├── help.tsx               guides grid + FAQ accordion
├── support.tsx            category chips + fields → mailto
├── feedback.tsx           stars + message → mailto
├── favorites.tsx          Coming Soon (parity with the web's own page)
├── admin/                  secure web-console handoff for every privileged admin path
├── settings.tsx           push toggles · wallet address · discover row · logout
├── forgot-password.tsx    username + recovery phrase → /api/reset-with-phrase
├── saved.tsx              saved posts (bookmark) — pointer, not archive
└── u.tsx                  another user's profile · send-whisper CTA · report / block
```

## The auth kit (components/ui) — what changed in the last pass

The sign-in flow was rebuilt to match the site's auth screens and then go past
them, because a phone in a hand should feel richer than the same page in a
browser tab. Everything below is new in `components/ui/`, one import away:

| Requirement | Result |
| --- | --- |
| Moving edge light | `EdgeGlow`: a diagonal-sized `LinearGradient` (cyan-400 → purple-500 → transparent → cyan-400) rotating inside a container clipped to the card's rounded rect — a linear gradient swept in a circle is the native stand-in for the site's animated `conic-gradient`. One `Animated.loop`, 4000ms, `useNativeDriver: true`; two dimmer unclipped copies behind the card are the site's `filter: blur(16px)` bloom. Parks at a fixed angle under reduced motion, stops when the app is backgrounded |
| Liquid glass | `GlassCard`: `BlurView intensity={40} tint="dark"` under `rgba(20,12,40,0.7)`, `rgba(255,255,255,0.08)` hairline, radius 24, purple shadow (0,8 / 0.3 / 24), the violet wash at the top of the panel, 28 inner padding (26/22 on the form screens — the site's own mobile measure) |
| Typing burst | `GlowInput`: on every `onChangeText`, an `Animated.sequence` of four timings runs a ring over the border violet → cyan → violet → nothing in 400ms, a radial glow bursts at the (estimated) caret on the bottom edge, and the edge itself lights cyan→purple. Focus cross-fades a gradient ring, an outer halo, an inner wash and a bottom gradient bar. Quiet on `secureTextEntry` fields for the site's own reason — a caret marker is a character count |
| Global reach | `components/Input.tsx`'s `Field` and `SearchField` are now wrappers over `GlowInput`, so the effect is on every field in the app (chat composer, feed search, coin tip, support, feedback), the native equivalent of the site's one global `TypingSparks` emitter |
| Animated background | `AuthBackground`: `#0a0814` → `#1a0a2e`, a violet radial centre glow, and five bokeh blobs pulsing scale 1.0 → 1.15 → 1.0 on a 6s loop (8s counter-phase for the second pair). The blobs are radial SVG gradients because native has no CSS blur to soften a circle with |
| Haptics | every `AuthButton` press goes through `vibrate("tap")` — this repo's wrapper for `Haptics.impactAsync(ImpactFeedbackStyle.Light)` (CLOCK_TICK on Android), routed through `lib/haptics.ts` so the user's own haptics switch in Settings still governs |
| Loading states | `AuthButton` hides its label and shows an `ActivityIndicator` while a request is in flight, and sets `disabled` on the `Pressable` itself — a double-submit is impossible rather than ignored |
| Google-first signup | `signup` is the site's screen: brand lockup, "Create Account", "No name. No number. Just a whisper.", the white Google button as the only primary CTA, an "or", then "Sign up with email" as a ghost door to the new `signup-email` route, the swap line and the terms. The email form kept its old logic verbatim on that new screen |
| The gate | `EXPO_PUBLIC_SIGNUPS_OPEN` unset ⇒ `signup` renders the Coming Soon gate with the web's own copy (`SIGNUP_GATE_COPY`, added to `lib/googleAuth.ts` beside the flag it belongs to). That also closes the email form, which the previous layout left open — the side door `lib/signupGate.ts` exists to prevent. The live site shows this same gate today |
| Brand hierarchy | `AuthBrand` is the trio — ghost mark in an 80×80 circle of `rgba(255,255,255,0.05)`, gradient "Whisper" at 32/700, tagline at 14 and 0.6 — above the card on login, signup, signup-email, forgot-password and the gate, so no screen can drift from it |
| Login | the site's order: email, password (reveal inside the field now), "Forgot password?" right-aligned in gradient, the gradient Login CTA, "or", Google, "Don't have an account? Sign Up". `signInWithPassword` + the 14s timeout race + `friendlyAuthError` unchanged |
| Forgot password | same shell, back button top-left, four `GlowInput`s (username, phrase, new password, confirm), gradient CTA. Still posts to `/api/reset-with-phrase`. There is no OTP screen in the product on either client — the phrase is the second factor — so there was nothing to port |
| Complete profile | kept the app's own theme (the user is signed in here) but took the kit's material: rim-lit glass card per step, `GlowInput` for every field, a `PickerField` for the country that matches those fields, `AuthButton` CTAs. All writes, the consent tick and the two-step order unchanged |
| Type-check | `./node_modules/.bin/tsc --noEmit` — zero errors (was `npx`, which is a different package) |
| Bundle | Metro built the Android bundle clean (HTTP 200, ~13.4 MB dev, every new module and the `signup-email` route in it). `npx expo export` fails at the serializer with "Chunk containing module not found" — it fails identically on the untouched tree, so it is the environment, not this pass |
| Dependencies | nothing to install: `expo-blur`, `expo-linear-gradient`, `expo-haptics`, `@react-native-masked-view/masked-view` and `react-native-svg` were all already in `package.json` |

## Deliberate deviations (unchanged, plus two new ones)

* **No voice in the create-whisper composer.** `public_feed_posts` has no audio
  columns and the `voice-messages` bucket's policies are conversation-scoped.
  Voice notes remain chat-only.
* **The sender-context device string is coarser.** The web parses the
  `user-agent` header; a React Native fetch sends no parseable UA, so the app
  reports the platform family ("iPhone" / "Android device") while the location
  half still comes from the same `/api/sender-context` edge route.
* **Support and feedback go through the OS mail app.** The web pages compose a
  `mailto:` too — there is no tickets table anywhere — so the native screens
  hand the same composed message to `Linking.openURL` and say exactly what
  happened ("nothing is sent until you tap send there").
* **`favorites` is a Coming Soon page, on purpose.** The web's `/favorites` is
  the same; inventing storage for it would be a second, worse `saved`.

## Two things only you can do

1. **Payment keys** — the Paystack public key is not in the repo. Set
   `EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY` in `whisper-native/.env` (copy `.env.example`)
   before the Coin Store can charge. Verification is server-side only:
   `/api/paystack/verify` → `credit_verified_payment`. There is no client credit
   path, deliberately.
2. **Push on a device** — `google-services.json` is committed, but a real FCM
   token only arrives on a physical device or a Play-services emulator. Sign in,
   accept the token, and check `profiles.push_token` updated.

Supabase URL and anon key are in the ignored `.env`, so the app talks to the live
backend as soon as it starts:

```
npx expo start          # then press a / i
```

`EXPO_PUBLIC_*` values are inlined at build time, so **changing `.env` requires
restarting the bundler** (`npx expo start --clear`).

## 2026-09-19 — block pauses, and the glass send pop-up

* `lib/blocks.ts` now reads the pause payload (202609190003): `block_user`
  suspends the friendship instead of deleting it, `unblock_user` answers
  `friendship_restored`, and every confirmation says so out loud.
* `ProfileScreen`'s primary button opens `SendWhisperSheet` — the centred
  liquid-glass card the web pop-up wears (identity, bio, label, write box,
  dashed attach row, gradient pill) — instead of pushing `/whisper`, which
  now hosts the same card for deep links. While my block stands the CTA reads
  "Blocked" and the pop-up opens on its blocked face with the unblock inside.
* `friends.tsx` hides paused friendships from every tab and carries the
  blocked list (its /blocklist) with Unblock in a sheet; `conversation.tsx`
  kills the composer and the call button while a block stands, naming only
  my own block — the other half stays neutral.
