/**
 * GUARDS FOR REPOSTS AND QUOTES LANDING ON THE POST THAT WAS ACTED ON.
 *
 * Two separate defects, reported together as "repost and quote don't actually
 * repost or quote the post" (2026-10-20):
 *
 * 1. QUOTE. The web feed's composer attaches the quoted post to the draft, and
 *    `/api/coins/feed-post` reads `body.quotePostId` to write
 *    `public_feed_posts.quote_post_id`. `publishPost` never put that field on the
 *    wire, so every web quote was stored with `quote_post_id = null`: the quote
 *    appeared as an ordinary post, with no embed and no link back. Native has
 *    always sent it — which is why the two platforms disagreed.
 *
 * 2. REPOST. `lib/feedLocal` keeps a device mirror for databases without
 *    `public_feed_reposts`. Hydration OR-ed the mirror with the server
 *    (`states.mine.has(id) || localReposted(id)`) and only ever filled keys that
 *    were `undefined`. So a stale mirror entry — or a first hydration that ran
 *    before the session id was known — left a post reading "Reposted" with no
 *    row behind it. The next tap then took the undo branch: a DELETE of nothing,
 *    which reports success while inserting nothing. The repost never registered,
 *    on any device but that one.
 *
 * The fix, and what these guards hold:
 *   - the quote id is sent, and the route stores it;
 *   - when the repost table answers, its rows are the truth and the mirror is
 *     repaired to match — the mirror is only authoritative pre-migration;
 *   - a write that stores no row is a failure, not a silent success (`.select()`
 *     makes an RLS no-op visible, in both clients);
 *   - the objects the clients probe are re-asserted by migration, so a
 *     deployment that skipped the original one stops degrading to device-local.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const webFeed = read("app/public-feed/FeedClient.tsx");
const feedApi = read("lib/feedApi.ts");
const nativeFeed = read("whisper-native/lib/feed.ts");
const nativeEngagement = read("whisper-native/lib/useFeedEngagement.ts");
const route = read("app/api/coins/feed-post/route.ts");
const migration = read("supabase/migrations/202610200003_feed_analytics_recording.sql");

/* 1. The quote travels: composer -> request body -> server column. */
assert.match(webFeed, /quotePostId: draft\.quotePostId \?\? null,/);
assert.match(route, /const quotePostId =\s*\n\s*!isReply && typeof body\?\.quotePostId === "string"/);
assert.match(route, /if \(quoteSnapshot\) insertBody\.quote_post_id = quoteSnapshot\.id;/);
assert.match(route, /That whisper is gone, so it can't be quoted\./);
/* A deployment without quote persistence must refund the post instead of
   publishing an ordinary post with the quote silently missing. */
assert.match(route, /if \(wantsQuote && isMissingColumn\(result\.error\)\) quoteUnsupported = true;/);
assert.match(route, /if \(quoteUnsupported\) \{/);
assert.doesNotMatch(route, /attempt\.note === "unquoted"/);
assert.ok(route.includes("Quotes aren't available on this server yet. You have not been charged."));

/* The optimistic row and the embed already carried the reference; the wire was
   the only broken link. */
assert.match(webFeed, /quote_post_id: draft\.quotePostId \?\? null,/);
assert.match(webFeed, /const quoted = postsRef\.current\.find\(\(post\) => post\.id === draft\.quotePostId\) \?\? null;/);

/* 2. Web repost hydration: server truth wins, mirror repaired. */
assert.match(feedApi, /export function areRepostsAvailable\(\)/);
assert.match(webFeed, /const serverTruth = areRepostsAvailable\(\) === true && Boolean\(myIdRef\.current\);/);
assert.match(webFeed, /if \(serverTruth\) next\[id\] = states\.counts\[id\] \?\? 0;/);
assert.match(webFeed, /const mine = serverTruth \? states\.mine\.has\(id\) : false;/);
assert.match(webFeed, /if \(serverTruth\) confirmServerRepost\(id, mine\);/);
/* The stale-mirror pattern that caused the wrong toggle branch is gone. */
assert.doesNotMatch(webFeed, /states\.mine\.has\(id\) \|\| localReposted\(id\)/);

/* 3. A write that stored nothing is a failure — both clients read the rows back. */
assert.match(feedApi, /\.insert\(\{ post_id: postId, user_id: myId \}\)\s*\n\s*\.select\("post_id"\)/);
assert.match(feedApi, /if \(!currentlyReposted && stored === 0\) \{/);
assert.match(nativeFeed, /\.insert\(\{ post_id: postId, user_id: myId \}\)\.select\("post_id"\)/);
assert.match(nativeFeed, /if \(stored === 0\) \{[\s\S]*?const check = await supabase\.from\("public_feed_reposts"\)[\s\S]*?Boolean\(check\.data\) !== desired[\s\S]*?That repost didn't save\. Try again\./);

/* 4. Native hydration: same server-truth rule as web. */
assert.match(nativeEngagement, /const serverTruth = areRepostsAvailable\(\) === true && Boolean\(viewerId\);/);
assert.match(nativeEngagement, /repostsInFlight\.current\.delete\(post\.id\)/);
assert.match(nativeEngagement, /if \(serverTruth\) confirmServerRepost\(row\.id, mine\);/);
assert.doesNotMatch(nativeEngagement, /next\[row\.id\] === undefined && states\.mine\.has\(row\.id\)/);

/* 5. The objects are re-asserted so the fallback stops being reached. */
assert.match(migration, /create table if not exists public\.public_feed_reposts/);
assert.match(migration, /add column if not exists quote_post_id uuid/);
assert.match(migration, /grant select, insert, delete on public\.public_feed_reposts to authenticated/);
assert.match(migration, /create policy "Users can repost feed posts" on public\.public_feed_reposts/);

console.log("feed-repost-quote-persistence: ok");
