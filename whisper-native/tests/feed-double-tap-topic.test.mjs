/**
 * SLICE 2 — DOUBLE TAP TO LIKE, AND A PAGE FOR EVERY TOPIC.
 *
 * Two X behaviours, both of which have a wrong way to do them:
 *
 *   1. Double-tapping a post's photo likes it. Done naively that also fires the
 *      single tap — and on a view-once whisper the single tap SPENDS the
 *      viewer's one look, which is irreversible. So either the window is real
 *      (the classifier is RUN below) or the shortcut costs people money.
 *   2. A topic is a place. Ours was inert text on the card plus a chip that only
 *      narrowed the list in place, so a topic could not be linked to and could
 *      not be read on its own.
 *
 * The classifier is imported and executed; the screens import react-native, so
 * their halves are read from source.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

import {
  DOUBLE_TAP_WINDOW_MS,
  LIKE_BURST_MS,
  MAX_TAP_DISTANCE_PX,
  burstPlacement,
  classifyTap,
  likeOnDoubleTap,
} from "../lib/doubleTapCore.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const photo = read("../components/feed/PhotoWhisper.tsx");
const card = read("../components/feed/FeedCard.tsx");
const feed = read("../screens/feed/PublicFeedScreen.tsx");
const topic = read("../app/topic/[topic].tsx");
const routes = read("../constants/routes.ts");
const layout = read("../app/_layout.tsx");

/* ===================================================================== *
 * 1. The clock                                                          *
 * ===================================================================== */

test("two quick taps in one place are a double tap; anything else is not", () => {
  const first = { at: 1000, x: 40, y: 60 };

  /* Inside the window, in the same spot. */
  assert.deepEqual(classifyTap(first, { at: 1000 + DOUBLE_TAP_WINDOW_MS, x: 44, y: 58 }), {
    double: true,
    record: null,
  });

  /* A tap that arrives too late starts a new pair, and keeps itself as the
     first half of the next one. */
  assert.deepEqual(classifyTap(first, { at: 1000 + DOUBLE_TAP_WINDOW_MS + 1, x: 40, y: 60 }), {
    double: false,
    record: { at: 1000 + DOUBLE_TAP_WINDOW_MS + 1, x: 40, y: 60 },
  });

  /* Nothing before it: a first tap, recorded. */
  assert.deepEqual(classifyTap(null, first), { double: false, record: first });

  /* A clock that moved backwards (a device time change mid-gesture) is not a
     double tap, and must not be treated as one. */
  assert.equal(classifyTap(first, { at: 900, x: 40, y: 60 }).double, false);
});

test("two taps far apart are two taps, not a like", () => {
  const first = { at: 1000, x: 10, y: 10 };
  /* A tap at the bottom of a tall photo after one at the top: different intent,
     and on a view-once plate the second one is a real spend. */
  assert.equal(classifyTap(first, { at: 1100, x: 10, y: 10 + MAX_TAP_DISTANCE_PX + 1 }).double, false);
  /* Exactly at the limit still counts — the boundary is inclusive. */
  assert.equal(classifyTap(first, { at: 1100, x: 10 + MAX_TAP_DISTANCE_PX, y: 10 }).double, true);
  /* And the pair is forgotten once it resolves, so a drumroll of taps cannot
     read as a long chain of doubles. */
  const second = { at: 1100, x: 10, y: 10 };
  const verdict = classifyTap(first, second);
  assert.equal(verdict.double, true);
  assert.equal(classifyTap(verdict.record, { at: 1200, x: 10, y: 10 }).double, false);
});

test("a double tap can only ever LIKE", () => {
  assert.equal(likeOnDoubleTap(false), true, "an unliked post is liked");
  assert.equal(likeOnDoubleTap(true), false, "an already-liked post is left alone, never un-liked");
});

test("the heart lands under the finger, inside the picture", () => {
  assert.deepEqual(burstPlacement(100, 50, 84), { left: 58, top: 8 });
  /* Garbage coordinates (a synthetic gesture, a NaN from a recycled view) still
     place the heart somewhere valid instead of off-screen. */
  assert.deepEqual(burstPlacement(Number.NaN, -20, 84), { left: 0, top: 0 });
  assert.ok(LIKE_BURST_MS > 0 && LIKE_BURST_MS < 1000, "the heart is a flourish, not a state");
});

/* ===================================================================== *
 * 2. The gesture on the photo                                           *
 * ===================================================================== */

test("the window is only open where double tap was asked for", () => {
  /* Without the callback the tap is instant and identical to before: that is
     what every other caller of `PhotoWhisper` keeps. */
  assert.match(photo, /if \(!onDoubleTapLike\) \{\s*\n\s*open\?\.\(\);\s*\n\s*return;\s*\n\s*\}/);
  /* With it, the single-tap action waits out the window — otherwise a like
     lands after the viewer opened, or after a view-once look was spent. */
  assert.match(photo, /pendingOpenRef\.current = setTimeout\(\(\) => \{\s*\n\s*pendingOpenRef\.current = null;\s*\n\s*open\(\);\s*\n\s*\}, DOUBLE_TAP_WINDOW_MS\);/);
  assert.match(photo, /const verdict = classifyTap\(tapRef\.current, \{ at: Date\.now\(\), x: locationX, y: locationY \}\);/);
  assert.match(photo, /if \(verdict\.double\) \{\s*\n\s*cancelPendingOpen\(\);\s*\n\s*onDoubleTapLike\(\);\s*\n\s*showBurst\(locationX, locationY\);/);
  /* A pending single tap is cancelled on unmount, so a card scrolled away
     cannot open a viewer or spend a look from beyond the grave. */
  assert.match(photo, /React\.useEffect\(\(\) => \(\) => \{ cancelPendingOpen\(\); if \(burstTimer\.current\) clearTimeout\(burstTimer\.current\); \}, \[cancelPendingOpen\]\);/);
});

test("the locked plate likes WITHOUT spending the look", () => {
  /* The one that matters: `onOpen` on a locked view-once plate spends the
     viewer's single look. It goes through the same window, so two quick taps
     like the whisper and pay nothing. */
  assert.match(photo, /\(state === "locked" \|\| authorCanOpen\) && onOpen/);
  assert.match(photo, /handleTap\(event, isAuthor && openUri \? \(\) => setViewerOpen\(true\) : onOpen\)/);
  assert.match(photo, /two quick taps like the whisper WITHOUT paying for the picture/);
  /* The ordinary photo keeps its gallery, through the same handler. */
  assert.match(photo, /onPress=\{\(event\) => \{ if \(Date\.now\(\)>=suppressTapUntil\.current\) handleTap\(event, \(\) => setViewerOpen\(true\)\); \}\}/);
  /* Both surfaces draw the heart, and the heart is deaf to the next tap. */
  assert.equal((photo.match(/\{likeBurst\}/g) ?? []).length, 2, "both press surfaces show the burst");
  assert.match(photo, /<Animated\.View\s*\n\s*pointerEvents="none"/);
  assert.match(photo, /pointerEvents="none"/);
});

test("the burst animates and then leaves", () => {
  assert.match(photo, /burstProgress\.value = withSequence\(/);
  assert.match(photo, /withDelay\(LIKE_BURST_MS \* 0\.35, withTiming\(0, \{ duration: 1, easing: Easing\.linear \}\)\)/);
  assert.match(photo, /burstTimer\.current = setTimeout\(\(\) => setBurst\(\(current\) => \(current\?\.id === id \? null : current\)\), LIKE_BURST_MS\);/);
  /* The heart is a flourish on top of the picture, not a second press target. */
  assert.match(photo, /burst: \{\s*\n\s*position: "absolute",\s*\n\s*width: 84,\s*\n\s*height: 84,/);
});

test("the card and the feed pass it through, and only where a like can land", () => {
  assert.match(card, /onDoubleTapLike\?: \(\) => void;/);
  assert.match(card, /onDoubleTapLike=\{onDoubleTapLike\}/);
  /* Signed out, or already liked: no window, no burst, no un-like. */
  assert.match(feed, /doubleTapLike=\{Boolean\(userId\) && likeOnDoubleTap\(Boolean\(liked\[item\.id\]\)\)\}/);
  assert.match(feed, /onDoubleTapLike=\{props\.doubleTapLike \? \(\) => actions\.toggleLikeDirect\(post\) : undefined\}/);
  assert.match(feed, /import \{ likeOnDoubleTap \} from "@\/lib\/doubleTapCore";/);
  assert.match(topic, /userId && likeOnDoubleTap\(Boolean\(engagement\.liked\[item\.id\]\)\)/);
});

/* ===================================================================== *
 * 3. The topic page                                                     *
 * ===================================================================== */

test("a topic is a route, and the card's label goes there", () => {
  assert.ok(existsSync(new URL("../app/topic/[topic].tsx", import.meta.url)), "the topic page must exist");
  /* The constant must carry the dynamic segment: `/topic` alone names no file
     (there is no `app/topic.tsx`), so a push of it lands on not-found. */
  assert.match(routes, /TOPIC: '\/topic\/\[topic\]',/);
  assert.match(layout, /\.\.\.PUSH_TRANSITION/);
  /* The label on a post is a button now, not inert text. */
  assert.match(card, /router\.push\(\{ pathname: "\/topic\/\[topic\]", params: \{ topic: post\.topic \} \}\)/);
  assert.match(card, /accessibilityLabel=\{`Open the \$\{topic\.label\} topic`\}/);
  /* Feeding it a topic it does not have is a message, not a crash and not an
     empty feed pretending the topic exists. */
  assert.match(topic, /if \(!topic\) \{/);
  assert.match(topic, /Nothing under that topic/);
  assert.match(topic, /const slug = typeof params\.topic === "string" \? params\.topic : "";/);
});

test("the page is the feed's own query, pointed at one topic", () => {
  /* A real server-side filter — `public_feed_page` takes `p_topic` — not a
     client-side sift of a page the reader would have to scroll. */
  assert.match(topic, /fetchFeedPage\(\{ sort, topic: topic\.key, search: "" \}, offset, PAGE\)/);
  assert.match(read("../lib/feed.ts"), /p_topic: query\.topic,/);
  /* The two orders X offers, and nothing invented. */
  assert.match(topic, /const SORTS = \[\s*\n\s*\{ key: "trending", label: "Top" \},\s*\n\s*\{ key: "new", label: "Latest" \},\s*\n\s*\] as const;/);
  assert.match(topic, /useLocalSearchParams<\{ topic\?: string \}>\(\)/);
});

test("the page behaves like every other list: pages, refreshes, and survives a failure", () => {
  /* One request number guards the list against a slow page landing on top of a
     newer one. */
  assert.match(topic, /const request = \+\+seq\.current;/);
  assert.match(topic, /if \(request !== seq\.current\) return;/);
  /* Infinite scroll. */
  assert.match(topic, /onEndReached=\{\(\) => \{\s*\n\s*if \(!hasMore \|\| loadingMore \|\| loading\) return;/);
  /* Pull to refresh. */
  assert.match(topic, /<RefreshControl\s*\n\s*refreshing=\{refreshing\}/);
  /* A failed load says so and keeps whatever was on screen, rather than
     blanking the page or inventing rows. */
  assert.match(topic, /setFailed\(true\);/);
  assert.match(topic, /\{failed \? "Couldn't load this topic" : "Quiet in here"\}/);
  assert.match(topic, /The connection dropped before the topic answered\. Pull down to try again\./);
  /* A reconnect re-runs the load, like the inbox and the feed. */
  assert.match(topic, /useReconnect\(\s*\n?\s*useCallback\(\(\) => \{\s*\n\s*void load\(\{ reset: true \}\);/);
});
