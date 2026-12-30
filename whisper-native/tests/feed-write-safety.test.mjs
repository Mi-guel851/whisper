/*
 * FEED WRITE SAFETY — one write per post at a time, and pages that cannot be
 * requested twice.
 *
 * These are the failures a fast thumb on a slow network produces: a save sent
 * twice (the server's toggle then ends in the state opposite to the button), a
 * repost inserted twice for one tap, a poll vote whose second response
 * overwrites the option the first tap chose, and an onEndReached that fires
 * twice before React commits `loadingMore` and fetches the same offset twice.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createPendingActions } from "../lib/pendingActions.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("a latch admits one writer per key and never wedges", () => {
  const latch = createPendingActions();
  assert.equal(latch.begin("post-1"), true, "the first tap claims the key");
  assert.equal(latch.begin("post-1"), false, "a second tap during the write is ignored");
  assert.equal(latch.isPending("post-1"), true);
  assert.equal(latch.begin("post-2"), true, "a different post is unaffected");
  assert.equal(latch.size(), 2);

  latch.end("post-1");
  assert.equal(latch.isPending("post-1"), false);
  assert.equal(latch.begin("post-1"), true, "the key is reusable after release");

  /* Releasing something never claimed must not throw or over-release. */
  latch.end("never-claimed");
  latch.end("");
  assert.equal(latch.begin(""), false, "an empty key is never claimed");
  assert.equal(latch.size(), 2);
});

test("a refused save, repost or vote still releases its latch", () => {
  const engagement = read("../lib/useFeedEngagement.ts");

  const saveBody = engagement.slice(
    engagement.indexOf("const toggleSaved = useCallback("),
    engagement.indexOf("Live social counters.")
  );
  assert.match(saveBody, /if \(!saveWrites\.begin\(post\.id\)\) return null;/);
  assert.match(saveBody, /finally \{\n\s*saveWrites\.end\(post\.id\);/, "the save latch is released in finally");
  assert.match(
    saveBody,
    /savedIdsRef\.current = \{ \.\.\.savedIdsRef\.current, \[post\.id\]: !wasSaved \};/,
    "the fast tap reads a synchronous ref, not stale state"
  );

  const vote = engagement.slice(engagement.indexOf("const vote = useCallback("));
  assert.match(vote, /if \(!voteWrites\.begin\(post\.id\)\) return;/);
  assert.match(vote, /finally \{[\s\S]{0,200}voteWrites\.end\(post\.id\);/, "the vote latch is released in finally");

  const repost = engagement.slice(
    engagement.indexOf("const toggleRepost = useCallback("),
    engagement.indexOf("const vote = useCallback(")
  );
  assert.match(repost, /if \(repostsInFlight\.current\.has\(post\.id\)\) return;/, "a repost in flight refuses a second tap");
  assert.match(repost, /repostedRef\.current = \{ \.\.\.repostedRef\.current, \[post\.id\]: next \};/, "the repost ref flips with the tap");
});

test("the feed pages once at a time and only claims the end when there is more", () => {
  const screen = read("../screens/feed/PublicFeedScreen.tsx");
  assert.match(screen, /const loadingMoreRef = useRef\(false\);/);
  assert.match(
    screen,
    /if \(refreshingRef\.current \|\| pendingRefreshScroll\.current \|\| loadingMoreRef\.current \|\| pageError \|\| !hasMore \|\| loading \|\| posts\.length === 0\) return;/,
    "the gesture is latched against a second fire in the same frame"
  );
  /* Pagination chains past a page of pure duplicates (bounded), and the
     latch is released in a finally even when a page fails. */
  assert.match(screen, /const loadMore = useCallback\(async \(\) => \{[\s\S]*?for \(let attempt = 0; attempt < 3; attempt\+\+\) \{[\s\S]*?const result = await load\(\{ reset: false \}\);[\s\S]*?if \(!result \|\| result\.added > 0 \|\| !result\.hasMore\) break;/, "a duplicate page cannot stall pagination");
  assert.match(screen, /void loadMore\(\);/, "onEndReached goes through the latched loader");
  assert.match(screen, /loadingMoreRef\.current = false;/);
});

test("the topic page is latched the same way", () => {
  const topic = read("../app/topic/[topic].tsx");
  assert.match(topic, /const loadingMoreRef = useRef\(false\);/);
  assert.match(topic, /if \(loadingMoreRef\.current\) return;/);
  assert.match(topic, /void load\(\)\.finally\(\(\) => \{/, "the topic latch is released even when the page fails");
});

test("the timeline footer shows the spinner before the caught-up notice", () => {
  const screen = read("../screens/feed/PublicFeedScreen.tsx");
  const footer = screen.slice(
    screen.indexOf("ListFooterComponent={"),
    screen.indexOf("onEndReached={() => {")
  );
  const spinner = footer.indexOf("loadingMore ? (");
  const caughtUp = footer.indexOf("online ? \"You're all caught up.\"");
  assert.ok(spinner >= 0 && caughtUp >= 0, "both states are rendered");
  assert.ok(spinner < caughtUp, "an in-flight page must not read as the end of the timeline");
  assert.match(footer, /!loading && !hasMore && posts\.length > 0/, "the caught-up notice waits for the real end");
});

test("every duplicate-prone action in the composer still has its own lock", () => {
  const conversation = read("../app/conversation.tsx");
  /* Text: the draft is cleared synchronously on the tap, so a second tap has no
     body to send. Photo and voice: explicit in-flight locks. */
  assert.match(conversation, /draftRef\.current = "";/);
  assert.match(conversation, /if \(!pendingPhoto \|\| !userId \|\| !session\?\.access_token \|\| photoSendLockRef\.current\) return;/);
  assert.match(conversation, /if\s*\(!userId\|\|!pendingVoice\|\|voiceSendLockRef\.current\)return;/);
});
