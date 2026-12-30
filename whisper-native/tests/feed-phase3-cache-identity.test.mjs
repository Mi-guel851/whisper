import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { test } from "node:test";
import { loadStripped } from "./helpers/load-stripped.mjs";
import { renderableFeedRows } from "../lib/feedRows.ts";

/**
 * PHASE 3 FEED — one persisted copy, parse once, parallel refresh,
 * home-preview TTL, identity in the RPC with client-hydration fallback.
 */

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const screen = read("../screens/feed/PublicFeedScreen.tsx");
const feedLib = read("../lib/feed.ts");
const cacheLib = read("../lib/offlineCache.ts");
const migration = read("../../supabase/migrations/202612310001_feed_identity_in_rpc.sql");

const post = (id, extra = {}) => ({
  id: String(id), author_id: "author", body: "A whisper", whisper_link: "",
  created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 86400000).toISOString(),
  like_count: 5, viewer_liked: false, ...extra,
});

function history() {
  const data = new Map();
  const api = loadStripped(new URL("../lib/feedOfflineStore.ts", import.meta.url), {
    "./storage": {
      kvGet: (key) => data.get(key) ?? null,
      kvSet: (key, value) => data.set(key, value),
      kvDelete: (key) => data.delete(key),
      kvKeys: (prefix) => [...data.keys()].filter((key) => key.startsWith(prefix)),
    },
    "./feedRows": { renderableFeedRows },
  }, ["readFeedHistoryPage", "writeFeedHistory", "removeFeedHistory", "hasFeedHistory"]);
  return { ...api, data };
}

test("the 300-row blob is parsed once: repeat reads and offline pages reuse it", () => {
  const api = history();
  api.writeFeedHistory("q", "a", Array.from({ length: 300 }, (_, i) => post(i)), Date.now());
  const first = api.readFeedHistoryPage("q", "a");
  const again = api.readFeedHistoryPage("q", "a");
  const page2 = api.readFeedHistoryPage("q", "a", 30);
  /* Same row objects, not re-parsed copies — seed, load paint, reload
     probe and offline pagination all share the one parse. */
  assert.equal(again.rows[0], first.rows[0]);
  assert.equal(page2.rows[0].id, "30");
  assert.equal(api.readFeedHistoryPage("q", "a", 60).rows[0].id, "60");
  /* A changed blob is a new snapshot, never a stale memo hit. */
  api.writeFeedHistory("q", "a", [post("fresh")], Date.now());
  assert.equal(api.readFeedHistoryPage("q", "a").rows[0].id, "fresh");
  /* Removal invalidates the memo. */
  api.removeFeedHistory("a", { postId: "fresh" });
  assert.ok(!api.readFeedHistoryPage("q", "a").rows.some((row) => row.id === "fresh"));
});

test("memoised rows still expire on schedule", () => {
  const api = history();
  const now = Date.now();
  api.writeFeedHistory("q", "a", [
    post("short", { expires_at: new Date(now + 60_000).toISOString() }),
    post("long"),
  ], now);
  assert.deepEqual(
    Array.from(api.readFeedHistoryPage("q", "a", 0, now).rows, (row) => row.id),
    ["short", "long"],
  );
  assert.deepEqual(
    Array.from(api.readFeedHistoryPage("q", "a", 0, now + 61_000).rows, (row) => row.id),
    ["long"],
  );
});

test("hasFeedHistory probes the envelope without parsing rows", () => {
  const api = history();
  assert.equal(api.hasFeedHistory("q", "a"), false);
  api.writeFeedHistory("q", "a", [post("one")], Date.now());
  assert.equal(api.hasFeedHistory("q", "a"), true);
  assert.equal(api.hasFeedHistory("q", "b"), false, "owner-scoped");
  assert.equal(api.hasFeedHistory("q", "a", Date.now() + 8 * 86400000), false, "max age honoured");
  assert.match(screen, /hasFeedHistory\(feedCacheKey, historyOwner\)/);
});

test("eviction reads touched stamps without parsing other blobs; foreign blobs are dropped", () => {
  const api = history();
  /* Envelope-shaped but unparseable beyond the header: eviction must not
     need (or attempt) a full parse of it to write another query. */
  api.data.set("whisper-feed-history:v1:corrupt",
    `{"owner":"a","at":${Date.now()},"touched":${Date.now()},"rows":[not json`);
  api.data.set("whisper-feed-history:v1:foreign", "hello");
  api.writeFeedHistory("q", "a", [post("one")], Date.now());
  assert.equal(api.readFeedHistoryPage("q", "a").rows[0].id, "one");
  assert.ok(!api.data.has("whisper-feed-history:v1:foreign"), "foreign blob deleted");
  assert.equal(api.readFeedHistoryPage("corrupt", "a"), null);
});

test("the screen persists ONE copy: no dual first-page writes, legacy migrated then dropped", () => {
  assert.doesNotMatch(screen, /writeCache\(queryKey/);
  assert.doesNotMatch(screen, /writeCache\(publicKey/);
  assert.doesNotMatch(screen, /publicFeedCacheKeyRef|defaultFeedCacheKeyRef|snapshotWork/);
  /* Legacy copy is read only as the empty-history upgrade seed... */
  assert.match(screen, /if \(history\?\.rows\.length\) return \{ rows: history\.rows/);
  assert.match(screen, /peekCacheSync<FeedPost\[\]>\(cacheKey\("public-feed:v4"/);
  /* ...migrated into history only while history is still empty (a fresher
     network snapshot is never overwritten), then both prefixes dropped. */
  assert.match(screen, /!readFeedHistoryPage\(defaultFeedCacheKey, historyOwner\)\?\.rows\.length/);
  assert.match(screen, /writeFeedHistory\(defaultFeedCacheKey, historyOwner, legacy, legacyAt\)/);
  assert.match(screen, /dropCachePrefix\(cacheKey\("feed:v2", historyOwner\) \+ ":"\)/);
  assert.match(screen, /dropCachePrefix\(cacheKey\("public-feed:v4", historyOwner\) \+ ":"\)/);
  /* The one write path that remains is the history effect. */
  assert.match(screen, /writeFeedHistory\(feedCacheKey, historyOwner, historyRows, historyAt\)/);
});

test("load starts the network before the cache paint and never gates on a legacy cache read", () => {
  const start = screen.indexOf("  const load = useCallback(");
  const load = screen.slice(start, screen.indexOf("\n  /**", start));
  const networkAt = load.indexOf("const network = isOnline()");
  const paintAt = load.indexOf("const history = readFeedHistoryPage(feedCacheKey, historyOwner)");
  assert.ok(networkAt >= 0 && paintAt > networkAt, "fetch starts before cache paint");
  assert.doesNotMatch(load, /readCache</, "no serial legacy cache read in load");
  assert.match(load, /const \[page, newer\] = await network;/);
  /* Offline still pages the archive with cursor/hasMore initialised. */
  assert.match(load, /if \(!network\) \{/);
  assert.match(load, /readFeedHistoryPage\(feedCacheKey, historyOwner, reset \? 0 : nextOffset\)/);
});

test("cached() starts the loader in parallel with the cache read when online", () => {
  const start = cacheLib.indexOf("export async function cached");
  const body = cacheLib.slice(start, cacheLib.indexOf("\n/**", start));
  assert.ok(body.indexOf("startLoad()") < body.indexOf("await readCache"),
    "loader starts before the cache read is awaited");
  assert.match(body, /!cacheOnly && isOnline\(\) \? startLoad\(\) : null/);
  assert.match(body, /if \(!loadPromise && usable\)/, "known-offline still skips the request");
});

test("home preview has a max age on every read path", () => {
  const preview = read("../lib/homePreview.ts");
  const home = read("../app/(tabs)/feed.tsx");
  const prefetch = read("../lib/prefetch.ts");
  assert.match(preview, /export const HOME_PREVIEW_MAX_AGE_MS = 24 \* 60 \* 60 \* 1000;/);
  assert.match(home, /maxAgeMs: HOME_PREVIEW_MAX_AGE_MS/);
  assert.match(home, /seed\.age <= HOME_PREVIEW_MAX_AGE_MS/);
  assert.match(prefetch, /maxAgeMs: HOME_PREVIEW_MAX_AGE_MS/);
  /* The resource hook honours it for seed, reseed and fallback alike. */
  assert.match(cacheLib, /maxAgeMs\?: number;/);
  assert.match(cacheLib, /entry\.age <= maxAgeMs/);
});

test("identity-resolved rows skip the hydration waterfall and keep anonymity", async () => {
  const start = feedLib.indexOf("async function withAuthorIdentity");
  const source = stripTypeScriptTypes(feedLib.slice(start, feedLib.indexOf("\nexport type FeedSort", start)));
  const context = vm.createContext({
    renderableFeedRows,
    supabase: { from: () => assert.fail("no table query for resolved rows"), rpc: () => assert.fail("no rpc for resolved rows") },
  });
  vm.runInContext(`${source}\nglobalThis.withAuthorIdentity = withAuthorIdentity;`, context);
  const named = post("named", {
    is_anonymous: false, identity_resolved: true,
    author_username: "miguel", author_display_name: "Miguel", author_avatar_url: "https://x/y.png",
    additional_image_previews: ["p1"],
  });
  const anon = post("anon", {
    is_anonymous: true, identity_resolved: true,
    author_username: "leak", author_display_name: "Leak", author_avatar_url: "https://x/z.png",
  });
  const rows = await context.withAuthorIdentity([named, anon]);
  assert.equal(rows[0], named, "resolved named row passes through untouched");
  assert.equal(rows[1].author_username, null);
  assert.equal(rows[1].author_display_name, null);
  assert.equal(rows[1].author_avatar_url, null);
});

test("client probes the identity RPC and falls back to old RPC + hydration when unapplied", () => {
  assert.match(feedLib, /supabase\.rpc\("public_feed_search_v2", rpcArgs\(query, limit, offset\)\)/);
  assert.match(feedLib, /identityRpcAvailable = false;/);
  assert.match(feedLib, /202612310001_feed_identity_in_rpc\.sql/);
  /* The old paths remain, in order, behind the probe. */
  const v2 = feedLib.indexOf('rpc("public_feed_search_v2"');
  const search = feedLib.indexOf('rpc("public_feed_search", rpcArgs');
  const page = feedLib.indexOf('rpc("public_feed_page", legacyRpcArgs');
  assert.ok(v2 >= 0 && search > v2 && page > search);
  assert.match(feedLib, /MANUAL APPLY/);
});

test("migration: identity gated on non-anonymous posts, definer-safe, granted, no photo paths", () => {
  assert.match(migration, /create or replace function public\.public_feed_search_v2\(/);
  assert.match(migration, /create or replace function public\.feed_public_rows\(p_ids uuid\[\], p_anonymous boolean default false\)/);
  assert.match(migration, /security definer/);
  assert.match(migration, /set search_path = pg_catalog, public/);
  assert.match(migration, /grant execute on function public\.public_feed_search_v2\(.*\) to authenticated;/);
  assert.match(migration, /grant execute on function public\.feed_public_rows\(uuid\[\], boolean\) to anon, authenticated;/);
  assert.match(migration, /revoke all on function public\.public_feed_search_v2\(.*\) from public;/);
  /* Identity only where the author chose it; display name via the same
     btrim/nullif projection as public_feed_display_names. */
  assert.match(migration, /coalesce\(p\.is_anonymous, true\) = false/);
  assert.match(migration, /nullif\(btrim\(pr\.display_name\), ''\)/);
  assert.match(migration, /'identity_resolved', true/);
  assert.match(migration, /'author_verified', public\.membership_badge_type\(p\.author_id\) is not null/);
  assert.match(feedLib, /typeof row\.author_verified === "boolean"/);
  assert.match(migration, /true as identity_resolved/);
  /* Gallery previews only — storage paths never leave the server. */
  assert.doesNotMatch(migration, /\b(?:ph|p)\.image_path\b/);
  /* Ranking order preserved through the wrapper. */
  assert.match(migration, /with ordinality as s\(/);
  assert.match(migration, /order by s\.ord;/);
});
