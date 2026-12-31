import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadStripped } from "./helpers/load-stripped.mjs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

/* Item 6 — per-id engagement store. */
test("engagement store notifies only the patched id, slices keep identity", () => {
  const { createEngagementStore, EMPTY_ENGAGEMENT_SLICE } = loadStripped(
    new URL("../lib/engagementStoreCore.ts", import.meta.url),
    { "./feedState": {} },
    ["createEngagementStore", "EMPTY_ENGAGEMENT_SLICE"]
  );
  const store = createEngagementStore();
  assert.equal(store.get("a"), EMPTY_ENGAGEMENT_SLICE);
  const seen = [];
  const stopA = store.subscribe("a", () => seen.push("a"));
  store.subscribe("b", () => seen.push("b"));
  store.patch("a", { liked: true, likeCount: 3 });
  assert.deepEqual(seen, ["a"], "a like wakes only its own card");
  const slice = store.get("a");
  store.patch("a", { liked: true, likeCount: 3 });
  assert.equal(store.get("a"), slice, "no-op patch keeps identity and stays silent");
  assert.deepEqual(seen, ["a"]);
  store.patchMany([["b", { saved: true }], ["c", { reposted: true }]]);
  assert.deepEqual(seen, ["a", "b"]);
  store.retain((id) => id !== "b");
  assert.equal(store.get("b"), EMPTY_ENGAGEMENT_SLICE);
  assert.deepEqual(seen, ["a", "b", "b"], "pruned slice notifies its cell once");
  stopA();
  store.patch("a", { liked: false });
  assert.deepEqual(seen, ["a", "b", "b"], "unsubscribed cell is not woken");
});

test("feed screens read engagement per cell, never as screen records", () => {
  const hook = read("../lib/useFeedEngagement.ts");
  assert.match(hook, /createEngagementStore/);
  assert.doesNotMatch(hook, /useState<Record<string, (boolean|number)>>/);
  for (const file of [
    "../app/(tabs)/feed.tsx", "../app/feed-search.tsx", "../app/saved.tsx",
    "../app/topic/[topic].tsx", "../app/whisper-detail.tsx",
    "../screens/feed/PublicFeedScreen.tsx",
  ]) {
    const source = read(file);
    assert.match(source, /EngagementCell|useEngagementSlice/, file);
    assert.doesNotMatch(source, /engagement\.(liked|likeCounts|replyCounts|reposted|repostCounts|savedIds)\[/, file);
  }
  const publicFeed = read("../screens/feed/PublicFeedScreen.tsx");
  assert.match(publicFeed, /\}, \[threads\]\);/, "thread payload no longer rebuilds on engagement");
});

/* Item 5 — lean pressable on dense cards. */
test("dense feed cards use the lean pressable, hero spring untouched", () => {
  for (const file of ["../components/feed/FeedCard.tsx", "../components/home/AppHomePostCard.tsx", "../components/feed/Poll.tsx"]) {
    const source = read(file);
    assert.match(source, /LeanPressable as Pressable/, file);
    assert.doesNotMatch(source, /SpringPressable/, file);
  }
  const lean = read("../components/LeanPressable.tsx");
  assert.doesNotMatch(lean, /react-native-reanimated/);
  assert.match(lean, /rgba\(255,255,255,0\.14\)/, "same neutral android ripple as SpringPressable (mono-safe)");
  assert.match(lean, /state\.pressed/, "pressed feedback without an animation graph");
});

/* Item 7 — canonical avatar bucket. */
test("generated avatars share one canonical URL size", () => {
  const core = read("../lib/avatarSizeCore.ts");
  assert.match(core, /CANONICAL_AVATAR_PIXELS = 256/);
  const timeline = read("../components/TimelineImage.tsx");
  assert.match(timeline, /allowDownscaling/, "display-sized decode preserved");
});
