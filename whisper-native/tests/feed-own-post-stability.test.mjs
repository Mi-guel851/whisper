import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const ownPosts = await import("../lib/ownPosts.ts");

test("a just-published row holds automatic refresh for a short grace window", () => {
  ownPosts.resetOwnPostRecencyForTests();
  assert.equal(ownPosts.hasRecentOwnPost(), false);
  ownPosts.emitOwnPostEvent({ kind: "optimistic", post: { id: "pending-test" } });
  assert.equal(ownPosts.hasRecentOwnPost(), true);
  assert.equal(ownPosts.hasRecentOwnPost(0), false, "the window is bounded");
  ownPosts.resetOwnPostRecencyForTests();
});

test("a feed reset keeps pending own rows above the server page", () => {
  const feed = read("../screens/feed/PublicFeedScreen.tsx");
  assert.match(feed, /const sameQuery = postsQueryRef\.current === feedCacheKey/);
  assert.match(feed, /const pendingOwn = reset && sameQuery/);
  assert.match(feed, /row\.author_id === userId && \(row\.send_state === "sending" \|\| row\.send_state === "failed"\)/);
  assert.match(feed, /const nextRows = pendingOwn\.length/);
  assert.match(feed, /applyRows\(nextRows, reset\)/);

  const home = read("../app/(tabs)/feed.tsx");
  assert.match(home, /const pending = postsRef\.current\.filter/);
  assert.match(home, /\.slice\(0, PREVIEW_COUNT \* 2\)/);
});

test("focus refresh yields to a fresh own post but pull-to-refresh stays manual", () => {
  const feed = read("../screens/feed/PublicFeedScreen.tsx");
  assert.match(feed, /const recentOwnPost = hasRecentOwnPost\(\)/);
  assert.match(feed, /if \(!recentOwnPost \|\| !hasRows\) void openReloadRef\.current\(false\)/);
  assert.match(feed, /else if \(!recentOwnPost && isOnline\(\)\) quietSyncRef\.current\(\)/);
  assert.match(feed, /onRefresh=\{\(\) => void refreshFeed\(\)\}/);

  const home = read("../app/(tabs)/feed.tsx");
  assert.match(home, /refreshPreview && !hasRecentOwnPost\(\) && isOnline\(\)/);
});

test("long-session image memory is released at safe points", () => {
  const helper = read("../lib/imageMemory.ts");
  assert.match(helper, /Image\.clearMemoryCache\(\)/);
  assert.match(read("../components/LocalFirstRuntime.tsx"), /state === "background"[\s\S]{0,120}trimImageMemory/);
  assert.match(read("../app/create-whisper.tsx"), /scheduleUiWork\(trimImageMemory\)/);
});
