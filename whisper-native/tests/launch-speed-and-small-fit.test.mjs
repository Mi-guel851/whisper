import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * THE 2026-10 SPEED AND SMALL-SCREEN PASS.
 *
 * Three guarantees, pinned mechanically so a later refactor cannot quietly
 * undo them:
 *
 *  1. Instant open (2026-12-31, superseding the five-second floor): no JS
 *     splash, no artificial delay; the OS frame hides on the destination's
 *     first painted frame with a 1.2s fail-safe.
 *  2. The composer toolbar survives a 320 dp phone at large system font: it
 *     wraps instead of overlapping, labels clamp to one line, and below 360 dp
 *     the Post button steps onto its own full-width row.
 *  3. The chat list renders newest-first and inverted at a bounded native
 *     batch size, and the public feed tunes its recycling budget.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("instant open: no launch floor, no splash bar, OS frame hides on first paint", () => {
  const layout = read("../app/_layout.tsx");
  const index = read("../app/index.tsx");
  /* The five-second floor and its phase machine are deleted, not shortened:
     nothing in the launch path may reintroduce an artificial delay. */
  for (const source of [layout, index]) {
    assert.doesNotMatch(source, /MIN_SPLASH_MS|MAX_SPLASH_MS|BootSplash|useSplashPhase|LaunchOverlay/);
  }
  assert.match(layout, /SplashScreen\.preventAutoHideAsync\(\)/);
  assert.match(layout, /markFirstFramePainted\(\);\s*void SplashScreen\.hideAsync\(\)/);
  /* Fail-safe: the OS frame can never trap the app. */
  assert.match(layout, /setTimeout\(\(\) => \{\s*void SplashScreen\.hideAsync\(\)\.catch\(\(\) => \{\}\);\s*\}, 1_200\)/);
  assert.match(index, /Redirect href="\/\(tabs\)\/feed"/);
  assert.match(index, /Redirect href="\/\(auth\)\/onboarding"/);
});

test("the composer toolbar wraps instead of overlapping on small screens", () => {
  const composer = read("../app/create-whisper.tsx");
  assert.match(composer, /useWindowDimensions/);
  assert.match(composer, /windowWidth < 360/);
  /* The row wraps, and the two groups inside it may each shrink and wrap. */
  assert.match(composer, /flexWrap: "wrap",\s*\n\s*rowGap: 10,/);
  assert.match(composer, /flexShrink: 1, flexGrow: 1, flexWrap: "wrap"/);
  /* Nothing that renders text inside the toolbar is allowed to force a wider
     row than the screen: the toggle and both labels clamp and cap scaling. */
  assert.match(composer, /identityToggle: \{\s*minHeight: 32,\s*minWidth: 0,/);
  assert.match(composer, /numberOfLines=\{1\}/);
  assert.match(composer, /maxFontSizeMultiplier=\{1\.25\}/);
  assert.match(composer, /maxFontSizeMultiplier=\{1\.15\}/);
  /* Under 360 dp the send button gets its own full-width row. */
  assert.match(composer, /toolsRightFull: \{ flexBasis: "100%"/);
  assert.match(composer, /postBtnFull: \{ width: "100%" \}/);
  assert.match(composer, /narrowToolbar && styles\.postHitFull/);
});

test("the lists carry the tuning their renderer actually honours", () => {
  /* Migrated to FlashList 2026-10 (benchmarked decision, docs/PERFORMANCE.md):
     per-kind recycling pools and position maintenance are the levers now;
     the stock FlatList windowing props would be dead weight there, so their
     absence is pinned instead of their presence. THE TRANSCRIPT LEFT THE
     MIGRATION (task 36): FlashList positions rows absolutely from measured
     heights, and rows that grew after measurement physically collided —
     correctness beat recycling, and normal flow cannot overlap. */
  const chat = read("../app/conversation.tsx");
  assert.match(chat, /<FlatList/);
  assert.doesNotMatch(chat, /<FlashList|@shopify\/flash-list/);
  assert.match(chat, /maintainVisibleContentPosition=\{\{ minIndexForVisible: 0, autoscrollToTopThreshold: 120 \}\}/);
  assert.match(chat, /data=\{newestFirstRows\}[\s\S]*?inverted/);
  assert.match(chat, /initialNumToRender=\{14\}/);
  assert.match(chat, /maxToRenderPerBatch=\{12\}/);
  assert.match(chat, /windowSize=\{11\}/);
  const feed = read("../screens/feed/PublicFeedScreen.tsx");
  assert.match(feed, /<FlashList/);
  assert.match(feed, /getItemType=\{\(item, index\) => \(okToShowModule && index === MODULE_SLOT_INDEX \? "module" : item\.has_image \? "media" : "text"\)\}/);
  assert.doesNotMatch(feed, /stickyHeaderIndices=|onScrollToIndexFailed=/);
  /* The sticky blur header is a fixed sibling above the list now (FlashList
     has no sticky indices) — same pixels, outside the recycle path. */
  assert.match(feed, /<\/FeedCaptureTarget>\s*<Animated\.View style=\{\[styles\.stickyHeader, collapsingHeaderStyle\]\}/);
  /* The first screen of photos is warmed into expo-image's cache when a page
     lands, so cards paint without a mid-scroll decode. */
  assert.match(feed, /ExpoImage\.prefetch\(warm, \{ cachePolicy: "disk" \}\)/);
});
