/**
 * Instant actions + placement skeletons (web).
 *
 * The contract under test:
 *   1. actions apply to the UI on the tap — the optimistic state write is
 *      ordered BEFORE the server call in source, and the refusal branch
 *      restores what the tap found;
 *   2. loading surfaces render skeletons in the settled layout's slots, not
 *      centred spinners or "Loading..." text;
 *   3. spinners that mark an in-flight write on a control (buttons, chips,
 *      overlays) are still there.
 *
 * Source-order assertions are the honest tool here: there is no server in
 * this harness, and the ordering IS the behaviour — a write placed after
 * the await is a different product.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { optimisticVote as webVote } from "../lib/feedState.ts";
import { optimisticVote as nativeVote } from "../whisper-native/lib/feedState.ts";

const root = new URL("../", import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), "utf8");
const slice = (src, start, end) => {
  const a = src.indexOf(start);
  assert.notEqual(a, -1, `missing anchor: ${start}`);
  const b = end ? src.indexOf(end, a) : src.length;
  assert.notEqual(b, -1, `missing end anchor after: ${start}`);
  return src.slice(a, b);
};
const before = (body, first, second, label) => {
  const a = body.indexOf(first);
  const b = body.indexOf(second);
  assert.notEqual(a, -1, `${label}: missing ${first}`);
  assert.notEqual(b, -1, `${label}: missing ${second}`);
  assert.ok(a < b, `${label}: "${first}" must come before "${second}"`);
};

/* --- the shared poll arithmetic: web mirrors native, exactly ------------- */

const cases = [
  [[3, 1, 0], null, 0],
  [[3, 1, 0], 0, 1],
  [[3, 1, 0], 1, 1],
  [[0, 0], 0, 2],
  [null, null, 1],
  [[], null, 0],
  [[5], 0, 0],
];
for (const [counts, previous, next] of cases) {
  assert.deepEqual(
    webVote(counts, previous, next),
    nativeVote(counts, previous, next),
    `web/native optimisticVote parity for ${JSON.stringify([counts, previous, next])}`,
  );
}
assert.deepEqual(webVote([3, 1, 0], null, 0), [4, 1, 0], "a first vote adds one to the tapped option only");
assert.deepEqual(webVote([3, 1, 0], 0, 1), [2, 2, 0], "moving a vote decrements the old option");
assert.deepEqual(webVote([3, 1, 0], 1, 1), [3, 1, 0], "re-tapping the same option is a wash");

/* --- feed + dashboard poll votes: bars move on the tap, refusal restores - */

for (const [file, fnStart, fnEnd] of [
  ["app/public-feed/FeedClient.tsx", "const vote = useCallback(", "const openImage = useCallback("],
  ["components/dashboard/useDashboardFeed.ts", "const vote = useCallback(", "const sharePost = useCallback("],
]) {
  const body = slice(read(file), fnStart, fnEnd);
  before(body, "optimisticVote(", "await votePoll(", `${file} vote`);
  before(body, "setPollChoice(", "await votePoll(", `${file} vote shows the choice immediately`);
  assert.match(body, /previousChoice/, `${file} vote captures the previous choice for rollback`);
  assert.match(body, /restoredChoice/, `${file} vote restores the choice on refusal`);
  assert.match(body, /setPollPending/, `${file} vote keeps the pending marker (spinner stays)`);
}

/* --- friends hub: rows move on the tap, refusals restore the roster ------ */

{
  const src = read("app/friends/page.tsx");

  const add = slice(src, "async function addFriend(", "async function acceptRequest(");
  before(add, "setPeople((prev) => prev.filter((p) => p.id !== profileId))", "await sendFriendRequest(", "friends addFriend");
  before(add, "setMatchCandidates((prev) => prev.filter((candidate) => candidate.profile_id !== profileId))", "await sendFriendRequest(", "friends addFriend match results");

  const accept = slice(src, "async function acceptRequest(", "async function declineRequest(");
  before(accept, "setIncoming((prev) => prev.filter((request) => request.id !== requestId))", 'supabase.rpc("accept_friend_request"', "friends acceptRequest");
  before(accept, "friend: sender", 'supabase.rpc("accept_friend_request"', "friends acceptRequest synthesizes the friend row");
  assert.match(accept, /restoreRequests\(\)/, "friends acceptRequest restores on refusal");

  const decline = slice(src, "async function declineRequest(", "async function cancelRequest(");
  before(decline, "setIncoming((prev) => prev.filter((request) => request.id !== requestId))", ".delete().eq(\"id\", requestId).eq(\"receiver_id\", myId)", "friends declineRequest");

  const cancel = slice(src, "async function cancelRequest(", "async function removeFriend(");
  before(cancel, "setOutgoing((prev) => prev.filter((request) => request.id !== requestId))", ".delete().eq(\"id\", requestId).eq(\"sender_id\", myId)", "friends cancelRequest");

  const remove = slice(src, "async function removeFriend(", "async function blockPerson(");
  before(remove, "setFriends((prev) => prev.filter((friend) => friend.friend_id !== friendId))", 'supabase.rpc("remove_friend"', "friends removeFriend");
  assert.match(remove, /setFriends\(prevFriends\)/, "friends removeFriend restores on refusal");

  const block = slice(src, "async function blockPerson(", "async function startChat(");
  before(block, "setBlockedIds((prev) => new Set(prev).add(userId))", "await blockUser(", "friends blockPerson pauses everywhere on the tap");
}

/* --- discover: "+ Add" reads Requested on the tap ------------------------- */

{
  const src = read("app/discover/page.tsx");
  const add = slice(src, "async function addFriend(", "return (\n    <main");
  before(add, "setRequested((current) => new Set(current).add(personId))", "await sendFriendRequest(", "discover addFriend");
  assert.match(add, /unrequest\(\)/, "discover addFriend rolls the card back on refusal");
  assert.match(src, /<Loader2 size=\{13\} className="animate-spin" \/>/, "discover keeps the busy spinner on the button");
}

/* --- people profile: the relation button settles on the tap --------------- */

{
  const src = read("app/people/[profileId]/ClientPage.tsx");
  const add = slice(src, "const handleAddFriend", "const handleCancelRequest");
  before(add, 'setRelation("outgoing")', "await addFriend(profileId)", "people handleAddFriend");
  const cancel = slice(src, "const handleCancelRequest", "const handleAcceptRequest");
  before(cancel, 'setRelation("none")', "await cancelFriendRequest(", "people handleCancelRequest");
  const accept = slice(src, "const handleAcceptRequest", "const handleRemoveFriend");
  before(accept, 'setRelation("friend")', "await acceptFriendRequest(", "people handleAcceptRequest");
  const remove = slice(src, "const handleRemoveFriend", "const refreshRelation");
  before(remove, 'setRelation("none")', "await removeFriend(profileId)", "people handleRemoveFriend");
}

/* --- chat thread: accept flips the gate now, decline leaves now ----------- */

{
  const src = read("app/chat/[conversationId]/page.tsx");
  const accept = slice(src, "async function acceptPendingRequest()", "async function declinePendingRequest()");
  before(accept, "setIsFriendConversation(true)", '.select("id,sender_id,receiver_id,status")', "chat acceptPendingRequest");
  assert.match(accept, /setPendingRequest\(previousPending\)/, "chat accept restores the banner on refusal");
  const decline = slice(src, "async function declinePendingRequest()", "useEffect(() => {\n    let cancelled = false;");
  before(decline, 'router.push("/active")', ".delete().eq(\"id\", requestId)", "chat declinePendingRequest leaves on the tap");
}

/* --- stickers: the grid updates on the tap -------------------------------- */

{
  const src = read("components/chat/MyStickersPanel.tsx");
  const del = slice(src, "async function handleDelete(", "return (");
  before(del, "setStickers((prev) => (prev || []).filter((s) => s.id !== sticker.id))", ".delete()", "stickers handleDelete");
  assert.match(del, /setStickers\(previousStickers\)/, "stickers handleDelete restores on refusal");
}

/* --- skeletons in the settled slots; no parked spinners or Loading... ----- */

{
  const coins = read("app/coins/page.tsx");
  const gate = slice(coins, "if (loading) {", "return <AnimatePresence propagate>");
  assert.match(gate, /Skeleton/, "coins gate renders skeleton slots");
  assert.match(gate, /coins-shell/, "coins gate keeps the wallet frame");
  assert.doesNotMatch(gate, /Loader2/, "coins gate has no parked full-screen spinner");
  assert.match(coins, /animate-spin/, "coins keeps its inline rate spinner");

  const analytics = read("app/analytics/page.tsx");
  assert.doesNotMatch(analytics, /Loading\.\.\./, "analytics has no Loading... text");
  assert.match(analytics, /SkeletonRow/, "analytics gate renders skeleton rows in the page frame");

  const complete = read("app/complete-profile/page.tsx");
  const checking = slice(complete, "if (checking) {", "if (gated) {");
  assert.match(checking, /AuthFormSkeleton/, "complete-profile gate renders the form skeleton");
  assert.doesNotMatch(checking, /Loading\.\.\./, "complete-profile gate has no Loading... text");

  const signup = read("app/signup/page.tsx");
  const gateChecked = slice(signup, "if (!gateChecked) {", "async function registerFcmToken()");
  assert.match(gateChecked, /AuthFormSkeleton/, "signup gate renders the form skeleton");

  const dashboard = read("app/dashboard/page.tsx");
  assert.doesNotMatch(dashboard, /BrandedLoader/, "dashboard gate no longer parks on the branded spinner");
  const dashGate = slice(dashboard, "if (checking || !profile) {", "return (\n    <>\n      <DashboardExperience");
  assert.match(dashGate, /dashboard-center-column/, "dashboard skeleton keeps the centre column slot");
  assert.match(dashGate, /<FeedSkeleton rows=\{3\} \/>/, "dashboard skeleton carries the feed preview rows");
  assert.match(dashGate, /dashboard-topbar/, "dashboard skeleton holds the topbar cell");

  const friends = read("app/friends/page.tsx");
  assert.doesNotMatch(friends, /BrandedLoader/, "friends gate no longer parks on the branded spinner");
  assert.match(friends, /function FriendsGateSkeleton\(\)/, "friends gate skeleton exists");
  assert.match(friends, /fallback=\{<FriendsGateSkeleton \/>\}/, "friends Suspense fallback is the skeleton");

  const preview = read("components/inbox/InboxPreviewPane.tsx");
  assert.match(preview, /<ChatSkeleton \/>/, "inbox preview thread loads as chat bubbles");
  assert.doesNotMatch(preview, /Loading conversation\.\.\./, "inbox preview has no Loading conversation text");

  const card = read("components/feed/FeedPostCard.tsx");
  const thread = slice(card, "isThreadLoading && visibleChildren.length === 0", "visibleChildren.length > 0");
  assert.match(thread, /h-\[34px\] w-\[34px\]/, "reply skeleton rows carry the 34px reply face");
  assert.doesNotMatch(thread, /Loader2/, "reply thread has no spinner row");

  const explore = read("components/feed/FeedSearchExplore.tsx");
  assert.match(explore, /aria-label="Finding people"/, "search-people busy state stays announced");
  assert.match(explore, /skeleton shrink-0 rounded-full/, "search-people busy state renders skeleton rows");
  assert.doesNotMatch(explore, /<p role="status" className=\{styles\.note\}>Finding people/, "no visible Finding people note");
}

/* --- spinners maintained where they already were -------------------------- */

assert.match(read("components/Button.tsx"), /Loader2/, "shared Button keeps its spinner");
assert.match(read("components/feed/FeedComposer.tsx"), /animate-spin/, "composer keeps its submit spinner");
assert.match(read("app/coins/page.tsx"), /Loading today's rate/, "coins rate slot keeps its spinner label");

console.log("instant-actions-skeletons (web): ok");
