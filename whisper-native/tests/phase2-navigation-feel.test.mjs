/**
 * PHASE 2 NAVIGATION FEEL — parallel drawer/sheet pushes, staggered shell
 * prefetch, press-in warming, friends/wallet data warming, lazy coins and
 * profile sheets.
 *
 * The defects these pin:
 *   · drawer taps queued navigation behind the full exit spring
 *     (scheduleUiWork, paused by the drawer motion until the panel seated
 *     shut) — an estimated 200-400ms of stillness before the push began;
 *   · the account-options sheet deferred its push to onDismiss, the same
 *     wait in sheet form;
 *   · five route shells prefetched in one idle slot, mounting in one JS
 *     turn on top of the first scroll;
 *   · friends/coins first paint waited on roster/wallet reads nothing had
 *     warmed;
 *   · coins/profile sheets evaluated inside their host route's chunk.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const drawer = read("../components/feed/FeedDrawer.tsx");
const accountSheet = read("../screens/profile/AccountOptionsSheet.tsx");
const prefetch = read("../lib/prefetch.ts");
const routePrefetch = read("../lib/routePrefetch.ts");
const dataWarm = read("../lib/dataWarm.ts");
const friendsBundle = read("../lib/friendsBundle.ts");
const friends = read("../app/friends.tsx");
const coins = read("../app/coins.tsx");
const profile = read("../screens/profile/ProfileScreen.tsx");
const lazySheets = read("../components/lazySheets.tsx");
const settings = read("../app/settings.tsx");

test("drawer navigation starts with the exit, not after it", () => {
  assert.match(drawer, /const closeAndRun = useCallback\(\(task: \(\) => void\) => \{/);
  assert.match(drawer, /navigatedCycle\.current = state\.openCount;\s+requestClose\(\);\s+task\(\);/,
    "close and task in the same turn");
  assert.doesNotMatch(drawer, /closeThen/, "the exit-queued navigation is gone");
  /* One navigation per open cycle: double-taps cannot double-push. */
  assert.match(drawer, /if \(!state\.visible \|\| navigatedCycle\.current === state\.openCount\) return;/);
  /* The layer stops intercepting once closing, so the destination is live
     under the departing panel; it stays displayed until the exit seats. */
  assert.match(drawer, /pointerEvents=\{visible \? "auto" : "none"\} style=\{\[styles\.layer, !engaged && \{ display: "none" \}\]\}/);
  /* Gesture/back stay gated on visible: during the exit they belong to
     the destination screen. */
  assert.match(drawer, /\.enabled\(visible && !reducedMotion\)/);
  assert.match(drawer, /if \(!visible\) return undefined;\s+const sub = BackHandler\.addEventListener/);
  /* Surprise fetches in parallel but never surfaces over a reopened drawer. */
  assert.match(drawer, /if \(!getFeedDrawerState\(\)\.visible\) showPost\(row\);/);
});

test("account sheet pushes routes in parallel; sheet-to-sheet stays sequential", () => {
  assert.match(accountSheet, /navigated\.current = true;\s+vibrate\("tap"\);\s+onClose\(\);\s+router\.push\(route\);/);
  assert.doesNotMatch(accountSheet, /pendingNavigation/);
  /* Verification opens another modal: it still waits for onDismiss, and
     its chunk preloads on press-in. */
  assert.match(accountSheet, /pendingSheet\.current = onOpenVerification;/);
  assert.match(accountSheet, /onDismiss=\{finishSheet\}/);
  assert.match(accountSheet, /onPressIn=\{preloadVerificationSheet\}/);
  assert.match(accountSheet, /onPressIn=\{\(\) => prefetchRouteOnPressIn\(row\.route as string\)\}/);
});

test("shell prefetch is staggered one-per-idle-slot and extended", () => {
  assert.match(prefetch, /const SHELL_ROUTES = \[/);
  for (const route of ["PUBLIC_FEED", "FRIENDS", "COINS", "SETTINGS", "FEED_SEARCH", "SAVED", "GAMES", "APPEARANCE"]) {
    assert.match(prefetch, new RegExp(`ROUTES\\.${route},`), `${route} shell warms in the background`);
  }
  /* Realtime-on-mount routes are press-in only, never background shells. */
  assert.doesNotMatch(prefetch, /ROUTES\.ANALYTICS|ROUTES\.VERIFICATION|ROUTES\.COIN_HISTORY|ROUTES\.CREATOR/);
  assert.match(prefetch, /const SHELL_SPACING_MS = 400;/);
  assert.match(prefetch, /prefetchRouteShell\(SHELL_ROUTES\[index\]\);\s+later\(SHELL_SPACING_MS, \(\) => warmShell\(index \+ 1\)\);/,
    "each shell chains the next behind spacing + idle");
  assert.doesNotMatch(prefetch, /router\.prefetch\(/, "shells go through the deduplicating helper");
  /* Sign-out cancels timers and idle tasks alike. */
  assert.match(prefetch, /for \(const timer of timers\) clearTimeout\(timer\);/);
  assert.match(prefetch, /for \(const task of idleTasks\) task\.cancel\(\);/);
});

test("press-in prefetch dedupes shells and warms only friends/coins data", () => {
  assert.match(routePrefetch, /const prefetchedShells = new Set<string>\(\);/);
  assert.match(routePrefetch, /if \(prefetchedShells\.has\(pathname\)\) return;/);
  assert.match(routePrefetch, /router\.prefetch\(target as Parameters<typeof router\.prefetch>\[0\]\);/);
  assert.match(routePrefetch, /pathname === "\/friends"/);
  assert.match(routePrefetch, /pathname === "\/coins"/);
  assert.match(routePrefetch, /void import\("\.\/dataWarm"\)/,
    "data layer is a dynamic import: press-in wiring stays light");
  /* Wired on the far-route rows/icons. */
  assert.match(drawer, /onPressIn=\{\(\) => \{ pressIn\(row\.route\); captureMorphSource\(row\.label\); \}\}/);
  assert.match(drawer, /onPressIn=\{\(\) => pressIn\("\/coins"\)\}/);
  assert.match(profile, /onPressIn=\{\(\) => prefetchRouteOnPressIn\("\/analytics"\)\}/);
  assert.match(profile, /onPressIn=\{\(\) => prefetchRouteOnPressIn\("\/settings"\)\}/);
  assert.match(profile, /prefetchRouteOnPressIn\("\/coins", resolvedId\)/);
  assert.match(profile, /prefetchRouteOnPressIn\("\/friends", resolvedId\)/);
  assert.match(settings, /prefetchRouteOnPressIn\("\/appearance"\)/);
  assert.match(settings, /prefetchRouteOnPressIn\("\/storage-data"\)/);
});

test("friends and wallet warming is TTL-bounded, single-flight, shared", () => {
  assert.match(dataWarm, /export const WARM_TTL_MS = 45_000;/);
  assert.match(dataWarm, /const inflight = new Map<string, Promise<void>>\(\);/);
  assert.match(dataWarm, /if \(!userId \|\| !isOnline\(\)\) return Promise\.resolve\(\);/);
  assert.match(dataWarm, /freshEnough\(friendsCacheAgeMs\(userId\)\)/);
  assert.match(dataWarm, /cacheKey\("coins:wallet", userId\)/);
  assert.match(dataWarm, /cacheKey\("coins:history", userId\)/);
  assert.doesNotMatch(dataWarm, /ensureWallet\(/, "a background warm never writes via RPC");
  /* One bundle read path: screen and warm share fetch + cache shape. */
  assert.match(friendsBundle, /export async function fetchFriendsBundle/);
  assert.match(friends, /const bundle = await fetchFriendsBundle\(userId\);/);
  assert.match(friends, /writeFriendsBundleCache\(userId, bundle\);/);
  assert.match(dataWarm, /const bundle = await fetchFriendsBundle\(userId\);\s+writeFriendsBundleCache\(userId, bundle\);/);
  /* Background waves are spaced behind the grace period, idle-gated. */
  assert.match(prefetch, /later\(FRIENDS_WARM_DELAY_MS, \(\) => idle\(\(\) => void warmFriendsData\(userId\)\)\);/);
  assert.match(prefetch, /later\(WALLET_WARM_DELAY_MS, \(\) => idle\(\(\) => void warmWalletData\(userId\)\)\);/);
  /* Badge warm keeps the phase-1 TTL path (refreshBadges owns it). */
  assert.match(prefetch, /refreshBadges\(userId\)/);
});

test("coins sheets are lazy, opened-once, preloaded on idle and press-in", () => {
  assert.doesNotMatch(coins, /import \{ TransferCoinsSheet \}/);
  assert.doesNotMatch(coins, /import \{ CoinReceiptSheet \}/);
  assert.doesNotMatch(coins, /import \{ VerificationSheet \}/);
  assert.doesNotMatch(coins, /import \{ FlyingCoins \}/);
  assert.match(lazySheets, /export const LazyTransferCoinsSheet = lazy\(loadTransferCoinsSheet\);/);
  assert.match(lazySheets, /import\("@\/components\/TransferCoinsSheet"\)/);
  assert.match(lazySheets, /import\("@\/components\/CoinReceiptSheet"\)/);
  assert.match(lazySheets, /import\("@\/screens\/profile\/VerificationSheet"\)/);
  /* Opened-once retention keeps the slide-down exit surface. */
  assert.match(coins, /if \(transferOpen\) transferMounted\.current = true;/);
  assert.match(coins, /\{transferMounted\.current \? \(\s+<Suspense fallback=\{null\}>\s+<LazyTransferCoinsSheet/);
  assert.match(coins, /\{receiptMounted\.current \? \(/);
  assert.match(coins, /\{verificationMounted\.current \? \(/);
  /* Idle-staggered chunk preload + press-in preloads. */
  assert.match(coins, /600 \* \(index \+ 1\)/);
  assert.match(coins, /onPressIn: preloadTransferCoinsSheet/);
  assert.match(coins, /onPressIn=\{preloadCoinReceiptSheet\}/);
  assert.match(coins, /onPressIn=\{preloadVerificationSheet\}/);
});

test("profile heavy sheets are lazy with press-in chunk preload", () => {
  assert.doesNotMatch(profile, /import \{ AccountOptionsSheet \}/);
  assert.doesNotMatch(profile, /import \{ VerificationSheet \}/);
  assert.match(profile, /<LazyAccountOptionsSheet/);
  assert.match(profile, /<LazyVerificationSheet/);
  assert.match(profile, /onPressIn=\{preloadAccountOptionsSheet\}/);
  assert.match(profile, /onPressIn=\{preloadVerificationSheet\}/);
  /* Opened-once mounting is preserved, so exits keep their surface. */
  assert.match(profile, /accountSheetMounted \? \(/);
  assert.match(profile, /verificationSheetMounted \? \(/);
});
