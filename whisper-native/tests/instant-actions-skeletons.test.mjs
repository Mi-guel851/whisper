import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => readFile(path.join(here, "..", relative), "utf8");

/* Instant actions + placement skeletons (native).
 *
 * The contract: the optimistic state write is ordered BEFORE the server call
 * in source (that ordering IS the behaviour when there is no server in the
 * harness), refusals restore the captured state, content areas load as
 * skeletons in their settled slots, and spinners that mark an in-flight
 * write on a control stay where they were.
 */

function slice(src, start, end, label) {
  const a = src.indexOf(start);
  assert.notEqual(a, -1, `${label}: missing anchor ${start}`);
  const b = end ? src.indexOf(end, a) : src.length;
  assert.notEqual(b, -1, `${label}: missing end anchor after ${start}`);
  return src.slice(a, b);
}
function before(body, first, second, label) {
  const a = body.indexOf(first);
  const b = body.indexOf(second);
  assert.notEqual(a, -1, `${label}: missing ${first}`);
  assert.notEqual(b, -1, `${label}: missing ${second}`);
  assert.ok(a < b, `${label}: "${first}" must come before "${second}"`);
}

test("friends hub: accept/decline/cancel/unfriend move rows on the tap, refusals restore", async () => {
  const src = await read("app/friends.tsx");

  const accept = slice(src, "const accept = useCallback(", "const decline = useCallback(", "accept");
  before(accept, "setIncoming((prev) => prev.filter((request) => request.id !== requestId))", "await acceptRequest(userId, requestId)", "acceptRequest");
  before(accept, "friend: sender", "await acceptRequest(userId, requestId)", "acceptRequest synthesizes the friend row");
  assert.match(accept, /setIncoming\(prevIncoming\); setFriends\(prevFriends\)/, "acceptRequest restores both lists on refusal");

  const decline = slice(src, "const decline = useCallback(", "const cancel = useCallback(", "decline");
  before(decline, "setIncoming((prev) => prev.filter((request) => request.id !== requestId))", "await declineRequest(userId, requestId)", "declineRequest");

  const cancel = slice(src, "const cancel = useCallback(", "const unfriend = useCallback(", "cancel");
  before(cancel, "setOutgoing((prev) => prev.filter((request) => request.id !== requestId))", "await cancelRequest(userId, requestId)", "cancelRequest");

  const unfriend = slice(src, "const unfriend = useCallback(", "const chatOpeningRef", "unfriend");
  before(unfriend, "setFriends((prev) => prev.filter((friend) => friend.friend_id !== friendId))", "await removeFriend(userId, friendId)", "removeFriend");
  assert.match(unfriend, /setFriends\(prevFriends\)/, "removeFriend restores on refusal");

  const block = slice(src, "const blockPerson = async", "const invite = async", "blockPerson");
  before(block, "blockedUserIds: new Set(prev.blockedUserIds).add(id)", "await blockUser(id)", "blockPerson pauses everywhere on the tap");

  const unblock = slice(src, "const doUnblock = async", "return (\n    <Screen", "doUnblock");
  before(unblock, "blockedUserIds.delete(id)", "await unblockUser(id)", "doUnblock lifts the pause on the tap");
});

test("conversation thread: accept flips the friend gate on the tap", async () => {
  const src = await read("app/conversation.tsx");
  const resolve = slice(src, "const resolveRequest = useCallback(", "const anonymousName", "resolveRequest");
  before(resolve, "setIsFriend(true)", "await acceptRequest(userId, requestId)", "resolveRequest accept");
  before(resolve, "setIncomingRequest(null)", "await acceptRequest(userId, requestId)", "resolveRequest clears the banner on the tap");
  assert.match(resolve, /setIncomingRequest\(requestId\); setIsFriend\(wasFriend\)/, "resolveRequest restores the gate on refusal");
});

test("stickers: favorite and delete update the grid on the tap", async () => {
  const src = await read("components/chat/MyStickersPanel.tsx");
  const favorite = slice(src, "async function toggleFavorite(", "async function handleDelete(", "toggleFavorite");
  before(favorite, "setStickers((prev) => (prev || []).map((row) => row.id === sticker.id", ".update({ is_favorite: next })", "toggleFavorite");
  const del = slice(src, "async function handleDelete(", "const visibleStickers", "handleDelete");
  before(del, "setStickers((prev) => (prev || []).filter((s) => s.id !== sticker.id))", ".delete()", "handleDelete");
  assert.match(del, /setStickers\(previousStickers\)/, "handleDelete restores on refusal");
  /* The cutout progress spinner is an operation in flight, not content
     loading — it stays. */
  assert.match(src, /Cutting out the background/, "sticker cutout progress stays a spinner");
});

test("content areas load as skeletons in their settled slots", async () => {
  const presets = await read("components/skeleton/presets.tsx");
  assert.match(presets, /export function ChatBubbleRowsSkeleton\b/, "inline bubble-row preset exists");

  const conversation = await read("app/conversation.tsx");
  assert.match(conversation, /<ChatBubbleRowsSkeleton count=\{3\} \/>/, "initial chat load shimmers as bubbles");
  assert.match(conversation, /<ChatBubbleRowsSkeleton count=\{2\} \/>/, "older-history load shimmers as bubbles");
  assert.match(conversation, /accessibilityLabel="Loading messages"/, "the wait stays announced on the container");
  assert.doesNotMatch(conversation, /ActivityIndicator/, "conversation has no spinner left");

  const sheet = await read("components/feed/FeedInteractionsSheet.tsx");
  assert.match(sheet, /SkeletonAvatar size=\{36\}/, "interactions sheet loads as person rows");
  assert.match(sheet, /SkeletonPulseProvider/, "interactions sheet skeleton pulses as one");

  const home = await read("components/home/AppHomeDetails.tsx");
  const loadingBranch = slice(home, "{loading ? (", ") : rows.length === 0 ? (", "home details loading");
  assert.match(loadingBranch, /SkeletonPulseProvider/, "home details load as whisper cards");
  assert.match(loadingBranch, /styles\.whisperRow/, "home skeleton rows reuse the whisper row slot");
  assert.doesNotMatch(home, /<Text style=\{styles\.note\}>Loading…<\/Text>/, "no Loading… text in home details");

  const complete = await read("app/complete-profile.tsx");
  const checking = slice(complete, "if (checking) {", "return (\n    <AuthShell accessory=", "complete-profile checking");
  assert.match(checking, /SkeletonPulseProvider/, "complete-profile loads as a form skeleton");
  assert.doesNotMatch(checking, /Loading\.\.\./, "complete-profile has no Loading... text");
  assert.doesNotMatch(checking, /<Spinner/, "complete-profile gate has no parked spinner");

  const stickers = await read("components/chat/MyStickersPanel.tsx");
  const nullBranch = slice(stickers, "{stickers === null ? (", ") : stickers.length === 0 ? (", "stickers null branch");
  assert.match(nullBranch, /SkeletonBox/, "stickers load as grid cells");
  assert.match(nullBranch, /styles\.cell/, "sticker skeleton cells reuse the grid cell slot");

  const notifications = await read("app/(tabs)/notifications.tsx");
  assert.match(notifications, /olderLoading \? <NotificationsSkeleton count=\{1\} \/>/, "older notifications page loads as a row");
});

test("spinners maintained where they already were", async () => {
  const coins = await read("app/coins.tsx");
  assert.match(coins, /ActivityIndicator/, "coins keeps its action spinners");
  const transfer = await read("components/TransferCoinsSheet.tsx");
  assert.match(transfer, /ActivityIndicator/, "transfer sheet keeps its submit spinner");
  /* Instant open: there is no cold-launch surface or boot spinner any more —
     the destination's own skeleton is the loading state. */
  const root = await read("app/_layout.tsx");
  assert.doesNotMatch(root, /ChatLaunchSurface|BootSplash/, "no launch surface over the first frame");
  const spinner = await read("components/Spinner.tsx");
  assert.match(spinner, /export const Spinner/, "the shared Spinner is untouched");
});
