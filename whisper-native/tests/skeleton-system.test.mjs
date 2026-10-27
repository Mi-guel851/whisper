import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => readFile(path.join(here, "..", relative), "utf8");
const readRoot = (relative) => readFile(path.join(here, "..", "..", relative), "utf8");

/* The global skeleton system: one coordinated pulse, layout-matched presets,
   wired into every async surface - and the retired copy stays retired. */

test("primitives: one shared pulse per screen, theme ink, reduce-motion + background aware", async () => {
  const src = await read("components/skeleton/primitives.tsx");
  assert.match(src, /SkeletonPulseProvider/);
  assert.match(src, /PulseContext/);
  assert.match(src, /withRepeat\(withSequence/);
  assert.match(src, /useReducedMotion/);
  assert.match(src, /AppState\.addEventListener\("change"/);
  assert.match(src, /cancelAnimation\(pulse\)/);
  for (const prim of ["SkeletonBox", "SkeletonText", "SkeletonAvatar", "SkeletonButton", "SkeletonImage", "SkeletonCard", "SkeletonList", "SkeletonScreen"]) {
    assert.match(src, new RegExp(`export function ${prim}\\b`), `${prim} exported`);
  }
  // theme-derived inks: dim rgba washes, never a bright flashing slab
  assert.match(src, /GLASS\.tint === "dark"/);
  assert.match(src, /base: dark \? "rgba\(255,255,255,0\.08\)" : "rgba\(23,18,48,0\.09\)"/);
});

test("presets: every named surface has a layout-matched skeleton", async () => {
  const src = await read("components/skeleton/presets.tsx");
  for (const preset of [
    "PublicFeedSkeleton", "FeedPageSkeleton", "FeedDrawerSkeleton", "ChatListSkeleton",
    "ConversationSkeleton", "ProfileSkeleton", "PublicProfileSkeleton", "FriendsSkeleton",
    "DiscoverSkeleton", "DiscoverRailSkeleton", "NotificationsSkeleton", "CommentsSkeleton", "CoinsStoreSkeleton",
    "CoinHistorySkeleton", "AnalyticsSkeleton", "GamesSkeleton", "SettingsSkeleton",
    "SearchResultsSkeleton", "ActivityLogSkeleton", "WhisperDetailSkeleton", "ModalContentSkeleton",
  ]) {
    assert.match(src, new RegExp(`export function ${preset}\\b`), `${preset} exported`);
  }
  // conversation skeleton matches the reference: doodle canvas + alternating bubbles
  assert.match(src, /ChatDoodleBackground/);
  assert.match(src, /alignSelf: b\.out \? "flex-end" : "flex-start"/);
});

test("wired: every async surface renders its skeleton, not a blank frame", async () => {
  const checks = [
    ["screens/feed/PublicFeedScreen.tsx", /<PublicFeedSkeleton count=\{3\} \/>/, /<FeedPageSkeleton \/>/],
    ["app/(tabs)/feed.tsx", /<PublicFeedSkeleton count=\{2\} \/>/],
    ["app/(tabs)/notifications.tsx", /<NotificationsSkeleton/],
    ["app/(tabs)/dms.tsx", /<ChatListSkeleton \/>/],
    ["app/conversation.tsx", /return <ConversationSkeleton \/>;/],
    ["screens/profile/ProfileScreen.tsx", /<PublicFeedSkeleton count=\{2\} \/>/, /<PublicProfileSkeleton \/>/],
    ["app/friends.tsx", /<FriendsSkeleton \/>/],
    ["app/activity-log.tsx", /<ActivityLogSkeleton \/>/],
    ["app/analytics.tsx", /<AnalyticsSkeleton \/>/],
    ["app/coin-history.tsx", /<CoinHistorySkeleton \/>/],
    ["app/whisper-detail.tsx", /<WhisperDetailSkeleton \/>/],
    ["app/feed-search.tsx", /<SearchResultsSkeleton/],
    ["app/games.tsx", /<GamesSkeleton \/>/],
    ["components/feed/FeedDrawer.tsx", /<FeedDrawerSkeleton \/>/, /identityReady/],
    ["app/(tabs)/discover.tsx", /<DiscoverRailSkeleton \/>/],
    ["app/settings.tsx", /identityKnown/, /<SkeletonRegion pad=\{0\} gap=\{6\}>/],
  ];
  for (const [file, ...needles] of checks) {
    const src = await read(file);
    for (const needle of needles) assert.match(src, needle, `${file} renders its skeleton`);
  }
});

test("cache-first: skeletons never cover valid cached content", async () => {
  // feed + conversation + drawer only skeleton while loading AND empty;
  // seeded cache flips `loading` false on frame one (hydration batch pins).
  const feed = await read("screens/feed/PublicFeedScreen.tsx");
  assert.match(feed, /const \[loading, setLoading\] = useState\(!seeded\)/);
  const drawer = await read("components/feed/FeedDrawer.tsx");
  assert.match(drawer, /identityReady = Boolean\(handle \|\| name\) \|\| coins !== null/);
  const conv = await read("app/conversation.tsx");
  assert.match(conv, /if \(loading \|\| !conversationId\) return <ConversationSkeleton \/>;/);
});

test("legacy rows delegate to the shared pulse (no per-element loops)", async () => {
  const screen = await read("components/Screen.tsx");
  assert.match(screen, /SkeletonPulseProvider/);
  assert.doesNotMatch(screen, /withRepeat\(withTiming/);
});

test("retired copy stays retired on BOTH clients", async () => {
  const nativeHelp = await read("app/help.tsx");
  const nativeCoins = await read("app/coins.tsx");
  const nativeGrid = await read("components/coins/CoinUnlockGrid.tsx");
  const webFeatures = await readRoot("components/Features.tsx");
  const webHelp = await readRoot("app/help-center/page.tsx");
  const webPremium = await readRoot("app/premium/page.tsx");
  for (const src of [nativeHelp, webFeatures, webHelp]) {
    assert.doesNotMatch(src, /Hints never reveal/i);
  }
  assert.doesNotMatch(nativeHelp, /do not identify an account/i);
  for (const src of [nativeCoins, nativeGrid, webPremium]) {
    assert.doesNotMatch(src, /NGN_PER_100_COINS \/ 100|₦ \/ 100</);
  }
});

test("hero is thick and light-clean; header carries real weight", async () => {
  const hero = await read("components/home/AnonymousLinkHero.tsx");
  assert.match(hero, /inner: \{ padding: 16 \}/); // thicker interior
  assert.match(hero, /rgba\(250, 248, 255, 0\.66\)/); // light wash, no dusty film
  assert.doesNotMatch(hero, /shadowColor|elevation:/); // flat-control policy
  assert.match(hero, /fontSize: 24, fontWeight: "900"/);
  const home = await read("app/(tabs)/feed.tsx");
  assert.match(home, /backgroundColor: COLORS\.surfaceSolid/);
  assert.match(home, /wordmark: \{ fontSize: 19, fontWeight: "900"/);
});
