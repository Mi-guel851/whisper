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
  assert.deepEqual(layout.clone, { left: 28, top: 240, width: 190, height: 62 });
  for (const frame of Object.values(layout)) {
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
  assert.ok(layout.card.top + 10 <= layout.pill.top, "card sits above pill with a gap");
  assert.ok(frameBottom(layout.pill) + 10 <= layout.clone.top, "pill stays above the bubble");
});

test("when there is no room above a top-edge bubble, pill and card move below it without colliding", () => {
  const layout = layoutAt({ x: 24, y: 40, width: 184, height: 60 });
  assert.ok(layout);
  assert.ok(layout.pill.top >= frameBottom(layout.clone) + 10, "pill moves beneath the bubble");
  assert.ok(layout.card.top >= frameBottom(layout.pill) + 10, "card follows the pill rather than occupying its frame");
  assert.ok(frameBottom(layout.card) <= viewport.screenHeight - viewport.safeBottom - 8);
});

test("wide bubbles and narrow screens are clamped instead of drawing past an edge", () => {
  const dimensions = { screenWidth: 250, screenHeight: 640, safeTop: 24, safeBottom: 20 };
  const layout = layoutAt({ x: -18, y: 260, width: 400, height: 82 }, true, 240, dimensions);
  assert.ok(layout);
  for (const frame of Object.values(layout)) {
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

test("opening release is guarded and the native overlay is mounted only while visible", () => {
  assert.match(menu, /BACKDROP_LONG_PRESS_GUARD_MS = 100/);
  assert.match(menu, /useLayoutEffect\(\(\) => \{[\s\S]*?ignoreBackdropUntilRef\.current = visible \? Date\.now\(\) \+ BACKDROP_LONG_PRESS_GUARD_MS : 0/);
  assert.match(menu, /if \(Date\.now\(\) < ignoreBackdropUntilRef\.current\) return/);
  assert.match(menu, /cancelAnimation\(progress\);\s*progress\.value = 0;/);
  assert.match(menu, /if \(!visible\) return null/);
  /* task 28: the overlay is in-tree so the backdrop can really frost the
     chat (a native Modal window has nothing behind it to blur); Android's
     hardware back is handled where onRequestClose used to live. */
  assert.doesNotMatch(menu, /<Modal/);
  assert.match(menu, /BackHandler\.addEventListener\("hardwareBackPress"/);
  assert.doesNotMatch(menu, /CLOSE_WATCHDOG_MS|setTimeout\(\(\) => setMounted\(false\)|mounted/);
  assert.match(menu, /pointerEvents=\{visible \? "auto" : "none"\}/);
  assert.match(menu, /const fallbackCardMaxHeight = Math\.max\(/);
  assert.match(menu, /width: fallbackStackWidth/);
  /* THE PRESSED ROW IS TOLD THROUGH THE STORE, NEVER THROUGH `renderItem`.
     Passing `menuOpen` (or any menu state) to the row made `renderItem` a new
     function on press, and FlatList repaints every mounted cell when that
     identity changes — twice per open, since the measurement lands a frame
     later. The row now subscribes for its own id (lib/messageMenuFocus) and the
     screen publishes the focus only once there is a measured frame to float the
     clone on. */
  assert.match(conversation, /const menuOpen = useSyncExternalStore\s*\(\s*subscribeMenuFocus,/);
  assert.match(conversation, /setMenuFocusedMessageId\(anchor \? messageId : null\)/);
  assert.match(conversation, /style=\{menuOpen \? styles\.menuGhost : undefined\}/);
  assert.doesNotMatch(conversation, /menuOpen=\{/, "the menu state must not come back as a row prop");
  const deps = conversation.slice(
    conversation.indexOf("const renderTranscriptItem = useCallback("),
    conversation.indexOf("const renderTranscriptItem = useCallback(") + 2600
  );
  assert.doesNotMatch(deps, /^\s*menuAnchorReady,$/m, "renderItem must not depend on the menu anchor");
  assert.doesNotMatch(deps, /^\s*menuMessageId,$/m, "renderItem must not depend on the focused id");
});
