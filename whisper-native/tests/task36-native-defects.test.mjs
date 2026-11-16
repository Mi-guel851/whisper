/**
 * TASK 36 — the five native defects, root causes pinned (2026-10-27).
 *
 *  1. The feed drawer "glitched before it came out": an engaged-gated
 *     GlassSurface frost mounted a beat after the tap and its Android
 *     capture resolved a beat later still. The panel is now ONE opaque
 *     surface painted from frame one (the owner sanctioned the thick
 *     opaque drawer as the smoother navigation surface).
 *  2. "Today's question" blinked on every open: the card remounted by key
 *     and swapped cache -> fresh payload mid-slide. It now renders a
 *     skeleton from frame one of every open and swaps exactly once, when
 *     the open's real-time data settles or a short cap decides the cached
 *     card is the newest data. No remount: the cycle resets the clock.
 *  3. Profile posts leaked the real display_name and the counts were
 *     fetched once. The row now wears the handle or the anonymous name
 *     (web FeedPostCard parity), and views/likes/replies/reposts stream
 *     while the screen is mounted.
 *  4. Chat messages collided: FlashList positions rows absolutely from
 *     measured heights, and DissolveRow pinned each frame to its captured
 *     idle height — a row that grew after measurement was clipped and its
 *     neighbours stacked over the invisible part. The transcript is a
 *     FlatList in normal flow (which cannot overlap, like the web), and
 *     the dissolve frame sets no height at rest.
 *  5. Reaction emoji sat in gradient pills straddling the bubble edge.
 *     They are now stamped flat on the wallpaper, in flow under the
 *     bubble — no fill, no rim, nothing absolute eating the next
 *     message's gap. (Pinned in chat-polish; asserted absent here too.)
 *
 * The web client is the reference; no web file is touched by this task.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const drawer = read("../components/feed/FeedDrawer.tsx");
const discovery = read("../components/feed/FeedDiscovery.tsx");
const layout = read("../app/_layout.tsx");
const profile = read("../screens/profile/ProfileScreen.tsx");
const conversation = read("../app/conversation.tsx");

/* ===================================================================== *
 * 1. THE DRAWER IS OPAQUE FROM FRAME ONE                                 *
 * ===================================================================== */

test("the drawer panel paints one opaque surface — no blur to arrive late", () => {
  assert.match(drawer, /surface: \{ flex: 1, backgroundColor: t\.surface \},/);
  assert.doesNotMatch(drawer, /GlassSurface/, "the frost is gone from the drawer");
  assert.doesNotMatch(drawer, /styles\.wash|GLASS_LEVELS/, "the wash is gone with it");
  assert.doesNotMatch(drawer, /blurTarget/, "the drawer takes no blur target any more");
  /* The rim and the corner survive: the X-style soft edge is identity. */
  assert.match(drawer, /<InsetRim color=\{t\.rim\} radius=\{DRAWER_CORNER\} \/>/);
  /* The layer still ignores touches while the drawer is down. */
  assert.match(drawer, /pointerEvents=\{engaged \? "auto" : "none"\} style=\{\[styles\.layer, !engaged && \{ display: "none" \}\]\}/);
});

test("the root layout keeps the content target for the surfaces that DO frost", () => {
  /* Task 33's chat menu veil still reads appContentTarget; only the drawer's
     consumption of it was removed. */
  assert.match(layout, /<BlurTargetView\s+ref=\{appContentTarget\}/);
  assert.match(layout, /<FeedDrawerOverlay \/>/);
});

/* ===================================================================== *
 * 2. THE QUESTION CARD LOADS THROUGH A SKELETON, NEVER BLINKS            *
 * ===================================================================== */

test("opening the drawer keeps cached question content in place", () => {
  assert.match(drawer, /const cardLoading = false/);
  assert.match(drawer, /motionPhase === "closed" \|\| motionPhase === "open"/);
  assert.doesNotMatch(drawer, /setCardLoading|CARD_LOAD_MIN_MS|spotlightAtOpen/);
  assert.match(drawer, /loading=\{cardLoading\}/);
});

test("the card skeletons its DATA, keeps its identity, and never remounts", () => {
  assert.match(discovery, /loading: boolean;/);
  assert.match(discovery, /openCycle: number;/);
  /* The eyebrow and the live dot stay real; the question, actions and
     spotlight slots are the placeholder. */
  assert.match(discovery, /\{loading \? \(/);
  assert.match(discovery, /testID="cardSkeleton"/);
  assert.match(discovery, /<SkeletonBox height=\{16\} radius=\{8\} width="100%" \/>/);
  assert.match(discovery, /<SkeletonBox height=\{72\} radius=\{16\} width="100%" \/>/);
  /* The blink source — the per-open key remount — is gone for good. */
  assert.doesNotMatch(drawer, /key=\{openCycle\}/);
  /* The clock resets in place: the sparks start from zero on every open
     exactly like the CSS animations they mirror. */
  assert.match(discovery, /if \(clockBase\.value === null\) clockBase\.value = frame\.timeSinceFirstFrame;/);
  assert.match(discovery, /clockBase\.value = null;\s*\n\s*clock\.value = 0;\s*\n\s*\}, \[openCycle/);
  /* The skeleton keeps the real content's rhythm so the swap moves nothing. */
  assert.match(discovery, /skelQuestion: \{ gap: 8, marginBottom: 15 \},/);
});

/* ===================================================================== *
 * 3. PROFILE: ANON-PARITY NAMES AND LIVE ANALYTICS                       *
 * ===================================================================== */

test("profile post lists use anonymous names even when a post selected public identity", () => {
  assert.match(profile, /import \{ anonNameFor, useAnonName, ensureAnonNames/);
  /* Every anonymous post gets its actual author's pseudonym; an explicitly
     public post alone may show its handle. The own header is anonymous too. */
  /* The header keeps the anonymous handle by default. The ONLY exception is
     the gated public link: an outside guest may see the owner's real name
     when the server released it, and a signed-in visitor never does. */
  assert.match(profile, /const name = mode === "own" \? \(profile\?\.display_name\?\.trim\(\) \|\| profile\?\.username \|\| fallbackName\) : fallbackName;/,
    "the header is the anonymous handle for everyone but the owner");
  const identity = profile.slice(profile.indexOf("  const identityFor ="), profile.indexOf("  /* Optimistic like"));
  assert.doesNotMatch(identity, /post\.is_anonymous|author_display_name|author_username/);
  assert.match(profile, /displayName: anonNameFor\(post\.author_id\)/);
  assert.match(identity, /avatarUrl: null.*username: null/);
  assert.doesNotMatch(
    profile,
    /displayName: profile\?\.display_name \?\? profile\?\.username \?\? null,\s*\n\s*username: profile\?\.username \?\? null,\s*\n\s*verified: mode === "own"/,
    "the real-name leak into identityFor is gone",
  );
  assert.doesNotMatch(profile, /displayName: post\.author_display_name \?\? null,/);
});

test("profile counts stream while the screen is mounted (web parity)", () => {
  assert.match(profile, /\.channel\(subscriptionTopic\(`profile-live-\$\{subjectId\}`\)\)/);
  /* The subject's post rows: views, replies and like totals ride on them. */
  assert.match(profile, /table: "public_feed_posts",\s*\n\s*filter: `author_id=eq\.\$\{subjectId\}`,/);
  assert.match(profile, /view_count: row\.view_count \?\? post\.view_count,/);
  /* New whispers from the subject land through a debounced reload. */
  assert.match(profile, /if \(payload\.eventType === "INSERT"\) \{\s*\n\s*scheduleReload\(\);/);
  assert.match(profile, /reloadTimer = setTimeout\(\(\) => \{\s*\n\s*reloadTimer = null;\s*\n\s*void loadRef\.current\(\);/);
  assert.match(profile, /loadRef\.current = load;/);
  /* Likes and reposts apply only to posts this screen shows, and the
     viewer's own optimistic taps are never double-counted. */
  assert.match(profile, /table: "public_feed_likes"/);
  assert.match(profile, /table: "public_feed_reposts"/);
  assert.match(profile, /if \(!postId \|\| !visibleIds\(\)\.has\(postId\)\) return;/);
  assert.match(profile, /if \(row\?\.user_id && row\.user_id === viewerId\) return;/);
  /* The channel dies with the screen. */
  assert.match(profile, /void supabase\.removeChannel\(channel\);/);
});

/* ===================================================================== *
 * 4. THE TRANSCRIPT CANNOT COLLIDE                                       *
 * ===================================================================== */

test("the transcript is a FlatList in normal flow", () => {
  assert.match(conversation, /<FlatList\n/);
  /* The engine itself is gone — imports, tags and ref types. The one comment
     naming FlashList records WHY the transcript left it. */
  assert.doesNotMatch(conversation, /@shopify\/flash-list|<FlashList|FlashListRef/,
    "the absolute-offset engine is gone from the transcript");
  assert.match(conversation, /const listRef = useRef<FlatList<Row>>\(null\);/);
  /* Missed jumps recover through the FlatList channel. */
  assert.match(conversation, /onScrollToIndexFailed=\{\(info\) => \{/);
  assert.match(conversation, /listRef\.current\?\.scrollToOffset\(\{ offset: info\.averageItemLength \* info\.index, animated: false \}\);/);
});

test("the dissolve frame sets no height at rest", () => {
  /* A frame locked to its captured idle height clipped any row that grew
     after measurement (voice durations, meta swaps) — half of the
     collision report. The collapse height exists only mid-dissolve, and the
     row is now its own component (components/chat/DissolveRow.tsx). */
  const dissolve = read("../components/chat/DissolveRow.tsx");
  assert.match(dissolve, /if \(progress\.value <= 0 \|\| height\.value <= 0\) return \{\};/);
  assert.match(dissolve, /height: height\.value \* \(1 - collapse\), overflow: "hidden" as const/);
  assert.match(dissolve, /const collapse = Math\.max\(0, \(progress\.value - \.72\) \/ \.28\);/);
});

test("grouped bubbles keep the web's curvature contract", () => {
  /* The rectangular "protrusions" were the overlap exposing the next
     bubble's joint corner — the corner system itself is the web's
     (20dp with a 6dp sender-side joint), pinned by the root
     chat-bubble-system suite and untouched here. */
  assert.match(conversation, /bubbleRadii\(position, true\)/);
  assert.match(conversation, /bubbleRadii\(position, false\)/);
  assert.match(conversation, /\{ maxWidth: bubbleCap, marginBottom: gapAbove\(position\) \},/);
});

/* ===================================================================== *
 * 5. REACTIONS ON THE WALLPAPER                                          *
 * ===================================================================== */

test("no pill survives anywhere in the transcript's reaction path", () => {
  assert.doesNotMatch(conversation, /reactionChip:|reactionChipMine|reactionOverlay|reactionOverflow|styles\.reactionChip/);
  assert.match(conversation, /styles\.reactionRow/);
  assert.match(conversation, /reactionEmoji: \{\s*fontSize: 16,\s*lineHeight: 20,/);
  /* The keyed summary model and its three-chip cap are untouched. */
  assert.match(conversation, /summarizeReactionChips\(reactionChips, REACTION_CHIPS_VISIBLE\)/);
});

/* ===================================================================== *
 * 6. THE PHOTO EDITOR'S HEAP BUDGET (force-close on a hand crop)         *
 * ===================================================================== */

test("the editor works on a bitmap a mid-range phone can actually hold", () => {
  const editor = read("../components/chat/PhotoSendPreview.tsx");
  /* 4096px decoded at ARGB_8888 is 64MB, and the crop's copy doubled it —
     a native OOM abort straight to the home screen, uncatchable from JS.
     2048 is the upload tier ceiling, so no sent pixel is lost. */
  assert.match(editor, /export const EDITOR_MAX_SIDE = 2048;/);
  assert.match(editor, /prepareEditorImage\(photo\.uri, w, h, EDITOR_MAX_SIDE\)/);
  assert.match(read("../lib/prepareEditorImageCore.ts"), /Math\.max\(width, height\) <= maxSide/);
  /* The clamp before the native crop call stays: a rounding disagreement
     between origin and span is also a native abort on some builds. */
  assert.match(editor, /clampCropRect\(action\.crop, dims\.w, dims\.h\)/);
});

/* ===================================================================== *
 * 7. UPLOADS: TWO TRANSPORTS, AND THE CAUSE IS NEVER SWALLOWED AGAIN     *
 * ===================================================================== */

test("a failed fetch transport falls back to the native uploader", () => {
  const uploads = read("../lib/uploads.ts");
  /* One parameter map feeds both transports — the signed body is identical. */
  assert.match(uploads, /const params: Record<string, string> = \{\};/);
  assert.match(uploads, /for \(const \[key, value\] of Object\.entries\(params\)\) form\.append\(key, value\);/);
  assert.match(uploads, /await FileSystem\.uploadAsync\(endpoint, uploadUri, \{/);
  assert.match(uploads, /uploadType: FileSystem\.FileSystemUploadType\.MULTIPART,/);
  assert.match(uploads, /parameters: params,/);
  /* The honest network message ships only when BOTH transports fail, and
     neither cause is swallowed any more. */
  assert.match(uploads, /console\.warn\(\s*"\[uploads\] fetch transport failed, falling back to the native uploader:",/);
  assert.match(uploads, /console\.warn\(\s*"\[uploads\] native uploader fallback failed too:",/);
  /* Cancellation is still distinguished from failure on both legs. */
  assert.equal((uploads.match(/throw new UploadError\("Upload cancelled\.", "ABORTED"\)/g) ?? []).length, 3);
});

