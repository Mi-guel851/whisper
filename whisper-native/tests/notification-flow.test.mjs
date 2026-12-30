import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/*
 * THE NOTIFICATION FLOW, PINNED IN ORDER.
 *
 * These modules touch the network, the device tray and React, so they are not
 * executed here. What must never regress is their ORDER and their OWNERSHIP
 * checks: a sign-out that revokes the token after the session is gone, a friend
 * action that acts before it confirms the request is still pending, a reply that
 * claims success before the outbox confirms it. Each is pinned by the position of
 * the calls, which is what a reviewer would look for.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (source, needle, label = needle) => {
  const index = source.indexOf(needle);
  assert.ok(index >= 0, `${label} is missing`);
  return index;
};

test("sign-out releases the device before the auth session is cleared", () => {
  const session = read("../lib/session.tsx");
  const signOut = session.slice(session.indexOf("const signOut = useCallback"));
  const release = at(signOut, "releaseDeviceSession(userId, { revokeToken: true })", "device release");
  const authSignOut = at(signOut, "supabase.auth.signOut", "auth sign-out");
  assert.ok(release < authSignOut, "the token can only be revoked while the session still exists");
});

test("the device is released however the account ends, not only through the Settings sign-out", () => {
  const session = read("../lib/session.tsx");
  assert.match(session, /if \(previous && previous !== userId\) \{\s*void releaseDeviceSession\(previous, \{ revokeToken: false \}\)/,
    "an account that changes or ends is released");
  /* Entry is idle-deferred off the first frame; release stays immediate. */
  assert.match(session, /const idle = scheduleIdleTask\(\(\) => \{\s*void enterDeviceSession\(userId\)/);
  const release = session.indexOf("void releaseDeviceSession(previous");
  const enter = session.indexOf("void enterDeviceSession(userId)");
  assert.ok(release >= 0 && release < enter, "the old account is released before the new one is entered");
  assert.match(session, /const stopWatch = watchPushTokenRefresh\(userId\);/);
});

test("the release gates presentation before it touches anything else", () => {
  const device = read("../lib/deviceSession.ts");
  const gate = at(device, "setNotificationsSignedIn(false)", "presentation gate");
  const revoke = at(device, '.from("device_tokens")', "token revocation");
  const dismiss = at(device, "dismissAllNotificationsAsync()", "tray clear");
  assert.ok(gate < revoke && revoke < dismiss, "gate, then revoke, then clear");
  assert.match(device, /\.delete\(\)\s*\.eq\("fcm_token", token\)\s*\.eq\("user_id", userId\)/,
    "the revocation names both the token and the account");
  assert.match(device, /setOutboxAccount\(null\);/, "the queue stops sending for the account leaving");
});

test('notification replies and private outbox rows use the active account scope',async()=>{
 const fs=await import('node:fs');const readNative=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
 assert.match(readNative('lib/outbox.ts'),/entry.senderId !== currentOwner\(\)/);assert.match(readNative('lib/localFirst/outboxStore.ts'),/e.senderId\s*!==\s*owner/);assert.match(readNative('lib/backgroundNotificationReply.ts'),/readStoredSession/);assert.match(readNative('lib/backgroundNotificationReply.ts'),/allowBackground:\s*true/);
});

test("a notification's reply goes through the outbox, and success is reported only on confirmation", () => {
  const actions = read("../lib/messageNotificationActions.ts");
  const enqueue = at(actions, "await enqueue({ id, conversationId", "enqueue");
  const confirm = at(actions, "waitForOutboxEntry(id, CONFIRM_WINDOW_MS)", "confirmation wait");
  const done = at(actions, 'return { status: "done", message: "Reply sent." }', "success copy");
  assert.ok(enqueue < confirm && confirm < done, "queue, wait for the outbox, then claim success");
  assert.match(actions, /if \(isQueued\(id\)\) return;/);
  assert.match(actions, /const error = getLastOutboxError\(\);\s*finish\(error \? \{ status: "refused", error \} : \{ status: "sent" \}\);/);
  /* The reply id is created once per tap; a retry reuses the queued entry. */
  assert.match(actions, /const id = clientId \?\? `notif-\$\{Date\.now\(\)\.toString\(36\)\}-/);
});

test("every message action proves the conversation belongs to the signed-in user first", () => {
  const actions = read("../lib/messageNotificationActions.ts");
  const owns = at(actions, "const readColumn = await ownedReadColumn(conversationId, userId);", "ownership check");
  const reply = at(actions, 'if (action === "reply") return await replyFromNotification', "reply dispatch");
  assert.ok(owns < reply, "ownership is checked before any action runs");
  assert.match(actions, /if \(row\.user_a === userId\) return "user_a_last_read_at";/);
  assert.match(actions, /if \(row\.user_b === userId\) return "user_b_last_read_at";/);
  assert.match(actions, /\[readColumn\]: new Date\(\)\.toISOString\(\)/, "the conversation read stamp matches the thread");
  assert.match(actions, /if \(!isRouteId\(userId\) \|\| !isRouteId\(conversationId\)\)/);
});

test("reading a chat settles its device notifications, and a read never marks the server by accident", () => {
  const actions = read("../lib/messageNotificationActions.ts");
  const readPath = actions.slice(actions.indexOf("async function markConversationRead"), actions.indexOf("async function muteConversation"));
  assert.match(readPath, /\.neq\("sender_id", userId\)/, "only the other person's messages are marked read");
  assert.match(readPath, /markOwnedNotificationRead\(notificationId, userId\)/);
  const notifications = read("../lib/notifications.ts");
  assert.match(notifications, /export async function markOwnedNotificationRead[\s\S]*?\.eq\("id", id\)\s*\.eq\("user_id", userId\)/,
    "the alert write is scoped to the owner");
  const conversation = read("../app/conversation.tsx");
  assert.match(conversation, /if \(conversationId\) void dismissDeviceNotification\(conversationId\);/);
  assert.match(read("../lib/push.ts"), /export async function dismissDeviceNotification[\s\S]*?Notifications\.dismissNotificationAsync\(identifier\)/);
});

test("friend actions resolve the request through the owner's own alert, then check it is still pending", () => {
  const friend = read("../lib/friendNotificationActions.ts");
  const resolve = at(friend, "const requestId = await requestIdFromNotification(notificationId, userId);", "resolve");
  const state = at(friend, "const state = await requestState(requestId, userId);", "state check");
  const mutate = at(friend, "const result = await acceptRequest(userId, requestId);", "accept");
  assert.ok(resolve < state && state < mutate, "resolve, verify, then act");
  assert.match(friend, /row\.type !== "friend_request" \|\| !isRouteId\(row\.source_id\)/);
  assert.match(friend, /\.eq\("id", notificationId\)\s*\.eq\("user_id", userId\)/);
  assert.match(friend, /\.eq\("id", requestId\)\s*\.eq\("receiver_id", userId\)/);
  assert.match(friend, /if \(state === "accepted"\) return \{ status: "done", message: "You're already friends\." \}/);
});

test("Accept and Decline are registered as real categories, and a push's tap reaches the router", () => {
  const push = read("../lib/push.ts");
  assert.match(push, /setNotificationCategoryAsync\(FRIEND_REQUEST_CATEGORY_ID, \[/);
  assert.match(push, /buttonTitle: "Accept"/);
  assert.match(push, /buttonTitle: "Decline"/);
  assert.match(push, /friendActionFromResponse\(response\)/);
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /if \(friendAction\) \{[\s\S]*?routeNotificationAction\(\{\s*kind: "friend"/);
  assert.match(layout, /if \(messageAction\) \{[\s\S]*?routeNotificationAction\(\{\s*kind: "message"/);
  assert.doesNotMatch(layout, /handleMessageNotificationAction/, "screens never call the action module directly");
});

test("the foreground handler silences only a message for the chat already on screen", () => {
  const push = read("../lib/push.ts");
  assert.match(push, /const openChat = AppState\.currentState === "active" && data\.type === "message" && conversationId !== null && conversationId === activeConversationId\(\);/);
  assert.match(push, /shouldShowBanner: !openChat,/);
});

test("token rotation is re-registered for the signed-in account", () => {
  const push = read("../lib/push.ts");
  assert.match(push, /Notifications\.addPushTokenListener\(\(token\) => \{/);
  assert.match(push, /if \(token\.type !== "android" && token\.type !== "ios"\) return;/);
  assert.match(push, /subscription\.remove\(\)/);
});

test("channel ids are unchanged, and every channel now explains itself", () => {
  const push = read("../lib/push.ts");
  for (const id of ["messages_chime_v3", "calls_chime_v3", "friend_requests_chime_v3", "whispers_chime_v3", "feed_chime_v3", "coins_chime_v3", "general_chime_v3"]) {
    assert.ok(push.includes(`id: "${id}"`), `${id} keeps its id`);
  }
  const channels = push.slice(push.indexOf("const NOTIFICATION_CHANNELS"), push.indexOf("] as const;", push.indexOf("const NOTIFICATION_CHANNELS")));
  const described = channels.match(/description: "/g) ?? [];
  assert.equal(described.length, 7, "every channel carries a description");
});

test("the settings screen offers the three previews, saves through the policy, and says what Android controls", () => {
  const settings = read("../app/settings.tsx");
  assert.match(settings, /PREVIEW_MODES\.map\(\(mode\) => \(/);
  assert.match(settings, /void setMessagePreviewMode\(mode\)/);
  assert.match(settings, /Android decides how notifications look on the lock screen/);
  /* The row now deep-links to Whisper's own notification page (and the call
     channel's page) instead of the generic app page. `openNotificationSettings`
     is the helper that carries EXTRA_APP_PACKAGE. */
  assert.match(settings, /openNotificationSettings\(/);
  assert.match(settings, /RINGING_CHANNEL_ID/);
});

test("the policy is written to the private files directory the native side reads", () => {
  const policy = read("../lib/notificationPolicy.ts");
  assert.match(policy, /from "expo-file-system\/legacy"/);
  assert.match(policy, /FileSystem\.documentDirectory/);
  assert.match(policy, /await FileSystem\.writeAsStringAsync\(`\$\{directory\}\$\{POLICY_FILE_NAME\}`/);
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /void syncNativeNotificationPolicy\(\);/);
});

