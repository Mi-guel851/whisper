# Native repair record — 2026-10-29

This records the intended fixes, checks actually run, and deployment/device work
still required. The client cannot guarantee delivery, live data, or sound on a
phone without testing the deployed backend and that phone's OS settings.

## Causes and changes

- **Incoming bubbles:** translucent blur and joined/square geometry made received
  bubbles look rectangular. Incoming bubbles now use opaque theme colors and all
  four corners stay at the full radius, including grouped messages. Outgoing
  joins keep their existing shape.
- **Chat history/synchronization:** timestamp-only pagination could skip messages
  sharing a timestamp; refresh replaced paged/cached/realtime rows; read errors
  looked like empty pages. Fetches now use the `(created_at,id)` cursor, bridge
  all missed pages to the previously confirmed newest row, reconcile realtime
  updates and deletes, and expose retry on errors. Reactions are loaded for each
  page. Returning to the app/reconnecting refreshes the thread. SQLite/blob
  caches are reconciled for edits and deletions, while pending media is excluded.
  Older history is paginated on scroll (or with **Load older messages**); it
  still requires access to the server and is subject to its RLS and retention.
- **Profiles and analytics:** own profile headers previously used the private
  display name; metrics only inspected a small post window and likes were not
  read for profile rows. Anonymous handles now label profiles and default posts;
  revealing a real identity in an individually opted-in post remains possible.
  Views and likes are aggregated over all posts accessible under database policies, with
  keyset pagination and exact bounded counts; viewer likes synchronize with the
  feed. The analytics page uses the same paginated view totals. Failed or private
  reads remain unknown rather than inventing zeroes. Totals still follow database
  visibility and can change while a multi-page read is in progress.
- **Calls:** superseded by the 2026-10-29 [incoming-call record](INCOMING-CALLS.md):
  caller ringback now uses a **finite non-looping 30-second** clip, is explicitly
  paused before release, and is tied to the outgoing deadline. Routing begins
  on answer and setup is invalidated on cancellation or account change. Android's
  versioned incoming-call channel requests the system ringtone; delivery, sound,
  locked-screen presentation and dismissal remain subject to OS/device behavior.
  iOS uses ordinary alerts, not CallKit/PushKit. Neither platform was device-tested.
- **Ban page:** native now mirrors the web's title, explanation, card, reason,
  expiry, support and sign-out flow. A failed status refresh no longer clears
  an already confirmed ban.
- **Photo editor:** full-resolution image decoding and a non-worklet gesture
  helper were crash risks. Android now uses a native Glide bridge to decode and
  normalize a bounded image (maximum side 2048 px) before editing. Preparation
  failures disable editing and show a retry rather than using an unsafe URI;
  crop bounds, concurrent actions and stale preparation are guarded. Older
  Android binaries safely reject large images without the bridge. iOS uses its
  existing image manipulation resize path; its memory behavior is not proven on
  a device. Separate profile-avatar picker cropping was not replaced by this
  chat-editor bridge and should also be exercised on real devices.

## Verification performed

- Native unit/source-contract suite (904/904), native TypeScript and glass coverage check.
  One unrelated timing-based reaction-grouping benchmark failed while the root
  suite and TypeScript were running concurrently; the full native suite passed
  when rerun alone.
- Root application test suite, plus an actual local PGlite/Postgres keyset test
  with 183 identical-timestamp rows in multiple conversations.
- Focused local SQL fixtures for anonymous identities/privacy, feed impressions,
  chat send gates, call log cards, and native sticker/call reservation passed.
- Android Expo prebuild generated the channel and image-preparation patches; this
  is **not** Kotlin compilation, an APK build, a push test, or a phone test.
- The complete root `npm run test:sql` runs to completion. The baseline check
  referenced `supabase/migrations/202610180001_notification_dispatch_idempotency.sql`,
  which never existed under that name: the version slot `202610180001` is owned
  by `202610180001_free_tier_is_one_hundred_messages.sql`, and the idempotency
  migration is `202610180003_notification_dispatch_idempotency.sql`. The earlier
  deliberately insecure RLS fixture is expected to report failures before its
  hardened comparison passes.

## Release and device checklist

1. Confirm the repository migrations are deployed to the intended Supabase
   project before relying on the complete SQL suite. The
   `notification_dispatch_idempotency` migration is
   `supabase/migrations/202610180003_notification_dispatch_idempotency.sql`
   (the version slot `202610180001` belongs to
   `202610180001_free_tier_is_one_hundred_messages.sql`); because
   `supabase db push` tracks applied migrations BY VERSION, verify the
   idempotency migration is actually present in the deployed database rather
   than assuming the version slot was taken. Verify all prerequisite
   repository migrations and call-notification/cancellation functions are
   deployed; no backend migration is introduced by this patch.
2. Set the build's public Supabase URL/anon key and Paystack public key through
   the normal build environment. Build/install **new Android and iOS binaries**:
   Android needs the channel/photo native plugins, both need the ringback asset.
   The Android version code is bumped; an OTA-only update is insufficient.
3. On two physical Android phones, set a distinctive system ringtone and allow
   call notifications. Repeat calls with caller/callee foreground, background and
   cold-started; check long ringing, answer, decline, caller cancellation,
   timeout, rapid retry, mute/DND and notification permission changes. Confirm
   audio in both directions after answer and no residual ring/notification.
   In particular, confirm the foreground notification path actually sounds on
   the device; push delivery and manufacturer policies vary.
4. Test high-resolution, rotated, HEIC, PNG and low-memory images: gallery and
   camera, crop/pan/filter/save/send, rapid dismissal/reopen, and avatar picker.
   Repeat on iOS and Android; verify output orientation and acceptable quality.
5. Against the real database, test a long, multi-page conversation (including
   identical timestamps, edits, deletes, reactions, reconnects and two devices)
   and compare profile likes/views and ban details with web. Test account switch,
   expired/deleted posts and network failures. Record any RLS/retention limits.
