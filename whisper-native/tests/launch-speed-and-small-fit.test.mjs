import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * THE 2026-10 SPEED AND SMALL-SCREEN PASS.
 *
 * Three guarantees, pinned mechanically so a later refactor cannot quietly
 * undo them:
 *
 *  1. The launch floor is five seconds and the splash bar is timed to finish
 *     with it. A route-readiness gate prevents a blank reveal, with a separate
 *     nine-second ceiling for a genuinely stuck launch.
 *  2. The composer toolbar survives a 320 dp phone at large system font: it
 *     wraps instead of overlapping, labels clamp to one line, and below 360 dp
 *     the Post button steps onto its own full-width row.
 *  3. The chat list renders newest-first and inverted at a bounded native
 *     batch size, and the public feed tunes its recycling budget.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the launch floor and the splash bar share one length", () => {
  const startup = read("../lib/startup.ts");
  const layout = read("../lib/splashLayout.ts");
  const boot = read("../components/BootSplash.tsx");
  assert.match(startup, /MIN_SPLASH_MS = 5_000;/);
  assert.match(startup, /MAX_SPLASH_MS = 9_000;/);
  assert.match(layout, /SPLASH_MAX_PROGRESS_MS = 5_000/);
  /* The bar is one timing: a 600 ms hold, then fill the rest of the floor.
     Both constants must stay in lock-step or the bar hangs at 99% (floor
     longer than the bar) or sits full before the handoff (bar shorter). */
  assert.match(boot, /withTiming\(1, \{ duration: SPLASH_MAX_PROGRESS_MS - 600/);
  assert.match(boot, /withDelay\(\s*600,/);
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
  assert.match(chat, /initialNumToRender=\{12\}/);
  assert.match(chat, /maxToRenderPerBatch=\{8\}/);
  assert.match(chat, /windowSize=\{7\}/);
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
