/**
 * GUARDS FOR THE IMPRESSION ROUTE — analytics that records without SQL.
 *
 * The recorder function on this project lost its `on conflict ... do nothing`,
 * so the second view of any post raises 23505, Postgres aborts the insert, and
 * the client discards the whole batch. Fixing that needs a migration, and until
 * it is applied every counter sits at zero.
 *
 * `/api/feed/view` is the fix that needs no SQL: it writes the same ledger rows
 * with the service role using `ignoreDuplicates` — a real ON CONFLICT DO NOTHING
 * — and reads the totals back from the post rows the database's trigger already
 * keeps. It is correct on a database with the fix, with the broken function, or
 * with no function at all.
 *
 * What must stay true:
 *   1. identity comes from the session, never the body;
 *   2. an author never counts their own view, and an expired post never counts;
 *   3. the insert is deduplicated by the ledger's own key;
 *   4. a missing ledger table degrades to "no counts" loudly, never to an
 *      inflated counter;
 *   5. both clients call it first, with the RPC kept as the fallback.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const route = read("app/api/feed/view/route.ts");
const feedApi = read("lib/feedApi.ts");
const nativeFeed = read("whisper-native/lib/feed.ts");
const nativeScreen = read("whisper-native/screens/feed/PublicFeedScreen.tsx");
const migration = read("supabase/migrations/202610200003_feed_analytics_recording.sql");

/* 1. The viewer is the session's user. A body field must never be believed. */
/* 2026-10-20: the token is sliced inline (`authHeader.slice("Bearer ".length)`)
   because the same route now serves guests. The contract is unchanged — the
   identity comes from the verified token, never from the request body. */
assert.ok(route.includes("auth.getUser("), "identity comes from a verified token");
assert.ok(route.includes('authHeader.slice("Bearer ".length)'), "…the one in the Authorization header");
assert.ok(!/body\??\.(userId|viewerId|user_id)/.test(route), "the route never reads an identity from the body");

/* 2. The two rules the old RPC enforced. */
assert.ok(route.includes("row.author_id !== who.id"), "an author does not count toward their own post");
assert.ok(route.includes("new Date(row.expires_at).getTime() > Date.now()"), "an expired post is not counted");
assert.ok(route.includes('.eq("hidden", false)'), "a hidden post is not counted");
assert.ok(route.includes('from("public_feed_reports")') && route.includes('from("blocked_users")'), "viewer-specific exclusions apply even to direct count requests");

/* 3. Deduplicated by the ledger's key, not by a guessed time window. */
assert.ok(route.includes('ignoreDuplicates: true'), "the insert is ON CONFLICT DO NOTHING");
assert.ok(route.includes('onConflict: "post_id,viewer_id"'), "…on the ledger's own primary key");
assert.ok(!route.includes("interval '2 seconds'"), "no time-window pretending to be uniqueness");

/* 4. A missing ledger is loud and refuses to inflate the counter. */
assert.ok(route.includes("missingTable(insertError)"), "a missing table is detected");
assert.ok(route.includes('return NextResponse.json({ counts: [] })'), "…and reports no counts rather than guessing");

/* 5. Both clients call the route first and keep the RPC as the fallback. */
assert.ok(feedApi.includes('fetch("/api/feed/view"'), "web posts to the route");
assert.ok(feedApi.includes('supabase.rpc("record_public_feed_impressions"'), "web keeps the RPC fallback");
assert.ok(
  feedApi.indexOf('fetch("/api/feed/view"') < feedApi.indexOf('supabase.rpc("record_public_feed_impressions"'),
  "the route is tried before the RPC"
);
assert.ok(nativeFeed.includes("`${apiBase()}/api/feed/view`"), "native posts to the same route");
assert.ok(nativeFeed.includes('supabase.rpc("record_public_feed_impressions"'), "native keeps the RPC fallback");
assert.ok(
  nativeFeed.indexOf("/api/feed/view") < nativeFeed.indexOf('supabase.rpc("record_public_feed_impressions"'),
  "native tries the route first"
);
assert.ok(nativeScreen.includes("await recordFeedImpressions(ids)"), "the screen records through the helper");

/* 6. The migration no longer assumes the ledger exists — a deployment that
      skipped the earlier one still ends up with a working recorder. */
assert.ok(migration.includes("create table if not exists public.public_feed_post_views"));
assert.ok(migration.includes("add column if not exists view_count integer not null default 0"));
assert.ok(migration.includes('create policy "Users can view own feed impressions"'));

/* 7. Native counts a tall card too: the threshold is measured against the item,
      so it has to be low enough for a card taller than the screen. */
assert.ok(nativeScreen.includes("itemVisiblePercentThreshold: 35"), "native counts a card taller than the phone");
assert.ok(nativeScreen.includes("minimumViewTime: 450"), "…and still requires a pause");

console.log("feed-impression-route: ok");
