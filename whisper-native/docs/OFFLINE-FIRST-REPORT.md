# Native local-first delivery and release gates

Implementation date: 2026-11-29. Development branch: `codex/native-offline-first`.

## Delivery status

This is a review implementation, **not a production release certification**. The native source is integrated and host regression tests exercise real SQLite and real persistent files. No production update, backend migration, payment modification or destructive data reset was performed. The Next.js application is untouched by this change. Current-main popup/settings improvements were incorporated rather than reverted.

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

Final machine results and full changed-file inventory appear below. Host tests use actual Node SQLite/filesystem operations and fake authorized server/native adapters; **SQLCipher and SecureStore are intercepted in that harness**, so these results cannot validate native encryption or Android keystore behavior.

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

## Final executed results

| Check | Result |
| --- | --- |
| Native `npx tsc --noEmit` | Passed; zero diagnostics |
| New local-first tests | 26 Node tests passed, including 22 scenarios and four parent suites |
| Full existing native `.mjs` suites, each executed directly | 1,373 tests: 1,225 passed, 147 failed, one skipped; 49 failing files |
| Same full suites on current-main source | 1,373 tests: 1,219 passed, 153 failed, one skipped; 50 failing files |
| Comparison of failing test descriptions | No newly failing test cases against current-main baseline |
| Current-main popup/auth/spring `.cjs` suites | All three files passed |
| Static local-first runtime/native-input check | Passed |
| Existing `check:ota` | Passed for runtime 1.4.0; this does not approve deployment |
| Resolved Expo public config | Passed with version 1.4.0 and 27 plugins |
| Android release-mode Metro JS bundle | Passed, `BUNDLE_COMPLETE`; not an APK or device run |
| Native APK build, SQLCipher device execution, physical acceptance tests | Not executed; release gates |

The complete existing suite remains red and must not be presented as passing. Several existing checks pin older UI/source shapes or use incomplete native mocks; remaining failures were reproduced on current main. This comparison does not certify that failures are harmless. Existing failures and device validation still block a production-ready claim.

Host performance sample from the final real-SQLite test (Node, concurrent test load, **not Android**): `{"host":"Node SQLite (not Android)","messages":10000,"writeMs":974,"twoIndexedPagesMs":8}`. No physical-device before/after measurements were possible.

### Full-suite failing files

| File | Failed tests |
| --- | --- |
| `tests/account-identity.test.mjs` | 1 |
| `tests/ai-context-interaction.test.mjs` | 3 |
| `tests/animated-emoji-wiring.test.mjs` | 1 |
| `tests/apk-alignment.test.mjs` | 11 |
| `tests/auth-screen-actions.test.mjs` | 6 |
| `tests/auth-web-parity.test.mjs` | 5 |
| `tests/call-continuity.test.mjs` | 1 |
| `tests/call-log-cards.test.mjs` | 1 |
| `tests/call-provider-actions-render.test.mjs` | 6 |
| `tests/chat-polish.test.mjs` | 7 |
| `tests/chat-privacy-and-like-burst.test.mjs` | 1 |
| `tests/chat-profile-page.test.mjs` | 1 |
| `tests/conversation-render.test.mjs` | 25 |
| `tests/dock-responsive-render.test.mjs` | 1 |
| `tests/feed-drawer-motion.test.mjs` | 1 |
| `tests/feed-edit-photo.test.mjs` | 1 |
| `tests/feed-friends-column.test.mjs` | 1 |
| `tests/feed-offline-history.test.mjs` | 1 |
| `tests/feed-profile-pin.test.mjs` | 1 |
| `tests/feed-ranking.test.mjs` | 1 |
| `tests/glass-coverage.test.mjs` | 1 |
| `tests/hint-completion-gates.test.mjs` | 3 |
| `tests/home-people-rail-render.test.mjs` | 2 |
| `tests/launch-speed-and-small-fit.test.mjs` | 2 |
| `tests/message-menu-layout.test.mjs` | 5 |
| `tests/native-instant-hydration.test.mjs` | 1 |
| `tests/native-regressions.test.mjs` | 1 |
| `tests/navigation-highlight.test.mjs` | 1 |
| `tests/navigation-timing.test.mjs` | 1 |
| `tests/phase-d-native.test.mjs` | 2 |
| `tests/photo-editor-loading-render.test.mjs` | 2 |
| `tests/photo-fling.test.mjs` | 1 |
| `tests/popup-opacity.test.mjs` | 1 |
| `tests/premium-personalization.test.mjs` | 2 |
| `tests/profile-loading-render.test.mjs` | 1 |
| `tests/reaction-grouping-scale.test.mjs` | 1 |
| `tests/responsiveness.test.mjs` | 2 |
| `tests/screen-error-boundary-render.test.mjs` | 2 |
| `tests/session-growth.test.mjs` | 0 |
| `tests/settings-copy.test.mjs` | 2 |
| `tests/smoothness.test.mjs` | 1 |
| `tests/social-feed-experience.test.mjs` | 4 |
| `tests/start-tap-crash.test.mjs` | 1 |
| `tests/task32-feed-frost-scroll.test.mjs` | 1 |
| `tests/task36-native-defects.test.mjs` | 3 |
| `tests/ui-transition-work.test.mjs` | 4 |
| `tests/view-once-mark.test.mjs` | 2 |
| `tests/voice-recorder-startup.test.mjs` | 14 |
| `tests/welcome-render.test.mjs` | 8 |

## Changed-file inventory

All paths are relative to the repository. Upstream-main files are excluded from this change inventory.

- `whisper-native/app.json`
- `whisper-native/app/(tabs)/dms.tsx`
- `whisper-native/app/(tabs)/notifications.tsx`
- `whisper-native/app/_layout.tsx`
- `whisper-native/app/conversation.tsx`
- `whisper-native/app/settings.tsx`
- `whisper-native/app/storage-data.tsx`
- `whisper-native/components/Avatar.tsx`
- `whisper-native/components/LocalFirstRuntime.tsx`
- `whisper-native/components/LocalWhisperImage.tsx`
- `whisper-native/components/MessagingStatus.tsx`
- `whisper-native/components/VoiceNotePlayer.tsx`
- `whisper-native/docs/GLASS-COVERAGE.md`
- `whisper-native/docs/OFFLINE-FIRST-AUDIT.md`
- `whisper-native/docs/OFFLINE-FIRST-REPORT.md`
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
- `whisper-native/scripts/check-local-first-runtime.mjs`
- `whisper-native/tests/chat-polish.test.mjs`
- `whisper-native/tests/feed-write-safety.test.mjs`
- `whisper-native/tests/helpers/load-stripped.mjs`
- `whisper-native/tests/helpers/local-first-host.cjs`
- `whisper-native/tests/identity-presentation.test.mjs`
- `whisper-native/tests/local-first-delivery.test.cjs`
- `whisper-native/tests/local-first-media.test.cjs`
- `whisper-native/tests/local-first-storage.test.cjs`
- `whisper-native/tests/local-first-sync.test.cjs`
- `whisper-native/tests/native-stack.test.mjs`
- `whisper-native/tests/notification-flow.test.mjs`
- `whisper-native/tests/observe-privacy.test.mjs`
- `whisper-native/tests/offline-cold-start.test.mjs`
- `whisper-native/tests/optimistic-first.test.mjs`
- `whisper-native/tests/outbox-failed-retention.test.mjs`
- `whisper-native/tests/outbox-reconnect.test.mjs`
- `whisper-native/tests/persistent-preferences-session.test.mjs`
- `whisper-native/tests/photo-editor.test.mjs`
- `whisper-native/tests/responsiveness.test.mjs`
- `whisper-native/tests/session-ghost.test.mjs`

## Commit references

Local core implementation: `6ec5bc0`. Local integration merge preserving current main: `7ee0993`. Publication is based on GitHub main `52555aa428fea68f4b2acacecd1f2dabb43516d1`; the final GitHub commit/PR reference is supplied in the delivery message. No merge or production deployment was performed.
