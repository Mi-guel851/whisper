# Long-session feed, search and impressions changes

This is a reviewable implementation against main `9bae01c`, with the later PR #253 changes integrated. It is not a deployed release or a measured no-lag guarantee.

Implemented:

- Resource-cache LRU: 96 entries and an estimated 8 MiB serialized UTF-16 payload budget. Disk data survives memory eviction. Completed-read promise retention is removed; age advances and invalidation cancels pending writes.
- Engagement ignores unrelated or inactive-screen events, coalesces concurrent repost reads and retains at most 2,000 recently seeded IDs. Home retains 12 backing rows for its six visible posts. Activity snapshot persistence coalesces over 400 ms.
- Conversation read stamps, haptics and foreground notification suppression respect visibility/foreground state. Inbox identity membership is canonicalized so sorting does not resubscribe. Profile subscription topics are unique.
- Voice setup checks lifecycle generation after audio-mode setup and releases stale players.
- Public Feed uses 30-row network pages and FlashList recycling with a 10,000-post metadata safety ceiling, replacing the 150-post end. This is not an unbounded disk-paged timeline. Older data can still be loaded again through refreshed queries; deep scroll position retention and memory need hardware testing.
- People searches use an indexed, authenticated server RPC across anonymous names instead of the first 120 discovery candidates. Results expose id/name only and exclude blocks in both directions. Query replies are generation-guarded, input debounces at 250 ms, and post pagination uses a synchronous in-flight latch. Existing Top/Latest, topic and media filters remain. The later indexed-search update adds cursor-based people/post pagination, Top/Latest/People/Media/Topics and richer matching; see SEARCH-CHAT-SESSION-2026-10-31.md. This is not full X search parity.
- Ordinary photos have hold previews, full-screen viewing, pinch/double-tap zoom and vertical drag dismissal. View-once media retains its separate claim/protection path. Feed typography has modest hierarchy adjustments; this is not a complete visual redesign.
- Native Home/search and Public Feed retry visible failed impressions while stationary. Web/native failures no longer masquerade as successful recording when storage/auth is unavailable. The migration repairs both ledger triggers, coalesces null counters, restores a duplicate-safe RPC and backfills proven totals without reducing historical numbers.

## Deployment

Apply `supabase/migrations/202610310001_feed_impressions_and_people_search.sql` after the repository's preceding migrations. Deploy the web route/client changes and build/install native. The web deployment requires its existing Supabase service-role configuration. No database migration, production deployment, credentials configuration, or native release was executed here.

## Validation

`tests/session-growth.test.mjs` runs actual cache and engagement logic plus extracted Home/audio setup paths with platform boundaries mocked. It verifies bounded retention after 1,000 cache resources/2,000 inserts, zero work for unrelated events, advancing cache age, invalidation and the audio unmount race.

Eight selected regression files pass: session-growth, cache-hygiene, cache-json-safety, message-store-async, reaction-grouping-scale, verified-cache, feed-search and feed-mixed-search. Search source assertions were updated for server search and the new debounce. `git diff --check` passes.

Dependency installation could not complete because sandbox network permission requests were interrupted. Consequently TypeScript, TSX component/render tests, the full test suite, SQL execution, native builds and visual/device tests have not run. The PR remains ready for review, as requested; the release checks below still need to pass.

## Required follow-up before release

1. Install dependencies and run typecheck, all native tests and web checks. Run migration tests against a disposable database, including author/blocked/guest views, duplicates, concurrent batches and counters.
2. Test media hold/release, pinch/pan, accessibility dismissal and gallery navigation on Android and iOS. Verify view-once media never enters ordinary previews.
3. Test consent revocation, hidden-chat reads, offline retry and account switching.
4. Soak 30–60 minutes with thousands of posts and repeated route transitions. Measure JS/native memory, frame time, touch latency, realtime channels and native-player counts. Do not infer release performance from these logic tests.

Remaining scope: a disk-paged timeline with bounded retained post metadata, full activity-history pagination, comprehensive visual polish and measured X-like interaction parity. These are explicitly not certified by these checks.
