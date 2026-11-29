# Native regression repair and release readiness

This work repairs the native regressions inherited from main and the local-first development branch. It is included in `codex/native-offline-first` / PR #358, rather than pushed directly to protected main. Main receives these fixes when the reviewed PR is merged. The Next.js application and backend migrations remain untouched.

## Production changes

- Chat server responses no longer wait for an artificial 300 ms disk-hydration barrier. The existing startup change journal still reconciles concurrent cache, Realtime edits and deletions. Known-offline conversation opens release the loading surface immediately; stalled local reads are bounded and expose a recoverable state.
- The public-post composer wraps controls and gives the send group its own row on narrow screens or with larger system fonts. Existing publishing, rate limits and monetization stay server-authoritative.
- The native chat privacy notice no longer claims end-to-end encryption. Current DMs are stored by the backend and the device; SQLCipher protects the new local structured store. These facts do not establish end-to-end encryption.
- View-once voice sends persist an attempted-commit guard **before** the paid RPC. A lost response followed by consumption of the remote audio path cannot cause a second automatic or manual debit: retries may reconcile an existing authorized row, but cannot repeat an uncertain commit. A definitive server refusal releases the guard. An uncertain consumed send remains explicitly unconfirmed until the server provides a definitive receipt. The outgoing recording is retained; successful delivery is never invented.
- Sender registrations now preserve the sender's retryability classification through foreground and Android headless paths.
- Android sound-channel and incoming-call repair now honor an explicit user-set importance, preserving the user’s Android notification preferences. The emitted Kotlin was compiled and exercised with host stubs.
- An unused gesture-handler import was removed from the shared tab press target. Tabs retain the same accessible spring press host and existing navigation handlers.
- `npm test` now discovers both `.test.mjs` and `.test.cjs` files, with bounded concurrency. The previous script omitted 28 CJS suite files.

## Why tests failed

The old red suite contained several classes of failure, not 147 proven production crashes:

1. Render fixtures supplied incomplete native/Reanimated interfaces and accidentally loaded real native credential, media, gesture or session modules in Node. The TSX loader now resolves alias and relative imports to the same explicitly mocked module and supplies documented animation-platform defaults. Real React components, hooks, state, request ordering and assertions still execute.
2. Source-contract tests pinned superseded UI: timed fades instead of shared springs, separate bubble purchases instead of membership inclusion, old context-menu placement, old auth form steps, old language-independent feed cache keys, and a six-action post row before the AI action. Their assertions now follow current product requirements. No tests were disabled to hide failures.
3. Outdated storage fixtures lacked account activation, SQLCipher boundaries and ownership metadata. They now use the shared real-SQLite/file host adapter and check failed cross-account access explicitly. SQL-looking keys, prefix escaping, cursor ties, archive projection, reopen persistence and missing-native-module fallback remain covered.
4. Tests counted composite wrapper props as duplicate native controls or flattened nested RN styles incorrectly. Assertions now address the actual host controls.
5. A wall-clock complexity benchmark was sensitive to shared-runner scheduling/GC. It now counts message-ID reads through proxies, proving linear row traversal deterministically while preserving grouping correctness checks.
6. APK verifier subprocess checks require process/network sandbox permissions in this execution environment. They were rerun with those permissions; the checks were not removed.

## Verification and remaining release gates

The final executed results are recorded in the delivery report. Native TypeScript, the full native automated suite and static runtime checks are required. Host tests use real SQLite/filesystem operations but mock the OS, server and native encryption boundary. They cannot validate Android Keystore, actual SQLCipher linkage, FCM background execution, speaker/proximity behavior or 60fps performance.

The following remain release gates:

- A new `1.4.0` APK containing SQLCipher, SecureStore, Crypto and Network native inputs. No older-runtime OTA is compatible.
- Actual production environment values. This workspace does not contain the required public Supabase URL/key and Paystack public key. `check:env` must pass against the intended EAS production environment before building. Public values must be readable at bundle/config time; never put secret server keys into `EXPO_PUBLIC_*` variables.
- Release APK/native encryption verification and physical Android tests: airplane-mode launch, force-close/reboot persistence, account isolation, offline voice/media playback, queued sends/reconnect, restoration interruption, background/quick-reply behavior, calls/audio routes and payments.
- Stubbed Kotlin/JVM checks require JDK/Kotlin tooling. Android sound checks also use `ANDROID_JSON_JAR` because Android supplies org.json but a host JVM does not. Host execution does not replace an Android SDK build.
- Existing backend limitations: no complete durable mutation cursor; older missed changes reconcile through rolling audits. No definitive consumed-view-once lost-response receipt endpoint; the new guard prevents repeating its uncertain debit but cannot prove delivery. Unsupported cloud history/preferences and unsynchronized data are not manufactured.

There is no claim that passing host tests makes Whisper operationally equivalent to WhatsApp or Telegram, or that it provides their encryption architecture, infrastructure or measured reliability. No production OTA, merge, destructive migration or forced restart was performed.

## Commands

```sh
cd whisper-native
npm ci
npm test
npx tsc --noEmit
node scripts/check-local-first-runtime.mjs
npm run check:ota
npm run check:env
```

With the production environment loaded and Android build/device tooling available:

```sh
npx expo prebuild --clean
npx eas-cli build --platform android --profile production
npm run verify:apk -- /path/to/release.apk
```

Run prebuild in a clean reviewed checkout because it regenerates native projects. Install the new APK and complete the device scenarios above before publishing any compatible OTA.

## Executed JavaScript/build checks

- `npm test`: **1,501 passed, zero failed, zero skipped**, including all 191 MJS/CJS suite files.
- `npx tsc --noEmit`: passed.
- `EXPO_NO_TELEMETRY=1 npx expo export --platform android --max-workers 2 --output-dir /workspace/readiness-export`: passed, including a 12 MB Hermes HBC bundle and bundled assets. It was built for structural validation with missing production public variables; it is **not** a releasable artifact.
- `node scripts/check-local-first-runtime.mjs`, `npm run check:ota`, resolved Expo config and `git diff --check`: passed.
- `npm run check:env`: correctly rejects this workspace's missing production public variables. No secret/server keys were requested or embedded.

Kotlin 2.1.21 and the org.json JSON-java 20250517 jar were obtained into temporary host-tool directories; they are not app dependencies or APK assets. Optional command setup:

```sh
export JAVA_HOME=/path/to/jdk
export KOTLIN_HOME=/path/to/kotlinc
export ANDROID_JSON_JAR=/path/to/json-20250517.jar
npm run test:push-jvm
npm run test:sounds-jvm
```

The JVM harnesses were refreshed for the current Expo notification content model, native call service presentation API and active-notification metadata. They compile the config plugin's emitted Kotlin against explicit host platform stubs. The real Android SDK, foreground services and notification panel remain device-test gates.

## Executed Kotlin/JVM results

All three host checks passed:

- Notification reliability: remote post lifetime, signed-out recheck, diagnostic privacy/failure and bounded image fallback.
- Sound channels: channel repair, silence, explicit user settings, legacy sound mapping, scoped URI grants and fallback; pre-O class loading without Android 8 NotificationChannel.
- Patched Expo builders: repaired/missing channels, Android 7 sounds/vibration, foreground mute, reply actions and first/repeated ringing behavior.

The explicit importance-preservation defect was found by these checks and fixed in both the message sound helper and incoming-call config plugin. These are native inputs and require the new APK. The host JSON jar and compiler are not included in the app.
