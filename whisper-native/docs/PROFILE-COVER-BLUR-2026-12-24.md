# Profile cover photo preview — web + native

The profile cover used to stay an empty brand gradient. It now previews the
owner's own profile photo as a soft, blurred backdrop on both apps, without a
live blur pass on every frame.

## Cheap rendering contract

`shared/profileCoverBlur.ts` is the single source of truth:

- `blurredAvatarSource(url)` rewrites Cloudinary avatar URLs to a **96×96**
  `f_auto,q_auto,w_96,h_96,c_fill` thumbnail (only `https?://` URLs are used;
  non-Cloudinary URLs pass through unchanged). The cover is blurred by design,
  so full-resolution bytes would be wasted.
- `PROFILE_COVER_BLUR_RADIUS = 26`, `PROFILE_COVER_PHOTO_OPACITY = 0.62`.

**Native** (`components/profile/ProfileCoverArtwork.tsx`): `expo-image` with
`blurRadius={26}`, `contentFit="cover"`, `cachePolicy="memory-disk"`,
`transition={null}`. Blurring happens once at decode time on a small cached
image — no `BlurView` sampling the scene, no animated blur, no extra JS work
while scrolling or opening the screen. The brand SVG gradient remains the
base/tint, with a light/dark scrim so the edit pill and avatar stay legible.

**Web** (`components/profile/ProfileShared.tsx`): a single composited layer
(`transform: translateZ(0)`) with a static `filter: blur(26px)` over the 96×96
thumbnail, extended `-inset-10` so blur never fades to a hard rim inside the
banner's `overflow-hidden`. No `backdrop-filter`, no animation. The brand
gradient, edge treatment and theme-aware edit pill stay above it.

## Wiring

- Native: `CoverBanner` takes `avatarUrl`; `screens/profile/ProfileScreen.tsx`
  passes `profile?.avatar_url` to the own-profile cover.
- Web: `ProfileCover` takes `avatarUrl`; both own-profile renders in
  `app/profile/page.tsx` (mobile/tablet + desktop) pass `profile.avatar_url`.
- Public profiles are intentionally unchanged — there is no `avatar_url`
  available for other users in either profile screen.

## Verification

- `whisper-native`: `tsc --noEmit` OK; `npm test` **1786 passed / 0 failed**;
  `glass:coverage -- --check` current (76 routes); `check:ota` runtime `1.4.1`
  / channel `production`; Android Hermes export
  `_expo/static/js/android/index-5bb71ab9ab3515e7dacf88d7d0bf2df6.hbc (12MB)`.
- Web: `tsc --noEmit` OK; `npm test` OK; new guard
  `tests/profile-cover-blur-parity.test.mjs` in the root `npm test` chain.
- `native:check` / device FPS: not run (no JDK/adb/device in this workspace),
  so no measured frame-rate claim is made.
