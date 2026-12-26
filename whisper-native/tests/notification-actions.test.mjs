import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const require = createRequire(import.meta.url);

/**
 * WHAT AN ANDROID NOTIFICATION HAS TO BE ABLE TO DO.
 *
 * The report was a screenshot of the shade: rows carrying the app logo, no
 * buttons. Two independent chains have to line up for that row to look like
 * WhatsApp, and both of them are pinned here:
 *
 *   1. the push must be DATA-ONLY on Android, because a message with an FCM
 *      `notification` block is drawn by the system — `onMessageReceived` never
 *      runs, so nothing in the app can attach a button to it;
 *   2. the app must have registered a category under exactly the id the server
 *      stamps in `data.categoryId` — Android's builder looks the buttons up by
 *      that key (`NotificationData.categoryId` IS `data["categoryId"]`), while
 *      `categoryIdentifier` is the key the Capacitor renderer reads.
 *
 * The first three tests below cover the app half: the handlers behind each
 * button. The rest close the loop with the server's payload and the config
 * plugin that puts the sender's face in the large-icon slot — the module only
 * knows how to read that slot from a notification block we no longer send.
 */

test("message notification exposes actionable reply, read, and mute controls", () => {
  const push = read("../lib/push.ts");
  const root = read("../app/_layout.tsx");
  const actions = read("../lib/messageNotificationActions.ts");
  assert.match(push, /MESSAGE_CATEGORY_ID = "whisper-message"/);
  for (const action of ["reply", "read", "mute"]) assert.match(push, new RegExp(`whisper-message-${action}`));
  assert.match(push, /textInput: \{ submitButtonTitle: "Send"/);
  /* Every button goes through the one router, and a reply is queued in the
     outbox (the send path that survives being offline), never a bare insert. */
  assert.match(root, /routeNotificationAction\(/);
  assert.match(actions, /\.from\("conversations"\)/);
  assert.match(actions, /\.from\("muted_conversations"\)/);
  assert.match(actions, /enqueue\(\{ id, conversationId/);
  assert.doesNotMatch(actions, /sendMessage\(/);
});

test("incoming call buttons retain their intent across a cold launch", () => {
  const push = read("../lib/push.ts");
  const pending = read("../lib/calls/pendingRing.ts");
  const provider = read("../components/calls/CallSessionProvider.tsx");
  assert.match(push, /CALL_ACTIONS\.accept/);
  assert.match(push, /CALL_ACTIONS\.decline/);
  assert.match(pending, /JSON\.stringify\(\{ \.\.\.ring, intent, ownerId, at:/);
  assert.match(provider, /pending\.intent/);
  assert.match(provider, /if \(intent === "accept"\) acceptRef\.current\(\)/);
  assert.match(provider, /else declineRef\.current\(\)/);
  assert.doesNotMatch(provider, /setTimeout\(\(\) => (?:accept|decline)Ref\.current\(\), 60\)/);
});

test("both message push senders honor per-conversation mute and native category", () => {
  /* The category literal used to live in each sender. It now lives once, in
     `_shared/pushPayload.ts`, and the senders reach it through
     `androidPushData` + `categoryForRoute` — so this checks the binding rather
     than the spelling: mute is read, a message gets the message category, and
     the id that comes out equals the one the app registers. */
  for (const path of ["../../supabase/functions/notify-on-notification/index.ts", "../../supabase/functions/notify-new-direct-message/index.ts"]) {
    const sender = read(path);
    assert.match(sender, /muted_conversations/);
    assert.match(sender, /androidPushData\(/);
    assert.match(sender, /_shared\/pushPayload\.ts/);
  }
  assert.match(read("../../supabase/functions/_shared/pushPayload.ts"), /MESSAGE_CATEGORY_ID = "whisper-message"/);
  assert.match(read("../../supabase/migrations/202609300001_muted_conversations.sql"), /enable row level security/);
});

/* ------------------------------------------------------------------------- */
/* The payload the two chains above depend on.                               */
/* ------------------------------------------------------------------------- */

const push = read("../lib/push.ts");
const plugin = require("../plugins/withWhisperNotifications.js");
const shared = read("../../supabase/functions/_shared/pushPayload.ts");

const constant = (source, name) => {
  const match = new RegExp(`export const ${name}\\s*=\\s*"([^"]+)"`).exec(source);
  assert.ok(match, `${name} is not declared`);
  return match[1];
};

test("the app's category ids are the ones the server stamps", () => {
  /* A mismatch here is silent: the notification simply arrives without
     buttons, which is the bug that started this. */
  assert.equal(constant(push, "MESSAGE_CATEGORY_ID"), constant(shared, "MESSAGE_CATEGORY_ID"));
  assert.equal(constant(push, "CALL_CATEGORY_ID"), constant(shared, "CALL_CATEGORY_ID"));
  assert.ok(
    push.includes("data.categoryId"),
    "lib/push.ts must document that Android binds categories through data.categoryId"
  );
});

test("Reply is a text-input action, and the three message buttons are registered", () => {
  const category = push.slice(
    push.indexOf("setNotificationCategoryAsync(MESSAGE_CATEGORY_ID"),
    push.indexOf("export function messageActionFromResponse")
  );
  assert.match(category, /identifier: MESSAGE_ACTIONS\.reply[\s\S]*?buttonTitle: "Reply"/);
  assert.match(category, /textInput: \{ submitButtonTitle: "Send", placeholder: "Write a reply" \}/);
  assert.match(category, /buttonTitle: "Mark as read"/);
  assert.match(category, /buttonTitle: "Mute 8h"/);
  /* Each action has to come back with a name the handler switches on, or the
     button opens the app and does nothing. */
  assert.match(push, /MESSAGE_ACTIONS\.reply\) return "reply"/);
  assert.match(push, /MESSAGE_ACTIONS\.read\) return "read"/);
  assert.match(push, /MESSAGE_ACTIONS\.mute\) return "mute"/);
});

test("the call category keeps its Answer / Decline pair", () => {
  const category = push.slice(push.indexOf("CALL_CATEGORY_ID, ["));
  assert.match(category, /buttonTitle: "Answer"/);
  assert.match(category, /buttonTitle: "Decline"/);
});

test("a missed call offers Call back, View and Mark as read — three different jobs", () => {
  const category = push.slice(
    push.indexOf("setNotificationCategoryAsync(MISSED_CALL_CATEGORY_ID"),
    push.indexOf("export type PushRouteHint")
  );
  assert.match(category, /identifier: MISSED_CALL_ACTIONS\.callback[\s\S]*?buttonTitle: "Call back"/);
  assert.match(category, /identifier: MISSED_CALL_ACTIONS\.view[\s\S]*?buttonTitle: "View"/);
  assert.match(category, /identifier: MISSED_CALL_ACTIONS\.read[\s\S]*?buttonTitle: "Mark as read"/);

  /* View is navigation, not a write: it must not be mistaken for a callback
     (which would dial) nor for a read (which would clear the thread). */
  assert.match(push, /missedCallViewFromResponse/);
  assert.match(push, /response\.actionIdentifier === MISSED_CALL_ACTIONS\.view/);
  assert.doesNotMatch(push, /missedCallActionFromResponse[\s\S]{0,200}MISSED_CALL_ACTIONS\.view/);
  /* And the tap handler has to let it through, or the button would be ignored. */
  const deliver = push.slice(push.indexOf("const deliver = (response"), push.indexOf("handler(", push.indexOf("const deliver = (response")));
  assert.match(deliver, /!missedCallView/, "the filter admits the View action");
  assert.match(deliver, /if \(missedCall\) hint\.missedCallAction = missedCall;/, "only Call back becomes an action");
});

test("turning notifications off clears what is already on the lock screen", () => {
  const detach = push.slice(push.indexOf("export function detachNotifications"));
  assert.match(detach, /dismissAllNotificationsAsync/, "presented alerts are removed, not just the badge");
  assert.match(detach, /clearLastNotificationResponseAsync/, "a stored tap cannot replay after the toggle");
  assert.match(detach, /clearBadge/);
  assert.doesNotMatch(detach, /mark(Owned)?NotificationRead|update\(/, "nothing on the server is marked read");
  assert.doesNotMatch(detach, /console\.(log|warn)\(.*(token|body|text)/i, "no payload content is logged");
});

test("the avatar patch lands in the large-icon slot, and only once", () => {
  const source = read(
    "../node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/" +
      "notifications/model/RemoteNotificationContent.kt"
  );
  const patched = plugin.patchSource(source);
  /* The avatar resolver receives Expo's own supplied image too, so a push that
     carries an image is never replaced by the fallback portrait. */
  assert.match(patched, /WhisperNotificationReliability\.avatarUri\(remoteMessage\.data, remoteMessage\.notification\?\.imageUrl\)/);
  assert.match(
    patched,
    /containsImage\(\): Boolean \{\s*return remoteMessage\.notification\?\.imageUrl != null \|\| remoteMessage\.data\["image"\] != null/
  );
  assert.ok(patched.includes("import android.net.Uri"), "Uri must be imported for the fallback");
  assert.equal(plugin.patchSource(patched), patched, "patching twice must be a no-op");
  /* The plugin is wired into the prebuild, or the patch never runs. */
  const appJson = JSON.parse(read("../app.json"));
  assert.ok(
    appJson.expo.plugins.some(
      (entry) => (Array.isArray(entry) ? entry[0] : entry) === "./plugins/withWhisperNotifications"
    ),
    "withWhisperNotifications must be in app.json plugins"
  );
});

test("call notifications use the full-screen Android call intent", () => {
  const source = read(
    "../node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/" +
      "notifications/presentation/builders/ExpoNotificationBuilder.kt"
  );
  const patched = plugin.patchExpoNotificationBuilderSource(source);
  assert.match(patched, /notificationContent\.categoryId == "whisper-call"/);
  assert.match(patched, /builder\.setCategory\(NotificationCompat\.CATEGORY_CALL\)/);
  assert.match(patched, /builder\.setFullScreenIntent\(defaultResponseIntent, true\)/);
  assert.equal(plugin.patchExpoNotificationBuilderSource(patched), patched, "full-screen patch must be idempotent");
  const manifestPermissions = JSON.parse(read("../app.json")).expo.android.permissions;
  assert.ok(manifestPermissions.includes("android.permission.USE_FULL_SCREEN_INTENT"));
});

test("control packets dismiss a row instead of presenting one", () => {
  const source = read(
    "../node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/" +
      "service/delegates/FirebaseMessagingDelegate.kt"
  );
  const patched = plugin.patchFirebaseMessagingDelegateSource(source);
  /* Two verbs, one code path: "cancel" retires a ringing call, "dismiss" retires
     a conversation's message alert that was read on another device. Both name the
     row to retire in data["tag"] — the identifier Expo used when posting it. */
  assert.match(patched, /remoteMessage\.data\["action"\]/);
  assert.match(patched, /control == "cancel" \|\| control == "dismiss"/);
  assert.match(patched, /remoteMessage\.data\["tag"\]/);
  assert.match(patched, /NotificationsService\.dismiss\(context, arrayOf\(identifier\)\)/);
  /* A packet the app does not recognise must never be drawn as a notification:
     both verbs return before the presentation path is reached. */
  assert.match(patched, /return\n(?:.|\n)*?val notification = createNotification\(remoteMessage\)/);
  assert.equal(plugin.patchFirebaseMessagingDelegateSource(patched), patched, "the control patch must be idempotent");

  /* An installation patched by the previous release upgrades in place; it must
     not end up with the block twice. */
  const upgraded = plugin.patchFirebaseMessagingDelegateSource(plugin.MESSAGE_RECEIVED_PATCHED_V1 + source);
  /* The block is identified by its control read, not the comparison: the
     cancel branch legitimately tests `control == "cancel"` twice (the outer
     control-packet gate and the native CANCELLED record inside it). */
  assert.equal(
    (upgraded.match(/val control = remoteMessage\.data\["action"\]/g) ?? []).length,
    1,
    "upgrading a v1 patch must replace it, not add a second block"
  );
  assert.match(upgraded, /WHISPER_CALL_CANCEL_STATE/);

  const edge = read("../../supabase/functions/notify-on-notification/index.ts");
  /* The cancel verb is read off the safely-parsed body (REQUEST_JSON_INVALID
     hardening): the raw payload is unknown until JSON.parse succeeds. */
  assert.match(edge, /body\.action === "cancel"/);
  assert.match(edge, /client_kind\", \"expo\"/);
  assert.match(edge, /route: "call_cancel"/);

  /* The read-reconciliation sender targets only the client that understands the
     verb, and carries the conversation as the tag to dismiss. */
  const readDismissal = read("../../supabase/functions/notify-conversation-read/index.ts");
  assert.match(readDismissal, /action: "dismiss"/);
  assert.match(readDismissal, /\.eq\("client_kind", "expo"\)/);
  assert.match(readDismissal, /route: "message_read"/);
  assert.match(readDismissal, /tag: conversationId/);
});

test("a module that moved fails the prebuild instead of losing the face", () => {
  assert.throws(
    () => plugin.patchSource("class RemoteNotificationContent"),
    /expo-notifications changed/
  );
  assert.throws(
    () => plugin.patchFirebaseMessagingDelegateSource("class FirebaseMessagingDelegate"),
    /FirebaseMessagingDelegate\.onMessageReceived/
  );
});
