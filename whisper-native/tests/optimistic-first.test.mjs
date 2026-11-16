import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * OPTIMISTIC-FIRST, EVERYWHERE.
 *
 * The requirement, in the user's words: "clicks/sends/posts apply immediately;
 * database sync runs in the background". The failure mode it rules out is the
 * one this suite is written against — a handler that awaits the server and only
 * then moves the UI, so a tap sits dead for a round trip (or for as long as the
 * radio is down) before anything happens on screen.
 *
 * Every mutation in the app is listed here with the state write that must land
 * before its `await`, and the rollback that must exist for the case where the
 * server refuses. The order is checked by index, not by regex luck: the state
 * write has to appear earlier in the same handler than the network call.
 *
 * A new interactive control belongs in this list. If it cannot be made
 * optimistic (an upload, a purchase that must complete before anything may be
 * shown), say so in its own comment the way `create-whisper` and `openPhoto` do.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** The slice of `source` between the handler's start and its closing `}, [` (or a length cap). */
function handler(source, startMarker, cap = 4000) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `handler not found: ${startMarker}`);
  return source.slice(start, start + cap);
}

/** Asserts `optimistic` appears before `pending` inside the given slice. */
function flipsFirst(slice, optimistic, pending, what) {
  const atOptimistic = slice.indexOf(optimistic);
  const atPending = slice.indexOf(pending);
  assert.notEqual(atOptimistic, -1, `${what}: ${optimistic} is gone`);
  assert.notEqual(atPending, -1, `${what}: ${pending} is gone`);
  assert.ok(
    atOptimistic < atPending,
    `${what}: the UI must move on the tap — ${optimistic} has to come before ${pending}`
  );
}

const conversation = read("../app/conversation.tsx");
const engagement = read("../lib/useFeedEngagement.ts");
const detail = read("../app/whisper-detail.tsx");
const createWhisper = read("../app/create-whisper.tsx");
const saved = read("../app/saved.tsx");
const blocklist = read("../app/blocklist.tsx");
const notifications = read("../app/(tabs)/notifications.tsx");
const feedLocal = read("../lib/feedLocal.ts");

test("a chat message appears on the tap, and only then goes to the server", () => {
  const send = handler(conversation, "const optimisticId = `sending-${clientId}`;", 3400);
  flipsFirst(send, "setMessages((current) => [...current, optimistic]);", "await sendMessage(", "send");
  /* The composer clears in the same frame — a draft that stays visible while a
     message is in flight reads as "the send did nothing". */
  flipsFirst(send, 'setDraft("")', "await sendMessage(", "send/draft");
  /* And a refusal puts the text back rather than swallowing it. */
  assert.match(send, /setDraft\(body\);/, "a refused send returns the draft");
  /* Offline is queueing, not failing — the row stays with a clock on it. */
  assert.match(send, /enqueueOutbox\(\{/, "offline sends queue");
});

test("a reaction attaches on the tap", () => {
  const react = handler(conversation, "const toggleReaction = useCallback(");
  flipsFirst(react, "setReactions((prev) => {", 'await supabase.from("message_reactions")', "reaction");
});

test("pinning and unpinning a message flip before the write", () => {
  const pin = handler(conversation, "const confirmPin = useCallback(");
  flipsFirst(pin, "setPinnedIds((current) => new Set([...current, messageId]));", "void pinMessage(", "pin");
  assert.match(pin, /next\.delete\(messageId\)/, "a refused pin takes the pin bar back off");

  const unpin = handler(conversation, "const togglePin = useCallback(");
  flipsFirst(unpin, "next.delete(messageId);", "void unpinMessage(", "unpin");
  assert.match(unpin, /new Set\(\[\.\.\.current, messageId\]\)/, "a refused unpin restores the pin");
});

test("liking, saving, voting and reposting all land before the network", () => {
  const like = handler(engagement, "const toggleLike = useCallback(");
  flipsFirst(like, "setLiked((value) => ({ ...value, [post.id]: optimistic.liked }));", "recordIntent(FEED_LIKE_KIND", "like");
  /* The like is queued, not awaited: an offline tap is kept, and only a server
     refusal rolls the heart back (see the rollback registered in the same hook). */
  assert.doesNotMatch(like, /await toggleLikeRow\(/, "the tap must not await the network");
  assert.match(engagement, /onIntentRollback\(FEED_LIKE_KIND, \(postId, restored\) =>/, "a refused like rolls back");

  const save = handler(engagement, "const toggleSaved = useCallback(");
  flipsFirst(save, "setSavedIds((value) => ({ ...value, [post.id]: !wasSaved }));", "await toggleSave(", "save");
  assert.match(save, /setSavedIds\(\(value\) => \(\{ \.\.\.value, \[post\.id\]: wasSaved \}\)\)/, "a failed save rolls back");

  const vote = handler(engagement, "const vote = useCallback(");
  flipsFirst(vote, "setPollChoices((value) => ({ ...value, [post.id]: optionIndex }));", 'await supabase.rpc("vote_public_feed_poll"', "vote");
  assert.match(vote, /setPollCounts\(\(value\) => \(\{ \.\.\.value, \[post\.id\]: previousCounts \}\)\)/, "a failed vote rolls back");

  const repost = handler(engagement, "const toggleRepost = useCallback(", 3200);
  flipsFirst(repost, "const next = flipLocalRepost(post.id);", "await toggleRepostRow(", "repost");
  flipsFirst(repost, "setReposted((v) => ({ ...v, [post.id]: next }));", "await toggleRepostRow(", "repost/state");
  assert.match(repost, /confirmServerRepost\(post\.id, was\);/, "a failed repost repairs the local mirror");
  assert.match(feedLocal, /export function flipLocalRepost/, "the local mirror is what makes an optimistic flip durable");
});

test("composing a whisper posts it on the tap, with a sending state and a retry", () => {
  const publish = handler(createWhisper, "if (canGoOptimistic) {", 1400);
  /* The row goes out on the tap, the screen moves on, and only then does
     `attempt()` upload and publish — the network is never in front of the UI. */
  flipsFirst(publish, 'emitOwnPostEvent({ kind: "optimistic", post: row });', "router.back();", "post/navigate");
  assert.match(publish, /vibrate\("tap"\);\s*router\.back\(\);\s*void attempt\(\);/, "the tap moves the screen on, then uploads and publishes");
  assert.match(publish, /registerPostRetry\(tempId, retry\);/, "a failed post can be retried without retyping");
  assert.match(createWhisper, /send_state: "sending",/, "the row says it is still sending");
});

test("a reply appears in the thread on the tap", () => {
  const reply = handler(detail, "const optimistic: FeedPost = {", 2600);
  flipsFirst(reply, "setReplies((current) => [...current, optimistic]);", "await createFeedPost(", "reply");
  assert.match(reply, /send_state: "failed"/, "a refused reply is marked failed, not dropped");
  assert.match(reply, /const retry = \(\) => \{[\s\S]*?send_state: "sending"/);
});

test("unsaving removes the row from the saved list on the tap", () => {
  const unsave = handler(saved, "const unsave = useCallback(");
  flipsFirst(unsave, "setRows(next);", "await toggleSaved(post);", "unsave");
  assert.match(unsave, /setRows\(snapshot\);/, "a refused unsave puts the row back");
});

test("unblocking removes the row on the confirm tap", () => {
  const unblock = handler(blocklist, "const confirmUnblock = useCallback(");
  flipsFirst(unblock, "setIds((current) => current.filter((value) => value !== id));", "await unblockUser(id);", "unblock");
  assert.match(unblock, /setIds\(snapshot\);/, "a refused unblock restores the row where it was");
});

test("marking whispers read moves the sections before the write", () => {
  const markAll = handler(notifications, "const markAllRead = useCallback(");
  flipsFirst(markAll, "setWhispers((current) => current.map((item) => (ids.has(item.id) ? { ...item, is_read: true } : item)));", "await markAllWhispersRead(", "mark read");
  assert.match(markAll, /is_read: false \} : item\)\)/, "a failed mark-read rolls back");
});

test("the inbox's own actions are local-first", () => {
  const chatList = read("../lib/chatListActions.ts");
  /* Pin and forced-unread live in local state and AsyncStorage: the tap is the
     write, and the flush happens behind it. */
  assert.match(chatList, /const commit = useCallback\(\s*\(update: \(current: StoredChatListState\) => StoredChatListState\) => \{\s*setState\(/);
  assert.match(chatList, /void AsyncStorage\.setItem\(/);
});
