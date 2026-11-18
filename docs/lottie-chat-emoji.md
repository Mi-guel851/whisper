# Noto Lottie chat emoji

Standalone messages containing one to three emoji and DM reaction chips now use
24 local Google Noto vector compositions instead of moving a system glyph.
The same JSON is bundled with native and served from `/emoji-lottie/` on web.
Unsupported sequences (including unbundled skin tones and ZWJ combinations)
keep their exact system emoji. Message payloads are unchanged. Existing picker
artwork and screen effects remain intact.

Playback is one pass, with at most two Lottie players per platform at once.
Excess visible artwork stays static; there is no retry queue or per-row polling.
A ten-second identity cooldown avoids replay on server echoes/recycled mounts;
playback history is capped at 512 identities. Native uses the existing list
visibility report, route media scope, AppState, and accessibility preference.
Web uses one IntersectionObserver, document visibility and reduced-motion events.
Offscreen/unmounted/disabled players are destroyed or reset; loading has a finite
watchdog and web fetches are aborted. Static emoji remains visible until artwork
is ready. The web parsed-JSON LRU holds eight entries; each player gets its own
copy because lottie-web mutates composition data.

Native frames use lottie-react-native 7.3.8 (the Expo SDK 57 supported version),
without a JS progress loop. Web lazily imports lottie-web 5.13.0 and uses SVG;
its frame work runs in the browser main thread, bounded to two small players,
with subframes disabled. This does not promise zero frame drops on every device.
There are no per-frame React updates on either platform.

Google/Noto CC BY 4.0 attribution is in Settings > Artwork credits on both
platforms and `shared/emoji-lottie/NOTICE.md`. Asset tests check vector-only
content, duration, dimensions, identical platform copies, and exact sequence
matching. No remote images, fonts, or executable expressions are bundled.

## Release

This adds a native module. Build a new APK; do not publish this change as an OTA
to runtime 1.3.5. The app/runtime version is 1.3.6 and Android versionCode is 20.
After merging and pulling the PR:

```sh
cd whisper-native
npm ci
npx eas-cli build --platform android --profile production --clear-cache
```

Install the resulting APK over the existing app. The web deployment installs
its root dependencies normally. No SQL migration or Edge Function deployment is
needed for this change. Future compatible JS-only updates may target 1.3.6.

## Verification

From the repository root, after installing root and native dependencies:

```sh
npm run test:emoji
npx tsc --noEmit
cd whisper-native
npm run typecheck
```

The focused suite covers real React renderer lifecycle with mocked player/platform
boundaries, background/reduced-motion/settings cancellation, stale load callbacks,
concurrency limits, bounded caches/history, reaction receipt layout, and imports.
The Android Metro dependency graph was checked with all 24 local compositions.
TypeScript checks used the upstream 7.3.8 source-generated declarations; registry
installation was unavailable in the workspace. The locked native dependency graph
passed an offline `npm ci --dry-run --ignore-scripts --legacy-peer-deps` check. A clean dependency install,
full EAS native compilation, and visual/performance testing on a physical phone
remain release checks. This PR does not claim those have been performed.

On a release APK, test laughing, crying, hearts, thumbs-up and unsupported skin
tones; reaction changes; mixed text; one/two/three emoji; fast scrolling; opening
the action menu; background/resume; disabling animation mid-play; and reduced
motion. Check that reaction badges remain clear of timestamps/read receipts.
