# Native long-session and force-close audit

This follow-up audits the retained-route lifecycle as well as normal unmounts.
Native-stack freezes inactive screens; freezing React does not release native
players, microphones, subscriptions or decoded image inputs.

## Fixed

1. **Photo filter bitmap pressure.** Every 54px filter tile referenced the full
   editor working image. Tiles now share a lazily prepared source capped at
   256px (the existing Android sampled decoder's minimum), with no full-size
   fallback. A square 2048px RGBA input is roughly 16 MiB; 256px is roughly
   0.25 MiB. This reduces the source budget for concurrent filter renderers;
   actual GPU/native allocations depend on the device. Cancelled/stale thumbnail
   work deletes its own file. Reopening a panel cannot reuse a deleted result;
   the original pick remains owned by its caller. Rejected sticker prefetches
   are also handled.
2. **Hidden voice playback.** A per-chat media scope directly releases native
   playback/listeners on blur/background, independently of React committing a
   frozen screen. Pending audio-mode/load work cannot resurrect a player after
   navigation, including a quick leave/return. Normal notes can be played again
   manually. A claimed view-once note is consumed on scope loss and cannot replay.
   Native subscription removal tolerates an already-destroyed object.
3. **Hidden microphone capture.** Recording uses the same scope. Blur/background
   invalidates pending permission/preparation, stops the sampling timer and
   finalizes active capture. A retained route keeps the result in its existing
   review draft. Stop requests coalesce so blur, manual stop and unmount do not
   finalize the native recorder twice. Unmount still cancels pending startup.
4. **Protected photo lifetime.** Backgrounding closes the viewer once and releases
   its AppState listener. A claim resolving after the chat becomes inactive is
   discarded and its private temporary file released instead of opening later.
5. **Badge history growth.** Verification entries and badge records cap inactive
   history at 4096, with currently observed authors pinned. Releasing observers
   permits eviction. Active expiry checks scan observed authors rather than all
   historical authors every second. Successful authority responses still revoke
   badges; failed reads still preserve confirmed state.
6. **Deferred callback failure.** The nonurgent UI-work queue now isolates sync
   exceptions, rejected promises and throwing thenables, then continues with the
   next idle job. It logs a generic internal warning, not message content. Auth,
   delivery and call operations remain outside this queue.
7. **Native Paste ownership.** Its stop hook was attached to the conversation's
   refresh effect instead of the focused composer. It now stops with the composer,
   preventing a refresh from disabling Paste and a retained input listener from
   outliving its route.
8. **Hidden feed traffic.** Live view-counter channels and their flush timer now
   subscribe on focus and release pending work on blur. Inactive feeds no longer
   retain this channel merely to reject every incoming update.

## Reviewed without a production change

- Tab first-frame work gating, duplicate-tab tap coalescing, transition watchdogs,
  deferred-job cancellation and native-stack freezing.
- Conversation/feed/profile virtualization, feed history/window limits, image
  preparation before native upload, sequential gallery preparation and compressed
  feed image budgets. No blanket image-cache purge was introduced.
- Offline cache memory/byte limits, SQLite serialization/transaction rollback,
  transcript cursor paging, protected-media exclusion and retryable storage failure.
- Auth restoration, account-owned preferences and offline reconnect. Existing
  tests confirm transport/service failures preserve sessions; only a definitive
  server rejection or explicit sign-out ends one. No auth/data clearing was added.
- Identity batching/caps, shared verification clocks, inbox/typing channel recovery,
  message receipts, call deadlines/audio routing, and prior media/privacy fixes.

The session-growth fixture received the focus/context adapters needed by the
current lifecycle implementation, retaining its existing private-store mocks.
It executes cache, engagement, Home growth and audio unmount checks. Private
SQLite behaviour is covered separately with real SQLite tests.

## Validation and release

175 interaction/media regressions plus 40 storage/auth/growth checks pass
(215 selected runner checks). Native TypeScript passes. New tests exercise
20,000 badge authors, 10,000 media-scope cycles, native player release without
unmount, pending audio/permission races, retained recording drafts, single native
finalization, lazy filter thumbnail ownership and focused feed subscription cleanup.

All changes are TypeScript/JS and use native modules already in runtime 1.3.5.
No new native dependency/module, SQL migration, Edge Function or production
in-app diagnostic panel is added. Merge PR #303, then release an OTA for a
matching installed runtime or include these commits in the next APK.

This is a source/automated audit, not measured Android heap/frame profiling or
an APK build. It does not establish that every phone/model is free of native
OOM, GPU/driver issues or crashes. Release acceptance needs a sustained 30-minute
chat/feed/profile session with repeated photo selection, filters/crops, voice
recording/playback, navigation, background/resume and network changes. Confirm
stable memory/frame pacing and inspect any existing crash reporting if a force
close recurs. A native process kill cannot be caught by a React error boundary.
