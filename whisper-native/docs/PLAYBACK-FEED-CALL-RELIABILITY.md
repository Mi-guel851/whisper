# Native playback, publish reconciliation, exports and call routing

## Behaviour and causes

**Saved Whisper cards.** Android's gallery adopts the input file basename. The share-card capture previously used the default `ReactNative-snapshot-image...` name. Captures now request a `Whispers-...` prefix, and gallery saves use an explicitly named `Whispers-<timestamp>-<sequence>.<extension>` copy. The extra copy is removed after success or failure; snapshot ownership/release stays with the caller. Existing gallery images are not renamed or deleted.

**Voice messages.** Previously, focus was acquired after asynchronous player preparation and native removal was relied upon to stop audio. Focus now covers the complete load/seek/play operation. The previous player is paused before native removal, superseded setup cannot start later, and late callbacks are ignored. Ordinary notes retain their position when another note takes focus, and seek-only interactions do not create more native players. Manual pause and replay/speed/seek controls remain available; view-once replay restrictions remain.

The conversation's network claim also records user intent before awaiting media. A late claim cannot autoplay over a more recently selected note, and scrolling/recycling a row cannot grant autoplay. Claim tickets are bounded and consumed once. Call activation invalidates pending playback. Proximity audio-mode work is serialized across player changes so an old cleanup cannot override the new player's route. Playback uses nonmixing audio focus.

**Feed after publishing.** A page-zero request begun before publishing could arrive afterward and replace the list containing the optimistic post and previously loaded rows. A publish revision now prevents that stale reset from replacing the timeline or ranking cursor. Confirmation replaces the pending row in place, removes duplicate confirmed IDs, and restores the confirmed post if an earlier response removed the temporary row. Explicit fresh resets and normal pagination remain available. This does not change ranking queries, filters or navigation, and retains the existing bounded-memory feed policy.

**Call speaker.** The native bridge previously treated `setCommunicationDevice()` acceptance as confirmation that the output had changed. On Android 12+, native routing now verifies the selected communication device, bounds confirmation retries, and monitors mode/device changes during an active call. Competing legacy route resets are repaired; wired/USB/Bluetooth routes remain eligible when speaker is off. Call-end cleanup cancels pending confirmations and unregisters listeners. Legacy Android retains its speakerphone API. Cellular call priority and the user's call-volume level are preserved; hardware volume keys continue to control the voice-call stream. A route refusal keeps the prior UI state and reports a retryable notice.

## Native rebuild

The Android routing implementation changed, so this release is **1.4.1, Android versionCode 23**, using runtime policy `appVersion`. A **new APK is required** for the complete fix. An installed 1.4.0 binary cannot receive native Kotlin changes through OTA. Install the new binary as an update to preserve existing app data; no schema migration or data reset is introduced.

No new dependency, backend migration, web application change or permanent foreground/polling service is added. Three root cross-client test fixtures were updated for current native dependencies and timeline-preservation behaviour. The call monitor is event-driven and registered only while call audio is active. Existing private-message broadcast/WAL delivery, notification, call signaling and feed counter subscriptions remain enabled.

## Validation

- Final full native suite: **1,538 passed, zero failed/cancelled/skipped**.
- Cross-client interaction/DM/feed regressions: **37 passed, zero failed/cancelled/skipped**.
- TypeScript, glass coverage, Android Metro/Hermes export and OTA readiness checks pass.
- Expo Android prebuild succeeds and emits the exact tested routing source with version 1.4.1 (23).
- Seven new behavioural tests exercise exclusive playback, delayed-load ordering, resume position, player-free seeking, safe named exports, in-place post reconciliation, the actual stale feed-load callback and delayed claim autoplay. Related lifecycle tests cover native route acknowledgement/refusal and late confirmation after hang-up.
- The Kotlin host harness compiles the exact generated routing implementation and exercises delayed device confirmation, competing route/mode repair, headset disconnect, cellular-call priority, refusal, call-end cancellation, listener cleanup and legacy fallback.

The host harness uses Android boundary stubs. It does **not** measure physical speaker volume or substitute for an Android SDK build/device test. No physical Infinix/Pixel, gallery permission, weak-network call, headset hardware, long-session FPS/crash or production Supabase/FCM test was executed. No APK or OTA was published. Workspace prebuild/export artifacts lack production public environment values and must not be released as generated.

## Checks and release commands

```sh
cd whisper-native
node node_modules/typescript/bin/tsc --noEmit
npm test
npm run check:ota
# Pass a Kotlin compiler lib directory, or set KOTLIN_HOME:
node scripts/test-call-audio-jvm.mjs /path/to/kotlin/lib
EXPO_NO_TELEMETRY=1 npx expo prebuild --platform android --no-install
EXPO_NO_TELEMETRY=1 npx expo export --platform android --max-workers 2 --output-dir /tmp/whisper-playback-export
# Only in the correctly configured production EAS environment:
npm run apk
```

Before production, verify on a 3–4 GB Android phone: save a card and inspect its gallery filename; rapidly switch local/remote voice notes and claim a slow note before playing another; verify pause/resume, speed, seeking, calls interrupting playback and view-once limits; publish during a slow initial/refresh request and confirm earlier loaded posts/scroll remain; check actual speaker/earpiece/Bluetooth/USB output, volume keys, proximity, cellular interruption and call teardown. Full WhatsApp/X feature or hardware-performance parity is not claimed by these tests.

## Files in this change

- `app.json`
- `app/conversation.tsx`
- `components/ShareMessageCard.tsx`
- `components/VoiceNotePlayer.tsx`
- `docs/GLASS-COVERAGE.md`
- `docs/PLAYBACK-FEED-CALL-RELIABILITY.md`
- `lib/audioPlayer.ts`
- `lib/calls/callSession.ts`
- `lib/feedPublishCore.ts`
- `lib/namedWhisperExport.ts`
- `lib/voiceNoteProximity.ts`
- `lib/voicePlaybackFocus.ts`
- `plugins/callAudioSources.js`
- `screens/feed/PublicFeedScreen.tsx`
- `scripts/test-call-audio-jvm.mjs`
- `tests/animated-emoji-wiring.test.mjs`
- `tests/call-session-lifecycle.test.mjs`
- `tests/feed-offline-history.test.mjs`
- `tests/playback-feed-export.test.cjs`
- `tests/view-once-presentation.test.cjs`
- `tests/voice-playback-parity.test.cjs`

Root test fixtures (web application source remains untouched):

- `tests/client-interactions.test.cjs`
- `tests/dm-session-polish.test.cjs`
- `tests/x-feed-and-photo-parity.test.mjs`
