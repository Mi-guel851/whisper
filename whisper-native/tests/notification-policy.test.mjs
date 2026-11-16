import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";

import {
  BUBBLES_COPY,
  DEFAULT_PREVIEW_MODE,
  SAFE_FALLBACK_PREVIEW_MODE,
  HIDDEN_TITLE,
  PLACEHOLDER_TEXT,
  PREVIEW_MODES,
  POLICY_FILE_NAME,
  messageNotificationContent,
  parseBubbles,
  parsePreviewMode,
  policyFileContents,
} from "../lib/notificationPolicyCore.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const require = createRequire(import.meta.url);
const plugin = require("../plugins/withWhisperNotifications.js");
const push = read("../lib/push.ts");

/*
 * THE PRIVACY CONTRACT, AS BEHAVIOUR.
 *
 * These are the promises the Settings screen makes. Each one is checked against
 * the pure rules that the native policy mirrors.
 */

test("the product default is Full; an unreadable or unknown value falls back to Sender only", () => {
  assert.equal(DEFAULT_PREVIEW_MODE, "full");
  assert.equal(SAFE_FALLBACK_PREVIEW_MODE, "sender");
  assert.deepEqual([...PREVIEW_MODES], ["full", "sender", "hidden"]);
  assert.equal(parsePreviewMode(undefined), "sender");
  assert.equal(parsePreviewMode(null), "sender");
  assert.equal(parsePreviewMode(""), "sender");
  assert.equal(parsePreviewMode("FULL"), "sender", "an unknown spelling must never widen what is shown");
  assert.equal(parsePreviewMode({ previewMode: "full" }), "sender");
  assert.equal(parsePreviewMode("hidden"), "hidden");
});

test("full preview shows the sender and the message", () => {
  assert.deepEqual(messageNotificationContent("full", { senderName: "Mike", body: "Hey, are you coming?" }), {
    title: "Mike",
    text: "Hey, are you coming?",
  });
});

test("sender only shows the sender and never the words", () => {
  const content = messageNotificationContent("sender", { senderName: "Mike", body: "Meet me at nine — the code is 4417" });
  assert.deepEqual(content, { title: "Mike", text: PLACEHOLDER_TEXT });
  assert.ok(!JSON.stringify(content).includes("4417"), "the message text must not reach the notification");
});

test("hidden shows neither the sender nor the words", () => {
  const content = messageNotificationContent("hidden", { senderName: "Mike", body: "Secret plans" });
  assert.deepEqual(content, { title: HIDDEN_TITLE, text: PLACEHOLDER_TEXT });
  assert.ok(!JSON.stringify(content).includes("Mike"));
  assert.ok(!JSON.stringify(content).includes("Secret"));
});

test("a message with no usable text still produces a visible notification", () => {
  /* The native side skips a notification whose title and text are both empty;
     a redacted message must therefore never produce empty strings. */
  for (const mode of PREVIEW_MODES) {
    const content = messageNotificationContent(mode, { senderName: "   ", body: "" });
    assert.ok(content.title.length > 0, `${mode}: title`);
    assert.ok(content.text.length > 0, `${mode}: text`);
  }
  assert.deepEqual(messageNotificationContent("full", { senderName: null, body: null }), {
    title: HIDDEN_TITLE,
    text: PLACEHOLDER_TEXT,
  });
});

test("the file the native side reads carries the policy and nothing else", () => {
  const parsed = JSON.parse(
    policyFileContents({ previewMode: "hidden", signedIn: false, bubbles: true })
  );
  assert.deepEqual(Object.keys(parsed).sort(), ["bubbles", "previewMode", "signedIn", "version"]);
  assert.equal(parsed.previewMode, "hidden");
  assert.equal(parsed.signedIn, false);
  assert.equal(parsed.bubbles, true);
  assert.equal(parsed.version, 2);
  assert.equal(POLICY_FILE_NAME, "whisper-notification-policy.json");
  assert.equal(JSON.parse(policyFileContents({ previewMode: "full", signedIn: "yes" })).signedIn, false, "signedIn must be a real boolean");
  /* No message text, no ids, no user id — the file is read while the app is
     closed and must not carry anything a settings file should not. */
  assert.equal(JSON.stringify(parsed).includes("conversation"), false);
});

test("bubbles are opt-in and unreadable values never switch them on", () => {
  assert.equal(parseBubbles(undefined), false);
  assert.equal(parseBubbles(null), false);
  assert.equal(parseBubbles(""), false);
  assert.equal(parseBubbles("TRUE"), false);
  assert.equal(parseBubbles("true"), true);
  assert.equal(parseBubbles(true), true);
  assert.equal(JSON.parse(policyFileContents({ previewMode: "full", signedIn: true })).bubbles, false, "a policy with no bubbles key means off");
  /* The native reader must hold the same rule. */
  assert.match(kotlin, /json\.optBoolean\("bubbles", false\)/);
});

/*
 * THE NATIVE SIDE REPEATS THESE RULES. THESE PINS KEEP THE TWO IN STEP.
 */

const kotlin = plugin.WHISPER_POLICY_KOTLIN;

const kotlinConst = (name) => {
  const match = new RegExp(`const val ${name} = "([^"]*)"`).exec(kotlin);
  assert.ok(match, `${name} is not declared in the Kotlin policy`);
  return match[1];
};

test("the Kotlin policy shares its strings with the TypeScript rules", () => {
  assert.equal(kotlinConst("POLICY_FILE_NAME"), POLICY_FILE_NAME);
  assert.equal(kotlinConst("PREVIEW_FULL"), "full");
  assert.equal(kotlinConst("PREVIEW_SENDER"), "sender");
  assert.equal(kotlinConst("PREVIEW_HIDDEN"), "hidden");
  assert.equal(kotlinConst("PLACEHOLDER_TEXT"), PLACEHOLDER_TEXT);
  assert.equal(kotlinConst("HIDDEN_TITLE"), HIDDEN_TITLE);
  assert.match(kotlin, /val safeMode = if \(mode == PREVIEW_FULL \|\| mode == PREVIEW_HIDDEN\) mode else PREVIEW_SENDER/,
    "an unknown mode must fall back to sender-only in Kotlin too");
});

test("the category ids in the policy are the ones the app registers", () => {
  assert.equal(kotlinConst("MESSAGE_CATEGORY_ID"), /MESSAGE_CATEGORY_ID = "([^"]+)"/.exec(push)[1]);
  assert.equal(kotlinConst("FRIEND_REQUEST_CATEGORY_ID"), /FRIEND_REQUEST_CATEGORY_ID = "([^"]+)"/.exec(push)[1]);
  assert.equal(kotlinConst("FRIEND_REQUEST_CATEGORY_ID"), "whisper-friend-request");
});

test("the Kotlin policy is a single, self-contained object in the expo-notifications package", () => {
  assert.equal(plugin.POLICY_FILE, path.join(
    "android", "src", "main", "java", "expo", "modules", "notifications", "whisper", "WhisperNotificationPolicy.kt"
  ));
  assert.match(kotlin, /^package expo\.modules\.notifications\.whisper$/m);
  assert.match(kotlin, /^object WhisperNotificationPolicy \{/m);
  /* Kotlin placeholders would be silently interpolated by the template literal in
     the plugin; a `$` in the generated file would change its meaning. */
  assert.ok(!kotlin.includes("$"), "the generated Kotlin must not contain `$`");
  assert.ok(!kotlin.includes("`"), "the generated Kotlin must not contain backticks");
  let depth = 0;
  for (const char of kotlin) {
    if (char === "{") depth += 1;
    if (char === "}") depth -= 1;
    assert.ok(depth >= 0, "unbalanced closing brace in the Kotlin policy");
  }
  assert.equal(depth, 0, "the Kotlin policy's braces must balance");
});

/*
 * THE PATCHES, AGAINST THE EXPO SOURCE THAT IS ACTUALLY INSTALLED.
 */

const EXPO = "node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/";
const installed = (relative) => readFileSync(new URL(`../${EXPO}${relative}`, import.meta.url), "utf8");

test("the content-model patch falls back to the push's type for legacy message/call/friend-request payloads", () => {
  const patched = plugin.patchRemoteContentPolicySource(
    plugin.patchSource(installed("notifications/model/RemoteNotificationContent.kt"))
  );
  assert.match(patched, /override val categoryId = if \(expo\.modules\.notifications\.whisper\.WhisperIncomingCall\.isRingingCall\(remoteMessage\.data, remoteMessage\.notification\?\.channelId\)\) "whisper-call" else if \([\s\S]*?"missed_call"[\s\S]*?\) "whisper-missed-call" else notificationData\.categoryId \?: expo\.modules\.notifications\.whisper\.WhisperNotificationPolicy\.fallbackCategoryId\(remoteMessage\.data\)/);
  assert.equal(plugin.patchRemoteContentPolicySource(patched), patched, "the content patch must be idempotent");
  assert.match(kotlin, /"message", "direct_message", "dm" -> MESSAGE_CATEGORY_ID/);
  assert.match(kotlin, /"call" -> "whisper-call"/);
  assert.match(kotlin, /data\["sender_id"\] != null \|\| data\["senderId"\] != null/,
    "the accepted-notice must not get the Accept/Decline buttons");
});

test("the builder routes message notifications through the policy and keeps every other style", () => {
  const patched = plugin.patchBuilderPolicySource(
    plugin.patchExpoNotificationBuilderSource(installed("notifications/presentation/builders/ExpoNotificationBuilder.kt"))
  );
  assert.match(patched, /if \(!expo\.modules\.notifications\.whisper\.WhisperNotificationPolicy\.applyContent\(/);
  assert.match(patched, /builder\.setStyle\(NotificationCompat\.BigTextStyle\(\)\.bigText\(content\.text\)\)/,
    "the BigText fallback must remain for every other category");
  assert.match(patched, /notification\.notificationRequest\.identifier,\s*content\.categoryId,\s*content\.title,\s*content\.text,\s*builder/);
  assert.match(patched, /val whisperAvatar = if \(\(content\.categoryId == "whisper-message" \|\| content\.categoryId == "whisper-call"\) &&[\s\S]*?WhisperNotificationPolicy\.hidesSender\(context, content\.categoryId\)/);
  assert.equal(plugin.patchBuilderPolicySource(patched), patched, "the builder patch must be idempotent");
  /* The full-screen call patch and the sender-face patch must still be present. */
  assert.match(patched, /WHISPER_FULL_SCREEN_CALL_NOTIFICATION/);
});

test("the signed-out gate sits after the cancellation handling, so cancels still dismiss", () => {
  const patched = plugin.patchSignedInGateSource(
    plugin.patchFirebaseMessagingDelegateSource(installed("service/delegates/FirebaseMessagingDelegate.kt"))
  );
  const cancel = patched.indexOf("WHISPER_DISMISS_CALL_BY_FCM_TAG");
  const gate = patched.indexOf("WHISPER_NOTIFICATION_POLICY_SIGNED_IN");
  const receive = patched.indexOf("NotificationsService.receive(context, notification)");
  assert.ok(cancel >= 0 && gate > cancel, "the gate must come after the cancellation block");
  assert.ok(gate < receive, "the gate must come before anything is presented");
  assert.equal(plugin.patchSignedInGateSource(patched), patched, "the signed-in patch must be idempotent");
});

test("a moved anchor fails loudly instead of silently losing the policy", () => {
  assert.throws(() => plugin.patchRemoteContentPolicySource("class RemoteNotificationContent"), /expo-notifications changed/);
  assert.throws(() => plugin.patchBuilderPolicySource("class ExpoNotificationBuilder"), /expo-notifications changed/);
  assert.throws(() => plugin.patchSignedInGateSource("class FirebaseMessagingDelegate"), /expo-notifications changed/);
});

test("applying the patches to a project writes the policy once, and only once", () => {
  /* A throwaway project with copies of the three installed sources. Nothing under
     the real node_modules is written by this test. */
  const root = mkdtempSync(path.join(tmpdir(), "whisper-policy-"));
  try {
    const pkg = path.join(root, "node_modules", "expo-notifications");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "expo-notifications", version: "0.0.0", main: "index.js" }));
    const destination = path.join(pkg, "android/src/main/java/expo/modules/notifications");
    mkdirSync(path.dirname(destination), { recursive: true });
    /* Left out: the policy module itself. After a prebuild it already sits in the
       installed tree, and the point of this test is that a project without it
       receives it exactly once. */
    cpSync(new URL(`../${EXPO}`, import.meta.url).pathname, destination, {
      recursive: true,
      filter: (source) => path.basename(source) !== "whisper",
    });

    assert.equal(plugin.applyPatch(root), true, "the first application writes the policy module");
    const policyPath = path.join(pkg, plugin.POLICY_FILE);
    assert.ok(existsSync(policyPath), "the policy module is written");
    assert.equal(readFileSync(policyPath, "utf8"), plugin.WHISPER_POLICY_KOTLIN);
    assert.equal(plugin.applyPatch(root), false, "a second application is a no-op");
    assert.equal(readFileSync(policyPath, "utf8"), plugin.WHISPER_POLICY_KOTLIN);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

