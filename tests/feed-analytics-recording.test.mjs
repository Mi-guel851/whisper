/**
 * GUARDS FOR FEED ANALYTICS ACTUALLY RECORDING.
 *
 * The bug these guards lock down (2026-10-20): view counts stopped moving for
 * anyone who had been using the feed for a while, on web and native.
 *
 * `public_feed_post_views` is a permanent ledger keyed `(post_id, viewer_id)`.
 * Two later migrations re-created `record_public_feed_impressions` and dropped
 * the `on conflict ... do nothing` that made a repeat view a no-op, replacing it
 * with a 2-second `not exists` window. Two seconds later the same viewer passes
 * that window, hits the primary key, and Postgres aborts the whole insert — so
 * the RPC errors and the client discards the ENTIRE batch, including posts the
 * viewer had never seen. The longer the session, the more of the feed's views
 * vanished.
 *
 * What must stay true:
 *   1. the recorder has the conflict guard back, dedupes the batch, and never
 *      counts an author's view of their own post;
 *   2. the `view_count` trigger is present and the counters are re-derived, so
 *      a row that lands is folded into the number the UI reads;
 *   3. both clients still call the RPC (this is the shared write path) and web
 *      counts a post as viewed when half of whichever is smaller — the card or
 *      the viewport — is on screen. `intersectionRatio` alone is measured
 *      against the card, so a post taller than the phone never reached 0.5 and
 *      was never counted at all.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const migration = read("supabase/migrations/202610200003_feed_analytics_recording.sql");
const feedApi = read("lib/feedApi.ts");
const webFeed = read("app/public-feed/page.tsx");
const nativeScreen = read("whisper-native/screens/feed/PublicFeedScreen.tsx");
const nativeFeed = read("whisper-native/lib/feed.ts");
const nativeEngagement = read("whisper-native/lib/useFeedEngagement.ts");
const nativeAnalytics = read("whisper-native/app/analytics.tsx");
const engagementSeries = read("supabase/migrations/202608200002_author_engagement_series.sql");

/* 1. The recorder: guard restored, batch deduped, owner excluded. */
assert.match(migration, /create or replace function public\.record_public_feed_impressions\(post_ids uuid\[\]\)/);
assert.match(migration, /on conflict \(post_id, viewer_id\) do nothing/);
assert.match(migration, /select array_agg\(distinct id\) into batch from unnest\(post_ids\) as id/);
assert.match(migration, /and p\.author_id <> v_uid/);
assert.match(migration, /batch := batch\[1:200\];/);
assert.match(migration, /grant execute on function public\.record_public_feed_impressions\(uuid\[\]\) to authenticated/);
/* The 2-second window that replaced the guard must not come back: it cannot
   express a uniqueness rule, and it let the duplicate through. */
assert.doesNotMatch(migration, /interval '2 seconds'/);

/* 2. A landing row must move the number the UI renders. */
assert.match(migration, /create or replace function public\.sync_public_feed_view_count\(\)/);
assert.match(migration, /create trigger public_feed_view_count_trigger/);
assert.match(migration, /after insert or delete on public\.public_feed_post_views/);
assert.match(migration, /set view_count = coalesce\(v\.total, 0\)/);
assert.match(migration, /alter publication supabase_realtime add table public\.public_feed_post_views/);
assert.match(migration, /alter publication supabase_realtime add table public\.public_feed_reposts/);

/* 3. Web: the RPC is the write path and its result is applied. */
assert.ok(feedApi.includes('"record_public_feed_impressions"'), "web records through the shared RPC");
assert.ok(feedApi.includes("post_ids: postIds"), "web sends the batch as post_ids");
assert.match(webFeed, /if \(failed\.length\) pendingImpressions\.current\.push\(\.\.\.failed\)/);

/* Web "viewed" no longer means half of anything — 2026-10-20.
 *
 * Half of the smaller of (card, viewport) is a scroll-depth metric wearing the
 * word "view": a reader who opened the feed and read the top of a tall post
 * without scrolling recorded nothing. Opening the feed now counts the page it
 * was given (`recordOpenedPosts`), and scrolling counts anything that lands on
 * screen at all. */
assert.match(webFeed, /const enoughOnScreen =/);
assert.match(webFeed, /entry\.intersectionRect\.height >= 40/);
assert.match(webFeed, /const recordOpenedPosts = useCallback/);
assert.match(webFeed, /if \(entry\.isIntersecting && enoughOnScreen && !state\.viewed\)/);
assert.doesNotMatch(webFeed, /entry\.intersectionRatio >= 0\.5 && !state\.viewed/);

/* 4. Native: same RPC, deduped ids, and a failure left retryable. */
assert.ok(nativeFeed.includes('rpc("record_public_feed_impressions", { post_ids: ids })'),
  "native records through the RPC fallback when the route cannot answer");
assert.match(nativeScreen, /new Set\(viewableItems/);
assert.match(nativeScreen, /impressionsInFlight\.current\.delete\(id\)/);
assert.match(nativeScreen, /view_count: count/);

/* 5. Real time: the numbers move while you look at them, on both clients. */
/* Web subscribes to reposts (the only social counter with no live path before)
   and re-reads the count instead of guessing a delta. */
assert.match(webFeed, /table: "public_feed_reposts"/);
assert.match(webFeed, /const syncRepost = async \(postId: string\) => \{/);
assert.match(webFeed, /const states = await fetchRepostStates\(\[postId\], viewer\);/);
/* The analytics sheet renders the live row, not the snapshot it opened with. */
assert.match(webFeed, /const analyticsPost = useMemo\(/);
assert.match(webFeed, /post=\{analyticsPost\}/);

/* Native now has a realtime path at all — before this it had none. */
assert.match(nativeEngagement, /subscriptionTopic\("feed-social"\)/);
assert.match(nativeEngagement, /table: "public_feed_likes"/);
assert.match(nativeEngagement, /table: "public_feed_reposts"/);
assert.match(nativeEngagement, /const syncRepost = useCallback\(/);
assert.match(nativeScreen, /subscriptionTopic\("feed-views"\)/);
assert.match(nativeScreen, /table: "public_feed_posts"/);
assert.match(nativeScreen, /count <= \(current\.view_count \?\? 0\)/);

/* 6. The analytics screens read the same numbers the recorder moves. */
assert.ok(nativeAnalytics.includes('rpc("whisper_author_engagement", { days: 7 })'));
assert.match(nativeAnalytics, /readAllProfilePostMetrics\(userId, false\)/);
const nativeMetrics = read("whisper-native/lib/profileMetricsCore.ts");
assert.match(nativeMetrics, /select\("id,created_at,view_count,expires_at"\)/);
assert.match(nativeMetrics, /created_at\.lt/);
assert.match(engagementSeries, /from public\.public_feed_post_views pv/);

console.log("feed-analytics-recording: ok");
