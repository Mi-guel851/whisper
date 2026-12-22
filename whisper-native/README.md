# Whisper — the native app

The Expo/React Native build of Whisper: the same product, the same Supabase
project, the same data — as a phone app.

It is a **second client of the existing backend**, not a second backend. There
is no new table, policy, RPC or Edge Function anywhere in this folder. Every
query is a copy of the one the web app already makes, and the two clients share
the coin ledger, the whisks, the conversations and the notification rows.

---

## Run it

For JavaScript-only work, start Metro from this directory:

```bash
cd whisper-native
npm install
npx expo start --clear
```

**Native Google sign-in needs a custom development or release build.** Expo Go
does not contain the `RNGoogleSignin` module. Whisper opens the native Google
account picker and exchanges its ID token with Supabase; there is no Chrome or
other browser fallback. A matching Android OAuth client and signing SHA-1 are
required (the build preflight checks for them). Voice calls and push also need a
custom native build. On Android, with an emulator running and the Android SDK
installed, generate and install that build with:

```bash
npx expo prebuild --clean --platform android
npx expo run:android
```

`prebuild --clean --platform android` regenerates the ignored Android project
from `app.json`, including the Google Sign-In config plugin and Expo development
client. Rebuild this way after adding or changing a native dependency; a JS
reload cannot add a native module to an already-installed app. Open the installed **Whisper** development
build, not Expo Go. For later Metro sessions, use:

```bash
npx expo start --dev-client --clear
```

On iOS, run `npx expo prebuild --clean --platform ios` then
`npx expo run:ios` instead (requires Xcode on macOS).

### Build the installable APK

```bash
npm run apk          # prebuild → gradlew assembleRelease → verify the artifact
```

That produces `android/app/build/outputs/apk/release/app-release.apk`, signed with
the debug keystore so it can be sideloaded straight onto a phone, for Android 7
(API 24) and up, ARM-only, Hermes. `npm run verify:apk -- <path>` re-checks any
APK (ABIs, minSdk, JS bundle, signature, per-category size). Every EAS profile
except `play` builds an APK, so `npx eas-cli build -p android` (no `--profile`,
which lands on `production`) hands you a release APK; `--profile play` is the
`.aab` for Google Play.

`npm run check:env` prints every `EXPO_PUBLIC_*` variable the app reads, whether
this shell/dotenv provides it, and whether the Supabase key really is an `anon`
key — before a build wastes time. `npm run apk` runs it automatically and refuses
to build with a broken configuration.

For an **EAS (expo.dev) build** (`npx eas-cli build -p android --profile production`),
set the `EXPO_PUBLIC_*` values on EAS first with `eas env:create`: `.env` is
gitignored and is not uploaded, and `preview`/`production`/`play` are configured to fail
the build rather than ship an APK that cannot sign in. Only *public* credentials
belong in those variables — what is inside the APK, and what must never be, is
spelled out in BUILD-ANDROID.md §6b.

`android/` is generated and **never committed** — the settings live in `app.json`
and `plugins/withWhisperAndroid.js`. See **[BUILD-ANDROID.md](BUILD-ANDROID.md)**
for the whole story, including what used to break the build, the size budget and
what to do when a phone says the app has stopped.

### Android troubleshooting

- **`RNGoogleSignin` could not be found:** the device is running Expo Go or a
  development binary built before the Google Sign-In package was added. Run the
  clean prebuild and `expo run:android` commands above, then launch the new
  Whisper app. A missing or unregistered signing SHA-1 is a separate Google
  Cloud/Firebase issue: `npm run check:env` validates the client configuration,
  and `npm run verify:apk -- <apk>` reports whether that APK's certificate is
  registered. See [`docs/GOOGLE-SIGNIN-SETUP.md`](docs/GOOGLE-SIGNIN-SETUP.md)
  and `BUILD-ANDROID.md` §6c.
- **Metro cannot resolve `@/lib/emoji`:** the chat imports the local
  `lib/emoji/index.ts`. Confirm that file exists in this checkout, then restart
  from `whisper-native` with `npx expo start --dev-client --clear` to rebuild
  Metro's file map and bundle cache.

## Splash → welcome → auth

The signed-out welcome is the **original photographic artwork**, restored to
match the reference: `assets/welcome-base.webp` contains the background,
central ghost, wordmark, copy, button and corners; `assets/welcome-orbit.webp`
contains the nine portraits and turns around the stationary ghost. Both are the
exact historical assets, not redrawn approximations. Their shared 1576×3264
canvas is aspect-fitted without cropping, and the portrait ring begins at the
reference screenshot's approximately 61° orientation, then turns once every
64 seconds (or stays still under reduced motion). The copy is pixels to retain
its original typography, with an equivalent accessible label for screen readers.

The assets are compact WebP files, but decoded size can be much larger than file
size. The screen uses `expo-image` with `contentFit="contain"`, downscaling and
early resizing enabled rather than the old full-resolution stretch. Actual
memory use and appearance still need testing on Android hardware. If either
layer fails or takes over two seconds to load, a compact, complete 61° composite
(`assets/welcome-fallback.jpg`) replaces both; if that also fails or times out,
a readable emergency screen keeps **Start** usable. Neither fallback depends on
the excluded original source JPGs. The invisible, accessible Start touch target
covers the pictured button and opens signup, which also links to login.

The black launch splash is a separate drawn scene and does not require the old
full-screen boot bitmap. Its five-second choreography and nine-second hard
ceiling are unchanged. It waits for the real first route and, only on the
welcome route, for layout plus both displayed layers (or a ready fallback) before
revealing. Signed-in users do not wait on welcome artwork and go to their
usual destination. Android 12's OS splash shows the square-padded Whisper
wordmark while the app paints its own launch scene.

Run `npm test` for artwork identity, geometry, routing, fallback and Start
interaction guards; run `npm run typecheck` for TypeScript. Native bundles can
also be checked with `npx expo export --platform all`. A rebuild is needed to
update a native binary or OS splash; an actual device pass is still required to
verify rendering, system bars, interaction and memory on supported phones.

## EAS Observe — staged and disabled

The official Expo Observe package is installed, but its runtime and native
modules remain disabled because SDK 57 cannot safely redact every route and
crash payload. No Observe telemetry is being collected by this staged setup.
See [EAS-OBSERVE.md](docs/EAS-OBSERVE.md) for the privacy blockers, readiness
hooks, source-map configuration and required steps before any activation.

## Configure it

Copy `.env.example` to `.env` and fill it in. Nothing reaches the network
without at least the first two values.

| Variable | Needed for | Where it comes from |
| --- | --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | everything | Supabase → Project Settings → API |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | everything | same page, the `anon` key |
| `EXPO_PUBLIC_API_BASE_URL` | posting, photo claims, payments | the deployment serving `/api/*` — canonical `https://whi-sper.me` (the code falls back to it) |
| `EXPO_PUBLIC_SITE_URL` | share/legal/support links | canonical `https://whi-sper.me` (the code falls back to it) |
| `EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY` | the coin store | Paystack → Settings → API Keys (`pk_live_…`) |
| `EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME` | photo uploads | Cloudinary dashboard |
| `EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET` | photo uploads when signing is unavailable | Cloudinary → Settings → Upload |
| `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` | native Google Sign-In (optional) | defaults to the existing Web client in the same project as `google-services.json` |
| `EXPO_PUBLIC_SIGNUPS_OPEN` | the signup gate (optional) | `true` reopens the signup screen, the web's flag |
| `EXPO_PUBLIC_ADMIN_EMAILS` | the admin console (optional) | defaults to the web app's `lib/admin/emails.ts` |

The Android Firebase file is also used by native Google Sign-In. FCM is already
configured, and `whisper-native/google-services.json` now carries the Android
OAuth client for `com.whisper.app` plus the Web client as a `client_type: 3`
entry. Google still binds the picker to the APK's signing certificate: the one
registered fingerprint is `E2:E2:86:5B:…`, while a fresh local prebuild signs
with Expo's template debug key (`5E:8F:16:06:…`). Run
`npm run verify:apk -- <apk>` — it prints the APK's SHA-1 and whether
`google-services.json` registers it — and register every key you build with; see
[`docs/GOOGLE-SIGNIN-SETUP.md`](docs/GOOGLE-SIGNIN-SETUP.md).

`EXPO_PUBLIC_*` values are inlined at build time, so **changing `.env` requires
restarting the bundler** (`npx expo start --clear`). A stale bundle holding the
old key is the most common way "it works for me but not on the device" happens.

## What is where

```
app/                    the route tree (expo-router, file-based)
  _layout.tsx           providers + root Stack; badges, push taps, the loader
  index.tsx             the fork: signed-in → feed / complete-profile;
                        signed-out → pictured welcome screen
  (auth)/
    _layout.tsx         the pre-account guard: redirects signed-in users (through the fork)
    onboarding.tsx      exact uploaded welcome artwork; nine people orbit a still
                        ghost, and the pictured Start button opens sign-up/login
    login.tsx           signInWithPassword, inline errors, forgot-password link,
                        then the Google door
    signup.tsx          Google-first, like the site's /signup — or the Coming Soon
                        gate while EXPO_PUBLIC_SIGNUPS_OPEN is unset
    signup-email.tsx    signUp with the username in metadata, behind signup's
                        secondary door
  (tabs)/
    _layout.tsx         the floating glass tab bar (Feed · DMs · Alerts · Profile);
                        the root TermsGate owns the agreement once per authenticated
                        login (acceptance survives app restarts and token refreshes)
    feed.tsx            the public feed: four sorts, topics, search, threads,
                        the Daily Whisper spotlight card
    dms.tsx             the inbox: conversations, previews, unread counts
    notifications.tsx   the whisper inbox + the durable alert history
    profile.tsx         identity, whisper link, wallet, your posts
  complete-profile.tsx  the post-signup gate: username, country + phone, consent,
                        recovery phrase → profile_completed = true
  coins.tsx             the coin store (Paystack) + transfer sheet + history
  create-whisper.tsx    the composer (post or reply; photo, poll, topic)
  conversation.tsx      one chat: bubbles, voice notes, view-once, the 40-coin gate,
                        message pinning (bar + duration sheet + realtime)
  whisper-detail.tsx    one post, its replies, the free reply composer
  whisper.tsx           send an anonymous Whisper to one person (the web's
                        /u/[username] form: sender context, Cloudinary photo)
  friends.tsx           discover / active / requests / friends tabs — anonymous
                        names, presence dots, Active-now rows, start-chat, unfriend
  games.tsx             Whisper Games: share or copy a prompt with your link
  discover.tsx          the feature + utility hub
  legal.tsx             Privacy / Terms / Community Guidelines (from lib/legal.ts)
  help.tsx              Help Center: guides + FAQ accordion
  support.tsx           Contact Support: category + subject + message → mailto
  banned.tsx            the ban screen: reason, expiry, appeal, sign out —
                        reached from the root BanGate (my_ban_status, 60s recheck)
  feedback.tsx          star rating + message → mailto
  favorites.tsx         the web's "Coming Soon" page, natively
  creator.tsx           the creator console: official posts behind `is_whisper_creator`
  admin/                  every privileged admin path resolves to a secure web-console handoff; no admin data is loaded in the mobile bundle
  settings.tsx          push switches, appearance (system/light/dark), wallet, legal, log out
  forgot-password.tsx   reset by username + recovery phrase
  saved.tsx             saved posts (the feed's bookmark)
  u.tsx                 somebody else's profile
lib/                    data access, one file per surface, plus theme/format/errors/haptics
  supabase.ts           the client (AsyncStorage session, AppState refresh)
  session.tsx           SessionProvider: getSession + onAuthStateChange, in context
  ThemeProvider.tsx     system/light/dark: AsyncStorage + profiles.theme_preference
  calls/                voice calls: callSession (WebRTC engine), signaling, iceServers,
                        ringTone, callFormat, pendingRing (push-tap → ring), callColors
  feed.ts feedState.ts  the public feed: RPC-first, table fallback
  useFeedEngagement.ts  likes, poll votes, photo claims and saves, shared by the
                        feed and the saved-posts screen
  whispers.ts           anonymous whispers (public.messages) + paid sender hints
  dms.ts                conversations, direct messages, view-once claims, pins
  friends.ts            the friends surface: roster, requests, discover scan, chats
  games.ts              Whisper Games, the Daily Whisper pool + seeded rotation,
                        and the feed's question of the day
  legal.ts              the legal documents, verbatim from the web pages
  countries.ts          the complete-profile country list (the web's, one for one)
  consent.ts            the consent row (record_consent RPC) complete-profile writes
  notifications.ts      the durable alert history
  paystack.ts           the coin checkout
  push.ts               device tokens, taps, channels
  badges.ts             the unread counts the tab bar shows
  creator.ts adminClient.ts announcements.ts presence.ts blocks.ts
  googleAuth.ts         official posts, the admin client, announcement voting,
                        online dots, inbox blocking, native Google sign-in
  profile.ts coins.ts identity.ts firstRun.ts toast.tsx theme.ts format.ts
  errors.ts uploads.ts useVoiceRecorder.ts whispersAi.ts haptics.ts types.ts
components/             the design system + shared pieces (see below)
```

Components worth knowing: `Background` (the gradient wash every screen sits on),
`GlassCard`, `GradientButton`/`IconButton`, `GradientText`, `Avatar`, `Screen`
(the shell: background + safe area + fade-in), `Sheet`/`ConfirmSheet`/`SheetRow`,
`Toggle`, `CoinBadge`, `Waveform`, `VoiceNotePlayer`, `VoiceRecorderPanel`,
`CoinTipSheet`, `WhisperCard`, `Input`/`SearchField`, `Toast`, `TabIcon`, and
`feed/`'s `FeedCard`, `Poll` and `PhotoWhisper`.

`components/ui/` is the auth kit — the material the sign-in flow is built from,
one import (`@/components/ui`) for all of it:

| Piece | What it is |
| --- | --- |
| `EdgeGlow` | the rim light that travels around a card: a diagonal-sized linear gradient (cyan → purple → transparent → cyan) rotating inside a container clipped to the card's shape, 4s per revolution, on the UI thread, with two dimmer copies behind it standing in for the site's `filter: blur(16px)` |
| `GlassCard` | theme-aware `expo-blur` with the shared subtle/medium/strong levels, a hairline border, the violet sheen at the top, and a theme-aware drop shadow. `EdgeGlow` goes *outside* it |
| `GlowInput` | the text field that answers a keystroke: a 400ms violet→cyan→violet border sweep, a caret burst on the bottom edge, and a gradient focus ring. `components/Input.tsx`'s `Field` and `SearchField` are now wrappers over it, so every field in the app has the effect |
| `AuthBackground` | `#0a0814` → `#1a0a2e` with a violet centre glow and five bokeh blobs breathing on a 6s loop (radial SVG gradients — native has no CSS blur) |
| `AuthBrand` | the lockup above every auth card: ghost mark in a circle → gradient wordmark → tagline, in that order and at those sizes |
| `AuthButton` | the three controls an auth screen may have: gradient CTA, white Google button (the brand's own `G`, ported as SVG), ghost secondary. Haptics, spinner-instead-of-label while loading, `disabled` while a request is in flight |
| `AuthParts` | headings, the "or" divider, gradient swap/terms links, banners, the back button, and a picker field that matches `GlowInput` |
| `tokens.ts` | every colour, radius, duration and shadow above, in one place |

The kit respects reduced motion (the rim parks at a fixed angle instead of
travelling, the blobs stop breathing, the bursts stop) and stops its loops when
the app is backgrounded.

## The rules this app follows

* **No accidental plain surfaces.** Every screen uses the shared ambient background and
  glass primitives where it is an app surface; auth, call, media and export canvases
  retain their intentional special-purpose treatment. The palette is tested for both
  dark and light theme contrast.
* **One gradient.** The welcome screen's Start-button ramp, `#22d3ee` →
  `#3b82f6` → `#a855f7`, left to right, on branded primary buttons and every
  colored icon. Neutral controls and semantic status inks retain their role.
* **Glass cards.** `expo-blur`, the live theme tint, and the shared levels in
  `components/GlassCard.tsx`/`lib/theme.ts`; cards use one of subtle, medium, or
  strong rather than inventing unrelated surface treatments.
* **The auth flow is Google-first and edge-lit.** `signup` shows the site's one
  button; the email form is a second screen behind it. Every auth screen stands
  on `AuthBackground`, carries the `AuthBrand` lockup above the card, and wraps
  that card in `EdgeGlow` → `GlassCard`. `EXPO_PUBLIC_SIGNUPS_OPEN` still gates
  account creation exactly as the web's `lib/signupGate.ts` does — closed, the
  signup screen is the Coming Soon gate.
* **Motion in reanimated.** Fade-in on mount, spring on press, slide-up for
  sheets.
* **A save is a pointer, not a copy.** `public_feed_saves` cascades with its
  post, so the saved list empties as whispers expire — the product is
  ephemeral and a private archive of other people's deleted words would break
  that promise. Nothing counts saves and no author is ever told.
* **The server owns the money and the paywall.** Coins are credited by
  `/api/paystack/verify`; chat unlocks, photo sends and hint unlocks are
  `spend*`/`unlock*` RPCs. The client never writes a balance.

## Things a reader will want to know

**Voice notes.** They are sent from a chat, not from the composer. `public_feed_posts`
has no audio column and the `voice-messages` bucket's storage policies are scoped
to conversations (the policy parses the conversation id out of the object's first
path segment), so a recording made in the composer would have nowhere to live.
The Chat screen records, uploads and plays them with the real waveform, and every
one is view-once.

**Photos are never shipped whole.** A photo whisper carries a ~24px blurred JPEG
in `image_preview`; the real bytes only exist after a successful claim through
`/api/feed/photo` (feed) or `/api/photos/view` (chat), which is where the
one-view rule is enforced.

**Pulling to refresh is the only way to lose an optimistic like.** Likes and poll
votes move on screen before the request resolves, and the server's count wins on
the next fetch — a refused like must not leave an inflated number behind.

**Anonymous identity and hints:** native must point `EXPO_PUBLIC_API_BASE_URL` to
the web API connected to the **same** Supabase project: `/api/whispers/send`
observes the send request and records private, paid-hint metadata. Database
migration/deployment requirements, confidentiality and rollback are documented
at [../docs/anonymous-identity-rollout.md](../docs/anonymous-identity-rollout.md).
