# Background pushes and offline public feed — 1.2.4 / Android 10

## Implemented

- Ordinary Android pushes no longer use a collapse key per conversation/post.
  Firebase retains at most four different collapse keys per device, so that
  pattern can displace pending alerts from other chats. Native notification tags
  still group messages after receipt. Call control packets retain their keys and
  short TTL; ordinary alerts have a one-day delivery TTL.
- A single app-owned Firebase service extends Expo's native service. After the
  first unlock, the existing patched Expo delegate still owns notification
  privacy, actions, message grouping, and call cancellation, without requiring JS.
- Before the first unlock, the service only displays a generic activity alert.
  It does not open credential-protected files, render sender/message text, launch
  JS, or expose account credentials. This is not an answerable pre-unlock call
  screen. After unlock, the generic row gains an app-opening action silently;
  normal native call/message delivery continues. An opt-out/sign-out bit is
  mirrored into device-protected storage. Its default is disabled.
- Boot, first unlock, package replacement, and Firebase token rotation schedule
  constrained native JobScheduler recovery. Jobs persist across restart, require
  network access, use request timeouts and bounded backoff, and do not keep a
  socket, JS runtime, foreground service, or periodic timer alive.
- Authenticated enrollment gives native code a random installation secret with
  permission only to rotate/revoke that installation's push token. The server
  stores its hash and a device-settings snapshot; no account access or refresh
  token is given to the native job. RLS denies client table access. Token-owner
  checks, collision guards, account-switch invalidation, and queued sign-out
  revocation protect the boundary. Device-setting changes update the recovery
  snapshot, so an old token pruned by Firebase can recover its current settings.
- Direct Boot delivery is enabled by the sender only for an enrolled native
  installation (`direct_boot_ready`). Older APKs and Capacitor clients retain
  their existing post-unlock delivery path.
- Registration gets three finite foreground retries after a failure, only while
  the app is active and reachable. Native background recovery handles enrolled
  installations independently. Settings shows registration status, Android
  restrictions, last receipt/post timestamps, reduced priority, and resync.
- Public feed history stores up to 300 posts per query, four query snapshots,
  one MiB per query and four MiB total, with a seven-day age limit and absolute
  post expiry checks. Disk reads return 30-row pages; history has no in-process
  map. Unknown runtime fields, pending posts, and claimed photo URIs are excluded.
  This budget applies to offline history; the existing online metadata ceiling
  remains 10,000 and FlashList recycles the rendered cells.
- An offline reopen paints saved rows immediately. Refresh preserves readable
  content. The UI shows offline/last-update status, pending likes, missing-photo
  guidance, and an honest saved-history endpoint. Ordinary photos use the image
  disk cache; view-once originals remain protected and require online claims.
- The existing desired-state like queue survives restart; optimistic likes are
  reconstructed from server snapshots without incrementing twice. Other unsafe
  offline writes explain that a connection is needed, and reply/edit drafts stay
  in their composer. Delete/block/sign-out also evict saved history. Reconnect
  re-scans server pages with deduplication, without replacing the reading position.

## Release order — these changes are not deployed

1. Apply `supabase/migrations/202610310002_background_push_installations.sql`
   after the existing device-token/client-kind/settings migrations. Verify RLS,
   authenticated enrollment, secret-bound rotation, collision refusal, concurrent
   enrollment/revocation, preservation of sound/preview choices, recovery after
   stale-token pruning, and user-deletion cascade on a test database.
2. Deploy `notify-on-notification`, `notify-new-direct-message`,
   `notify-new-feed-post`, and `notify-friend-request` with the updated shared
   `pushPayload.ts`. Verify existing notification triggers, FCM credentials and
   dispatch logs in the deployed project. An FCM accepted send is not proof of
   device receipt or visible presentation.
3. Install dependencies, run full typecheck/tests, run Expo prebuild, and compile
   a new APK/AAB. The plugin adds the direct-boot Firebase extension, replaces
   Expo's FCM service manifest entry, and generates the bridge/job/receiver.
   Version 1.2.4 / Android version code 10 creates a new appVersion runtime.
   The existing EAS production profile builds an APK. OTA alone cannot add this.
4. Open the new APK once, sign in, grant notification permission, and complete
   registration. Settings' Check & resync should succeed before reboot testing.

## Validation limits and device acceptance

The new dependency-free Node suites execute the actual offline store, feed
pagination callback, pending-like core, payload builder, recovery bridge adapter,
and retry controller. They also exercise plugin manifest/package idempotency and
check native/SQL contracts. Existing call, hydration, notification-flow, system,
audio, and native regressions were rerun. Contract checks do not compile Kotlin
or execute PostgreSQL.

This workspace has no installed Expo/React/TypeScript packages, Android SDK,
Kotlin compiler, database connection or attached device. Package downloads cannot
reach the configured proxy. Full TSX/typecheck/render tests, Gradle compilation,
SQL execution and physical-device checks remain outstanding. No new APK, database
migration, edge-function deployment, or OTA release was performed here.

Device checks must include:

- More than four simultaneous chats, repeated arrivals, and time backgrounded
  for 5/15/60 minutes, with screen locked and unlocked; match server acceptance,
  native receipt and notification submission evidence.
- Reboot without opening Whisper, both before and after the first unlock; confirm
  generic pre-unlock privacy, no repeated buzz on unlock, and ordinary messages
  and incoming calls afterward. Verify permission refusal, disabled channels,
  DND, OEM auto-start/battery restrictions, and explicit Android force-stop.
- Token rotation with JS stopped, network loss/recovery during the native job,
  and sign-out/account switch during enrollment or rotation. No old account
  should receive presented alerts or regain registration after leaving.
- Download several feed pages, terminate the process, enable airplane mode,
  reopen and page through saved posts. Test a never-downloaded query, expired
  posts, cached versus uncached photos, pending likes across restart, and
  reconnect/refusal reconciliation without doubled counts or scroll reset.

Android/FCM still control delivery. Force-stop, missing permissions, no network,
priority downgrades and manufacturer restrictions cannot be bypassed. This change
does not guarantee instantaneous delivery on every phone, full WhatsApp parity,
unlimited offline history or zero lag; device profiling and release verification
are still required.
