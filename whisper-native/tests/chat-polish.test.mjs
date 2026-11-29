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
  assert.match(conversation, /entries\.sort\(\(a, b\) => a\.at - b\.at\);/);
  assert.match(conversation, /if \(unreadAnchor && row\.kind === "message" && row\.id === unreadAnchor\.id\) \{\s*output\.push\(\{ kind: "unread", id: "unread-divider", count: unreadAnchor\.count \}\);\s*\}\s*output\.push\(row\);/);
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
  assert.match(conversation, /\{locked \? \([\s\S]*?<LockedBanner/);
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

test("reactions attach to the bubble with a wallpaper rim and reserved space", () => {
  assert.match(conversation, /reactionSummary.total > 0 && styles.bubbleWithReactions/);
  assert.match(conversation, /bubbleWithReactions: \{ marginBottom: 14, minWidth: 48 \}/);
  assert.match(conversation, /reactionRow: \{\s*position: "absolute",\s*bottom: -14,/);
  assert.match(conversation, /borderColor: CHAT.canvas/);
  assert.match(conversation, /reactionRowTheirs: \{ left: 8 \}/);
  assert.match(conversation, /reactionRowMine: \{ right: 8 \}/);
  assert.match(conversation, /<View\s*pointerEvents="none"\s*style=\{\[styles\.reactionRow,/);
  assert.match(conversation, /\{chip\.count > 1 \? <Text style=\{styles\.reactionCount\}>\{chip\.count\}<\/Text> : null\}/);
  assert.doesNotMatch(conversation, /textShadow/);
  /* THE METADATA LIVES WITH ITS MESSAGE (task: WhatsApp-level layout): the
     time+ticks row sits INSIDE the bubble's padding; bare photos wear a
     scrim chip on the corner; bare stickers a scrim chip beneath. Nothing
     floats on the wallpaper any more. */
  assert.match(conversation, /metaInline: \{ flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-end", marginTop: 2 \},/);
  assert.match(conversation, /metaChip: \{/);
  assert.match(conversation, /metaOverlay: \{/);
  assert.match(conversation, /const metaPlacement: "overlay" \| "chip" \| "inside" =/);
  assert.match(conversation, /\{metaInside\}/);
  assert.doesNotMatch(conversation, /metaRowWithReaction/);
  /* The count shows above one only — the web row's rule
     (`{emoji} {count > 1 ? count : ""}`), now the native one too. */
  assert.match(conversation, /\{chip\.count > 1 \? <Text style=\{styles\.reactionCount\}>\{chip\.count\}<\/Text> : null\}/);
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
  /* Live native chrome (iOS Liquid Glass, Android 12+ RenderEffect) sits over
     the brand tint; where that cannot run — an older Android, or no scene
     target registered yet — the dock falls back to the opaque theme surface
     rather than a permanent dark slab. */
  assert.match(dock, /const liveChrome = supportsLiveChrome\(Platform\.OS, Platform\.Version\) && Boolean\(activeScreenTarget\);/);
  assert.match(dock, /const barBackground = liveChrome \? GLASS\.tabBar\.bg : COLORS\.surfaceSolid;/);
  assert.match(dock, /const tint = GLASS\.tint;/);
  assert.doesNotMatch(dock, /barBackground = "#0a0814"/);
  assert.match(dock, /backgroundColor: barBackground/);
  assert.doesNotMatch(dock, /experimentalBlurMethod/);
  assert.match(dock, /liveChrome \? \(\s*<GlassSurface[\s\S]*?material="liquid"[\s\S]*?blurTarget=\{activeScreenTarget\}[\s\S]*?\) : null/);
  assert.match(dock, /intensity=\{CHROME_BLUR_INTENSITY\}/);
  assert.match(dock, /borderTopWidth: StyleSheet\.hairlineWidth/);
  assert.match(dock, /rgba\(255,255,255,0\.08\)/);
  assert.match(dock, /rgba\(22,23,44,0\.08\)/);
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

test("the inbox menu is an opaque sheet over a dismiss surface", () => {
  /* Item 11 of the report: no pop-up may be transparent. The card is the
     theme's opaque chrome colour, the page blur is the app's shared backdrop, and
     it stays mounted for the fade-out instead of vanishing. */
  assert.match(inbox, /menuDepth: \{ \.\.\.StyleSheet\.absoluteFill, borderRadius: 16, backgroundColor: COLORS\.surfaceSolid \},/);
  assert.match(inbox, /backgroundColor: COLORS\.surfaceSolid,\s*\}/);
  assert.match(inbox, /<PopupBackdrop active=\{shouldMount\}/);
  assert.match(inbox, /menuScrim: \{ backgroundColor: "transparent" \},/);
  assert.match(inbox, /RNAnimated\.timing\(pop, \{ toValue: 0, duration: 90,/);
  /* And the entrance matches the transcript popover's snap: 64 ms, from 3%
     small. A snackbar-length ease here would undo the point of the 200 ms hold. */
  assert.match(inbox, /const MENU_ENTER_MS = 64;/);
  assert.match(inbox, /const MENU_ENTER_SCALE_FROM = 0\.97;/);
  assert.match(inbox, /RNAnimated\.timing\(pop, \{ toValue: 1, duration: MENU_ENTER_MS,/);
  assert.match(inbox, /outputRange: \[MENU_ENTER_SCALE_FROM, 1\]/);
});

test("a stale popup outro cannot unmount a menu that has already reopened", () => {
  const popupAnim = read("../lib/popupAnim.ts");
  const sheet = read("../components/Sheet.tsx");
  assert.match(inbox, /const animationRequestRef = useRef\(0\)/);
  assert.match(inbox, /if \(finished\) finishMenuClose\(request\)/);
  assert.match(inbox, /if \(request !== animationRequestRef\.current\) return/);
  assert.match(inbox, /finishMenuClose\(request\), 240/);
  assert.match(inbox, /onExited\(\)/);
  assert.match(inbox, /const closeMenu = useCallback\(\(\) => \{[\s\S]*?setMenuOpen\(false\);\s*\}, \[\]\)/);
  assert.match(inbox, /held=\{menuOpen && menuConversation\?\.id === item\.id\}/);
  assert.match(inbox, /const shouldMount = visible \|\| mounted/);
  assert.match(inbox, /visible=\{shouldMount\}/);
  assert.match(popupAnim, /transition !== transitionRef\.current \|\| visibleRef\.current/);
  assert.match(popupAnim, /mounted: visible \|\| mounted/);
  assert.match(sheet, /transition !== transitionRef\.current \|\| visibleRef\.current/);
});

/* ------------------------------------------------------------------ */
/* Quoted replies never crop, and photo uploads always stream a file   */
/* ------------------------------------------------------------------ */

test("quoted replies keep sender-side alignment under a numeric cap, and bubbles never crop", () => {
  /* The production crop AND the production mis-alignment had one root: quoted
     rows were stretched to column width (sent quotes landed on the partner's
     side) and the bubble relied on overflow:hidden over an Android measure
     pass that can return a height short of the wrapped content. WhatsApp's
     shape is sender-side, content-width, capped - so the row cap is a finite
     dp number (a real measure width for the quote) and the bubble clips
     nothing. */
  assert.match(conversation, /const hasQuote = Boolean\(replyPreview && message\.reply_to_id\);/);
  assert.match(conversation, /BUBBLE_MAX_WIDTH_FRACTION = 0\.86/);
  assert.match(conversation, /const bubbleCap = Math\.round\(windowWidth \* BUBBLE_MAX_WIDTH_FRACTION\);/);
  assert.match(conversation, /\{ maxWidth: bubbleCap, marginBottom: gapAbove\(position\) \},/);
  assert.match(conversation, /swipeOuterMine: \{ alignSelf: "flex-end" \}/);
  /* The stretch special-case is gone entirely: no quoted row may abandon its
     sender's side, on any wrapper in the chain. */
  assert.doesNotMatch(conversation, /swipeOuterQuoted|bubbleRowQuoted|bubbleQuoted/);
  const rowBlock = conversation.slice(
    conversation.indexOf("swipeOuter: {"),
    conversation.indexOf("replySwipeIcon: {")
  );
  assert.doesNotMatch(rowBlock, /stretch/);
  /* An explicit line height keeps the quote's wrapped height deterministic. */
  assert.match(conversation, /replyQuoteText: \{ fontSize: 12, lineHeight: 17/);
  /* The bubble must never clip its own text, whatever Android measures. */
  const bubbleBlock = conversation.slice(
    conversation.indexOf("  bubble: {"),
    conversation.indexOf("bubbleMine:")
  );
  assert.doesNotMatch(bubbleBlock, /overflow/);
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

test("consecutive bubbles from one sender group tightly instead of floating apart", () => {
  /* WhatsApp rhythm, now from ONE shape system (lib/bubbleShape): a run
     position per message (single/first/middle/latest-first order), 3dp
     inside a run and 10dp where the speaker changes, and group-aware
     corner reduction on the sender side only. Computed from the rendered
     row order (newestFirstRows), never from data mutation. */
  assert.match(conversation, /const older = newestFirstRows\[index \+ 1\];/);
  assert.match(conversation, /const newer = newestFirstRows\[index - 1\];/);
  assert.match(conversation, /return groupPositionOf\(same\(older\), same\(newer\)\);/);
  assert.match(conversation, /position=\{position\}/);
  assert.match(conversation, /\{ maxWidth: bubbleCap, marginBottom: gapAbove\(position\) \},/);
  assert.match(conversation, /bubbleRadii\(position, true\)/);
  assert.match(conversation, /bubbleRadii\(position, false\)/);
});

test("voice rows hold a fixed height so the loaded player never reflows the transcript", () => {
  /* A post-mount resize inside an inverted list shoves every row below it —
     the "squeezed, jumping" bubbles. The locked pill and the loaded player
     now share one minHeight. */
  assert.match(conversation, /voiceWrap: \{ marginBottom: 4, minHeight: 46, justifyContent: "center" \},/);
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

test("brand and control text is never left to the RN default black", () => {
  /* An uncolored <Text> renders black — invisible on the dark theme. The
     wordmarks (logo, country step, signed-out fallback) and the AI Write
     label were exactly that; each now carries themed ink. */
  const logo = read("../components/Logo.tsx");
  const profile = read("../app/complete-profile.tsx");
  const create = read("../app/create-whisper.tsx");
  assert.match(logo, /wordmark: \{ color: COLORS\.text, fontWeight: "800", letterSpacing: -0\.8 \},/);
  assert.match(profile, /wordmark: \{ color: COLORS\.text, fontSize: 22, fontWeight: "800", letterSpacing: -0\.7, marginTop: 8 \},/);
  assert.match(profile, /signedOutWordmark: \{ color: COLORS\.text, fontSize: 26, fontWeight: "800", letterSpacing: -0\.8 \},/);
  assert.match(create, /aiWriteText: \{ color: COLORS\.cyan, fontSize: 11, fontWeight: "700", letterSpacing: 0\.2 \},/);
  assert.match(create, /<Ionicons name="sparkles" size=\{12\} color=\{COLORS\.cyan\} \/>/);
});

