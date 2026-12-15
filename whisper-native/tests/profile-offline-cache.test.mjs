import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const feed = read("../lib/feed.ts");
const profile = read("../screens/profile/ProfileScreen.tsx");
const metrics = read("../lib/profileMetrics.ts");

test("the profile timeline is written to the offline cache and hydrated before the network read", () => {
  assert.match(feed, /profile:posts:v1:\$\{authorId\}:\$\{limit\}/);
  assert.match(feed, /export async function readCachedMyPosts\(/);
  assert.match(feed, /cached<FeedPost\[\]>\(\{[\s\S]*?loader: \(\) => fetchMyPostsLive\(authorId, limit\)/);
  assert.match(profile, /const cached = await readCachedMyPosts\(id, 40\)/);
  assert.ok(
    profile.indexOf("readCachedMyPosts(id, 40)") < profile.indexOf("await fetchMyPosts(id, 40)"),
    "the cached page must paint before the request"
  );
});

test("profile metrics are cached, and a failed all-null read cannot poison the cache", () => {
  assert.match(metrics, /key: `profile:metrics:v1:\$\{authorId\}`/);
  assert.match(metrics, /shouldWrite: \(value\) => Object\.values\(value\)\.some\(\(count\) => count !== null\)/);
});
