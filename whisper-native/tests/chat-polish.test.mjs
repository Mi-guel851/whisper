import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const conversation = read("../app/conversation.tsx");
const theme = read("../lib/theme.ts");
const share = read("../components/ShareMessageCard.tsx");
const dock = read("../app/(tabs)/_layout.tsx");

/* ------------------------------------------------------------------ */
/* Opening a chat                                                      */
/* ------------------------------------------------------------------ */

test("a thread opens on the first unread message, otherwise on the latest", () => {
  /* The report was "a chat opens somewhere in yesterday" — the wrong end of
     the thread. The anchor is picked once, in list order: the unread divider
     if the thread has one, the end if it does not. */
  assert.match(
    conversation,
    /const unreadIndex = rows\.findIndex\(\(row\) =>\s*row\.kind === "unread" \|\| \(row\.kind === "message" && row\.message\.sender_id !== userId && !row\.message\.read_at\)\s*\);/
  );
  assert.match(conversation, /initialTargetRef\.current = unreadIndex >= 0 \? unreadIndex : "end";/);
  /* "Last read" is inclusive: a thread whose only unread rows are mine opens
     at the end, which is where my own last message is. */
  assert.match(conversation, /const mineJustSent = last\?\.kind === "message" && last\.message\.sender_id === userId;/);
});

test("the opening jump is re-applied until it lands, then hands over to the reader", () => {
  /* A long thread is still measuring after the first paint, so one
     `scrollToIndex` lands short. The jump repeats — throttled, and capped so
     it can never fight a reader — and stops the moment the anchor row is
     actually on screen. */
  assert.match(conversation, /if \(now - initialAppliedAtRef\.current < 80\) return;/);
  assert.match(conversation, /if \(initialAttemptsRef\.current > 16\) \{[\s\S]*?initialTargetRef\.current = null;/);
  assert.match(conversation, /viewabilityConfigRef = useRef\(\{ itemVisiblePercentThreshold: 10 \}\)/);
  assert.match(conversation, /viewabilityConfig=\{initialViewabilityConfig\}/);
  assert.match(conversation, /onViewableItemsChanged=\{onInitialViewable\}/);
  assert.match(conversation, /if \(viewableItems\.some\(\(entry\) => entry\.index === target\)\) \{\s*initialTargetRef\.current = null;/);
  /* Every chance to re-measure while an anchor is pending. */
  assert.match(conversation, /onContentSizeChange=\{\(\) => \{\s*if \(initialTargetRef\.current !== null\) applyInitialTarget\(\);/);
  assert.match(conversation, /onLayout=\{\(\) => \{[\s\S]*?if \(initialTargetRef\.current !== null\) \{\s*applyInitialTarget\(\);/);
  /* A finger on the list ends the chase: the reader is in charge. */
  assert.match(conversation, /onScrollBeginDrag=\{\(\) => \{\s*initialTargetRef\.current = null;/);
  /* And an unmeasured row still gets a landing, via the offset fallback. */
  assert.match(conversation, /onScrollToIndexFailed=\{\(info\) => \{/);
});

/* ------------------------------------------------------------------ */
/* The composer                                                        */
/* ------------------------------------------------------------------ */

test("the composer is opaque chrome sitting on the bottom edge", () => {
  /* Two reports, one fix: the bar floated above the bottom (dead space under
     it) and it was translucent (the thread read through it). The inset is
     trimmed rather than added, the surface is a palette colour, and no
     caption row sits under the input. */
  assert.match(conversation, /const composerBottomInset = keyboardOpen \? 6 : Math\.max\(insets\.bottom - 12, 8\);/);
  assert.equal((conversation.match(/paddingBottom: composerBottomInset/g) ?? []).length, 2);
  assert.match(conversation, /composerInner: \{[\s\S]*?backgroundColor: CHAT\.chromeSolid,/);
  assert.match(conversation, /composer: \{ paddingHorizontal: 10, paddingTop: 6 \},/);
  assert.ok(!/composerHint|both play once/.test(conversation), "the composer owns no caption row");
  /* The token exists in both themes — an opaque chrome surface, never a
     translucent one. */
  assert.match(theme, /chromeSolid: string;/);
  assert.match(theme, /chromeSolid: "#0B0B10",/);
  assert.match(theme, /chromeSolid: "#FFFFFF",/);
});

/* ------------------------------------------------------------------ */
/* Reactions                                                           */
/* ------------------------------------------------------------------ */

test("a reaction pill hangs off the bottom edge of the bubble it answers", () => {
  /* The report: pills floated "far away" from the reacted text. They are now
     an inert overlay anchored to the bubble's own frame — the web's
     `-bottom-2.5` — with the timestamp pushed clear underneath. */
  assert.match(conversation, /<View style=\{styles\.bubbleWrap\}>/);
  assert.match(conversation, /bubbleWrap: \{ position: "relative" \},/);
  assert.match(conversation, /reactionOverlay: \{ position: "absolute", bottom: -10, flexDirection: "row", gap: 4 \},/);
  assert.match(conversation, /reactionOverlayTheirs: \{ left: 12 \},/);
  assert.match(conversation, /reactionOverlayMine: \{ right: 12 \},/);
  assert.match(conversation, /style=\{\[styles\.reactionOverlay, mine \? styles\.reactionOverlayMine : styles\.reactionOverlayTheirs\]\}/);
  /* Inert: the pills never eat a tap meant for the bubble. */
  assert.match(conversation, /<View\s*pointerEvents="none"\s*style=\{\[styles\.reactionOverlay,/);
  /* Opaque chip on the canvas colour, and room for it below the bubble. */
  assert.match(conversation, /reactionChip: \{[\s\S]*?backgroundColor: CHAT\.canvas,/);
  assert.match(conversation, /metaRowWithReaction: \{ marginTop: 16 \},/);
  assert.match(conversation, /reactionEntries\.length > 0 && styles\.metaRowWithReaction/);
});

/* ------------------------------------------------------------------ */
/* The share card's header                                             */
/* ------------------------------------------------------------------ */

test("every shared card is headed by the invitation, in bold", () => {
  assert.match(share, /const DEFAULT_PROMPT = "Send Me Anonymous Whispers";/);
  assert.doesNotMatch(share, /send me anonymous messages!/);
  /* The band is the brand ramp with the line over it, at weight 900. */
  assert.match(share, /promptText: \{ color: "#ffffff", lineHeight: 14, fontWeight: "900", textAlign: "center" \}/);
  assert.match(share, /styles\.promptBand/);
  assert.match(share, /\{prompt\}/);
});

/* ------------------------------------------------------------------ */
/* The dock                                                            */
/* ------------------------------------------------------------------ */

test("the navigation dock wears the theme instead of a permanent dark slab", () => {
  /* The glass pass made the dock platform-split: iOS paints a translucent theme
     film over a real expo-blur layer (intensity inside the 60–80 brief), and
     Android — where the only blur backend is the banned Dimezis — paints the
     theme's solid surface as the spec's semi-opaque fallback. What may never
     come back is a hardcoded slab: every paint must derive from COLORS/GLASS,
     `experimentalBlurMethod` must stay unmentioned, and the hairline above the
     bar is the themed 8% pair at real hairline width. */
  assert.match(dock, /const barBackground = glassy/);
  assert.match(dock, /: COLORS\.surfaceSolid;/);
  assert.match(dock, /const tint = GLASS\.tint;/);
  assert.doesNotMatch(dock, /barBackground = "#0a0814"/);
  assert.match(dock, /backgroundColor: barBackground/);
  assert.doesNotMatch(dock, /experimentalBlurMethod/);
  assert.match(dock, /intensity=\{68\}/);
  assert.match(dock, /borderTopWidth: StyleSheet\.hairlineWidth/);
  assert.match(dock, /rgba\(255,255,255,0\.08\)/);
  assert.match(dock, /rgba\(22,23,44,0\.08\)/);
});

/* ------------------------------------------------------------------ */
/* The inbox long-press menu                                           */
/* ------------------------------------------------------------------ */

const inbox = read("../app/(tabs)/dms.tsx");

test("the inbox menu anchors to a measured row, never to raw touch coordinates", () => {
  /* The report: long-pressing a row flashed a cut sliver that vanished on the
     next tap. The anchor used to come from the press event; a missing
     coordinate made the placement arithmetic `NaN`, which Yoga paints as a
     zero-size card at the screen edge. The row is measured instead. */
  assert.match(inbox, /<View ref=\{rowRef\} style=\{styles\.cardSlot\} collapsable=\{false\}>/);
  assert.match(inbox, /node\.measureInWindow\(\(x, y, rowWidth, rowHeight\) => \{/);
  assert.match(inbox, /if \(Number\.isFinite\(x\) && Number\.isFinite\(y\)\) \{/);
  assert.doesNotMatch(inbox, /nativeEvent\.page[XY]/);

  /* And the placement can only produce a point on screen: clamped to the
     viewport, centred when there is no usable anchor, flipped above the row
     when the card would not fit below it. */
  assert.match(inbox, /const anchored = Boolean\(point && Number\.isFinite\(point\.x\) && Number\.isFinite\(point\.y\)\);/);
  assert.match(inbox, /const left = anchored\s*\?\s*Math\.max\(8, Math\.min\(point!\.x, Math\.max\(8, width - menuWidth - 8\)\)\)\s*:\s*Math\.max\(8, Math\.round\(\(width - menuWidth\) \/ 2\)\);/);
  assert.match(inbox, /const bottom = anchored && flipUp \? Math\.max\(8, height - point!\.y \+ 6\) : undefined;/);
});

test("the inbox list answers a tap immediately", () => {
  /* "As smooth as WhatsApp — every click responds fast." The rows were plain
     function components rendered with a fresh arrow function per row per
     render, so one keystroke in the search field re-rendered the whole inbox;
     the list also mounted every row it had. Now: a memoised row, stable
     handlers, a hoisted key extractor, and windowing. */
  assert.match(inbox, /const ChatCard = React\.memo\(ChatCardBase\);/);
  assert.match(inbox, /onOpen: \(conversation: ConversationRow\) => void;/);
  assert.match(inbox, /onPress=\{\(\) => onOpen\(conversation\)\}/);
  assert.match(inbox, /const renderRow = useCallback\(/);
  assert.match(inbox, /renderItem=\{renderRow\}/);
  assert.match(inbox, /keyExtractor=\{keyExtractor\}/);
  assert.match(inbox, /const keyExtractor = \(item: ConversationRow\) => item\.id;/);
  /* Plain `includes`: these are JSX prop literals, not patterns — a `{8}`
     inside a RegExp is a quantifier, not a brace. */
  for (const prop of ["initialNumToRender={8}", "maxToRenderPerBatch={8}", "updateCellsBatchingPeriod={40}", "windowSize={7}", "removeClippedSubviews"]) {
    assert.ok(inbox.includes(prop), `the inbox list sets ${prop}`);
  }
});

test("the inbox menu is an opaque sheet over a dismiss surface", () => {
  /* Item 11 of the report: no pop-up may be transparent. The card is the
     theme's opaque chrome colour, the dim layer is the app's shared scrim, and
     it stays mounted for the fade-out instead of vanishing. */
  assert.match(inbox, /menuDepth: \{ \.\.\.StyleSheet\.absoluteFillObject, borderRadius: 16, backgroundColor: COLORS\.surfaceSolid \},/);
  assert.match(inbox, /backgroundColor: COLORS\.surfaceSolid,\s*\}/);
  assert.match(inbox, /menuScrim: \{ backgroundColor: popupScrim\(GLASS\.tint === "dark"\) \},/);
  assert.match(inbox, /RNAnimated\.timing\(pop, \{ toValue: 0, duration: 90,/);
});
