# Flat verified marks and themed message share cards

## Changes

- Web and native membership badges use one shared seal/check path from `shared/verifiedMark.ts`, with flat Twitter blue (`#1d9bf0`) or the existing white tier. The check is transparent (`evenodd`), not a painted white stroke. No gradient, shadow or surrounding disc.
- Server-controlled eligibility, tier selection and badge removal are unchanged. Official identities retain their separate gold mark.
- Message story canvases follow the app theme, including the background outside the message panel. The accent header remains coloured.
- The message-card footer contains only the existing Whisper wordmark, cropped and centered at the bottom. Dark/light PNGs use explicit ink pixels, not export-sensitive CSS filters. Web and native assets are byte-identical.
- Save/share/social actions outside the artwork, link captions, photo saves and profile-invitation templates are unchanged. Web capture uses a theme-matched opaque JPEG matte and invalidates cached captures on theme changes.

## Validation executed

- Root `npm test`: passed, including the updated badge guards and share-card checks now wired into the script.
- `node --test tests/share-card-links.test.cjs`: 12/12 passed after adding asset-parity coverage. Includes real component markup in both themes, image/caption handoff, footer-only artwork and native share integration mocks; not physical-device testing.
- Native `npm test`: 1,754 passed; zero failures/skips.
- Root `npx tsc --noEmit` and native `npm run typecheck`: passed.
- Root `npm run lint`: zero errors, 110 warnings. Targeted ESLint on changed production web/shared TypeScript: zero warnings/errors.
- Root `npm run build`: passed.
- Native `npx expo export --platform android --output-dir /tmp/whisper-flat-android-export`: passed, including both wordmark PNGs.
- `git diff --check`: passed.

The full root suite also exposed a stale navigation source assertion expecting SpringScreen directly inside GlobalWhispersAiScreen. Its assertion now includes the existing SwipeBackScreen wrapper; production navigation was not changed.

## Release classification and remaining checks

**OTA-compatible** JS/TS and bundled image assets. No native dependency, permission, app identity or backend configuration changes. No new APK required for this patch when applied to a compatible installed runtime. Nothing has been published or deployed.

Physical Android/iOS gallery saves, OS/social share sheets and visual comparison of rasterized downloads remain manual release checks. Component/contract tests and an Android JS export do not establish device-level success or an APK build.
