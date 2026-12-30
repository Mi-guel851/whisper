/**
 * BACKGROUND ROUTE PREFETCH — the warm runs, shares the screens' reads, and
 * is invisible when it fails.
 *
 * The user's ask: pages prefetched in the background "so it won't take time
 * for them to come up when clicked … all pages and routes globally". The
 * engineering answer is not to mount every route up front (that would fight
 * the keep-alive budget and the splash), but to warm what the screens read:
 *
 *   · `app/_layout.tsx` starts the warm once the session is known;
 *   · `lib/prefetch.ts` prefetches the pushed route shells and runs the exact
 *     cache-keyed reads the screens hydrate from — the profile row (the
 *     "Profile unavailable" flash) and the dashboard preview — plus badges;
 *   · the loaders are shared (`lib/homePreview.ts`), so the warm and the
 *     screen can never drift apart: whichever runs first writes the envelope
 *     the other reads.
 *
 * This is the same idea WhatsApp's chat prefetch runs on: data fetched once,
 * in the background, before the tap, read from cache on arrival.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const layout = read("../app/_layout.tsx");
const prefetch = read("../lib/prefetch.ts");
const homePreview = read("../lib/homePreview.ts");
const feed = read("../app/(tabs)/feed.tsx");
const profile = read("../screens/profile/ProfileScreen.tsx");

test("the app starts the warm once the session is known and cancels it on sign-out", () => {
  assert.match(layout, /import \{ startAppPrefetch \} from "@\/lib\/prefetch";/);
  assert.match(
    layout,
    /useEffect\(\(\) => startAppPrefetch\(loading \? null : userId\), \[userId, loading\]\);/,
    "the warm follows the session, not the first render",
  );
  assert.match(prefetch, /export function startAppPrefetch\(userId: string \| null \| undefined\): \(\) => void/);
  assert.match(prefetch, /cancelled = true/);
  assert.match(prefetch, /for \(const task of idleTasks\) task\.cancel\(\);/, "sign-out cancels the scheduled work");
});

test("the warm prefetches route shells and the screens' own cache-keyed reads", () => {
  assert.match(prefetch, /scheduleUiWork\(/, "idle work through the sanctioned helper, never InteractionManager");
  /* Shells are staggered one-per-idle-slot through the deduplicating
     helper (phase 2), most-likely destinations first. */
  assert.match(prefetch, /ROUTES\.PUBLIC_FEED,/);
  assert.match(prefetch, /ROUTES\.FEED_SEARCH,/);
  assert.match(prefetch, /prefetchRouteShell\(SHELL_ROUTES\[index\]\)/);
  assert.match(prefetch, /SHELL_SPACING_MS/);
  /* The reads are the screens' reads, under the screens' keys. */
  assert.match(prefetch, /homePreviewKey\(userId, "new"\)/);
  assert.match(prefetch, /loader: \(\) => loadHomePreview\("new"\)/);
  assert.match(prefetch, /fetchProfile\(userId\)/);
  assert.match(prefetch, /await hydrateAccount\(userId\)/);
  assert.match(prefetch, /refreshBadges\(userId\)/);
  /* Deduplicated against the screens' own loads, gated on a live network,
     and one grace period past the boot animation. */
  assert.match(prefetch, /deduplicate: true/);
  assert.match(prefetch, /if \(isOnline\(\)\) void Promise\.allSettled\(/);
  assert.match(prefetch, /later\(1_500,/);
  /* A failed warm is invisible by design: allSettled, never a throw. */
  assert.match(prefetch, /Promise\.allSettled/);
});

test("the dashboard preview has one read path, shared by screen and prefetch", () => {
  assert.match(homePreview, /export const HOME_PREVIEW_COUNT = 6;/);
  assert.match(homePreview, /export function homePreviewKey\(userId: string, sort: FeedSort\)/);
  assert.match(homePreview, /export async function loadHomePreview\(sort: FeedSort\)/);
  assert.match(homePreview, /home-preview:\$\{userId\}:\$\{sort\}/, "the key is the screen's key");
  /* The screen reads through the shared loader — never its own copy. */
  assert.match(feed, /key: userId \? homePreviewKey\(userId, previewSort\) : null/);
  assert.match(feed, /load: \(\) => loadHomePreview\(previewSort\)/);
  assert.doesNotMatch(feed, /fetchFeedPage/, "the screen no longer owns a second preview query");
});

test("the profile screen's error state still exists — it just heals first", () => {
  /* The auto-retry holds the skeleton for one silent re-load; the error
     screen is for failures that persist (pinned behaviorally in
     tests/profile-loading-render.test.mjs). */
  assert.match(profile, /const autoRetryRef = useRef\(false\);/);
  assert.match(profile, /autoRetryRef\.current = false;/, "a new subject gets a fresh allowance");
  assert.match(profile, /if \(autoRetryRef\.current \|\| !loadFailed \|\| profile !== null\) return;/);
  assert.match(profile, /setLoadFailed\(false\);\s+setLoading\(true\);\s+void loadRef\.current\(\);/);
  assert.match(profile, /}, 900\);/);
  assert.match(profile, /title="Profile unavailable"/);
});
