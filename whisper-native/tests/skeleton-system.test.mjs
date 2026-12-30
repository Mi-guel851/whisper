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
  assert.match(src, /useFocusedAnimation/);
  const lifecycle = await read("lib/useFocusedAnimation.ts");
  assert.match(lifecycle, /isReduceMotionEnabled/);
  assert.match(lifecycle, /AppState\.addEventListener/);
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
    "PublicFeedSkeleton", "FeedPageSkeleton", "FeedDrawerSkeleton", "FeedDrawerHeadSkeleton", "ChatListSkeleton",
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
    ["components/feed/FeedDrawer.tsx", /<FeedDrawerHeadSkeleton \/>/, /identityReady/],
    ["app/(tabs)/discover.tsx", /<DiscoverRailSkeleton \/>/],
    ["app/settings.tsx", /identityKnown/, /<SkeletonRegion pad=\{0\} gap=\{6\}>/],
  ];
  for (const [file, ...needles] of checks) {
    const src = await read(file);
    for (const needle of needles) assert.match(src, needle, `${file} renders its skeleton`);
  }
});

test("skeleton only when nothing can paint; seeded rows never blank (X rule)", async () => {
  const feed = await read("screens/feed/PublicFeedScreen.tsx");
  assert.match(feed, /const \[skeletonScreen, setSkeletonScreen\] = useState\(!seeded\?\.length\)/);
  /* 2026-12-30 owner directive (feed opens premium like X) supersedes the
     skeleton-on-every-open contract: paintable/cached rows stay on screen
     while the refresh runs and swap in place. */
  assert.match(feed, /const paintable = postsRef\.current\.length > 0 && postsQueryRef\.current === feedCacheKey;/);
  assert.match(feed, /if \(isOnline\(\) && !paintable && !cachedForQuery\) setSkeletonScreen\(true\);/);
  assert.doesNotMatch(feed, /if \(isOnline\(\)\) setSkeletonScreen\(true\);/);
  /* task 28 reversal: the skeletoned reload is for the FIRST open (empty
     timeline), explicit sort/topic changes and the pull — never for a focus
     return, which used to reshuffle the list under the reader's thumb. */
  assert.match(feed, /if \(postsRef\.current\.length === 0\) \{\n      void openReload(?:Ref\.current)?\(\);/);
  assert.doesNotMatch(feed, /refreshQuestionDay\(\);\n    void openReload\(\);/);
  const pullRefresh = feed.slice(feed.indexOf("const refreshFeed = useCallback("), feed.indexOf("/* Silent reconcile when the connection comes back"));
  assert.match(pullRefresh, /setRefreshing\(true\); setResetRefreshPosition\(true\);/);
  assert.doesNotMatch(pullRefresh, /setSkeletonScreen\(true\)/, "refresh keeps cached rows visible instead of replacing them with a skeleton");
  assert.match(feed, /recommendationCursor\.current = null/);
  assert.match(feed, /data=\{!skeletonScreen \? rankedPosts : \[\]\}/);
  assert.match(feed, /const rankedPosts = visiblePosts/);
  assert.match(feed, /fetchRecommendedFeedPage/);

  /* 2026-12-27 reversal for the chat, at the product owner's direction: "opening
     a particular chat isn't instant, it still waits… instead of local first".
     A signed-off skeleton on EVERY open is what made a chat with a warm
     transcript look like it was loading. The rule now matches the feed's above —
     skeleton only when there is genuinely nothing to paint — while a cold open
     still gets the skeleton, and a swapped conversation id still resets both
     flags. */
  const conv = await read("app/conversation.tsx");
  assert.match(conv, /const \[openSkeleton, setOpenSkeleton\] = useState\(!warmAtOpen\)/);
  assert.match(conv, /\(loading \|\| openSkeleton\) && messages\.length === 0/);
  assert.match(conv, /setOpenSkeleton\(warmRows\.length === 0\);[\s\S]*?\}, \[conversationId\]\);/, "every open decides from the snapshot, not from a timer");
  assert.match(conv, /const \[loading, setLoading\] = useState\(!warmAtOpen\)/);
  assert.match(conv, /Offline: the cached transcript IS the data/);

  const drawer = await read("components/feed/FeedDrawer.tsx");
  assert.match(drawer, /const \[gathering, setGathering\] = useState\(false\)/);
  assert.match(drawer, /\{identityBlank \? \(/);
  assert.match(drawer, /const identityBlank = !identityReady \|\| gathering;/);
  /* task 28 reversal: the drawer skeleton is for the genuinely-blank first
     open only; a cached account paints on frame one and reconciles silent.
     Task 34: it covers the HEAD only — the shell, the question and the six
     destinations are local and never wait on the account store. */
  assert.match(drawer, /SKELETON ONLY WHEN NECESSARY/);
  /* The interrupted-cold-open strand: gathering is cleared whenever the
     drawer is shut and whenever the store already has an answer. */
  const resets = drawer.match(/setGathering\(\(was\) => \(was \? false : was\)\);/g) ?? [];
  assert.ok(resets.length >= 2, `gathering must be reset on both paths, found ${resets.length}`);
  assert.match(drawer, /const snapshot = accountSnapshotFor\(userId\);/);
  assert.match(drawer, /if \(hasAnswer\) \{/);
  assert.match(drawer, /void hydrateAccount\(userId, \{ force: stale \}\)/);
  assert.doesNotMatch(drawer, /setTimeout\(resolve/);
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
  /* task 28: the light hero owns its surface — clean paper + orb wash. The
     twilight artwork and its wash are dark-theme only; the 66% wash over
     night art was the dusty grey film. */
  assert.match(hero, /const HERO_LIGHT_SURFACE = \["#ffffff", "#f6f2ff"\] as const;/);
  assert.match(hero, /GLASS\.tint === "dark" \? \(/);
  assert.doesNotMatch(hero, /rgba\(250, 248, 255, 0\.66\)/);
  assert.doesNotMatch(hero, /shadowColor|elevation:/); // flat-control policy
  assert.match(hero, /fontSize: 24, fontWeight: "900"/);
  const home = await read("app/(tabs)/feed.tsx");
  assert.match(home, /backgroundColor: COLORS\.surfaceSolid/);
  assert.match(home, /wordmark: \{ fontSize: 19, fontWeight: "900"/);
});
