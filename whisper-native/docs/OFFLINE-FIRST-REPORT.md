# Native local-first delivery and release gates

Implementation date: 2026-11-29. Development branch: `codex/native-offline-first`.

## Delivery status

This is a review implementation with a passing complete automated native suite, **not a production release certification**. The native source is integrated and host regression tests exercise real SQLite and real persistent files. No production update, backend migration, payment modification or destructive data reset was performed. The Next.js application is untouched by this change. Current-main popup/settings improvements were incorporated rather than reverted.

A **new APK is mandatory**: SQLCipher configuration, SecureStore, Crypto and Network native inputs differ from the previous runtime. App/runtime version is now `1.4.0`; the production channel is unchanged. Do not distribute this bundle to an older binary or bypass the repository's native-input OTA gate.

## Implemented architecture

- One account-scoped SQLCipher database, opened behind an active authenticated-account generation gate. Random encryption keys are held by SecureStore, never alongside the database. Secure credentials migrate from legacy preferences into chunked, atomic SecureStore generations.
- SQLite-first DM inbox and conversation hydration, indexed timestamp/ID pagination, bounded historical windows, saved reading anchors, persisted drafts, reactions, read intents and conversation preferences. Cloud refreshes merge into local rows instead of clearing cached content on network errors.
- Durable SQLite outbox for text/replies, ordinary voice notes, photos, stickers, reactions and read operations. Queue persistence precedes composer clearing. Retry/backoff, per-conversation ordering, positive acknowledgments and manual retry survive process state recreation.
- Stable primary message IDs and upload paths reconcile ordinary-message transport ambiguity. Photo upload receipts persist before the paid RPC is retried; existing server permissions, subscription checks and charging authority remain in force.
- Root-owned synchronization coalesces launch, reconnect, foreground, push and Realtime work. It saves recent histories, safe received Whispers, profiles and inbox metadata. Rolling ID audits reconcile older edits/deletions missed while offline. Tombstones and monotonic receipt/consumption merges prevent stale snapshots resurrecting known deletions or viewed media.
- Resumable restoration offers existing accounts cloud history after missing-local-store detection. It imports metadata, recent and older DMs, safe received Whispers and optional eligible media with page checkpoints. Essential app access does not wait for full history restoration. Restore later, pause/resume, retry, category/progress state and Wi-Fi-only media preference are wired to actual work.
- Searchable native Storage and Data settings show measured database/file usage, conversation/media totals, reusable downloads, storage limits, auto-download settings, restoration controls and synchronization status. Clearing downloaded media requires confirmation and preserves pending files and cloud messages.
- Existing offline-session/profile fallback is preserved and strengthened with explicit-logout and known-revocation gates. Background notification replies can enqueue using an eligible local session without pretending the server has accepted delivery.

## Database and migrations

Schema version 1 creates `whisper-local-v1-<account UUID>.db`. Tables cover conversations, messages, reactions, safe Whispers, profiles, drafts, conversation preferences, sync cursors/checkpoints, tombstones, outbox, positive outgoing receipts, media references, download records and restoration indexing.

Messages use one validated JSON payload **per row**, with indexed conversation/time/ID and generated query columns for sender/client/reply/receipt/edit fields. Histories are not stored as oversized preference blobs. Parameterized SQLite operations, serialized account access and transactions coordinate writes and migration checkpoints.

Legacy private snapshot/Whisper tables import in bounded batches; transcript pages import lazily. Existing files are retained for lossless upgrade/rollback. Therefore **legacy SQLite files remain protected by the OS sandbox/device encryption rather than being retroactively SQLCipher encrypted**. This is an explicit security limitation of the non-destructive migration, not a claim that every historical file has been re-encrypted. Migration behavior on the actual SQLCipher build still requires device validation.

## Media and voice notes

Persistent document storage is scoped by account. SQLite tracks file identity, references, measured bytes, duration, checksum, protection status and download state. Normal recordings move out of transient capture storage before queueing; normal sent copies remain playable after acknowledgment. Normal received audio resolves a verified local file before requesting an authorized remote source.

Downloads deduplicate by stable identity, run at most two concurrently, record progress, support cancellation and use bounded requests plus atomic completed files. Missing/corrupt files can recover online. Checksums detect local corruption; they do not authenticate a sender cryptographically. Quota eviction and confirmed clearing skip protected pending media. Old partial/orphan reusable files are cleaned conservatively. Media bytes rely on application sandbox and OS file-based/data protection; SQLCipher encrypts the structured database, not these individual files.

View-once media is excluded from reusable caching and restoration. Unsent view-once recordings can exist only as protected outgoing staging until acknowledged. Consumed paths cannot be restored by a late snapshot. No end-to-end-encryption claim is made.

## Boundaries and remaining limitations

- Actual airplane-mode cold launch, force close, device reboot, 60fps responsiveness, audio routing, Android background execution, FCM quick reply, account switching, payments/calls and native encryption were **not tested on a physical device**. No device or release APK is available in this environment. These are release gates.
- Server mutations still use existing RLS/RPCs. There is no durable server mutation log; rolling audits make old missed edits/deletions eventually consistent, not an instantaneous complete cross-device deletion cursor. Revocation is enforced when learned; an offline device cannot discover a new server-side revocation.
- A consumed-view-once operation whose server response was lost requires a definitive server receipt endpoint for full retry certainty. Do not claim exactly-once delivery/charging for that unsupported ambiguity. Requirements are documented separately in `backend/OFFLINE-SYNC-REQUIREMENTS.md`; no backend changes were deployed.
- Restoration recovers authorized retained cloud history only. Sent anonymous history where no readable endpoint exists, cloud drafts, pin/archive preferences and unsynchronized data from another installation cannot be reconstructed. Restored media has no invented download-size estimate.
- Offline edits/deletes retain existing online authorization paths; the durable queue covers the supported operations listed above. Public feed, calls, payments, subscriptions and new paid unlocks/hints retain existing live-server paths. The new restore system does not cache public feed histories.
- Local inbox rendering is currently bounded to 1,000 conversations; the media management detail list shows the largest 40 reusable downloads. Large DM histories use keyset windows rather than loading all messages into JS.
- Per-file progress/cancellation is recorded/available in the media service; settings exposes aggregate restoration controls rather than a full download-task manager.
- A captured recording queued for sending survives termination. A recording left only in the review composer is retained on disk but its review UI is not reconstructed after process death. Unindexed legacy transient audio cannot be safely classified as reusable versus view-once and is not blindly migrated.
- Legacy snapshots/archives are preserved. Known local revocation denies the account gate and explicit logout hides caches immediately; files are not erased on logout. Secure key/session access after device unlock relies on the platform security model, not a new biometric app lock.
- Existing chat gates and anonymity rules remain in their routes/server policies. This is not a new offline full-text search, biometric lock system, cloud backup product or guarantee of indefinite background processing against Android restrictions.

## Validation

Final machine results and full changed-file inventory appear below. The previous red-suite report is superseded by the regression repair in `PRODUCTION-READINESS.md`. Host tests use actual Node SQLite/filesystem operations and fake authorized server/native adapters; **SQLCipher and SecureStore are intercepted in that harness**, so these results cannot validate native encryption or Android keystore behavior.

No native lint script/config exists in this project. Root lint excludes native. Native TypeScript, executable regression suites, static runtime checks and Android Metro release-mode JS bundling were used; a Metro bundle is not an APK build.

## Testing and release commands

From a clean checkout:

```sh
cd whisper-native
npm ci
npx tsc --noEmit
npm run test:local-first
npm test
node scripts/check-local-first-runtime.mjs
npm run check:ota
```

Build only after resolving release gates and reviewing the documented backend limitations:

```sh
npx expo prebuild --clean
npx eas-cli build --platform android --profile production
```

Prebuild regenerates native projects and must run in a clean/reviewed checkout. Install the new `1.4.0` APK, then test airplane-mode startup/inbox/history/voice/images, offline composition, force-close/reboot persistence, reconnect/delivery/read/edits/deletions, interrupted restoration, multiple accounts, known revocation, view-once expiry, chat gates, notification reply, calls and payments. Verify SQLCipher is actually present, keys remain in platform secure storage, backup exclusions apply, and performance holds on a mid-range Android release build.

Do not run `npm run ota` until those tests pass and the installed binary's runtime/native inputs match. No force restart during conversations, recording, uploads or calls is introduced.

## Final executed results (after regression repair)

| Check | Result |
| --- | --- |
| Standard native `npm test` (MJS + CJS) | **1,501 passed, zero failed, zero skipped** |
| Native `npx tsc --noEmit` | Passed; zero diagnostics |
| Offline-only regression scenarios | Included in the full passing suite, including persistent media, real SQLite, restoration, account isolation and ambiguous paid-delivery protection |
| Full Android Expo export with Hermes | Passed; generated 12 MB HBC bundle and assets in `/workspace/readiness-export` |
| Export environment qualification | Structural build validation only; this workspace lacks production public environment values, so this export must not be released |
| Expo public config, local-first runtime check, existing `check:ota` | Passed for runtime 1.4.0; not deployment approval |
| Notification reliability, sound-channel and patched-builder Kotlin/JVM checks | Passed against explicit Android/Firebase stubs; not an Android SDK build |
| Production `check:env` | Blocked: required public Supabase URL/key and Paystack public key are absent here |
| APK build and physical acceptance tests | Not executed: no Android SDK/device or production build environment available |

The initial 147 inherited test failures have been resolved in this branch. `npm test` now includes 28 previously omitted CJS files. No failing tests were skipped or deleted. Legacy assertions were updated for current product behavior, native test boundaries were repaired, and real app defects were corrected. See `PRODUCTION-READINESS.md` for the classification and JVM results.

SQLCipher, Android keystore behavior, device audio/background delivery and actual frame times still require the new APK and physical-device validation. Backend cursor/receipt limitations remain documented. An uncertain view-once voice send now pauses before it can debit twice; this protects funds without fabricating a successful delivery.

## Changed-file inventory

All paths are relative to the repository. Only native paths differ from current main.

- `whisper-native/app.json`
- `whisper-native/app/(tabs)/dms.tsx`
- `whisper-native/app/(tabs)/notifications.tsx`
- `whisper-native/app/_layout.tsx`
- `whisper-native/app/conversation.tsx`
- `whisper-native/app/create-whisper.tsx`
- `whisper-native/app/settings.tsx`
- `whisper-native/app/storage-data.tsx`
- `whisper-native/components/Avatar.tsx`
- `whisper-native/components/LocalFirstRuntime.tsx`
- `whisper-native/components/LocalWhisperImage.tsx`
- `whisper-native/components/MessagingStatus.tsx`
- `whisper-native/components/VoiceNotePlayer.tsx`
- `whisper-native/components/chat/ChatPrivacyNotice.tsx`
- `whisper-native/components/navigation/TabPressTarget.tsx`
- `whisper-native/docs/GLASS-COVERAGE.md`
- `whisper-native/docs/OFFLINE-FIRST-AUDIT.md`
- `whisper-native/docs/OFFLINE-FIRST-REPORT.md`
- `whisper-native/docs/PRODUCTION-READINESS.md`
- `whisper-native/docs/backend/OFFLINE-SYNC-REQUIREMENTS.md`
- `whisper-native/lib/backgroundNotificationReply.ts`
- `whisper-native/lib/bans.ts`
- `whisper-native/lib/chatDraft.ts`
- `whisper-native/lib/chatListActions.ts`
- `whisper-native/lib/dms.ts`
- `whisper-native/lib/identity.ts`
- `whisper-native/lib/localFirst/account.ts`
- `whisper-native/lib/localFirst/coordinator.ts`
- `whisper-native/lib/localFirst/database.ts`
- `whisper-native/lib/localFirst/media.ts`
- `whisper-native/lib/localFirst/messageMerge.ts`
- `whisper-native/lib/localFirst/outboxStore.ts`
- `whisper-native/lib/localFirst/pendingMessage.ts`
- `whisper-native/lib/localFirst/repository.ts`
- `whisper-native/lib/localFirst/schema.ts`
- `whisper-native/lib/localFirst/secureSession.ts`
- `whisper-native/lib/localFirst/sender.ts`
- `whisper-native/lib/localFirst/sync.ts`
- `whisper-native/lib/messageNotificationActions.ts`
- `whisper-native/lib/messageStore.ts`
- `whisper-native/lib/messageStoreCore.ts`
- `whisper-native/lib/outbox.ts`
- `whisper-native/lib/privateSnapshotStore.ts`
- `whisper-native/lib/session.tsx`
- `whisper-native/lib/sessionRestore.ts`
- `whisper-native/lib/storage.ts`
- `whisper-native/lib/types.ts`
- `whisper-native/lib/useVoiceRecorder.ts`
- `whisper-native/lib/whispers.ts`
- `whisper-native/package-lock.json`
- `whisper-native/package.json`
- `whisper-native/plugins/android/WhisperSoundChannels.kt`
- `whisper-native/plugins/withWhisperIncomingCall.js`
- `whisper-native/scripts/check-local-first-runtime.mjs`
- `whisper-native/scripts/test-notification-jvm.mjs`
- `whisper-native/scripts/test-sound-builders-jvm.mjs`
- `whisper-native/scripts/test-sound-channels-jvm.mjs`
- `whisper-native/tests/account-identity.test.mjs`
- `whisper-native/tests/ai-context-interaction.test.mjs`
- `whisper-native/tests/android-reply-proximity.test.cjs`
- `whisper-native/tests/animated-emoji-wiring.test.mjs`
- `whisper-native/tests/auth-screen-actions.test.mjs`
- `whisper-native/tests/auth-web-parity.test.mjs`
- `whisper-native/tests/bottom-tab-input.test.cjs`
- `whisper-native/tests/call-continuity.test.mjs`
- `whisper-native/tests/call-log-cards.test.mjs`
- `whisper-native/tests/chat-polish.test.mjs`
- `whisper-native/tests/chat-privacy-and-like-burst.test.mjs`
- `whisper-native/tests/chat-profile-page.test.mjs`
- `whisper-native/tests/conversation-render.test.mjs`
- `whisper-native/tests/feed-drawer-motion.test.mjs`
- `whisper-native/tests/feed-edit-photo.test.mjs`
- `whisper-native/tests/feed-friends-column.test.mjs`
- `whisper-native/tests/feed-offline-history.test.mjs`
- `whisper-native/tests/feed-profile-pin.test.mjs`
- `whisper-native/tests/feed-ranking.test.mjs`
- `whisper-native/tests/feed-write-safety.test.mjs`
- `whisper-native/tests/helpers/chat-harness.cjs`
- `whisper-native/tests/helpers/load-stripped.mjs`
- `whisper-native/tests/helpers/load-tsx.cjs`
- `whisper-native/tests/helpers/local-first-host.cjs`
- `whisper-native/tests/helpers/native-design-harness.cjs`
- `whisper-native/tests/hint-completion-gates.test.mjs`
- `whisper-native/tests/home-people-rail-render.test.mjs`
- `whisper-native/tests/identity-presentation.test.mjs`
- `whisper-native/tests/identity-session-work.test.cjs`
- `whisper-native/tests/launch-speed-and-small-fit.test.mjs`
- `whisper-native/tests/local-first-delivery.test.cjs`
- `whisper-native/tests/local-first-media.test.cjs`
- `whisper-native/tests/local-first-storage.test.cjs`
- `whisper-native/tests/local-first-sync.test.cjs`
- `whisper-native/tests/membership-badge-cache.test.cjs`
- `whisper-native/tests/message-menu-layout.test.mjs`
- `whisper-native/tests/native-instant-hydration.test.mjs`
- `whisper-native/tests/native-regressions.test.mjs`
- `whisper-native/tests/native-stack.test.mjs`
- `whisper-native/tests/navigation-highlight.test.mjs`
- `whisper-native/tests/navigation-timing.test.mjs`
- `whisper-native/tests/notification-flow.test.mjs`
- `whisper-native/tests/observe-privacy.test.mjs`
- `whisper-native/tests/offline-account-store.test.cjs`
- `whisper-native/tests/offline-cold-start.test.mjs`
- `whisper-native/tests/optimistic-first.test.mjs`
- `whisper-native/tests/outbox-failed-retention.test.mjs`
- `whisper-native/tests/outbox-reconnect.test.mjs`
- `whisper-native/tests/persistent-preferences-session.test.mjs`
- `whisper-native/tests/phase-d-native.test.mjs`
- `whisper-native/tests/photo-editor-loading-render.test.mjs`
- `whisper-native/tests/photo-editor.test.mjs`
- `whisper-native/tests/photo-fling.test.mjs`
- `whisper-native/tests/popup-opacity.test.mjs`
- `whisper-native/tests/premium-personalization.test.mjs`
- `whisper-native/tests/production-regressions.test.cjs`
- `whisper-native/tests/profile-loading-render.test.mjs`
- `whisper-native/tests/profile-web-layout.test.cjs`
- `whisper-native/tests/reaction-grouping-scale.test.mjs`
- `whisper-native/tests/responsiveness.test.mjs`
- `whisper-native/tests/screen-error-boundary-render.test.mjs`
- `whisper-native/tests/session-ghost.test.mjs`
- `whisper-native/tests/session-growth.test.mjs`
- `whisper-native/tests/settings-copy.test.mjs`
- `whisper-native/tests/smoothness.test.mjs`
- `whisper-native/tests/social-feed-experience.test.mjs`
- `whisper-native/tests/start-tap-crash.test.mjs`
- `whisper-native/tests/task32-feed-frost-scroll.test.mjs`
- `whisper-native/tests/task36-native-defects.test.mjs`
- `whisper-native/tests/ui-transition-work.test.mjs`
- `whisper-native/tests/view-once-mark.test.mjs`
- `whisper-native/tests/view-once-presentation.test.cjs`
- `whisper-native/tests/voice-playback-parity.test.cjs`
- `whisper-native/tests/voice-recorder-startup.test.mjs`
- `whisper-native/tests/web-page-design.test.cjs`
- `whisper-native/tests/welcome-render.test.mjs`

## Commit references

Local core implementation: `6ec5bc0`. Local integration merge preserving current main: `7ee0993`. Publication is based on GitHub main `52555aa428fea68f4b2acacecd1f2dabb43516d1`; the final GitHub commit/PR reference is supplied in the delivery message. No merge or production deployment was performed.
