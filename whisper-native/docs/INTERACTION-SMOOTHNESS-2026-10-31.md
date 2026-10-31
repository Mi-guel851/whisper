# Activity, public-feed return and drawer interaction repairs

Source changes against main after PR #254. No database migration or new native module is required for this change. A compatible native release must still be built/tested before release; this workspace has no project dependencies, Android toolchain or physical device.

## Findings and changes

| Path | Avoidable work / glitch | Resulting behavior |
| --- | --- | --- |
| Activity segments | One conditional SectionList position reused measurement/offset state for two different row layouts; each switch recreated list elements. Whisper rows added entrance transforms and live backdrop capture. | Alerts and Whispers have independent, persistent virtual lists and scroll positions. Memoized elements survive tab-only switches. The inactive pane skips child updates, drawings, touches and accessibility traversal. Dense rows use theme surfaces and mount in place. |
| Activity while covered | Its realtime effects stayed subscribed after leaving the page, despite screen freezing. | Page-specific subscriptions close on blur. Root badges/pushes remain independent. Focus refresh waits for navigation to settle; reconnect refresh runs only while this page is active. Cached content is already visible. |
| Public Feed → Discover | Discover started trend, people, mutual-count and friend reads on each focus. Global decoded-image purging could run during the pop. | Nonurgent work waits for native transition completion and an idle slot. Discover keeps a 60-second freshness window and existing content on errors/offline returns, cancels pending work on blur, and retries reconnects while focused. Image cleanup runs after transition and is cancelled on return. Native edge-back stays enabled; full-screen pop no longer competes with horizontal feed controls. |
| Drawer drag/release | The panel followed only 35% of the finger's travel. Release waited for JS to start closing. A fixed exit timer held the hit shield longer than necessary. Navigation could mount another screen one frame into the exit. | Drag and scrim follow 1:1 on the UI thread. Release/cancellation immediately settle from the current position, with velocity-adjusted duration and generation checks. JS adopts an already-started gesture close without restarting it. Android Back during cancellation retains the closed target. The hit shield releases on actual completion; destination work starts after exit. |
| Drawer content | Cached question content was replaced by a skeleton on each open, causing layout/paint swaps during travel. Account refresh could also start during entry. | Cached content stays laid out through travel. The live card clock and account/creator reads start after entrance completion. Spinner/pulse work pauses when hidden; cold identity placeholders still have bounded, cleaned-up timers. |
| Feed ranking | View updates repeatedly hashed/datetime-parsed/sorted all retained rows, although counters do not affect the deal. Wall-clock drift could also reorder rows during such an update. | Scores are computed once per row/refresh seed. Counter-only updates reuse scores and ordering; appending a page scores only new rows. The snapshot time stays fixed until the next explicit deal. Invalid dates get a finite fallback. |
| Feed history and retention | Counter broadcasts triggered repeated serialization of the same offline history. Global view events also scanned the entire timeline to find a post. Live prepends could bypass the metadata ceiling. | View-count-only changes reuse the offline snapshot; content/expiry/viewer choices and fresh server timestamps still persist. View lookup uses an ID index. Metadata and impression bookkeeping are bounded at 10,000 IDs. Dense feed rows mount without entrance animations. |

## Thread responsibilities

Drawer travel, scrim, finger tracking and release/cancel animations use Reanimated UI-thread worklets. Native-stack navigation owns the page pop. There is no per-frame JS bridge callback in the drawer drag path; JS receives discrete intent/completion callbacks.

JS still handles React state, requests, parsing, ranking and storage. The new queue holds only nonurgent screen work during native transitions, drawer motion and app backgrounding, then runs one queued job per idle slot. Cancellation removes abandoned work. Native missing-end events have a watchdog; drawer holds release on its animation completion. Calls, auth, push presentation, message delivery and receipts do not use this queue.

This is a code-level reduction of known contention. It is not evidence that JS is never overloaded, or that every device matches X frame/touch latency. Node timings are not phone timings.

## Validation

- 213 selected checks pass across 21 suites, including 19 new cases. The separate long-session script also passes six assertion groups.
- New cases execute the queue, drawer animation state machine, incremental ranker, Discover focus/reconnect callback and history comparison with platform boundaries mocked. They cover 1,000 interrupted transitions/reversals, a cancelled pop, Android Back during drag, background holds, offline/fresh returns, stale callbacks and 10,000 ranking rows.
- In the 10,000-row fixture, counter changes cause zero new datetime parses/ranking scores; appending 30 rows causes 30. Existing rows retain their deal and use the updated row objects.
- Source contracts verify retained notification panes, inactive-pane accessibility/touch gates, UI-only per-frame drag, deferred maintenance and native edge-back configuration.
- Changed TypeScript/TSX syntax and whitespace checks pass. Full TypeScript, React/native rendering, Reanimated compilation, Expo/Gradle and physical-device checks are not available here.
- Broader legacy suites are not claimed as passing: navigation-timing still expects older 100/160/200 ms settings rather than main's existing 120/180/220; feed-cell-memo still expects the pre-ZoomablePhoto cache markup. This change does not alter those timing constants or view-once caching.

## Release verification

Build a release APK with dependencies installed and run full typecheck/tests. Verify repeated Alerts ↔ Whispers switches preserve each list's scroll, selection/hint actions and immediate tap response. Receive an alert while its pane/page is hidden, then return and check fresh data.

On two representative Android phones and an iPhone, repeatedly return from a deep feed to Discover, including aborted edge swipes, predictive back, offline returns, reconnects and rotation. Check horizontal topic/photo controls. Exercise fast drawer open/close, short drags, velocity dismissals, interrupted drags, Back during a drag, links, reduced motion and foreground/background transitions. A reopened drawer must cancel an earlier pending destination rather than navigate unexpectedly.

Profile a 30–60 minute release-build session online and offline with thousands of posts. Capture JS long tasks, UI frame times, touch-to-response latency, heap/native memory and subscription counts using the platform profiler. For a 60 Hz display, assess the 16.7 ms frame budget and long frames above 50 ms. Compare against the previous release; do not infer device performance from the logic tests above.
