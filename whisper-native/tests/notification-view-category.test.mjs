/**
 * THE GENERIC PILLS — View / Mark as read on every alert that is not a
 * message, a call or a pending friend request.
 *
 * Before this, whisper / feed / coins / verification / friend-accepted /
 * default alerts arrived as bare rows: no category stamped by the server, no
 * buttons in the shade, a tap or nothing. The contract pinned here is the
 * whole chain: `categoryForRoute` stamps `whisper-view` on those routes (and
 * only those), the app registers that id with View / Mark as read, View is
 * delivered as the tap it mirrors, Mark as read goes through the action
 * router's generic kind, and the legacy senders (friend-request edge
 * function, Next.js send-push) stamp the same category on iOS as on Android.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const { VIEW_CATEGORY_ID, androidPushData, categoryForRoute, iosAlertNode } = await import(
  "../../supabase/functions/_shared/pushPayload.ts"
);

const push = read("../lib/push.ts");
const router = read("../lib/notificationActionRouter.ts");
const legacyFriend = read("../../supabase/functions/notify-friend-request/index.ts");
const sendPush = read("../../app/api/send-push/route.ts");

test("generic routes get the whisper-view pills", () => {
  assert.equal(VIEW_CATEGORY_ID, "whisper-view");
  for (const route of [
    "whisper",
    "feed",
    "public_feed",
    "reply",
    "coins",
    "coin_transfer",
    "verification",
    "friend_request_accepted",
    "default",
  ]) {
    assert.equal(categoryForRoute(route), "whisper-view", route);
    assert.equal(categoryForRoute(route, { notificationId: "n1" }), "whisper-view", route);
  }
});

test("routes with their own pills keep them, unknown routes invent none", () => {
  assert.equal(categoryForRoute("message"), "whisper-message");
  assert.equal(categoryForRoute("call"), "whisper-call");
  assert.equal(categoryForRoute("missed_call"), "whisper-missed-call");
  assert.equal(
    categoryForRoute("friend_request", { sender_id: "s1", event: "requested" }),
    "whisper-friend-request"
  );
  assert.equal(categoryForRoute("call_cancel"), null);
  assert.equal(categoryForRoute("something_new"), null);
  assert.equal(categoryForRoute(""), null);
});

test("a friend acceptance gets View / Mark as read, never Accept / Decline again", () => {
  /* The accepted notice rides route `friend_request` with event `accepted`
     and names the accepter, not a sender — and it carries no conversation
     id, so there is no thread a Message pill could open. Generic it is. */
  assert.equal(
    categoryForRoute("friend_request", { receiver_id: "a1", event: "accepted" }),
    "whisper-view"
  );
  assert.equal(
    categoryForRoute("friend_request", { senderId: "a1", event: "accepted" }),
    "whisper-view"
  );
  /* A request naming no sender cannot be accepted from the shade either. */
  assert.equal(categoryForRoute("friend_request", { event: "requested" }), "whisper-view");
  assert.equal(categoryForRoute("friend_request"), "whisper-view");
});

test("the generic category rides both the Android data bundle and aps.category", () => {
  const data = androidPushData({
    route: "coins",
    title: "Coins received",
    body: "You received coins.",
    extra: { notificationId: "n1", route: "/premium" },
  });
  assert.equal(data.categoryId, "whisper-view");
  assert.equal(data.categoryIdentifier, "whisper-view");
  assert.equal(data.notificationId, "n1");

  const aps = iosAlertNode({ title: "t", body: "b", category: categoryForRoute("whisper") }).payload.aps;
  assert.equal(aps.category, "whisper-view");
});

test("the app registers whisper-view with View and Mark as read", () => {
  assert.match(push, /export const VIEW_CATEGORY_ID = "whisper-view";/);
  const category = push.slice(
    push.indexOf("setNotificationCategoryAsync(VIEW_CATEGORY_ID"),
    push.indexOf("export function genericActionFromResponse")
  );
  assert.match(category, /identifier: VIEW_ACTIONS\.view[\s\S]*?buttonTitle: "View"/);
  assert.match(category, /identifier: VIEW_ACTIONS\.read[\s\S]*?buttonTitle: "Mark as read"/);
  /* View is navigation and always opens the app. Mark as read runs through
     the Android headless dispatcher and opens the app on iOS, where action
     taps cannot reach a background task. */
  assert.doesNotMatch(category, /opensAppToForeground: false/);
  assert.match(category, /identifier: VIEW_ACTIONS\.view[\s\S]*?opensAppToForeground: true/);
  assert.match(category, /identifier: VIEW_ACTIONS\.read[\s\S]*?opensAppToForeground: HEADLESS_WRITE_OPENS_APP/);
  assert.match(push, /VIEW_ACTIONS\.view\) return "view"/);
  assert.match(push, /VIEW_ACTIONS\.read\) return "read"/);
});

test("View is the tap, Mark as read is routed, neither is dropped by the filter", () => {
  const deliver = push.slice(push.indexOf("const deliver = (response"));
  assert.match(deliver, /!genericAction/, "the response filter admits the generic pills");
  assert.match(
    deliver,
    /genericAction === "read"[\s\S]*?dispatchRoutedAction\(\{[\s\S]*?kind: "generic",[\s\S]*?action: "read",/,
    "Mark as read goes to the router, not to tap navigation"
  );
  /* View falls through to handler(...) with no action attached — the tap
     destination is the View destination, by construction. */
  assert.match(push, /Generic View \(and missed-call View\) fall through/);
});

test("the router's generic kind marks the owned row read and nothing else", () => {
  assert.match(router, /kind: "generic"/);
  assert.match(router, /markOwnedNotificationRead\(request\.notificationId, request\.userId\)/);
  assert.match(router, /dismissDeviceNotification\(request\.notificationId\)/);
  /* A payload with no notification id must fail honestly, not claim a read. */
  assert.match(router, /Open Whisper to mark that as read\./);
});

test("a legacy friend push is actionable by requestId when it names no row", () => {
  assert.match(router, /requestId\?: string/);
  assert.match(router, /\.eq\("source_id", requestId\)/, "resolves the owned row if it appeared");
  assert.match(router, /acceptRequest\(userId, requestId\)/);
  assert.match(router, /declineRequest\(userId, requestId\)/);
  assert.match(push, /hint\.requestId/, "the hint carries the request id");
  assert.match(
    push,
    /friendAction && !hint\.notificationId && hint\.requestId/,
    "push dispatches the legacy shape itself instead of letting it fail in the layout"
  );
});

test("the legacy friend sender stamps aps.category and the Friends route", () => {
  assert.match(legacyFriend, /const category = categoryForRoute\("friend_request", extra\);/);
  assert.match(legacyFriend, /apns: iosAlertNode\(\{[\s\S]*?category,/);
  assert.match(legacyFriend, /route: "\/friends"/);
  assert.match(legacyFriend, /requestId: String\(event\.id \?\? ""\)/);
  /* The accepter is never stamped as a sender on the accepted notice. */
  assert.match(legacyFriend, /accepted \? \{ receiverId: actorId \} : \{ senderId: actorId \}/);
});

test("send-push stamps the shared category on both platforms, with no dead call branch", () => {
  assert.match(sendPush, /categoryForRoute\(notificationType\)/);
  assert.match(sendPush, /categoryId: category, categoryIdentifier: category/);
  assert.match(sendPush, /\.\.\.\(category \? \{ category \} : \{\}\)/, "aps.category is set");
  assert.doesNotMatch(sendPush, /notificationType === "call"/, "this route never sends calls");
  assert.doesNotMatch(sendPush, /"whisper-call"/);
});

test("the VoIP token is stored on-device only and never logged", () => {
  const patches = read("../plugins/callKeepPatches.js");
  assert.doesNotMatch(patches, /NSLog\([^)]*token/i);
  assert.match(patches, /whisper\.voipToken/, "the scaffold storage remains");
  const doc = read("../docs/INCOMING-CALLS.md");
  assert.match(doc, /scaffold only, not a working VoIP path/);
  assert.match(doc, /\*\*It is not uploaded\*\*/);
  assert.match(doc, /\*\*No VoIP push is ever sent\.\*\*/);
});

test("full-screen-call permission is rechecked on focus and foreground", () => {
  const sounds = read("../app/notification-sounds.tsx");
  assert.match(sounds, /useFocusEffect\(/);
  assert.match(sounds, /AppState\.addEventListener\("change"/);
  assert.match(sounds, /next === "active"\) void refreshCallPermissions/);
  assert.match(sounds, /const allowed = await canUseFullScreenIntent\(\);/);
});

test("OEM guidance covers Xiaomi, OPPO, vivo and Samsung as well as Transsion", () => {
  const presence = read("../lib/backgroundPresence.ts");
  assert.match(presence, /export function oemCallGuidance/);
  for (const id of ["transsion", "xiaomi", "oppo", "vivo", "samsung"]) {
    assert.match(presence, new RegExp(`id: "${id}"`), id);
  }
  assert.match(presence, /Autostart/);
  assert.match(presence, /No restrictions/);
  assert.match(presence, /Sleeping or Deep/);
  const sounds = read("../app/notification-sounds.tsx");
  assert.match(sounds, /oemGuidance\.sectionTitle/);
  assert.match(sounds, /oemGuidance\.body/);
});
