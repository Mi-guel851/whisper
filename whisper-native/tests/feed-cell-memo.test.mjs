/**
 * THE FEED-CELL PERFORMANCE CONTRACT (2026-10-28 audit).
 *
 * The home feed and the search results render AppHomePostCard through
 * HomePostCell: a memoized cell with a named comparator, fed by stable,
 * item-bound handlers from useHomePostCellActions (latest-ref idiom). The
 * trap this pins shut is the global-feed-rerender: screen state (drawer,
 * highlight timer, refresh spinner) or ONE post's engagement change must
 * never repaint every mounted card.
 *
 * It also pins the two deliberate refusals from the same audit, so a future
 * pass cannot "optimize" them back into regressions:
 *
 *  - The chat transcript stays a FlatList. FlashList positions rows from
 *    measured heights; rows that grow after measurement (voice durations,
 *    quote wraps) left neighbours on stale offsets and bubbles physically
 *    collided (decision documented in app/conversation.tsx, 2026-10-27).
 *  - The view-once photo viewer stays cachePolicy="memory". A perf pass must
 *    never put protected photos in the disk cache.
 *
 * Static pins on source shape: these files import react-native and cannot be
 * executed here; nothing in this file claims a measured frame time.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const cell = read("../components/home/HomePostCell.tsx");
const feed = read("../app/(tabs)/feed.tsx");
const search = read("../app/feed-search.tsx");
const conversation = read("../app/conversation.tsx");
const photoWhisper = read("../components/feed/PhotoWhisper.tsx");

test("the cell is memoized behind a named field-by-field comparator", () => {
  assert.match(cell, /export const HomePostCell = memo\(function HomePostCell/);
  assert.match(cell, /function areHomePostCellPropsEqual/);
  assert.match(cell, /}, areHomePostCellPropsEqual\);/);
  /* The comparator must actually compare the engagement facts — a memo with
     a comparator that misses `liked` serves a stale heart. */
  for (const field of [
    "prev.post === next.post",
    "prev.liked === next.liked",
    "prev.likeCount === next.likeCount",
    "prev.replyCount === next.replyCount",
    "prev.imageState === next.imageState",
    "prev.pollChoice === next.pollChoice",
    "prev.highlight === next.highlight",
  ]) {
    assert.ok(cell.includes(field), `the comparator must check ${field}`);
  }
});

test("the handlers are stable and item-bound (latest-ref idiom)", () => {
  assert.match(cell, /export function useHomePostCellActions/);
  assert.match(cell, /const ref = useRef\(actions\);\s*\n\s*ref\.current = actions;/);
  /* Every handed-out callback has an EMPTY dependency array — an identity
     that moves defeats the comparator for every mounted cell. */
  const callbacks = cell.match(/useCallback\(\(post: FeedPost[\s\S]*?\}, \[\]\)/g) ?? [];
  assert.ok(callbacks.length >= 4, `stable item-bound callbacks, found ${callbacks.length}`);
  /* And the returned object itself is memoized, so a screen can put it in a
     dependency array without recreating renderItem every render. */
  assert.match(cell, /return useMemo\(/);
});

test("the home feed renders through the cell, never an inline renderItem", () => {
  assert.match(feed, /renderItem=\{renderPost\}/);
  assert.match(feed, /keyExtractor=\{postKeyId\}/);
  assert.match(feed, /const renderPost = useCallback\(/);
  assert.match(feed, /const cellActions = useHomePostCellActions\(\{ gate, openPost, engagement \}\)/);
  assert.match(feed, /<HomePostCell/);
  assert.doesNotMatch(feed, /renderItem=\{\(\{ item \}\) =>/, "no inline renderItem on the FlashList");
  assert.doesNotMatch(feed, /keyExtractor=\{\(item\) => item\.id\}/, "no fresh key function per render");
  /* The parity contract from the dashboard tests must survive the refactor:
     the poll-answer gate still keys off the session user. */
  assert.match(feed, /myId=\{userId\}/);
});

test("the search results list reuses the same memoized cell", () => {
  assert.match(search, /renderItem=\{renderResultPost\}/);
  assert.match(search, /keyExtractor=\{postKeyId\}/);
  assert.match(search, /useHomePostCellActions\(\{ gate, openPost, engagement \}\)/);
  assert.match(search, /<HomePostCell/);
});

test("the chat transcript stays a FlatList — the collision decision stands", () => {
  assert.match(conversation, /FlatList, deliberately \(2026-10-27\)/);
  assert.match(conversation, /maintainVisibleContentPosition=\{\{ minIndexForVisible: 0, autoscrollToTopThreshold: 120 \}\}/);
  assert.match(conversation, /const renderTranscriptItem = useCallback\(/);
  assert.match(conversation, /const TranscriptRow = memo\(function TranscriptRow/);
  /* The transcript must NOT be swapped to FlashList: absolutely positioned
     rows collided when a bubble grew after measurement (voice duration,
     quote wrap). If this assertion fires, someone reintroduced that bug. */
  assert.doesNotMatch(conversation, /<FlashList/, "the transcript is a normal-flow list on purpose");
});

test("view-once originals remain protected and memory-only beside ordinary galleries", () => {
  assert.match(photoWhisper, /showPhoto && protection.ready/);
  assert.match(photoWhisper, /uri=\{openUri!\}[^\n]*cachePolicy="memory"/);
  assert.match(photoWhisper, /uri=\{preview\}[^\n]*cachePolicy="memory"/);
  assert.match(photoWhisper, /viewerOpen \? <Modal visible/);
});
