/**
 * THE PREVIEW CARD IS TAP-TO-OPEN, ALL OF IT.
 *
 * The bug this pins (reported 2026-12-27): on the dashboard the post cards
 * "don't open the post when you tap them". The handler was not missing — it
 * wrapped the head, the body and the media, and stopped before the footer row
 * of icons. So the lower third of every card, and the padding around it, was
 * dead surface: a tap there did nothing at all, which a person reads as "the
 * card doesn't open".
 *
 * The card now has ONE press target around everything, and the controls inside
 * it keep their own presses (they are Pressables, and each handler calls
 * stopPropagation so a like never doubles as "open the thread").
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const card = read("../components/home/AppHomePostCard.tsx");
const cell = read("../components/home/HomePostCell.tsx");
const home = read("../app/(tabs)/feed.tsx");

test("one press target wraps the whole card — head, body, media AND the action row", () => {
  const open = card.indexOf("onPress={onOpen}");
  assert.ok(open > 0, "the card opens the thread");
  const actions = card.indexOf("<View style={styles.actions}>");
  assert.ok(actions > open, "the action row sits inside the press target");
  /* The press target closes AFTER the footer's own closing View — i.e. the
     row is a child of the tap surface, not a sibling below it. */
  const tail = card.slice(card.indexOf('accessibilityLabel="Share this whisper"'));
  assert.match(
    tail,
    /<\/Pressable>\s*<\/View>\s*<\/Pressable>\s*<\/PlainPanel>/,
    "the footer row closes inside the card's press target"
  );
  /* Exactly one card-level Pressable: no second, competing target. */
  assert.equal(
    (card.match(/onPress=\{onOpen\}/g) ?? []).length,
    1,
    "the card has a single open-post handler at card level"
  );
  assert.match(card, /style=\{\(\{ pressed \}\) => \[styles\.card, pressed && styles\.pressed\]\}/);
  assert.match(card, /accessibilityRole="button"/);
  assert.match(card, /accessibilityLabel=\{`Open whisper by \$\{name\}`\}/);
});

test("the controls inside the card keep their own presses", () => {
  for (const label of [
    "Like this whisper",
    "Unlike this whisper",
    "View comments",
    "Repost this whisper",
    "Share this whisper",
    "Ask Whisper AI about this post",
  ]) {
    const index = card.indexOf(label);
    assert.ok(index > 0, `the card keeps its ${label} control`);
    const handler = card.slice(index, index + 520);
    assert.match(handler, /stopPropagation\(\)/, `${label} does not also open the post`);
  }
});

test("home routes every card to the full post screen", () => {
  /* The preview's tap lands on /whisper-detail with the post id; that screen
     renders the root, its thread and its composer — the post "fully". */
  assert.match(home, /const openPost = useCallback\(\(post: FeedPost\) => \{/);
  assert.match(home, /router\.push\(\{ pathname: ROUTES\.POST_DETAIL, params: \{ postId: post\.id \} \}\)/);
  assert.match(cell, /onOpen=\{\(\) => onOpen\(post\)\}/);
  assert.match(home, /onOpen=\{cellActions\.onOpen\}/);
});
