import { readFileSync as readCurrentFile } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { calculateMessageMenuLayout } from "../lib/messageMenuLayout.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const conversation = read("../app/conversation.tsx");
const menu = read("../components/chat/MessageActionMenu.tsx");

const viewport = { screenWidth: 360, screenHeight: 800, safeTop: 24, safeBottom: 34 };
const frameBottom = (frame) => frame.top + frame.height;
const frameRight = (frame) => frame.left + frame.width;
const overlapsVertically = (a, b) => a.top < frameBottom(b) && b.top < frameBottom(a);

function layoutAt(anchor, mine = false, cardContentHeight = 338, dimensions = viewport) {
  return calculateMessageMenuLayout({ ...dimensions, anchor, mine, cardContentHeight });
}

test("invalid, missing, or zero-sized native measurements never anchor at the origin", () => {
  const base = { ...viewport, mine: false, cardContentHeight: 300 };
  assert.equal(calculateMessageMenuLayout({ ...base, anchor: null }), null);
  assert.equal(calculateMessageMenuLayout({ ...base, anchor: { x: 0, y: 0, width: 0, height: 44 } }), null);
  assert.equal(calculateMessageMenuLayout({ ...base, anchor: { x: 0, y: Number.NaN, width: 88, height: 44 } }), null);
  assert.equal(calculateMessageMenuLayout({ ...base, anchor: { x: 0, y: 0, width: 88, height: 44 }, screenWidth: 24 }), null);
});

test("normal placement keeps the bubble clone, reaction pill, and action card inside safe bounds", () => {
  const layout = layoutAt({ x: 28, y: 240, width: 190, height: 62 });
  assert.ok(layout);
  assert.equal(layout.clone.left, 28); assert.equal(layout.clone.width, 190); assert.equal(layout.clone.height, 62);
  for (const frame of [layout.clone, layout.pill, layout.card]) {
    assert.ok(frame.left >= 12);
    assert.ok(frame.top >= viewport.safeTop + 6);
    assert.ok(frameRight(frame) <= viewport.screenWidth - 12);
    assert.ok(frameBottom(frame) <= viewport.screenHeight - viewport.safeBottom - 8);
  }
  assert.ok(frameBottom(layout.pill) + 10 <= layout.clone.top, "the pill is above the bubble with a gap");
  assert.ok(layout.card.top >= frameBottom(layout.clone) + 10, "the action card is below the bubble");
  assert.ok(!overlapsVertically(layout.card, layout.pill));
});

test("a bubble near the bottom flips the action card above the reaction pill without clipping", () => {
  const layout = layoutAt({ x: 150, y: 680, width: 190, height: 64 }, true);
  assert.ok(layout);
  assert.ok(frameBottom(layout.clone) <= viewport.screenHeight - viewport.safeBottom - 8);
  assert.ok(frameBottom(layout.card) <= viewport.screenHeight - viewport.safeBottom - 8);
  assert.ok(layout.card.top >= frameBottom(layout.clone) + 10, "actions keep their own band beneath the shifted message");
  assert.ok(frameBottom(layout.pill) + 10 <= layout.clone.top, "pill stays above the bubble");
});

test("when there is no room above a top-edge bubble, pill and card move below it without colliding", () => {
  const layout = layoutAt({ x: 24, y: 40, width: 184, height: 60 });
  assert.ok(layout);
  assert.ok(frameBottom(layout.pill) + 10 <= layout.clone.top, "the bubble shifts down to reserve the reaction band");
  assert.ok(layout.card.top >= frameBottom(layout.clone) + 10, "actions cannot cover the selected message");
  assert.ok(frameBottom(layout.card) <= viewport.screenHeight - viewport.safeBottom - 8);
});

test("wide bubbles and narrow screens are clamped instead of drawing past an edge", () => {
  const dimensions = { screenWidth: 250, screenHeight: 640, safeTop: 24, safeBottom: 20 };
  const layout = layoutAt({ x: -18, y: 260, width: 400, height: 82 }, true, 240, dimensions);
  assert.ok(layout);
  for (const frame of [layout.clone, layout.pill, layout.card]) {
    assert.ok(frame.left >= 12);
    assert.ok(frame.top >= dimensions.safeTop + 6);
    assert.ok(frameRight(frame) <= dimensions.screenWidth - 12);
    assert.ok(frameBottom(frame) <= dimensions.screenHeight - dimensions.safeBottom - 8);
  }
});

test("a menu selection is stable by message ID and opens only after a bounded native measurement", () => {
  assert.match(conversation, /const \[menuMessageId, setMenuMessageId\] = useState<string \| null>\(null\)/);
  assert.match(conversation, /const menuMessage = menuMessageId \? messagesById\.get\(menuMessageId\) \?\? null : null/);
  assert.match(conversation, /if \(menuMessageId && !messagesById\.has\(menuMessageId\)\) closeMessageMenu\(\)/);
  assert.match(conversation, /menuMeasureTimerRef\.current = setTimeout\(\(\) => finish\(null\), MENU_MEASURE_TIMEOUT_MS\)/);
  assert.match(conversation, /try \{\s*node\.measureInWindow/);
  assert.doesNotMatch(conversation, /requestAnimationFrame\(\(\) => \{\s*if \(request !== menuMeasureRequestRef\.current\) return;\s*node\.measureInWindow/);
  assert.match(conversation, /const MENU_MEASURE_TIMEOUT_MS = 100/);
  assert.match(conversation, /let settled = false;[\s\S]*?if \(settled \|\| request !== menuMeasureRequestRef\.current\) return;/);
  assert.match(conversation, /const valid = \[x, y, width, height\]\.every\(Number\.isFinite\) && width > 0 && height > 0/);
  assert.match(conversation, /visible=\{Boolean\(menuMessage\) && menuAnchorReady\}/);
});

test("swipe and long-press are mutually exclusive, and the menu opens as soon as the hold is recognized", () => {
  assert.match(conversation, /Gesture\.Race\(longPress, pan\)/);
  assert.match(conversation, /\.onFinalize\(\(\) => \{[\s\S]*?translateX\.value = withSpring\(0/);
  assert.match(conversation, /transform: \[\{ translateX: translateX\.value \}, \{ scale: iconScale\.value \}\]/);
  assert.match(
    conversation,
    /const longPress = Gesture\.LongPress\(\)[\s\S]{0,400}?\.minDuration\(200\)[\s\S]*?\.onStart\(\(\) => runOnJS\(onLongPress\)\(\)\)/
  );
  assert.doesNotMatch(conversation, /Gesture\.Simultaneous\(pan, longPress\)/);
});

test("one emoji press invokes exactly one reaction callback", () => {
  const emojiActions = menu.slice(menu.indexOf("REACTION_EMOJIS.map"), menu.indexOf("const card = ("));
  assert.ok(emojiActions.length > 0, "the reaction strip is present");
  assert.equal((emojiActions.match(/onReact\(emoji\)/g) ?? []).length, 1);
});

test("the reaction strip is warmed at touch-down and plays on the opening frame", () => {
  /* 2026-12-16 — the strip still owns a ready gate (the still glyphs paint
     first), but it opens on the same tick the menu becomes visible: the ten
     loops were prefetched the moment the finger landed, so the old 140 ms
     hold-back is now pure delay — the reaction popup must feel instant. */
  assert.match(menu, /const \[reactionsReady, setReactionsReady\] = useState\(false\)/);
  assert.doesNotMatch(menu, /setTimeout\(\(\) => setReactionsReady\(true\)/);
  assert.match(menu, /setReactionsReady\(true\);/);
  assert.match(menu, /autoPlay=\{reactionsReady\}/);
  /* Prefetch lives where the press begins, memoized to one request per session. */
  assert.match(menu, /export function prefetchReactionEmojis/);
  assert.match(menu, /Image\s*\.prefetch\(urls, \{ cachePolicy: "disk" \}\)/);
  assert.match(conversation, /prefetchReactionEmojis\(\);/);
  assert.match(conversation, /const measureForMenu = useCallback\(\(\) => \{[\s\S]{0,400}?prefetchReactionEmojis\(\);/);
  /* The native capture still gets its own frame. */
  assert.match(menu, /const \[backdropReady, setBackdropReady\] = useState\(false\)/);
  assert.match(menu, /setTimeout\(\(\) => setBackdropReady\(true\), 32\)/);
  assert.match(menu, /backdropReady \? <BlurView/);
  const pill = menu.slice(menu.indexOf("const pill ="), menu.indexOf("const card ="));
  const card = menu.slice(menu.indexOf("const card ="), menu.indexOf("if (!mounted)"));
  assert.doesNotMatch(pill, /<BlurView/, "the reaction strip is an opaque control, not a second blur pass");
  assert.doesNotMatch(card, /<BlurView/, "the action card is an opaque control, not a second blur pass");
});

test("opening release is guarded and the native overlay is mounted only while visible", async () => {
const source = readCurrentFile(new URL("../components/chat/MessageActionMenu.tsx", import.meta.url), "utf8");
assert.match(source, /if \(!mounted\)/); assert.match(source, /usePopupFade\(visible, false, onExitComplete\)/); assert.match(source, /onRequestClose/); assert.match(source, /previewWidth|cloneScrollable/);
});
