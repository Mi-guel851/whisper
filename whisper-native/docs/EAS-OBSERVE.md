# EAS Observe — staged, **not active**

Status: 2026-10-29. The owner chose to keep Expo's official SDK **unmodified**
and telemetry disabled until the privacy blockers below have an officially
supported solution. This is not a completed, data-collecting integration.
Do not build or publish an update for this work without separate authorization.

## Current guardrails

- `expo-observe` was installed using `npx expo install expo-observe`. The app is
  on Expo **57.0.27**, Expo Router **57.0.25**, Observe **57.0.26** (declared
  `~57.0.25`) and its `expo-app-metrics` dependency **57.0.23**. Expo SDK was
  not upgraded.
- `package.json` excludes `expo-observe` and `expo-app-metrics` from Expo native
  autolinking. Android and Apple autolinking resolution were checked with both
  modules absent and `expo-image` still present. `expo-eas-client` remains
  linked because `expo-updates` also uses it; it is not the Observe dispatcher.
- `OBSERVE_PRIVACY_LOCKED` in `lib/observeBridge.ts` prevents the SDK runtime
  from being imported at all. The inactive example config also keeps dispatch,
  debug dispatch and the Expo Router integration false. A fragment stands in
  for `ObserveRoot`; the staged screen hook is a no-op. No staged event, error,
  cold/warm launch, bundle, update, TTR, TTI or route metric is sent or recorded
  by these excluded Observe modules. A device with a **different** already
  installed binary must be audited separately; JS cannot remove a native module
  previously linked into a binary.
- This staging is not enabled simply by flipping a boolean. Exclusion protects
  against native background dispatch that may start before JS configuration.
  Removing it, switching on debug dispatch, or publishing is prohibited until
  **all** blockers are resolved and the owner authorizes the next step.
- EAS remains locally configured for owner `mike851s-team`, slug `whisper`,
  existing project `3da60b01-d9c1-4966-ac16-456dbf0d7d7c`; the update URL contains
  that same ID. No new project was initialized. EAS CLI 27.1.0 is not logged in
  here, so remote project access/ownership and all Observe data are unverified.

## Why activation is blocked

The installed SDK source, rather than configuration examples for newer SDKs,
controls this decision:

1. The SDK 57 Expo Router integration serializes top-level route parameters
   except exact names in `filteredParams`, and hides the resolved URL only when
   at least one configured key was removed. Unknown query keys and paths may
   still be captured. Whisper uses route values including messages, prompts,
   usernames and conversation/user IDs; untrusted deep links may contain
   additional keys. A partial blacklist does not make this safe.
2. Importing `expo-app-metrics` installs an `ErrorUtils` handler that records
   raw exception messages and stacks before chaining. SDK 57.0.26 does not
   expose an `errorHandlingEnabled`/redaction option. The existing Whisper
   early guard and per-route/root recovery boundaries must remain intact.
3. The installed native crash implementation can include exception text:
   Android formats the throwable and cause chain and can include OS termination
   descriptions; iOS can include Objective-C exception and termination reasons.
   No documented SDK 57 sanitizer or native-crash off-switch was found.
4. `dispatchingEnabled: false` is a JS call, while native dispatch defaults to
   enabled and can be scheduled independently. It is not a sufficient
   first-launch/native-background privacy guarantee by itself.

The SDK is not patched. No current configuration is asserted to sanitize all
of the above. Before activation, obtain an official solution for all route/URL,
JS and native crash payloads and early dispatch; test arbitrary secret-bearing
links and errors against actual outgoing payloads; review device identifiers,
event timestamps, retention and access; and verify no pre-existing queued data
can be uploaded. If official controls remain unavailable, keep the lock and
exclusions in place. Do not compensate by sending raw crashes or a partial
parameter blacklist.

## Staged instrumentation (currently no-op)

The root includes `StagedObserveRoot`, which uses the official `ObserveRoot`
only if a future reviewed bridge supplies it. Its existing recovery boundaries
and guard retain their UI and behavior. Staged `Observe.reportError` calls would
use fixed categories with no original messages, component stacks, routes or
stacks; this deliberately gives up stack symbolication for those manual reports.
The SDK's separate automatic raw handler remains a blocker above.

`useObserveScreenReady` is placed inside real route components, not the index
redirect. Its future `useObserve().markInteractive()` waits for the destination
to be focused and usable, session and theme ready, the splash phase to be
**done**, and the next frame; it re-checks focus and marks once per mount. It
never changes the five-second splash floor, the nine-second ceiling or the
fade. Current readiness inputs are:

| Route | Staged readiness condition |
| --- | --- |
| Welcome/onboarding | Measured layout and both displayed layers, or its usable fallback |
| Login | Form mounted; session, theme, focus and splash gates still apply |
| Authenticated home | User present and initial preview loading resolved |
| Inbox | User present and initial list/cache loading resolved |
| Conversation | User and valid conversation present, loading and opening skeleton finished |
| Public feed | Loading and its opening skeleton finished |

A usable offline/cache, empty or recoverable-error state can count as ready;
this is not proof that the backend returned fresh data. Other deep-link
screens, including profile, post detail, topic, notifications and setup, do not
yet have screen-specific TTI readiness markers. Verify startup redirects,
route-name attribution and every required deep-link destination on devices after
activation; SDK first-render/TTR is not the same as interactive time.

The future custom event allowlist contains only a fixed name, fixed phase and
an optional duration rounded to 100 ms and capped at 10 minutes. It has no
free-form attribute or event body and is capped at 40 events per name per app
launch. Staged call events are only coarse setup/connected/ended transitions,
without direction, identity, call ID, reason, stream or duration. They can be
coalesced by React and are not a call-quality measurement; event timestamps
still reveal that activity occurred and need privacy review. Other staged events:

- drawer requested (not the time the opening animation finished);
- message optimistic **state enqueue** vs server acknowledgement, offline
  queue or rejection; an enqueue is not proof of a painted bubble;
- one outbox flush outcome (a completed scan is not a guarantee every queued
  row was sent), image-upload completion/failure and public-feed load outcome.

No message text, routes, user/conversation IDs, media URLs, tokens, payment
information, error values, or call data is passed into these APIs. There are
no network traces or global user attributes configured. These hooks cannot
provide telemetry until the activation blockers are addressed.

## Source maps and future updates

Every existing EAS build profile has `uploadSourceMaps: true`. The existing
Android OTA script now adds `--upload-source-maps`, and the EAS CLI minimum is
24.9.0 for that flag. These are configuration changes only: **no source map was
uploaded, no build was started, and no update was published** in this task.
Build/update source maps may contain application source; restrict EAS project
access and never embed credentials or private keys in client-side code.

`runtimeVersion` currently follows app version **1.2.0**. Before linking new
native Observe modules, plan an explicitly approved new native runtime/version
and update channels so JS requiring new native modules is not sent to old
binaries. Do not silently change the current app version, project ID or OTA
channel. A compatible native build, not Expo Go or a JS reload, is required for
actual SDK telemetry. Keep `dispatchInDebug` off unless the owner specifically
authorizes a temporary diagnostic build and remove it before shipping.

## Future verification after privacy resolution and authorization

1. Sign into the existing Expo account through EAS CLI in a secure environment;
   do not paste credentials or tokens into chat. Confirm access to the existing
   project, environment values and source-map upload permissions.
2. The owner selected the existing `production` profile for Android and iOS;
   explicit authorization is still required before starting either build.
   Development builds do not dispatch by default. The EAS production environment
   must contain the required public Supabase and Paystack configuration; it was
   not available locally during validation.
3. Test with synthetic, non-sensitive data on actual Android/iOS devices:
   cold and warm launch, signed-out welcome, login, signed-in home, covered
   deep links, drawer, inbox, message acknowledgement and offline reconnect,
   upload, feed and call flows. Compare the splash/readiness markers against
   what is actually visible and responsive. Confirm existing notifications,
   calls and recovery UI still work. Validate source-map symbolication where
   privacy-safe error stacks are available.
4. Only after actual events arrive, use EAS dashboard/CLI queries such as:

   ```bash
   eas observe:versions --project-id 3da60b01-d9c1-4966-ac16-456dbf0d7d7c --days 7
   eas observe:metrics-summary --project-id 3da60b01-d9c1-4966-ac16-456dbf0d7d7c --days 7 --metric cold_launch --stat median --stat p90 --stat p99 --stat eventCount
   eas observe:metrics nav_tti --project-id 3da60b01-d9c1-4966-ac16-456dbf0d7d7c --sort slowest --limit 20
   eas observe:routes --project-id 3da60b01-d9c1-4966-ac16-456dbf0d7d7c --days 7 --stat median --stat p90 --stat count
   eas observe:events --project-id 3da60b01-d9c1-4966-ac16-456dbf0d7d7c --all-events --limit 20
   # Use an actual session ID returned by the service, not an invented one:
   eas observe:session "$OBSERVED_SESSION_ID" --project-id 3da60b01-d9c1-4966-ac16-456dbf0d7d7c
   ```

   Metric durations are in seconds. Confirm plan/access restrictions and sample
   counts before reporting median/P90/P99; no such figures or performance
   findings are supported by the present session.

## Validation and known limits

- `npm ci` succeeded from the lockfile and reapplied the existing background-
  remover compatibility patch. After subsequent native reliability and call
  changes, the native suite passed **1022/1022**, TypeScript and the 72-route
  glass-coverage check passed. Root dependencies were later installed without
  changing the web app. The root `npm test` now stops at an older assertion
  expecting the OTA command without `--upload-source-maps`; a second root test
  run separately expects React Native `resizeMode` rather than Expo Image's
  equivalent `contentFit`. These root tests were not edited as part of the
  native-only Observe work. Temporary diagnostic copies with those two
  assertions updated passed their remaining checks; the actual root suite is
  still failing and must not be reported as passing.
- Expo public config resolves and preserves the existing EAS/update ID. Local
  EAS schema resolution accepts source-map upload for all existing Android and
  iOS profiles. Offline Android/iOS `expo prebuild --no-install` generated
  configuration, and fresh Metro exports produced Android/iOS JS bundles after
  the call changes. These artifacts are local checks, not a Gradle/Xcode build,
  OTA publication or device test. The missing local public environment means
  those exports must not be distributed as a production app.
- Expo Doctor: **18/21** checks passed. Two checks could not fetch Expo schema /
  React Native Directory metadata from this environment; the SDK version check
  also reports the pre-existing `@shopify/flash-list` mismatch (installed 2.3.3,
  SDK expectation 2.0.2). A subsequent `npm audit --json` reported 24
  dependency vulnerabilities (10 low, 8 moderate, 6 high, 0 critical); no
  downgrade or automatic audit fix was applied. Prebuild additionally warned
  that existing iOS `userInterfaceStyle`
  can interfere with the configured dark splash; the splash was not changed.
- The local public Supabase URL/anon key and Paystack public key were absent;
  EAS environment contents could not be inspected without login. Do not build
  an app with fallback localhost backend settings.
- Native compilation, a physical-device pass, signed binary, source-map receipt,
  dashboard events, CLI statistics and real performance findings are all still
  unverified.
