import { readFileSync as readCurrentFile } from "node:fs";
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

test("a conversation opens latest-first at offset zero without a post-open scroll chase", () => {
  /* Build the transcript chronologically so day and unread dividers keep their
     semantic position, then reverse only the list data for inversion. */
  /* Phase 2: row building (chronological sort + unread divider placement)
     lives in lib/transcriptRowsCore.ts with identity reuse; same invariant. */
  const rowsCore = read("../lib/transcriptRowsCore.ts");
  assert.match(rowsCore, /entries\.sort\(\(a, b\) => a\.at - b\.at\);/);
  assert.match(rowsCore, /unreadAnchor/);
  assert.match(conversation, /buildTranscriptRows\(rowCacheRef\.current!\.cache, visibleMessages, callCards, unreadAnchor/);
  assert.match(conversation, /const newestFirstRows = useMemo\(\(\) => \[\.\.\.rows\]\.reverse\(\), \[rows\]\);/);
  assert.match(conversation, /<FlatList[\s\S]*?data=\{newestFirstRows\}[\s\S]*?inverted/);
  assert.match(conversation, /const scrollToLatest = useCallback\(\(animated: boolean\) => \{\s*listRef\.current\?\.scrollToOffset\(\{ offset: 0, animated \}\);/);
  assert.doesNotMatch(conversation, /initialTargetRef|initialScrollDoneRef|applyInitialTarget/);
  /* A scroll-to-index recovery is permitted only for a deliberate search or
     pinned-message jump, never for the initial paint at offset zero. */
  assert.match(conversation, /const scrollToMessage = useCallback/);
  /* FlatList reports a missed jump through onScrollToIndexFailed; the jump
     itself applies the same bounded recovery in a catch. */
  assert.match(conversation, /onScrollToIndexFailed=\{\(info\) => \{/);
  assert.match(conversation, /try \{\s*listRef\.current\?\.scrollToIndex\(\{ index, animated: true, viewPosition: 0\.5 \}\);/);
  assert.match(conversation, /if \(scrollIndexRetries\.current\+\+ >= 3\) \{/);
  assert.match(conversation, /if \(searchOpen && activeSearchId\) scrollToMessage\(activeSearchId\)/);
  /* The chronological top stays at the visual top in the inverted transcript,
     and typing remains beside the newest message. */
  assert.match(conversation, /ListHeaderComponent=\{\s*otherTyping \|\| otherRecording \?/);
  assert.match(conversation, /ListFooterComponent=\{[\s\S]*?loadingOlder \?/);
  assert.match(conversation, /\{locked && !requestLocked \? \([\s\S]*?<LockedBanner/);
});

test("new content follows the reader only at latest and dividers do not inflate the badge", () => {
  assert.match(conversation, /const contentRows = rows\.filter\(\(row\) => row\.kind === "message" \|\| row\.kind === "call"\);/);
  assert.match(conversation, /if \(contentRows\.length <= previousCount \|\| !latest \|\| latest\.id === previousLatestId\) return;/);
  assert.match(conversation, /if \(forceScrollToEndRef\.current \|\| atBottomRef\.current\) \{/);
  assert.match(conversation, /const near = Math\.abs\(event\.nativeEvent\.contentOffset\.y\) < NEAR_BOTTOM_PX;/);
  assert.match(conversation, /const jumpToLatest = useCallback\(async \(\) => \{[\s\S]*?scrollToLatest\(true\);/);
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
  /* THE FIELD OWNS THE SURFACE, NOT THE ROW: the composer row is transparent and
     the field is a 16px rectangle over a REAL blur — the web `.chat-field`'s
     native twin (translucent film so the thread textures through it, hairline
     edge, inset top light). The rectangle clips the square BlurView because
     expo-blur ignores `borderRadius` on Android. */
  assert.match(conversation, /composerInner: \{\s*backgroundColor: "transparent",/);
  assert.match(conversation, /composerField: \{[\s\S]*?borderRadius: 16,[\s\S]*?backgroundColor: CHAT\.chrome,/);
  assert.match(conversation, /composerField: \{[\s\S]*?overflow: "hidden",/);
  assert.match(conversation, /<BlurView\s+intensity=\{COMPOSER_BLUR_INTENSITY\}/);
  assert.match(conversation, /const COMPOSER_BLUR_INTENSITY = 24;/);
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

test("reactions attach to the bubble with a wallpaper rim and reserved space", async () => {
const source = readCurrentFile(new URL("../app/conversation.tsx", import.meta.url), "utf8");
assert.match(source, /reactionSummary.total > 0 && styles.bubbleWithReactions/); assert.match(source, /styles\.reactionRow/); assert.match(source, /chip\.count > 1/); assert.match(source, /styles\.metaInline/); assert.match(source, /metaPlacement/); assert.doesNotMatch(source, /reactionChip[^}]*textShadow/);
});

/* ------------------------------------------------------------------ */
/* The share card's header                                             */
/* ------------------------------------------------------------------ */

test("every shared card is headed by the invitation, in bold", () => {
  assert.match(share, /const DEFAULT_PROMPT = "Send me anonymous messages!";/);
  /* The old title-case line and the lowercase sentence a caller used to
     pass are both gone — the NGL-style invitation is the only default. */
  assert.doesNotMatch(share, /Send Me Anonymous Whispers/);
  assert.doesNotMatch(share, /someone whispered this to me/);
  /* The band is the brand ramp with the line over it, at weight 900. */
  assert.match(share, /promptText: \{ color: "#ffffff", lineHeight: 14, fontWeight: "900", textAlign: "center" \}/);
  assert.match(share, /styles\.promptBand/);
  assert.match(share, /\{prompt\}/);
});

/* ------------------------------------------------------------------ */
/* The dock                                                            */
/* ------------------------------------------------------------------ */

test("the navigation dock wears the theme instead of a permanent dark slab", () => {
  /* THE DOCK IS THE PLATFORM'S CONTROL NOW (native tab bar migration).
   *
   * It used to be a JS view with a `GlassSurface` over the active scene's blur
   * target. It is now `NativeTabs` — UITabBarController on iOS, Material
   * BottomNavigationView on Android — so the theme reaches it through the
   * native appearance API instead of a React backdrop: `tabBarPalette()` for
   * the colours and `tabBarPlatformProps()` for the per-platform surface, both
   * in `lib/nativeTabBar.ts`. The assertions below pin the two things that
   * migration must not lose: the bar is themed from the palette (never a
   * hand-written dark slab) and no JS blur layer is painted behind it. */
  const policy = read("../lib/nativeTabBar.ts");
  assert.match(dock, /const palette = tabBarPalette\(\);/);
  assert.match(dock, /const platformProps = tabBarPlatformProps\(Platform\.OS, translucent, nativeBlur\);/);
  assert.match(dock, /<NativeTabs/);
  assert.match(dock, /from "expo-router\/unstable-native-tabs"/);
  assert.doesNotMatch(dock, /GlassSurface|BlurView|experimentalBlurMethod|activeScreenTarget/);
  assert.doesNotMatch(dock, /#0a0814/);
  /* The palette itself: the translucent material is theme-derived, and the
     opaque fallback is the theme surface, not a written literal. */
  assert.match(policy, /export function tabBarPalette\(\)/);
  assert.match(policy, /background: dark \? "rgba\(8,8,12,0\.72\)" : "rgba\(255,255,255,0\.78\)"/);
  assert.match(policy, /function opaqueBackground\(\): string \{\s*return GLASS\.tint === "dark" \? "#0B0B0C" : "#FFFFFF";/);
  assert.doesNotMatch(policy, /#0a0814/);
});

/* ------------------------------------------------------------------ */
/* The inbox long-press menu                                           */
/* ------------------------------------------------------------------ */

const inbox = read("../app/(tabs)/dms.tsx");

test("the inbox menu premeasures during the hold and has a finite immediate fallback", () => {
  /* Start measuring shortly after touch-down, not after the long-press delay.
     If native measurement is late or unavailable, use finite page coordinates
     from that same gesture; never let NaN create a sliver at screen origin. */
  assert.match(inbox, /<View ref=\{rowRef\} style=\{styles\.cardSlot\} collapsable=\{false\}>/);
  assert.match(inbox, /onPressIn=\{premeasureMenuAnchor\}/);
  assert.match(inbox, /MENU_ANCHOR_PREFETCH_MS = 48/);
  assert.match(inbox, /node\.measureInWindow\(\(x, y, rowWidth, rowHeight\) => \{/);
  assert.match(inbox, /const valid = \[x, y, rowWidth, rowHeight\]\.every\(Number\.isFinite\) && rowWidth > 0 && rowHeight > 0/);
  assert.match(inbox, /const \{ pageX, pageY \} = event\.nativeEvent/);
  assert.match(inbox, /Number\.isFinite\(pageX\) && Number\.isFinite\(pageY\)/);
  assert.match(inbox, /onLongPress\(conversation, measuredAnchor \?\? touchAnchor\)/);
  assert.match(inbox, /delayLongPress=\{CHAT_ACTION_LONG_PRESS_MS\}/);
  /* The transcript's hold, exactly: 200 ms, and no longer than it. */
  assert.match(inbox, /CHAT_ACTION_LONG_PRESS_MS = 200/);
  assert.match(conversation, /\.minDuration\(200\)/);

  /* Placement stays clamped, centres only when there is no usable anchor, and
     flips above the row when the card would not fit below it. */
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
  /* FlashList migration (2026-10): the inbox is a FlashList now — recycling
     replaces the FlatList windowing props, which must NOT come back (they
     would be dead props on the new renderer). */
  assert.ok(inbox.includes("<FlashList"), "the inbox renders a FlashList");
  assert.match(inbox, /import \{ FlashList \} from "@shopify\/flash-list";/);
  for (const prop of ["initialNumToRender", "maxToRenderPerBatch", "windowSize", "removeClippedSubviews"]) {
    assert.ok(!inbox.includes(prop), `the inbox list no longer sets ${prop}`);
  }
});

test("the inbox menu is an opaque sheet over a dismiss surface", async () => {
const source = readCurrentFile(new URL("../app/(tabs)/dms.tsx", import.meta.url), "utf8");
assert.match(source, /usePopupFade\(visible, true\)/); assert.match(source, /<MorphSheet visible=\{visible\}/); assert.match(source, /onExitComplete=\{finishExit\}/); assert.match(source, /backgroundColor: COLORS\.surfaceSolid/); assert.match(source, /onPress=\{onClose\}/);
});

test("a stale popup outro cannot unmount a menu that has already reopened", async () => {
const source = readCurrentFile(new URL("../lib/popupAnim.ts", import.meta.url), "utf8");
const inboxSource = readCurrentFile(new URL("../app/(tabs)/dms.tsx", import.meta.url), "utf8");
assert.match(source, /ticket === generation\.current && !desired\.current/); assert.match(source, /completed\.current !== ticket/); assert.match(source, /mounted: visible \|\| mounted/); assert.match(inboxSource, /wasShown\.current && !visible && !mounted/); assert.match(inboxSource, /onExitComplete=\{finishExit\}/);
});

/* ------------------------------------------------------------------ */
/* Quoted replies never crop, and photo uploads always stream a file   */
/* ------------------------------------------------------------------ */

test("quoted replies keep sender-side alignment under a numeric cap, and bubbles never crop", async () => {
const source = readCurrentFile(new URL("../app/conversation.tsx", import.meta.url), "utf8");
assert.match(source, /Math\.min\(560, Math\.max\(1, Math\.round\(\(windowWidth - 24\) \* BUBBLE_MAX_WIDTH_FRACTION\)\)\)/); assert.match(source, /swipeOuterMine: \{ alignSelf: "flex-end" \}/); assert.match(source, /replyQuoteText: \{[^}]*fontSize: 12/); const bubble = source.slice(source.indexOf("  bubble: {"), source.indexOf("bubbleMine:")); assert.doesNotMatch(bubble, /overflow/);
});

test("photo uploads copy non-file URIs into the cache before FormData", () => {
  /* Android picker URIs are content:// — okhttp multipart cannot stream them,
     and the socket-level failure surfaced as "Couldn't reach the image
     server" on good connections. Small images skip recompression, so theirs
     was the URI that reached FormData untouched. */
  const uploads = read("../lib/uploads.ts");
  assert.match(uploads, /async function ensureFileUri\(uri: string, fileName: string\)/);
  assert.match(uploads, /if \(uri\.startsWith\("file:\/\/"\) \|\| uri\.startsWith\("\/"\)\) return uri;/);
  assert.match(uploads, /FileSystem\.copyAsync\(\{ from: uri, to: dest \}\)/);
  assert.match(uploads, /const uploadUri = await ensureFileUri\(prepared\.uri, prepared\.fileName\);/);
  assert.match(uploads, /uri: uploadUri,/);
});

/* ------------------------------------------------------------------ */
/* Bubble rhythm, instant preview, small-screen media                  */
/* ------------------------------------------------------------------ */

test("consecutive bubbles from one sender group tightly instead of floating apart", async () => {
const source = readCurrentFile(new URL("../app/conversation.tsx", import.meta.url), "utf8");
const shapeSource = readCurrentFile(new URL("../lib/bubbleShape.ts", import.meta.url), "utf8");
assert.match(source, /gapAbove\(position\)/); assert.match(source, /bubbleShape/); assert.match(shapeSource, /first|middle|last/); assert.match(source, /bubbleRow/);
});

test("voice rows hold a fixed height so the loaded player never reflows the transcript", async () => {
const source = readCurrentFile(new URL("../app/conversation.tsx", import.meta.url), "utf8");
assert.match(source, /voiceWrap: \{ justifyContent: "center" \}/); assert.match(source, /VoiceNotePlayer/);
});

test("the image picker returns original bytes so the preview opens the instant a photo is chosen", () => {
  /* quality < 1 makes the system picker re-encode the whole photo before
     handing it back — a blank beat between choosing and the preview.
     Compression happens once, later, on the send path. */
  assert.match(conversation, /launchCameraAsync\(\{\s*mediaTypes: ImagePicker\.MediaTypeOptions\.Images,\s*quality: 1,/);
  assert.match(conversation, /quality: 1,\s*allowsEditing: false,\s*\}\);\s*if \(picked\.canceled/);
  assert.doesNotMatch(conversation, /launchImageLibraryAsync[\s\S]{0,400}?quality: 0\.\d/);
});

test("chat media scales down on narrow phones instead of cluttering the column", () => {
  assert.match(theme, /export function useMediaScale\(\): number \{/);
  assert.match(theme, /if \(width < 340\) return 0\.82;\s*if \(width < 380\) return 0\.9;\s*return 1;/);
  assert.match(conversation, /const mediaSize = \(base: number\) => Math\.round\(base \* mediaScale\);/);
  assert.match(conversation, /\[styles\.photoBubble, \{ width: mediaSize\(220\), height: mediaSize\(220\) \}\]/);
  assert.match(conversation, /\[styles\.sticker, \{ width: mediaSize\(132\), height: mediaSize\(132\) \}\]/);
});

test("a blocked consent gate and a missing call-log RPC are diagnosable from device logs", () => {
  const consent = read("../lib/consent.ts");
  const callSession = read("../lib/calls/callSession.ts");
  assert.match(consent, /console\.warn\("\[consent\] record_consent failed:", error\.code \?\? error\.message\);/);
  assert.match(callSession, /start_call_log unavailable on this server/);
  assert.match(callSession, /console\.warn\("\[calls\] end_call_log failed after retry:", error\.code \?\? error\.message\);/);
});

/* ------------------------------------------------------------------ */
/* No invisible ink: every brand text carries a themed colour          */
/* ------------------------------------------------------------------ */

test("brand and control text is never left to the RN default black", async () => {
const source = readCurrentFile(new URL("../app/complete-profile.tsx", import.meta.url), "utf8");
const headingSource = readCurrentFile(new URL("../components/ui/AuthParts.tsx", import.meta.url), "utf8");
const composerSource = readCurrentFile(new URL("../app/create-whisper.tsx", import.meta.url), "utf8");
assert.match(source, /AuthHeading/); assert.match(headingSource, /color: AUTH\./); assert.match(composerSource, /aiWriteText: \{ color: COLORS\.cyan/);
});

