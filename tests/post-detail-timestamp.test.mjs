import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const card = read('components/feed/FeedPostCard.tsx');
const feed = read('app/public-feed/FeedClient.tsx');
const feedLib = read('lib/feed.ts');
const css = read('app/globals.css');
const nativeCard = read('whisper-native/components/feed/FeedCard.tsx');
const nativeFormat = read('whisper-native/lib/format.ts');

/* Reported from a phone: opening a shared post on the web showed only "14h"
   (or, past a day, nothing at all) while the app printed the full date. Both
   clients now print the detail stamp; these assertions keep them together. */

test('the app has always printed a full stamp on the opened post', () => {
  assert.match(nativeCard, /isFocal \? \(/);
  assert.match(nativeCard, /\{formatFocalTimestamp\(post\.created_at\)\}/);
  const formatter = nativeCard.slice(
    nativeCard.indexOf('function formatFocalTimestamp'),
    nativeCard.indexOf('export const FeedCard'),
  );
  assert.match(formatter, /hour: "numeric", minute: "2-digit"/);
  assert.match(formatter, /month: "short", day: "numeric", year: "numeric"/);
  assert.match(formatter, /\$\{timePart\} · \$\{datePart\}/);
});

test('the web prints the same stamp on the opened post', () => {
  // `fullPostDate` is the web twin of `formatFocalTimestamp`, with the same shape.
  const helper = feedLib.slice(
    feedLib.indexOf('export function fullPostDate'),
    feedLib.indexOf('export function engagementRate'),
  );
  assert.match(helper, /hour: "numeric", minute: "2-digit"/);
  assert.match(helper, /month: "short", day: "numeric", year: "numeric"/);
  assert.match(helper, /`\$\{time\} · \$\{day\}`/);

  // The card renders it as visible text, not only as a hover tooltip — the
  // report came from a phone, which has no `title=` hover.
  const stamp = card.slice(
    card.indexOf('{isFocal && ('),
    card.indexOf('<FeedActionBar'),
  );
  assert.ok(stamp.length > 0, 'the focal card carries a stamp block');
  assert.match(stamp, /<time\b/);
  assert.match(stamp, /className="feed-focal-time"/);
  assert.match(stamp, /\{fullPostDate\(node\.created_at\)\}/);
  // …and it is a real, readable line in the stylesheet rather than a bare span.
  assert.match(css, /\.feed-focal-time \{[^}]*border-top: 1px solid var\(--theme-border\)/);
  assert.match(css, /\.feed-focal-time \{[^}]*font-variant-numeric: tabular-nums/);
});

test('a permalink keeps its date past the feed\'s one-day stamp window', () => {
  // `showFeedTimestamp` hides the compact "5h" after 24h. That rule is for the
  // timeline; a permalink is the record of when something was said.
  const stamp = card.slice(
    card.indexOf('{isFocal && ('),
    card.indexOf('<FeedActionBar'),
  );
  assert.doesNotMatch(stamp, /showFeedTimestamp/);

  const focal = card.slice(
    card.indexOf('const isFocal ='),
    card.indexOf('const isMine ='),
  );
  assert.match(focal, /focalId === node\.id/);
});

test('only a conversation view is focal, and the id reaches a shared reply', () => {
  // A timeline card must keep the compact stamp — passing the id everywhere
  // would print two dates on every row.
  assert.match(feed, /focalId=\{isConversation \? focusId : null\}/);

  // A share link usually points at a reply, so the id has to survive recursion;
  // resolving it into a depth-0 boolean would date the wrong card.
  assert.match(card, /focalId\?: string \| null;/);
  const recursion = card.slice(
    card.indexOf('{visibleChildren.map((child, childIndex) => ('),
    card.indexOf('{controller.threadHasMore?.[node.id]'),
  );
  assert.match(recursion, /focalId=\{focalId\}/);
});

test('the two clients agree on the stamp wording', () => {
  // Same locale-aware pieces in both, so one date never reads "6:49 AM · Dec 2,
  // 2026" on the site and "06:49 · 2 Dec 2026" in the app.
  for (const source of [feedLib, nativeCard]) {
    assert.match(source, /toLocaleTimeString\(/);
    assert.match(source, /toLocaleDateString\(/);
  }
  assert.match(nativeFormat, /export function shortDate/);
});

test('the app keeps the stamp in the same place, for the same reason', () => {
  const detail = read('whisper-native/app/whisper-detail.tsx');
  // The screen that a share link and a notification tap open marks its post focal.
  assert.match(detail, /^\s+isFocal$/m);

  const cardSource = nativeCard;
  const stampStart = cardSource.indexOf('{isFocal ? (');
  const actionsStart = cardSource.indexOf('{!readOnlyActions ? (');
  assert.ok(stampStart > 0 && actionsStart > stampStart, 'stamp sits above the action row');
  // …after the body and poll, so it reads as the post's footnote rather than
  // as part of the header line.
  assert.ok(cardSource.indexOf('style={[styles.body, isFocal && styles.focalBody]}') < stampStart);
  assert.ok(cardSource.indexOf('<FeedPoll') < stampStart);

  const stamp = cardSource.slice(stampStart, actionsStart);
  assert.doesNotMatch(stamp, /showFeedTimestamp/);

  // Same hairline treatment as the web's `.feed-focal-time`.
  const style = cardSource.slice(
    cardSource.indexOf('focalTimestamp: {'),
    cardSource.indexOf('quoteCard: {'),
  );
  assert.match(style, /borderTopWidth: StyleSheet\.hairlineWidth/);
  assert.match(style, /borderTopColor: COLORS\.border/);
});

test('the web mirrors the app\'s placement, too', () => {
  const stamp = card.indexOf('{isFocal && (');
  assert.ok(card.indexOf('<FeedPoll') < stamp, 'the stamp follows the post body/poll');
  assert.ok(stamp < card.indexOf('<FeedActionBar'), 'and precedes the action row');
  // The compact "5h" stays a header detail on both clients, so a focal reply
  // never prints its relative age twice.
  assert.match(card, /showFeedTimestamp\(node\.created_at\) \? \(<time/);
});
