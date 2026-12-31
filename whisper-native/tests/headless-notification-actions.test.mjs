import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseHeadlessNotificationAction } from "../lib/notificationActionCore.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const CONV = "11111111-1111-4111-8111-111111111111";
const NOTIF = "22222222-2222-4222-8222-222222222222";
const REQ = "33333333-3333-4333-8333-333333333333";

const response = (actionIdentifier, data, identifier = `dm-${CONV}`) => ({
  actionIdentifier,
  notification: { request: { identifier, content: { data } } },
});

test("message read/mute and missed-call read parse to the message kind", () => {
  assert.deepEqual(
    parseHeadlessNotificationAction(response("whisper-message-read", { conversationId: CONV, notificationId: NOTIF })),
    { kind: "message", action: "read", conversationId: CONV, notificationId: NOTIF },
  );
  assert.deepEqual(
    parseHeadlessNotificationAction(response("whisper-message-mute", { conversation_id: CONV })),
    { kind: "message", action: "mute", conversationId: CONV, notificationId: undefined },
  );
  /* Missed-call read is the message read path, and the dm- tag is the
     conversation pointer when the payload names none. */
  assert.deepEqual(
    parseHeadlessNotificationAction(response("whisper-missed-call-read", {})),
    { kind: "message", action: "read", conversationId: CONV, notificationId: undefined },
  );
});

test("friend accept/decline carry notification or legacy request ids", () => {
  assert.deepEqual(
    parseHeadlessNotificationAction(response("whisper-friend-request-accept", { notificationId: NOTIF }, NOTIF)),
    { kind: "friend", action: "accept", notificationId: NOTIF, requestId: undefined },
  );
  assert.deepEqual(
    parseHeadlessNotificationAction(response("whisper-friend-request-decline", { requestId: REQ }, REQ)),
    { kind: "friend", action: "decline", notificationId: undefined, requestId: REQ },
  );
});

test("generic read keeps the device tag for dismissal", () => {
  assert.deepEqual(
    parseHeadlessNotificationAction(response("whisper-view-read", { notificationId: NOTIF }, "post-1")),
    { kind: "generic", action: "read", notificationId: NOTIF, deviceNotificationId: "post-1" },
  );
});

test("raw task payloads with dataString JSON parse too", () => {
  assert.deepEqual(
    parseHeadlessNotificationAction({
      actionIdentifier: "whisper-message-read",
      data: { dataString: JSON.stringify({ conversationId: CONV }) },
    }),
    { kind: "message", action: "read", conversationId: CONV, notificationId: undefined },
  );
});

test("reply, call, view, callback and junk are never headless-dispatched", () => {
  for (const id of [
    "whisper-message-reply",
    "whisper-call-accept",
    "whisper-call-decline",
    "whisper-view-view",
    "whisper-missed-call-view",
    "whisper-missed-call-back",
    "expo.modules.notifications.actions.DEFAULT",
  ]) {
    assert.equal(parseHeadlessNotificationAction(response(id, { conversationId: CONV })), null, id);
  }
  for (const junk of [null, undefined, 42, "x", {}, { actionIdentifier: 7 }]) {
    assert.equal(parseHeadlessNotificationAction(junk), null);
  }
});

test("dispatcher is Android-only, session-resolved, router-shared, index-wired", () => {
  const dispatcher = read("../lib/headlessNotificationActions.ts");
  assert.match(dispatcher, /Platform\.OS === "android"/);
  assert.match(dispatcher, /defineTask\(HEADLESS_NOTIFICATION_TASK/);
  assert.match(dispatcher, /registerTaskAsync\(HEADLESS_NOTIFICATION_TASK\)/);
  assert.match(dispatcher, /readStoredSession/);
  assert.match(dispatcher, /routeNotificationAction\(\{ \.\.\.action, userId \}\)/);
  const index = read("../index.js");
  assert.ok(index.indexOf("headlessNotificationActions") < index.indexOf("expo-router/entry"));
});

test("write pills are headless on Android only; navigation/call pills open the app", () => {
  const push = read("../lib/push.ts");
  assert.match(push, /HEADLESS_WRITE_OPENS_APP = Platform\.OS !== "android"/);
  const headless = push.match(/opensAppToForeground: HEADLESS_WRITE_OPENS_APP/g) ?? [];
  assert.equal(headless.length, 7, "message reply/read/mute, friend accept/decline, missed read, generic read");
  for (const id of ["CALL_ACTIONS.accept", "CALL_ACTIONS.decline", "MISSED_CALL_ACTIONS.callback", "MISSED_CALL_ACTIONS.view", "VIEW_ACTIONS.view"]) {
    const at = push.indexOf(`identifier: ${id}`);
    assert.ok(at >= 0, id);
    assert.match(push.slice(at, at + 220), /opensAppToForeground: true/, id);
  }
});
