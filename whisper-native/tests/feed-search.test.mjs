/*
 * Public whisper search: the pure rules, and the wiring that makes them apply
 * to every search request, including the table fallback.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  RECENT_SEARCH_LIMIT,
  SEARCH_MAX_CHARS,
  escapeLikePattern,
  filterFallbackRows,
  normalizeSearchQuery,
  parseRecentSearches,
  pushRecentSearch,
  removeRecentSearch,
} from "../lib/feedSearchCore.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const post = (id, body, extra = {}) => ({
  id,
  body,
  topic: null,
  parent_post_id: null,
  author_id: "a",
  ...extra,
});

test("normalizeSearchQuery trims, collapses whitespace and caps the length", () => {
  assert.equal(normalizeSearchQuery("   hello \n\t  world  "), "hello world");
  assert.equal(normalizeSearchQuery("   "), "");
  assert.equal(normalizeSearchQuery("x".repeat(500)).length, SEARCH_MAX_CHARS);
});

test("escapeLikePattern makes % and _ literal, and escapes the escape character itself", () => {
  assert.equal(escapeLikePattern("100%"), "100\\%");
  assert.equal(escapeLikePattern("a_b"), "a\\_b");
  assert.equal(escapeLikePattern("back\\slash"), "back\\\\slash");
  assert.equal(escapeLikePattern("plain words"), "plain words");
});

test("fallback search keeps only matching root posts, case-insensitively", () => {
  const rows = [
    post("1", "Coffee at midnight"),
    post("2", "nothing relevant"),
    post("3", "COFFEE again", { parent_post_id: "1" }),
  ];
  const got = filterFallbackRows(rows, { topic: null, search: "coffee" }).map((row) => row.id);
  assert.deepEqual(got, ["1"], "a reply is never a search result");
});

test("fallback search treats % and _ literally, matching the server", () => {
  const rows = [post("1", "down 100% today"), post("2", "100 percent sure")];
  assert.deepEqual(filterFallbackRows(rows, { topic: null, search: "100%" }).map((r) => r.id), ["1"]);
  const underscore = [post("3", "snake_case"), post("4", "snakecase")];
  assert.deepEqual(filterFallbackRows(underscore, { topic: null, search: "snake_case" }).map((r) => r.id), ["3"]);
});

test("the topic filter applies with or without a search term", () => {
  const rows = [post("1", "a", { topic: "funny" }), post("2", "b", { topic: "deep" })];
  assert.deepEqual(filterFallbackRows(rows, { topic: "funny", search: "" }).map((r) => r.id), ["1"]);
  assert.deepEqual(filterFallbackRows(rows, { topic: "funny", search: "b" }).map((r) => r.id), []);
});

test("an empty search with no topic returns everything, as the feed tab expects", () => {
  const rows = [post("1", "a"), post("2", "b", { parent_post_id: "1" })];
  assert.equal(filterFallbackRows(rows, { topic: null, search: "" }).length, 2);
});

test("recent searches: newest first, de-duplicated case-insensitively, capped", () => {
  let recent = [];
  recent = pushRecentSearch(recent, "Cats");
  recent = pushRecentSearch(recent, "dogs");
  recent = pushRecentSearch(recent, "cats");
  assert.deepEqual(recent, ["cats", "dogs"], "the newest spelling wins and moves to the front");
  for (let index = 0; index < RECENT_SEARCH_LIMIT + 5; index += 1) recent = pushRecentSearch(recent, `q${index}`);
  assert.equal(recent.length, RECENT_SEARCH_LIMIT);
  assert.equal(pushRecentSearch(recent, "   ").length, RECENT_SEARCH_LIMIT, "blank queries are not stored");
});

test("recent searches can be removed by value, ignoring case", () => {
  assert.deepEqual(removeRecentSearch(["Cats", "dogs"], "cats"), ["dogs"]);
});

test("stored recent searches are validated, so corrupt storage yields an empty list", () => {
  assert.deepEqual(parseRecentSearches(null), []);
  assert.deepEqual(parseRecentSearches({ not: "an array" }), []);
  assert.deepEqual(parseRecentSearches(["ok", 7, null, "  ", "fine"]), ["ok", "fine"]);
});

test("the RPC argument is escaped, and the fallback applies the same filter", () => {
  const feed = read("../lib/feed.ts");
  /* Still escaped, now in both readers: `public_feed_search` (the filter-aware
     one) and the five-argument `public_feed_page` every older build calls. The
     escape lives next to each call so neither can silently drop it. */
  assert.match(feed, /p_search: text\.length \? escapeLikePattern\(text\) : null/);
  assert.match(feed, /p_search: search\.length \? escapeLikePattern\(search\) : null/);
  /* The table read applies the text filter first, then the operator tokens —
     with the same predicates as the SQL, over the loaded window. */
  assert.match(feed, /const textMatches = filterFallbackRows\(await withAuthorIdentity\(rawRows\), query\);/);
  assert.match(feed, /hasActiveFilters\(filters\) \? filterRowsLocally\(textMatches, filters\) : textMatches/);
});

test("the feed header search opens the search screen, and the route is registered", () => {
  const feedTab = read("../app/(tabs)/feed.tsx");
  assert.match(feedTab, /accessibilityLabel="Search whispers" onPress=\{\(\) => router\.push\(ROUTES\.FEED_SEARCH\)\}/);
  assert.match(read("../constants/routes.ts"), /FEED_SEARCH: '\/feed-search'/);
});

test("the search screen guards against stale responses and debounces input", () => {
  const screen = read("../app/feed-search.tsx");
  assert.match(screen, /id !== seq\.current \|\| key !== liveKey\.current/);
  assert.match(screen, /DEBOUNCE_MS = 250/);
  assert.match(screen, /searchPosts\(\{ query, sort, topic/);
  assert.doesNotMatch(screen, /DISCOVER/, "search does not navigate to the discover screen");
});

