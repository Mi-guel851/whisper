/*
 * INSTANT HYDRATION — the frame-one contract.
 *
 * Every reported "flash" (default bubble style on chat open, anonymous name
 * reverting, the drawer's question card blinking, feed likes showing zero
 * then updating, the coins page glitching in) was the same defect: a screen
 * painted its DEFAULT state on frame one and hydrated afterwards. The fix
 * is a synchronous MMKV peek in each `useState` initializer, so the first
 * frame is already the cached truth - the pattern top apps use (TikTok's
 * bubble skins, WhatsApp's cached chat headers). These pins keep it that
 * way: no surface may regress to default-then-update.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const cache = read("../lib/offlineCache.ts");
const conversation = read("../app/conversation.tsx");
const drawer = read("../components/feed/FeedDrawer.tsx");
const feed = read("../screens/feed/PublicFeedScreen.tsx");
const notifications = read("../app/(tabs)/notifications.tsx");
const coins = read("../app/coins.tsx");

test("offlineCache exposes a synchronous first-frame read", () => {
  assert.match(cache, /export function peekCacheSync<T>\(key: string\): CacheEntry<T> \| null/);
  /* Memory first, then the memory-mapped store - never the async bridge. */
  const start = cache.indexOf("export function peekCacheSync");
  const body = cache.slice(start, cache.indexOf("\nexport ", start + 10));
  assert.match(body, /const raw = kvGet\(storageKey\(key\)\);/);
  assert.doesNotMatch(body, /await/);
});

test("chat paints the cached bubble style and name on frame one", () => {
  assert.match(conversation, /useBubblePreference\(userId\)/);
  assert.doesNotMatch(conversation, /"bubble-style:device"/);
  assert.doesNotMatch(conversation, /useState<BubbleStyleKey>\("aurora"\)/);
  const preference = readFileSync(new URL("../lib/bubblePreference.ts", import.meta.url), "utf8");
  assert.match(preference, /readBubblePreferenceSync/);
  assert.match(preference, /whisper:bubble-choice:v2:\$\{owner\}/);
  /* Chat anonymity is global: the header paints the anonymous handle. The
     "peer-name" cache held a REVEALED display name, so it has no reader and
     must not be read, written, or left on disk. */
  assert.match(conversation, /const name = anonymousName;/);
  assert.doesNotMatch(conversation, /cachedPeerName/);
  assert.doesNotMatch(conversation, /cacheKey\("peer-name"/);
  assert.doesNotMatch(conversation, /peer_display_name/);
});

test("the drawer opens on today's question, never an empty card", () => {
  assert.match(drawer, /const effectiveQuestion = displayed\.current\.question \|\| dailyQuestionFor\(\);/);
  assert.match(drawer, /peekCacheSync<FeedPost>\("drawer:spotlight"\)\?\.data \?\? null/);
  assert.match(drawer, /void writeCache\("drawer:spotlight", spotlight\);/);
  assert.match(drawer, /question=\{effectiveQuestion\}/);
});

test("public feed seeds cached rows and keeps them readable offline", () => {
  /* Phase 3: ONE persisted copy — frame one seeds from the history
     snapshot; the legacy public-feed copy is read only when history is
     empty, then migrated and dropped. */
  assert.match(feed, /readFeedHistoryPage\(defaultFeedCacheKey, historyOwner\)/);
  assert.match(feed, /const seeded = initialSeed\.rows\.length \? initialSeed\.rows : null;/);
  assert.doesNotMatch(feed, /writeCache\(publicKey|writeCache\(queryKey/);
  assert.match(feed, /const \[loading, setLoading\] = useState\(!seeded\);/);
  assert.match(feed, /writeFeedHistory\(feedCacheKey, historyOwner, historyRows, historyAt\)/);
  assert.match(feed, /<ScopedFeed key=\{userId \?\? "guest"\}/);
  assert.match(feed, /data=\{!skeletonScreen \? rankedPosts : \[\]\}/);
  /* The offline notice is a one-line toast, and the old bespoke "no saved
     posts" panel now uses the app-wide offline empty state — cached rows
     above it still win. */
  assert.match(feed, /showToast\("You're offline\. Showing saved posts\.", \{ variant: "subtle" \}\)/);
  assert.match(feed, /<EmptyState icon="cloud-offline-outline" title="You're offline" body="Connect to the internet to load this content\." \/>/);
  assert.match(feed, /You've reached the end of your saved posts\. Connect for more\./);
  assert.match(feed, /useEffect\(\(\) => subscribeNetwork\(\(\) => setOnline\(isOnline\(\)\)\), \[\]\);/);
});

test("activity segments and the coins page open painted", () => {
  /* Seeded once in a state initializer — peek+parse must not run per render. */
  assert.match(notifications, /const \[seededActivity\] = useState<ActivityCache \| null>\(\(\) =>\s*activityKey \? peekCacheSync<ActivityCache>\(activityKey\)/);
  assert.match(notifications, /useState<Whisper\[\]>\(seededActivity\?\.whispers \?\? \[\]\)/);
  assert.match(notifications, /useState<NotificationRow\[\]>\(seededActivity\?\.alerts \?\? \[\]\)/);
  assert.match(coins, /peekCacheSync<Wallet>\(cacheKey\("coins:wallet", userId\)\)/);
  assert.match(coins, /peekCacheSync<CoinTransaction\[\]>\(cacheKey\("coins:history", userId\)\)/);
  assert.match(coins, /void writeCache\(cacheKey\("coins:wallet", userId\), row\);/);
});

