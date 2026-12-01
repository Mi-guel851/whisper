# Messaging and feed reconfirmation — 2026-11-30

## Verdict

This is a verified incremental reliability improvement, **not a claim of WhatsApp/X feature parity, zero defects or production sign-off**. The native suite passes, but the wider root suite has unresolved failures and physical-device/live-service acceptance tests are unavailable here. Do not release solely on the basis of the focused passing checks.

## Changes implemented in this follow-up

- Web sent voice notes and recording previews now share playback ownership. Ownership is reserved before asynchronous signing/claiming, the previous owner is paused immediately, a superseded load cannot autoplay, and unmount releases ownership and object URLs. Ordinary-note seeking/resume and server-enforced view-once consumption remain intact. An actual-component test reproduces delayed signing and switching between two notes.
- Web chats recover missed messages after the message subscription joins/rejoins, network connectivity returns, or the tab becomes visible. A coalesced recovery request pages from the latest confirmed server timestamp, including its boundary, then uses a (created_at, id) keyset cursor and merges by message ID. Equal-timestamp pages are covered by the actual recovery-handler test. Already loaded older messages and pending sends remain in place. Errors preserve the rendered thread. Empty threads fetch only the newest page. RLS remains authoritative; this adds no background polling or private content to public caches.
- Web chat initialization stops if the route unmounts during delivery-receipt confirmation. The delayed read timer is cancelled, and late visibility cleanup runs immediately rather than leaving listeners/subscriptions behind.
- Root fixtures now exercise the current app-wide call-provider boundary and theme tokens, CSS module loading, an explicitly typed verification badge/current verification store, the actual feed read cache and the actual language detector used during moderation. No payment, subscription, backend migration or ranking algorithm is changed.

## Executed checks

- Full native `npm test`: **1,538 passed; zero failed/cancelled/skipped**.
- Realtime/inbox/search/native-playback targeted run: **67 passed**.
- Final cross-client interaction/feed/DM plus new web playback/recovery tests: **42 passed** (includes **5** new tests).
- Guest feed/read/search regression checks: **6 passed** after restoring the actual read-cache dependency in the harness.
- Publishing/moderation regression checks: **18 passed** after restoring the actual language detector in the harness.
- Root TypeScript `tsc --noEmit`: passed. Focused ESLint on the changed voice components/helpers: passed without warnings.
- Corrected UI-premium fixture: passed.
- Default production build: blocked by Turbopack rejecting the workspace dependency symlink outside its filesystem root. This is not a successful production build. The Webpack production build (`NEXT_TELEMETRY_DISABLED=1 npm run build -- --webpack`) subsequently passed compilation, TypeScript and prerendering. This does not clear the wider test failures or constitute a deployment.
- Full root test script was attempted. To avoid its first failure hiding later failures, all **82** constituent scripts were also executed independently: **59 passed, 23 failed** in that run. Two failing harnesses (guest feed and moderation) subsequently passed as noted above. The remaining **21 scripts have not been cleared**. Source-contract failures require verification against the current architecture; they must not be treated automatically as production defects or suppressed to obtain a green result. The emoji CPU benchmark also failed its threshold on this shared host; this does not measure phone frame rate.

## Wider suite failures still requiring closure

- `node tests/call-two-users.test.mjs`
- `node tests/verification-moderation.test.mjs`
- `node tests/daily-checkin-parity.test.mjs`
- `node tests/dashboard-home-parity.test.mjs`
- `node tests/signin-prompt.test.mjs`
- `node tests/block-pause-glass.test.mjs`
- `node tests/feed-drawer-native.test.mjs`
- `node tests/native-flat-controls.test.mjs`
- `node tests/native-verification-profile.test.mjs`
- `node tests/admin-password-reset.test.mjs`
- `node tests/profile-brand-gradient.test.mjs`
- `node tests/auth-redesign.test.mjs`
- `node tests/phase-d-web.test.mjs`
- `node tests/privacy-copy-parity.test.mjs`
- `node tests/global-anonymity-gate.test.mjs`
- `node tests/migration-check-constraints.test.mjs`
- `node --experimental-strip-types tests/chat-bubble-system.test.mjs`
- `node --experimental-strip-types tests/profile-timeline.test.mjs`
- `node --experimental-strip-types tests/animated-emoji-wiring.test.mjs`
- `node tests/noto-emoji-wiring.test.mjs`
- `node --experimental-strip-types tests/animated-emoji-benchmark.test.mjs`

## Limits and release requirements

No physical Infinix/Pixel test, real two-device Supabase/FCM delivery test, weak-network recovery/long backlog test, phone restart/offline-history test, headset/speaker hardware test, 3–4 GB RAM endurance/FPS measurement or visual browser acceptance test was executed. Passing boundary mocks does not establish service latency, background delivery guarantees or comparative quality against other products.

Recovery repairs missing message arrivals and returned message state. It is not a substitute for full revision/tombstone reconciliation of all historic edits and deletions made while disconnected. Native local-first synchronization remains the existing centralized engine; public feeds remain server-authoritative.

The prior native speaker routing fix still requires **APK 1.4.1 (Android versionCode 23)**. This follow-up adds only web TypeScript/TSX and test/report files and introduces no additional native dependency/runtime requirement. No APK, OTA or production web deployment was published. Install the APK as an update to preserve local data.

## Reproduction

```sh
# Root
node node_modules/typescript/bin/tsc --noEmit
node --experimental-strip-types --test tests/web-voice-focus.test.cjs tests/client-interactions.test.cjs tests/dm-session-polish.test.cjs tests/x-feed-and-photo-parity.test.mjs
node tests/public-feed-guest-views.test.mjs
node tests/public-content-moderation.test.mjs
npm test
NEXT_TELEMETRY_DISABLED=1 npm run build
# Native
cd whisper-native
npm test
node node_modules/typescript/bin/tsc --noEmit
```

## Follow-up files

- `app/chat/[conversationId]/page.tsx`
- `components/chat/VoicePlayer.tsx`
- `components/chat/VoiceNotePreview.tsx`
- `lib/chatCatchup.ts`
- `lib/voicePlaybackFocus.ts`
- `tests/web-voice-focus.test.cjs`
- `tests/call-session.test.mjs`
- `tests/ui-premium.test.mjs`
- `tests/public-feed-guest-views.test.mjs`
- `tests/public-content-moderation.test.mjs`
- `docs/MESSAGING-FEED-RECONFIRMATION.md`
