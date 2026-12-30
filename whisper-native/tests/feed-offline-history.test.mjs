import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { test } from "node:test";
import { loadStripped } from "./helpers/load-stripped.mjs";
import { renderableFeedRows } from "../lib/feedRows.ts";
import { pendingFeedLikes } from "../lib/feedPendingCore.ts";

const post = (id, extra = {}) => ({ id: String(id), author_id: "author", body: "A whisper", whisper_link: "", created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString(), like_count: 5, viewer_liked: false, ...extra });
function history() {
  const data = new Map();
  const api = loadStripped(new URL("../lib/feedOfflineStore.ts", import.meta.url), {
    "./storage": { kvGet: key => data.get(key), kvSet: (key, value) => data.set(key, value), kvDelete: key => data.delete(key), kvKeys: prefix => [...data.keys()].filter(key => key.startsWith(prefix)) },
    "./feedRows": { renderableFeedRows },
  }, ["readFeedHistoryPage", "writeFeedHistory", "removeFeedHistory", "offlineFeedRows", "OFFLINE_FEED_MAX_BYTES", "OFFLINE_FEED_MAX_AGE_MS"]);
  return { ...api, data };
}

test("history survives a cold open as 30-row pages with a 300-row ceiling", () => {
  const api = history(), at = Date.now();
  api.writeFeedHistory("for-you:a", "a", Array.from({ length: 400 }, (_, i) => post(i)), at);
  const first = api.readFeedHistoryPage("for-you:a", "a");
  assert.equal(first.rows.length, 30); assert.equal(first.total, 300); assert.equal(first.at, at);
  const ids = Array.from({ length: 10 }, (_, page) => api.readFeedHistoryPage("for-you:a", "a", page * 30).rows).flat().map(row => row.id);
  assert.equal(new Set(ids).size, 300); assert.equal(ids.at(-1), "299");
  assert.equal(api.readFeedHistoryPage("for-you:a", "a", 300).rows.length, 0);
});

test("query/account isolation and sign-out eviction preserve another account", () => {
  const api = history();
  api.writeFeedHistory("a:for-you", "a", [post("one")], Date.now());
  api.writeFeedHistory("a:search", "a", [post("two")], Date.now());
  api.writeFeedHistory("b:for-you", "b", [post("three")], Date.now());
  assert.equal(api.readFeedHistoryPage("missing", "a"), null);
  assert.equal(api.readFeedHistoryPage("a:for-you", "b"), null);
  assert.equal(api.readFeedHistoryPage("a:for-you", "a").rows[0].id, "one");
  api.removeFeedHistory("a");
  assert.equal(api.readFeedHistoryPage("a:search", "a"), null);
  assert.equal(api.readFeedHistoryPage("b:for-you", "b").rows[0].id, "three");
});

test("expired/pending rows and sensitive runtime fields never persist", () => {
  const api = history();
  api.writeFeedHistory("q", "a", [post("gone", { expires_at: new Date(0).toISOString() }), post("pending-a"), post("failed", { send_state: "failed" }), post("safe", { openUri: "secret-photo", imageUris: ["secret"], access_token: "secret" })], Date.now());
  const saved = api.readFeedHistoryPage("q", "a");
  assert.deepEqual(Array.from(saved.rows, row => row.id), ["safe"]);
  assert.ok([...api.data.values()].every(raw => !raw.includes("secret")));
});

test("stale history expires and offline writes do not freshen its server timestamp", () => {
  const api = history(), at = Date.now();
  api.writeFeedHistory("q", "a", [post("one")], at);
  api.writeFeedHistory("q", "a", [post("two")], at);
  assert.equal(api.readFeedHistoryPage("q", "a").at, at);
  assert.equal(api.readFeedHistoryPage("q", "a", 0, at + 8 * 86400000), null);
});

test("snapshot budgets bound bytes and query count even with huge previews", () => {
  const api = history();
  for (let i = 0; i < 10; i++) api.writeFeedHistory("q" + i, "a", Array.from({ length: 100 }, (_, n) => post(n, { image_preview: "x".repeat(30000) })), Date.now());
  assert.ok(api.data.size <= 4);
  assert.ok([...api.data.values()].reduce((sum, raw) => sum + raw.length * 2, 0) <= api.OFFLINE_FEED_MAX_BYTES);
  assert.ok([...api.data.values()].every(raw => raw.length * 2 <= 1024 * 1024));
});

test("deletes and blocks evict all matching snapshots before an offline reopen", () => {
  const api = history();
  for (const query of ["q", "search"]) api.writeFeedHistory(query, "a", [post("one"), post("two", { author_id: "blocked" }), post("three")], Date.now());
  api.removeFeedHistory("a", { postId: "one" }); api.removeFeedHistory("a", { authorId: "blocked" });
  for (const query of ["q", "search"]) assert.deepEqual(Array.from(api.readFeedHistoryPage(query, "a").rows, row => row.id), ["three"]);
});

test("pending likes restore exactly once from server state and stay account scoped", () => {
  const intent = (ownerId, targetId, desired) => ({ ownerId, targetId, desired, kind: "feed.like" });
  const rows = [post("one"), post("two", { viewer_liked: true, like_count: 8 })];
  const queued = [intent("a", "one", true), intent("a", "two", false), intent("b", "one", false)];
  const first = pendingFeedLikes(rows, queued, "a");
  assert.deepEqual(first.map(value => [value.postId, value.liked, value.count]), [["one", true, 6], ["two", false, 7]]);
  assert.deepEqual(pendingFeedLikes(rows, queued, "a"), first);
  assert.equal(pendingFeedLikes(rows, queued, null).length, 0);
});

test("a failed relationship read stays unknown instead of clearing the offline Friends filter", async () => {
  const error = { code: "NETWORK", message: "Network request failed" };
  const api = loadStripped(new URL("../lib/friends.ts", import.meta.url), {
    "./feed": { apiBase: () => "" }, "./errors": { safeErrorMessage: () => "Unavailable" },
    "./offlineCache": { cacheKey: (...parts) => parts.join(":"), peekCacheSync: () => null },
    "./supabase": { authRequest() {}, supabase: { from: table => ({ select: () => {
      const result = Promise.resolve(table === "friends" ? { data: null, error } : { data: [], error: null });
      return { eq: () => result, or: () => result };
    } }) } },
  }, ["fetchRelatedUserIds"]);
  await assert.rejects(api.fetchRelatedUserIds("a"), failure => failure === error);
});

test("the real feed load callback pages offline history without requesting the network", async () => {
  const api = history(); api.writeFeedHistory("q", "a", Array.from({ length: 80 }, (_, i) => post(i)), Date.now());
  const source = readFileSync(new URL("../screens/feed/PublicFeedScreen.tsx", import.meta.url), "utf8");
  const start = source.indexOf("  const load = useCallback(");
  const end = source.indexOf("\n  /**", start);
  const state = { publishRevision: { current: 0 }, postsRef: { current: [] }, postsQueryRef: { current: "q" }, feedRequest: { current: 0 }, queryKeyRef: { current: "q" }, offsetRef: { current: 0 } };
  let offset = 0, more = false, shown = [];
  const context = vm.createContext({ ...state, useCallback: fn => fn, beginObserveTiming: () => 0, feedCacheKey: "q", historyOwner: "a", userId: "a", showToast: assert.fail, offset: 0, query: {}, search: "", topic: null,
    canApplyFeedReset: (before, after) => before === after, readFeedHistoryPage: api.readFeedHistoryPage, readCache: assert.fail,
    FEED_PAGE_SIZE: 30, recommendationCursor: { current: null }, fetchRecommendedFeedPage: assert.fail, offlineFeedRows: api.offlineFeedRows, OFFLINE_FEED_MAX_AGE_MS: api.OFFLINE_FEED_MAX_AGE_MS, renderableFeedRows, isOnline: () => false, seed() {}, markSaved: assert.fail, fetchFeedPage: assert.fail,
    setPostsQueryKey() {}, setPosts: rows => { shown = rows; }, setFirstPaint() {}, setSkeletonScreen() {}, setHistoryAt() {}, setLoading() {}, setRefreshing() {}, setLoadingMore() {}, setPageError() {},
    setOffset: value => { offset = value; state.offsetRef.current = value; }, setHasMore: value => { more = value; },
    applyRows: rows => { state.postsRef.current = [...state.postsRef.current, ...rows]; shown = state.postsRef.current; },
  });
  vm.runInContext(stripTypeScriptTypes(source.slice(start, end)) + "\nglobalThis.load = load;", context);
  await context.load(); assert.equal(shown.length, 30); assert.equal(offset, 30); assert.equal(more, true);
  // A cold offline launch can already have the first page from the synchronous
  // seed. Reset must still establish the pagination cursor for that page.
  context.offset = 0; state.offsetRef.current = 0;
  vm.runInContext(stripTypeScriptTypes(source.slice(start, end)).replace("const load =", "globalThis.load ="), context);
  await context.load(); assert.equal(offset, 30); assert.equal(more, true);
  context.offset = offset; state.offsetRef.current = offset;
  // The synchronous offset ref carries the cursor into the next page load.
  vm.runInContext(stripTypeScriptTypes(source.slice(start, end)).replace("const load =", "globalThis.load ="), context);
  await context.load({ reset: false }); assert.equal(shown.length, 60); assert.equal(offset, 60);
});
