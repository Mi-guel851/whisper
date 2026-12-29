/**
 * THE REPLY CARD, NATIVE (2026-12-29) — the web's twin.
 *
 * The gesture, the shared draft and the identity toggle are asserted from the
 * native side so a change made only in `components/feed/FeedReplySheet.tsx` or
 * only in `screens/feed/PublicFeedScreen.tsx` fails here rather than in review.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = new URL("../", import.meta.url).pathname;
const read = (file) => readFileSync(path.join(root, file), "utf8");

test("the reply card is a sheet, not a screen", () => {
  const sheet = read("components/feed/FeedReplySheet.tsx");
  assert.match(sheet, /from "@\/components\/Sheet"/, "built on the app's own sheet");
  assert.match(sheet, /variant="sheet"/);
  assert.match(sheet, /showHandle/, "and carries the handle every sheet has");
  assert.ok(!/<Modal/.test(sheet), "no bare RN Modal");
  assert.ok(!/router\.push/.test(sheet), "opening replies must not navigate away from the feed");
});

test("the composer keeps anonymity and one send path", () => {
  const sheet = read("components/feed/FeedReplySheet.tsx");
  assert.match(sheet, /accessibilityRole="switch"/, "the identity toggle is a switch");
  assert.match(sheet, /accessibilityLabel="Show my public @username on this reply"/);
  assert.match(sheet, /maxLength=\{280\}/, "the same limit as the inline composer");
  assert.match(sheet, /onPress=\{onSend\}/, "sending is delegated, not reimplemented");

  const screen = read("screens/feed/PublicFeedScreen.tsx");
  assert.match(screen, /draft=\{replyDraft\}/, "one draft, shared with the inline composer");
  assert.match(screen, /isAnonymous=\{replyIsAnonymous\}/, "one identity choice");
  assert.match(screen, /sendReply\(replySheetPost\)/, "one send path");
});

test("the reply icon opens the card, and the inline thread still exists", () => {
  const card = read("components/feed/FeedCard.tsx");
  assert.match(card, /onPress=\{onOpenReplies \?\? onOpenThread\}/, "the bubble prefers the card");
  const screen = read("screens/feed/PublicFeedScreen.tsx");
  assert.match(screen, /openReplies: \(post\) => \{ void rowLatest\.current\.openReplies\(post\); \}/,
    "dispatched through the stable action object, so rows stay memoized");
  assert.match(screen, /const loadReplies = useCallback/, "one loader for sheet and thread");
  assert.match(screen, /threads\[post\.id\]\) return;/, "which does not refetch a conversation it already has");
});
