/**
 * THE FIVE THINGS THAT MUST FEEL INSTANT.
 *
 *   1. A long-press opens the message menu on the frame the hold is recognised.
 *   2. The transcript scrolls without the JS thread being asked to do list work.
 *   3. A tap on a button shows its effect before the write is attempted.
 *   4. A send shows its bubble and clears the composer before the database is
 *      contacted at all.
 *   5. A cold start with no network opens the signed-in app, not a login screen.
 *
 * WHAT "VERIFIED" MEANS HERE
 *
 * The behavioural rules — the menu-focus store, the stored-session parser — are
 * RUN. The screens are read: no device, no emulator and no build exists in this
 * environment, so frame timings cannot be measured here, and nothing in this
 * file claims they were. What it does claim is that the causes of the old jank —
 * a list-wide repaint on press, a network round trip in front of a tap — are
 * structurally absent, and that an edit which reintroduces one fails this suite.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import {
  isMenuFocused,
  menuFocusedMessageId,
  setMenuFocusedMessageId,
  subscribeMenuFocus,
} from "../lib/messageMenuFocus.ts";
import {
  authStorageKey,
  isSessionExpired,
  jwtExpiryMs,
  normalizeStoredSession,
  parseStoredSession,
} from "../lib/sessionRestoreCore.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const conversation = read("../app/conversation.tsx");
const sessionScreen = read("../lib/session.tsx");
const sessionRestore = read("../lib/sessionRestore.ts");
const supabase = read("../lib/supabase.ts");

/** The source between two markers — the slice helper every source test uses. */
function between(source, from, to) {
  const start = source.indexOf(from);
  assert.ok(start > 0, `marker not found: ${from}`);
  const end = to ? source.indexOf(to, start) : source.length;
  assert.ok(end > start, `closing marker not found: ${to}`);
  return source.slice(start, end);
}

/** The body of an arrow function that starts at `from`, or null when the arrow
 *  has an expression body (which cannot await anything on the tap path). */
function arrowBody(source, from) {
  const arrowAt = source.indexOf("=>", from);
  if (arrowAt < 0) return null;
  const rest = source.slice(arrowAt + 2);
  const opening = rest.match(/^\s*\{/);
  if (!opening) return null;
  const open = arrowAt + 2 + opening[0].length - 1;
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, index);
    }
  }
  return null;
}

/** The offset of the first `await` the handler itself performs. An await inside
 *  a nested callback (`.then(async () => …)`, a `setTimeout` body) is not on the
 *  tap path, so it does not count. */
function awaitedOnTapPath(body) {
  let depth = 0;
  for (let index = 0; index < body.length; index += 1) {
    const character = body[index];
    if (character === "{") depth += 1;
    else if (character === "}") depth -= 1;
    else if (depth === 0 && body.startsWith("await ", index)) return index;
  }
  return -1;
}

/* ===================================================================== *
 * 1. THE LONG-PRESS MENU                                               *
 * ===================================================================== */

test("one press flips one row, and every other row is left alone", () => {
  /* The row's snapshot is `isMenuFocused(id)`. React re-reads it for every
     subscriber when the store changes and bails out where the value is
     unchanged — so this is exactly the work a press costs the list. */
  const rowIds = Array.from({ length: 25 }, (_, index) => `message-${index}`);
  const snapshots = () => rowIds.map((id) => isMenuFocused(id));

  setMenuFocusedMessageId(null);
  const before = snapshots();
  assert.deepEqual(new Set(before), new Set([false]), "nothing is focused to start");

  setMenuFocusedMessageId("message-7");
  const after = snapshots();
  assert.equal(after.filter((value, index) => value !== before[index]).length, 1, "exactly one row changes");
  assert.equal(after[7], true);

  /* Moving the focus is the close-and-open of two rows, never the list. */
  const previous = snapshots();
  setMenuFocusedMessageId("message-9");
  const moved = snapshots();
  assert.deepEqual(
    moved
      .map((value, index) => (value !== previous[index] ? index : -1))
      .filter((index) => index >= 0),
    [7, 9]
  );

  setMenuFocusedMessageId(null);
  assert.deepEqual(new Set(snapshots()), new Set([false]));
});

test("the store notifies on real changes only, and a null id is never focused", () => {
  setMenuFocusedMessageId(null);
  let notifications = 0;
  const unsubscribe = subscribeMenuFocus(() => {
    notifications += 1;
  });

  setMenuFocusedMessageId(null);
  assert.equal(notifications, 0, "writing the same value is not a change");

  setMenuFocusedMessageId("message-1");
  assert.equal(notifications, 1);
  setMenuFocusedMessageId("message-1");
  assert.equal(notifications, 1, "re-setting the same id must not notify twice");

  setMenuFocusedMessageId("message-2");
  assert.equal(notifications, 2);
  assert.equal(menuFocusedMessageId(), "message-2");

  setMenuFocusedMessageId(undefined);
  assert.equal(menuFocusedMessageId(), null, "undefined clears, it does not become an id");
  assert.equal(isMenuFocused(null), false);
  assert.equal(isMenuFocused(undefined), false);
  assert.equal(isMenuFocused(""), false);

  unsubscribe();
  setMenuFocusedMessageId("message-3");
  assert.equal(notifications, 3, "an unsubscribed listener is not called again");
  setMenuFocusedMessageId(null);
});

test("the menu is not a prop of the list, and the popup carries no gesture graph", () => {
  const body = conversation.slice(
    conversation.indexOf("const renderTranscriptItem = useCallback("),
    conversation.indexOf("const renderTranscriptItem = useCallback(") + 2600
  );
  assert.ok(body.includes("onOpenMenu={openMenuFor}"), "the row still gets the open handler");
  assert.ok(!/menuOpen=\{/.test(body), "no menu state may ride on the row props");
  assert.ok(!/^\s*menuAnchorReady,$/m.test(body), "renderItem must not depend on the anchor");
  assert.ok(!/^\s*menuMessageId,$/m.test(body), "renderItem must not depend on the focused id");

  /* The row subscribes for itself. */
  assert.match(conversation, /const menuOpen = useSyncExternalStore\(\s*subscribeMenuFocus,/);
  assert.match(conversation, /style=\{menuOpen \? styles\.menuGhost : undefined\}/);

  /* The clone the popup floats is the same bubble without the gesture graph. */
  assert.match(conversation, /presentational\n\s+mine=\{menuMessage\.sender_id === userId\}/);
  assert.match(
    conversation,
    /\{presentational \? bubbleRow : <GestureDetector gesture=\{composed\}>\{bubbleRow\}<\/GestureDetector>\}/
  );
  assert.match(conversation, /const swipeReplyIcon = presentational \? null : \(/);

  /* Nothing is ghosted until there is a measured frame to draw the clone on. */
  assert.match(conversation, /setMenuFocusedMessageId\(anchor \? messageId : null\)/);
  assert.match(conversation, /setMenuFocusedMessageId\(null\);/);
});

test("the popover appears rather than eases in", () => {
  /* The menu is already committed on the press turn, so the entrance is only
     there to soften the swap. Anything long or large reads as the lag coming
     back; and the clone is drawn at the row's exact frame, so it may not
     animate at all or the handoff between bubble and copy shows as a jump. */
  const menu = read("../components/chat/MessageActionMenu.tsx");
  const duration = Number(menu.match(/const OPEN_DURATION_MS = (\d+);/)?.[1]);
  const travel = Number(menu.match(/const OPEN_TRAVEL_PX = (\d+);/)?.[1]);
  const from = Number(menu.match(/const OPEN_SCALE_FROM = ([\d.]+);/)?.[1]);
  assert.ok(duration > 0 && duration <= 70, `entrance must stay under 70 ms, got ${duration}`);
  assert.ok(travel <= 4, `the card may travel at most 4 px, got ${travel}`);
  assert.ok(from >= 0.97, `the card may start at most 3% small, got ${from}`);
  assert.match(menu, /progress\.value = withTiming\(1, \{ duration: OPEN_DURATION_MS, easing: Easing\.out\(Easing\.cubic\) \}\)/);
  /* One animation drives the pill and the card; the clone has none. */
  assert.match(menu, /const popStyle = useAnimatedStyle/);
  assert.ok(!/cloneStyle/.test(menu), "the clone must not carry an animation");
  assert.match(menu, /<View pointerEvents="none" style=\{\[styles\.clone, cloneFrame\]\}>/);
  /* And the hold threshold that reveals it. */
  assert.ok(Number(conversation.match(/\.minDuration\((\d+)\)/)?.[1]) <= 200, "the hold must be 200 ms or less");
});

test("the row measures itself on touch-down, so the popup never waits on a callback", () => {
  /* The 200 ms hold is free measurement time: the rect is taken as the finger
     lands, and the menu is committed on the turn the hold completes. */
  const gesture = between(conversation, "const longPress = Gesture.LongPress()", "const composed = Gesture.Race(longPress, pan)");
  const beginAt = gesture.indexOf(".onBegin(");
  const startAt = gesture.indexOf(".onStart(");
  assert.ok(beginAt > 0 && beginAt < startAt, "measure onBegin, open onStart");
  assert.match(gesture, /\.onBegin\(\(\) => \{\s*if \(onHoldBegin\) runOnJS\(onHoldBegin\)\(\);\s*\}\)/);

  /* The measurement is a ref write: a press that becomes a scroll must not
     render anything. */
  const row = between(conversation, "const pressAnchorRef = useRef<MenuAnchor | null>(null);", "/* THE PRESSED ROW IS TOLD, NOT THE LIST.");
  assert.match(row, /measureTranscriptRow\(nodeRef\.current, \(anchor\) => \{\s*pressAnchorRef\.current = anchor;\s*\}\);/);
  assert.ok(!/set[A-Z]/.test(row), "the press-time measurement must not set state");

  /* And the hold hands the rect to the menu with the press. */
  assert.match(conversation, /onOpenMenu\(message\.id, nodeRef\.current, pressAnchorRef\.current\)/);
  assert.match(conversation, /onHoldBegin=\{measureForMenu\}/);

  /* The menu commits the pre-measured rect on this turn, before it measures
     anything, and a later measurement can only correct real drift. */
  const open = between(conversation, "const openMenuFor = useCallback(", "const openPhotoFor = useCallback(");
  const premeasuredAt = open.indexOf("if (premeasured) {");
  const freshAt = open.indexOf("measureTranscriptRow(node, (anchor) => {");
  assert.ok(premeasuredAt > 0 && freshAt > premeasuredAt, "the popup is shown before the fresh measurement");
  assert.match(open, /if \(premeasured\) \{\s*finish\(premeasured\);/);
  assert.match(open, /Math\.abs\(anchor\.x - shown\.x\) > MENU_ANCHOR_DRIFT_PX \|\| Math\.abs\(anchor\.y - shown\.y\) > MENU_ANCHOR_DRIFT_PX/);
  /* A press with no rect in hand still measures — and still cannot hang. */
  assert.match(open, /menuMeasureTimerRef\.current = setTimeout\(\(\) => finish\(null\), MENU_MEASURE_TIMEOUT_MS\);/);
  /* The pre-measured path returns before that fallback is even armed. */
  assert.ok(open.indexOf("return;", premeasuredAt) < open.indexOf("menuMeasureTimerRef.current = setTimeout"));
});

test("the menu opens when the hold is recognised, not when the finger lifts", () => {
  const gesture = between(conversation, "const longPress = Gesture.LongPress()", "const composed = Gesture.Race(longPress, pan)");
  assert.match(gesture, /\.minDuration\(200\)/);
  assert.match(gesture, /\.onStart\(\(\) => runOnJS\(onLongPress\)\(\)\)/);
  /* Invalid native geometry takes the full-screen sheet, never (0, 0). */
  assert.match(conversation, /const valid = \[x, y, width, height\]\.every\(Number\.isFinite\) && width > 0 && height > 0;/);
  assert.match(conversation, /measureTranscriptRow\(node, finish\);/);
});

test("one hold, across the whole chat section", () => {
  /* The transcript, the inbox and the notifications list share a single
     press-and-hold duration. A longer hold on one of them is not a style
     choice, it is the same gesture behaving differently two taps apart. */
  const holds = new Map();
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
      const next = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else if (/\.[jt]sx?$/.test(entry.name)) {
        const source = read(`../${next}`);
        for (const match of source.matchAll(/LONG_PRESS_MS = (\d+)/g)) {
          holds.set(`${next}`, Number(match[1]));
        }
        for (const match of source.matchAll(/delayLongPress=\{(\d+)\}/g)) {
          holds.set(`${next}:delayLongPress`, Number(match[1]));
        }
      }
    }
  };
  walk("app");
  assert.ok(holds.size >= 3, `expected the hold constants to be found, saw ${holds.size}`);

  const tooLong = [...holds].filter(([where, ms]) => ms > 200);
  /* The one deliberate exception: the crash screen's "reveal the details"
     gesture is a diagnosis aid, not an action on a row. */
  assert.deepEqual(
    tooLong.map(([where]) => where),
    ["app/_layout.tsx:delayLongPress"],
    "every list hold must be 200 ms; only the crash-details reveal is longer"
  );
  assert.equal(holds.get("app/_layout.tsx:delayLongPress"), 450, "and it stays deliberate");
  assert.equal(holds.get("app/(tabs)/dms.tsx"), 200, "the inbox list holds for 200 ms");
  assert.equal(holds.get("app/(tabs)/notifications.tsx"), 200, "and so does the notifications list");
});

/* ===================================================================== *
 * 2. SCROLLING                                                         *
 * ===================================================================== */

test("the transcript is an inverted, bounded list whose scroll handler is quiet", () => {
  const list = between(conversation, "<FlatList\n", "renderItem={renderTranscriptItem}");
  assert.match(list, /inverted/);
  /* FlatList, deliberately (task 36): FlashList positioned rows absolutely
     from measured heights, and rows that grew after measurement collided.
     Normal flow cannot overlap. The windowing knobs stay off — memoized rows
     and pagination bound the work. */
  assert.match(list, /maintainVisibleContentPosition=\{\{ minIndexForVisible: 0, autoscrollToTopThreshold: 120 \}\}/);
  assert.doesNotMatch(list, /onContentSizeChange=/);
  assert.match(list, /scrollEventThrottle=\{32\}/);

  /* A scroll must not set React state per frame: the near-bottom flag is the
     only thing that changes, and only when it crosses. */
  const handler = between(conversation, "const onListScroll = useCallback(", "const jumpToLatest = useCallback(");
  assert.match(handler, /const near = Math\.abs\(event\.nativeEvent\.contentOffset\.y\) < NEAR_BOTTOM_PX;/);
  assert.match(handler, /if \(near !== atBottomRef\.current\) \{/);
  assert.match(handler, /setNewBelow\(\(count\) => \(count === 0 \? count : 0\)\)/);
  assert.ok(!/setMessages\(|setReactions\(|setPinnedIds\(/.test(handler), "scrolling must not touch thread state");
});

test("a reaction or a press cannot rebuild the transcript's rows", () => {
  /* A repaint of the whole thread starts with a new `rows` array (every `item`
     identity changes) or with an unstable prop on every row. Neither may be
     caused by a reaction: reactions live in their own map, and the row's props
     are all references that survive an unrelated render. */
  const from = conversation.indexOf("const rows = useMemo<Row[]>(");
  assert.ok(from > 0);
  const memo = conversation.slice(from, conversation.indexOf("\n  );", from));
  const deps = memo.slice(memo.lastIndexOf("\n    ["));
  assert.match(deps, /\[visibleMessages, pinnedIds\]/);
  assert.ok(!deps.includes("reactionsByMessage"), "a reaction must not rebuild the rows");
  assert.ok(!deps.includes("draft"), "and neither may a keystroke");

  const renderItem = conversation.slice(
    conversation.indexOf("const renderTranscriptItem = useCallback("),
    conversation.indexOf("if (!conversationId) return <ConversationSkeleton />;")
  );
  /* Rows without reactions share one frozen-ish object, so their props are
     identical across renders and `memo` skips them entirely. */
  assert.match(conversation, /const EMPTY_REACTIONS: ReactionChip\[\] = \[\];/);
  assert.equal((renderItem.match(/reactionsByMessage\.get\(item\.message\.id\) \?\? EMPTY_REACTIONS/g) ?? []).length, 1);
  /* Handlers are passed by reference — an inline arrow would be a new function
     on every render and defeat the row's memo. */
  for (const handler of ["onOpenMenu={openMenuFor}", "onClaim={claimPhotoFor}", "onOpenPhoto={openPhotoFor}", "onAudioConsumed={markAudioPlayed}", "onReply={replyToMessage}"]) {
    assert.ok(renderItem.includes(handler), `renderItem must pass ${handler}`);
  }
  assert.ok(!/on[A-Z][A-Za-z]+=\{\(/.test(renderItem), "no inline handler may ride on a row");
});

/* ===================================================================== *
 * 3. BUTTONS                                                           *
 * ===================================================================== */

test("a reaction lands on the bubble first and is taken back if the write fails", () => {
  const reaction = between(conversation, "const toggleReaction = useCallback(", "const reactionsByMessage = useMemo(");
  const optimisticAt = reaction.indexOf("setReactions((prev) => {");
  const writeAt = reaction.indexOf("await supabase");
  assert.ok(optimisticAt > 0 && writeAt > optimisticAt, "the chip must be drawn before the request is made");
  /* And a refusal is visible, not silent. */
  assert.match(reaction, /const undo = \(\) => \{/);
  assert.match(reaction, /Couldn't save that reaction\./);
  assert.match(reaction, /if \(error\) undo\(\);/);
  assert.match(reaction, /catch \{[\s\S]*?undo\(\);/);
});

test("pin toggles optimistically in all three directions", () => {
  /* Unpin, pin-from-the-sheet, and the rollback when either write is refused. */
  const togglePin = between(conversation, "const togglePin = useCallback(", "const toggleReaction = useCallback(");
  assert.match(togglePin, /OPTIMISTIC, like every other control in this thread/);
  assert.match(togglePin, /setPinnedIds\(\(current\) => \{\s*const next = new Set\(current\);\s*next\.delete\(messageId\);/);
  assert.match(togglePin, /void unpinMessage\(conversationId, messageId\)\.then/);
  assert.equal((togglePin.match(/setPinnedIds\(\(current\) =>/g) ?? []).length, 2, "state first, and a rollback");
  assert.ok(!/await (un)?pinMessage/.test(togglePin), "the write is never awaited inside the press");

  const confirmPin = between(conversation, "const confirmPin = useCallback(", "/* Inversion puts data[0]");
  assert.match(confirmPin, /OPTIMISTIC: the duration was just picked in the sheet/);
  assert.match(confirmPin, /setPinnedIds\(\(current\) => new Set\(\[\.\.\.current, messageId\]\)\);/);
  assert.match(confirmPin, /void pinMessage\(conversationId, messageId, userId, durationHours\)\.then/);
  assert.equal((confirmPin.match(/setPinnedIds\(\(current\) =>/g) ?? []).length, 2, "state first, and a rollback");
  assert.ok(!/await pinMessage/.test(confirmPin), "the write is never awaited inside the press");
});

test("no press handler anywhere in the app awaits before it shows its effect", () => {
  /* The rule the chat is held to, checked against the whole shipped UI: a tap
     may start a request, but the tap path itself must not wait for one before
     it changes something the user can see. Nested callbacks (`.then(async …)`)
     are fine — the UI has already moved by the time they run. */
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
      const next = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else if (entry.name.endsWith(".tsx")) files.push(next);
    }
  };
  walk("app");
  walk("components");
  assert.ok(files.length > 100, `expected to scan the shipped UI, found ${files.length} files`);
  const sources = files.map((file) => [file, read(`../${file}`)]);

  const inline = [];
  const namedBad = [];
  for (const [file, source] of sources) {
    /* Shape 1 — an inline handler that awaits the request itself. */
    const re = /on(?:Press|LongPress|ValueChange)=\{\(\) =>/g;
    for (let match = re.exec(source); match; match = re.exec(source)) {
      const body = arrowBody(source, match.index);
      if (!body) continue;
      if (awaitedOnTapPath(body) >= 0) inline.push(`${file}:${source.slice(0, match.index).split("\n").length}`);
    }

    /* Shape 2 — a named async handler whose first visible effect comes after its
       first await. */
    for (const definition of source.matchAll(/(?:const|let)\s+([A-Za-z0-9_]+)\s*=\s*(?:useCallback\(\s*)?async\b/g)) {
      const name = definition[1];
      if (!new RegExp(`on(?:Press|LongPress|ValueChange)=\\{${name}\\}`).test(source)) continue;
      const body = arrowBody(source, definition.index);
      if (!body) continue;
      const awaitAt = awaitedOnTapPath(body);
      if (awaitAt < 0) continue;
      const effectAt = body.search(/set[A-Z][A-Za-z0-9_]*\(|vibrate\(|router\./);
      if (effectAt < 0 || effectAt > awaitAt) namedBad.push(`${file}:${name}`);
    }
  }

  assert.deepEqual(inline, [], "a tap must not await a request before its visible effect");
  assert.deepEqual(namedBad, [], "an async tap handler must change something on screen before it waits");

  /* The scanner proves itself, so a future refactor of this test cannot turn it
     into one that trivially passes. */
  const bad = `const save = useCallback(async () => {\n  await supabase.from("x").update({});\n  setSaved(true);\n}, []);\n<Pressable onPress={() => { void save(); }} />\n<Pressable onPress={save} />`;
  const badBody = arrowBody(bad, bad.indexOf("useCallback(async"));
  assert.ok(badBody && awaitedOnTapPath(badBody) >= 0, "the detector must see an await on the tap path");
  assert.ok(badBody.search(/set[A-Z]/) > awaitedOnTapPath(badBody), "and that the state change comes after it");
  const deferred = `onPress={() => {\n  setOn(true);\n  void sync().then(async () => { await write(); });\n}}`;
  const deferredBody = arrowBody(deferred, 0);
  assert.ok(deferredBody && awaitedOnTapPath(deferredBody) < 0, "a nested .then callback is not the tap path");
  const expression = `onPress={() => void save()}`;
  assert.equal(arrowBody(expression, 0), null, "an expression body has no tap path to await on");
});

test("the transcript's press path is the only thing a hold touches", () => {
  /* Every one of these is on the press turn: no request, no queue, no await.
     Read as a block so a future edit that reorders them fails here. */
  const bubble = between(conversation, "onLongPress={() => {", "onHoldBegin={measureForMenu}");
  assert.match(bubble, /vibrate\("select"\);\s*\n\s*onOpenMenu\(message\.id, nodeRef\.current, pressAnchorRef\.current\);/);
  assert.ok(!/await /.test(bubble), "the hold must not wait for anything");
  assert.match(conversation, /const openMenuFor = useCallback\(/);
});

test("the send button cannot be disabled by a request in flight", () => {
  assert.match(conversation, /onSend=\{send\}/);
  /* The composer swaps between the plane and the mic on the draft alone — the
     condition is the text, never a request in flight. */
  const composerRow = between(conversation, "const ComposerRow = memo(", "const TranscriptRow = memo(");
  assert.match(composerRow, /\{draft\.trim\(\)\.length > 0 \? \(\s*<Pressable ref=\{sendButtonRef\} onPress=\{onSend\}/);
  const withDraft = composerRow.slice(composerRow.indexOf("ref={sendButtonRef}"));
  const sendButton = withDraft.slice(0, withDraft.indexOf("</Pressable>"));
  assert.ok(sendButton.includes("onPress={onSend}"), "the send button calls the tap handler directly");
  assert.ok(!/disabled=/.test(sendButton), "the send button must not wait on anything");
  /* And the tap handler itself is synchronous — see the send test above. */
  assert.match(conversation, /const send = useCallback\(\(\) => \{/);
});

/* ===================================================================== *
 * 4. SENDING                                                           *
 * ===================================================================== */

test("a send never waits for the database: one tap changes everything visible", () => {
  const send = between(conversation, "const send = useCallback(() => {", "const toggleEmojiPanel = useCallback(");
  const bodyAt = send.indexOf("const body = draftRef.current.trim();");
  const optimisticAt = send.indexOf("setMessages((current) => [...current, optimistic]);");
  const clearAt = send.indexOf('draftRef.current = "";');
  const hapticAt = send.indexOf('vibrate("tap");');
  const requestAt = send.indexOf("await sendMessage({");
  const queueAt = send.indexOf("await enqueueOutbox({");

  for (const [label, index] of [
    ["the optimistic row", optimisticAt],
    ["the cleared composer", clearAt],
    ["the haptic", hapticAt],
  ]) {
    assert.ok(index > bodyAt, `${label} is part of the tap`);
    assert.ok(index < requestAt, `${label} must happen before the request, not after it`);
  }
  /* The whole request lives inside a floating async IIFE — nothing in the tap
     path awaits it. */
  assert.ok(send.indexOf("void (async () => {") < requestAt, "the request is detached from the tap");
  assert.match(send, /Everything the user can see changes on this tap\./);
  /* A transport failure keeps the row and queues it, under the id the insert
     used, so a retry cannot duplicate the message. */
  assert.ok(queueAt > requestAt);
  assert.match(send, /await enqueueOutbox\(\{[\s\S]*?id: clientId,/);
  assert.match(send, /clientId,/);
});

/* ===================================================================== *
 * 5. OPENING OFFLINE                                                   *
 * ===================================================================== */

const VALID_SESSION = {
  access_token: "header.eyJleHAiOjQxMDI0NDQ4MDB9.signature",
  refresh_token: "refresh-token-value",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: 4_102_444_800,
  user: { id: "8f1c0a3e-0000-4000-8000-000000000001", email: "someone@example.test" },
};

test("the storage key is the one the installed Supabase client writes", () => {
  /* Cross-check against the SDK itself: if a future version changes how it
     derives the key, the string below disappears and this test fails instead of
     the app quietly reading an empty slot. */
  const sdk = read("../node_modules/@supabase/supabase-js/dist/index.mjs");
  assert.ok(sdk.includes('sb-${baseUrl.hostname.split(".")[0]}-auth-token'), "the SDK's key derivation moved");

  assert.equal(authStorageKey("https://abcdefghijklmnop.supabase.co"), "sb-abcdefghijklmnop-auth-token");
  assert.equal(authStorageKey("https://abcdefghijklmnop.supabase.co/"), "sb-abcdefghijklmnop-auth-token");
  assert.equal(authStorageKey("http://localhost:54321"), "sb-localhost-auth-token");
  assert.equal(authStorageKey(""), null);
  assert.equal(authStorageKey(null), null);
  assert.equal(authStorageKey("not a url"), null);
  assert.equal(authStorageKey(undefined), null);
});

test("a stored session is restored, and anything that is not one is refused", () => {
  const restored = parseStoredSession(JSON.stringify(VALID_SESSION));
  assert.ok(restored);
  assert.equal(restored.access_token, VALID_SESSION.access_token);
  assert.equal(restored.refresh_token, VALID_SESSION.refresh_token);
  assert.equal(restored.user.id, VALID_SESSION.user.id);
  assert.equal(restored.token_type, "bearer");

  /* A session that cannot do anything is not a session. */
  const refused = [
    null,
    "",
    "not json",
    "[]",
    JSON.stringify({}),
    JSON.stringify({ ...VALID_SESSION, access_token: "" }),
    JSON.stringify({ ...VALID_SESSION, refresh_token: "   " }),
    JSON.stringify({ ...VALID_SESSION, user: {} }),
    JSON.stringify({ ...VALID_SESSION, user: null }),
    JSON.stringify({ ...VALID_SESSION, user: { id: "" } }),
  ];
  for (const value of refused) {
    assert.equal(parseStoredSession(value), null, `accepted ${String(value).slice(0, 60)}`);
  }
});

test("the expiry is read from the token itself, and never invented", () => {
  /* A JWT whose payload is {"exp":4102444800}. */
  const token = "header.eyJleHAiOjQxMDI0NDQ4MDB9.signature";
  assert.equal(jwtExpiryMs(token), 4_102_444_800_000);
  assert.equal(jwtExpiryMs("nonsense"), null);
  assert.equal(jwtExpiryMs("a.!!!.c"), null);
  assert.equal(jwtExpiryMs(""), null);
  assert.equal(jwtExpiryMs(null), null);

  /* Missing bookkeeping is repaired from the token, not left undefined. */
  const repaired = normalizeStoredSession({ ...VALID_SESSION, expires_at: undefined, expires_in: undefined });
  assert.equal(repaired?.expires_at, 4_102_444_800);

  /* And a session whose expiry cannot be read is still a usable session, and is
     never assumed to be expired. */
  const opaque = normalizeStoredSession({ ...VALID_SESSION, access_token: "opaque-token", expires_at: undefined });
  assert.ok(opaque);
  assert.equal(typeof opaque.expires_at, "number");
  assert.equal(isSessionExpired(opaque), false, "an unknown expiry must not be read as expired");
});

test("expiry is a fact about the token, not a reason to sign anybody out", () => {
  const expired = { ...VALID_SESSION, expires_at: 1_000 };
  assert.equal(isSessionExpired(expired, 1_000_000), true);
  assert.equal(isSessionExpired(expired, 900_000), false);
  /* Within the skew the token is treated as gone — a request leaving now would
     arrive after it expired. */
  assert.equal(isSessionExpired({ ...VALID_SESSION, expires_at: 1_000 }, 985_000), true);
  assert.equal(isSessionExpired(null), false);
});

test("the cold start reads the device's own session before it asks the network", () => {
  const localAt = sessionScreen.indexOf("stored = await readStoredSession();");
  const networkAt = sessionScreen.indexOf('withAuthTimeout("getSession"');
  assert.ok(localAt > 0, "the stored session is read");
  assert.ok(networkAt > localAt, "and it is read BEFORE the network call");

  /* The stored session is on screen with loading already false, so the shell
     opens while the refresh is still in flight. */
  const stored = sessionScreen.slice(localAt, networkAt);
  assert.match(stored, /if \(stored\?\.user\?\.id\)/);
  assert.match(stored, /setSession\(stored\);/);
  assert.match(stored, /setLoading\(false\);/);

  /* A network answer that never comes must not clear what storage gave us —
     and task 28 classifies the answer three ways: live adopted, transport
     failure keeps the stored session, a server verdict (rotated refresh
     token) forgets every local copy instead of parking a ghost on screen.
     An empty hot store with a device copy gets one revival attempt. */
  assert.match(sessionScreen, /const declareSessionDead = async \(verdict: unknown\)/);
  assert.match(sessionScreen, /if \(isRetryableAuthFailure\(error\)\) \{/);
  assert.match(sessionScreen, /supabase\.auth\.setSession\(\{/);
  assert.match(sessionScreen, /Nothing on the device and nothing from the server/);
  assert.match(sessionScreen, /keeping the stored session/);
});

test("an offline device is never signed out by a failed refresh", () => {
  /* An SDK "SIGNED_OUT" is a claim, not proof: the provider re-sets the stored
     session and forgets it only when the server answers with a definitive auth
     failure. Offline and inconclusive failures keep the user signed in — which
     is the rule the old `!isOnline()` guard was reaching for. */
  assert.match(sessionScreen, /if \(event === "SIGNED_OUT" && !explicitSignOut\.current\) \{/);
  assert.match(sessionScreen, /if \(isDefinitiveAuthFailure\(result\.error\)\) \{/);
  assert.match(sessionScreen, /Inconclusive storage\/network failures preserve sign-in\./);
  /* A real sign-out still clears the device's copy of the session. */
  assert.match(sessionScreen, /const signOut = useCallback\(async \(\) => \{/);
  assert.match(sessionScreen, /await clearMirroredSession\(\);/);
});

test("the mirror reconciles by freshness, never trusted blind", () => {
  /* task 28: either copy can be the staler one (a legacy AsyncStorage entry
     frozen at the MMKV migration, a mirror refreshed after it); restoring
     the staler copy hands supabase-js an already-rotated refresh token —
     the ghost state. Newer-of, then primary as the tie-break. */
  assert.match(sessionRestore, /const primary = parseStoredSession\(AUTH_KEY \? await supabaseStorage\.getItem\(AUTH_KEY\)\.catch\(\(\) => null\) : null\);/);
  assert.match(sessionRestore, /const mirror = parseStoredSession\(await readKey\(SESSION_MIRROR_KEY\)\);/);
  assert.match(sessionRestore, /if \(\(mirror\.expires_at \?\? 0\) > \(primary\.expires_at \?\? 0\)\) \{[\s\S]*?return mirror;/);
  assert.match(sessionRestore, /return primary \?\? mirror;/);
  assert.match(sessionRestore, /export const SESSION_MIRROR_KEY = "whisper:session-mirror:v1";/);
  /* Only a session that can actually refresh is mirrored. */
  assert.match(sessionRestore, /if \(!session\?\.refresh_token\) return;/);
});

test("every storage failure is survivable: nothing here can throw into the launch", () => {
  for (const name of ["readKey", "readStoredSession", "mirrorStoredSession", "clearMirroredSession"]) {
    assert.ok(sessionRestore.includes(`function ${name}`), `${name} is missing`);
  }
  /* Reads and writes degrade to a warning; the app still starts. */
  assert.match(sessionRestore, /console\.warn\("\[session\] could not read stored auth:", error\);/);
  assert.match(sessionRestore, /console\.warn\("\[session\] could not mirror the session:", error\);/);
  assert.ok(!/\bthrow /.test(sessionRestore), "the session reader must never throw");
});

test("the client is still configured to persist the session at all", () => {
  for (const line of [
    "persistSession: true",
    "autoRefreshToken: true",
    "detectSessionInUrl: false",
    'flowType: "pkce"',
  ]) {
    assert.ok(supabase.includes(line), `lib/supabase.ts must keep ${line}`);
  }
});
