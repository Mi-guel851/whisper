# Native performance and reliability audit — 2026-12-22

## Status and scope

This is an implemented, regression-tested reliability/performance pass, **not a certification that every route is bug-free or that device latency targets have been achieved**. Work stays in the existing Expo application. Branding, authentication rules, payments, server-authoritative access checks, project identity and signing configuration are unchanged.

The existing architecture already uses per-account SQLCipher SQLite, a durable outbox, local-first transcript hydration, retained picker panels, virtualized lists, shared realtime subscriptions and background synchronization. Replacing those systems would introduce migration and correctness risk without measured evidence. This pass fixes concrete gaps in those paths.

## Implemented changes, in priority order

### Inbox and persistent history

- Preview and unread fallback failures now reject instead of masquerading as empty successful responses. Existing callers preserve their last successful snapshot on failure.
- The unread fallback uses server-side exact HEAD counts. It no longer downloads unread message rows and silently truncates totals at PostgREST's row limit.
- A busy conversation cannot exhaust the shared preview window and leave quieter conversations without previews: missing previews are resolved with stable, indexed, single-message queries.
- Fallback reads have bounded concurrency. Equivalent screen/runtime requests share in-flight reads, including requests with differently ordered or duplicated conversation IDs.
- Only a missing-function verdict disables the preview RPC temporarily. A transient network/auth failure does not trigger five minutes of fallback queries.
- Conversation fallback enumeration has an ID tie-breaker in addition to activity ordering.
- Saving a stale inbox preview merges monotonic receipt, edit and view-once consumption state instead of replacing newer local facts. Invalid/unavailable conversation references are not inserted as previews.
- A complete modern SQLite page can paint without opening the obsolete transcript database. A partial/preview-only primary page still imports legacy history rather than hiding it.
- Legacy pagination applies its precise timestamp/ID cursor before LIMIT. Previously, multiple microsecond-distinct rows in a legacy millisecond bucket could repeatedly return newer rows and hide older history.
- Empty transcript writes no longer perform redundant database work or emit inbox notifications. Storage failures are observable without logging message bodies or keys.
- A failed latest-message refresh no longer disables local backward pagination.

### Startup, drafts, pickers and interactions

- Legacy draft reads no longer hold the account's serialized SQLite queue while awaiting AsyncStorage. An inbox/transcript read can proceed during a stalled legacy draft lookup.
- Draft migration uses insert-if-absent and rereads the winning durable value, so newer typing cannot be overwritten by a slow legacy read. Empty migrated drafts are remembered; successfully migrated plaintext predecessors are removed asynchronously.
- A prewarmed emoji dataset is available synchronously on the picker's first render, avoiding an unnecessary effect/loading render.
- Emoji row callbacks remain stable across category/viewability changes.
- Rapid emoji selections serialize their read/modify/write sequence, preserving every selection and disk ordering. Storage failure does not poison subsequent selections.
- Pin/reaction completions are guarded against stale conversations; pin promise failures are handled rather than becoming unhandled rejections.

### Authentication and public feed

- Local session adoption no longer waits for activity bookkeeping.
- Session refresh/revival results are guarded across logout/account changes, preventing a late account-A result from replacing account B or resurrecting A after logout.
- Startup restoration cancels its budget timer and releases the loading gate even if the initial local storage read rejects. Credentials are not erased for a storage/network failure.
- Password and Google login share a synchronous submission lock, preventing competing requests before React commits a disabled state.
- Google post-auth routing exceptions now show an error and release the form for retry.
- Password reset and recovery-phrase setup use bounded API mutations covering both headers and response-body consumption. Timeouts abort the transport, do not automatically retry, and never falsely acknowledge a security-sensitive change.
- An offline feed reset with synchronously seeded rows now initializes its pagination cursor and exhaustion state. It no longer returns early with offset zero and loads page one again.

### Dependencies and release checks

- Applied semver-compatible transitive updates for cross-spawn, ws, node-forge, semver, terser, postcss-selector-parser, body-parser, fast-xml-parser, joi, launch-editor, qs and glob, including their compatible supporting dependencies.
- All direct production dependency versions remain identical to the starting lockfile. No native dependency or native configuration was added or upgraded.
- A broader Expo CLI/config-plugin update was evaluated and **not retained** because it also advanced native Expo packages. No forced Expo downgrade, major-version override or speculative native migration was applied.
- The production OTA validation job now runs the full native regression suite before publication. The existing native-input compatibility gate is retained.
- The route-splitting regression test resolves Expo's CLI using Node package resolution rather than assuming a particular nested node_modules layout.
- Regenerated the existing glass coverage matrix after source changes.

## Executed validation

| Check | Result |
| --- | --- |
| Clean dependency installation (`npm ci`) | Passed, including existing native patch hooks |
| `npm run typecheck` | Passed |
| `npm test` | **1,754 passed; 0 failed; 0 skipped** |
| Baseline after installing dependencies | 1,732 passed; 0 failed |
| Android production export (`CI=1 EXPO_OFFLINE=1 npx expo export --platform android --output-dir .release-check`) | Passed; Hermes bundle generated, approximately 12 MB |
| `npm run check:ota` | Passed configuration check; does not establish binary compatibility by itself |
| `git diff --check` | Passed |
| Existing pure-core performance benchmark | Executed successfully; host-only, not an Android benchmark |
| `npm run native:check` | Not run to completion: Java/Kotlin compiler unavailable; command reported SKIPPED/exit 2 |
| `npm run test:push-jvm`, `npm run test:sounds-jvm` | Blocked by missing Java/Kotlin toolchain |
| `npm run measure:android` | No attached device; command reported SKIPPED/exit 2 |
| `npm run check:env` | Blocked: required Supabase URL/anon key and Paystack public key absent |
| Expo dependency check (offline) | Reported existing FlashList 2.3.3 vs SDK recommendation 2.0.2 mismatch; not a clean check |
| Lint | No lint script/configured lint gate in the native package; not claimed as passed |
| `npm audit --omit=dev` | **Not clean:** 20 affected package entries (10 high, 10 moderate, 0 critical) remain |

The Android export validates bundling, not Gradle compilation, production credentials, signing, backend availability or physical-device behavior. The scratch export is ignored by Git and must not be distributed as a configured production release.

Tests exercise real TypeScript/React logic and host SQLite with platform adapters. The host SQLCipher adapter intercepts cipher checks: these tests are **not** evidence that encryption works in an actual APK.

### New regression coverage

- Failing inbox fallbacks and RPC retry policy.
- Exact unread counts with a 12,000-message backlog.
- Missing previews under a busy-thread window and bounded request concurrency.
- In-flight screen/runtime request deduplication.
- Stale previews preserving consumed media, receipts and edits.
- Modern transcript fast path, partial legacy import and precise legacy pagination.
- Slow legacy draft storage not blocking inbox reads or overwriting newer typing.
- Local chat pagination after a failed latest sync, including repeated end-reached events.
- Concurrent emoji selections, write failure recovery and synchronous prewarmed categories.
- Late session results after logout/account switching and startup storage rejection.
- Duplicate/cross-provider login actions and Google destination failures.
- Stalled auth transport and response-body timeouts, without automatic mutation retries.
- Offline feed reset/pagination from already seeded content.

## Actual measurements and their limits

Final full-suite host run, Node 22.22.3, Linux x64:

| Operation | Observed |
| --- | --- |
| Persist 10,000 messages in the SQLite test adapter | 731 ms |
| Read two indexed transcript pages | 2 ms (rounded) |
| Full automated suite | 48.43 s |
| Legacy DB opens on a complete modern 120-message page | 0 (asserted by regression test) |

These are host observations from a concurrently loaded sandbox, not controlled device before/after figures. Other runs varied substantially with load; **no percentage speedup is inferred**. Cold/warm startup, inbox/chat presentation, picker/modal presentation, playback start, frame stability and memory have not been measured on Android. The 100–150 ms picker and 60 FPS targets remain unverified.

Use the existing `scripts/measure-android.mjs` and `docs/PERFORMANCE.md` protocol with the same device, account, dataset and network conditions for release before/after comparisons.

## Security and remaining release work

The dependency audit's critical cross-spawn finding is resolved. Known residual advisories remain in the Expo/router/tooling tree and SVG/CSS parsing dependencies, including decode-uri-component/query-string, css-what/domutils, plist/xcode, glob/minimatch, uuid and zod. Some aggregate entries reflect tooling that npm classifies as production dependencies; do not equate the package-entry count with independently exploitable mobile vulnerabilities. Do not claim the dependency tree is vulnerability-free. Remaining upgrades/backports need a coordinated compatibility review rather than `npm audit fix --force` (which proposes incompatible Expo/SVG downgrades).

The existing FlashList SDK recommendation mismatch also remains. A blind downgrade would change a heavily used rendering dependency without device validation; evaluate it as a separate native-build/device-tested change.

Further engineering scope is not silently marked complete: the local inbox still has a 1,000-conversation read ceiling and bounded server enumeration, so extreme-account inbox pagination needs dedicated work. This pass validates 10,000-message transcript persistence/pagination, not unlimited conversation-list coverage. Full route-by-route manual testing, live registration/verification/recovery/revocation, real realtime/reconnect behavior, downloaded media playback, extensive scrolling and accessibility/theme/back-navigation verification still require configured backend/device runs.

## Deployment classification

| Change group | Classification |
| --- | --- |
| App/TypeScript fixes, tests and docs | OTA-compatible with the existing matching native runtime; no new native module required |
| Transitive dependency lockfile refresh | Treat as **new-APK/compatibility-review required under the existing conservative release gate**: the workflow fingerprints package-lock.json. Do not bypass that gate or assume `check:ota` authorizes publication |
| GitHub Actions full-suite gate | CI-only; no APK or backend change |
| Backend schema/RLS/auth configuration | No backend changes made; existing production configuration/migrations must still be verified externally |

`com.whisper.app`, the Expo project identity, app/runtime version 1.4.1, signing configuration, EAS profiles and production channel are unchanged. No OTA, APK, release, merge or push was published by this work. No E2EE claim is made.
