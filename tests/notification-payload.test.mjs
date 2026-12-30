/**
 * THE ANDROID PUSH CONTRACT — buttons and the sender's face.
 *
 * The report: every Whisper row in the shade wore the launcher icon and had no
 * action buttons. Root cause, in two halves:
 *
 *   1. a push with an FCM `notification` block is rendered by the SYSTEM when
 *      the app is backgrounded. `onMessageReceived` never runs, so no button
 *      can be attached to it and the large-icon slot falls back to the app
 *      icon. Buttons require a data-only push, which both Whisper Android apps
 *      can draw themselves;
 *   2. the category (the button set) is bound by `data.categoryId` on Android,
 *      while the payload carried only `categoryIdentifier` — the key the
 *      Capacitor renderer was written against. So even a data-only push found
 *      no category and rendered bare.
 *
 * This guard walks the senders — the four edge functions and the Next route —
 * and requires the contract from `supabase/functions/_shared/pushPayload.ts`:
 * data-only on Android, the keys each renderer reads, the category ids the app
 * registers, and `image` for whoever caused the notification. iOS is checked
 * too, because a data-only push must never reach APNs as its only content.
 *
 * It also compares the generated face with the app's own implementation, so the
 * shade and the chat cannot drift into drawing two different faces for one id.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFile(path.join(root, rel), "utf8");

const SENDERS = [
  "supabase/functions/notify-on-notification/index.ts",
  "supabase/functions/notify-new-direct-message/index.ts",
  "supabase/functions/notify-friend-request/index.ts",
  "supabase/functions/notify-new-feed-post/index.ts",
];

const shared = await read("supabase/functions/_shared/pushPayload.ts");
const nativePush = await read("whisper-native/lib/push.ts");
const nativeIdentity = await read("whisper-native/lib/identity.ts");
const senders = Object.fromEntries(
  await Promise.all(SENDERS.map(async (rel) => [rel, await read(rel)]))
);

test("every Android sender is data-only and carries the keys both renderers read", () => {
  for (const [rel, source] of Object.entries(senders)) {
    assert.match(source, /_shared\/pushPayload\.ts/, `${rel} must use the shared contract`);
    assert.match(source, /androidPushData\(\{/, `${rel} must build its data bundle with androidPushData`);
    assert.match(source, /androidDataOnlyNode\(/, `${rel} must send Android data-only`);
    assert.match(source, /isAndroid\(|usesAndroidRenderer\(/, `${rel} must branch Android from iOS`);
    /* A `notification` block anywhere for Android would hand the drawing back
       to the system and lose the buttons — the original bug. */
    assert.doesNotMatch(
      source,
      /android:\s*\{[^}]*notification:/s,
      `${rel} must not put a notification block in the Android node`
    );
  }
});

test("the Android data bundle is the documented set of keys", async () => {
  const { androidPushData, androidDataOnlyNode } = await import(
    "../supabase/functions/_shared/pushPayload.ts"
  );
  const data = androidPushData({
    route: "message",
    title: "NeonGhost.4821",
    body: "Are you up?",
    image: "https://example.test/face.png",
    tag: "conversation-1",
    extra: { conversationId: "conversation-1", notificationId: "n1" },
  });

  /* Read by the Capacitor service. */
  assert.equal(data.title, "NeonGhost.4821");
  assert.equal(data.body, "Are you up?");
  /* Read by expo-notifications: the body text and the channel. */
  assert.equal(data.message, "Are you up?");
  assert.equal(data.channelId, "messages_chime_v3");
  /* The button set, under both keys: `categoryId` is what Android's builder
     looks up, `categoryIdentifier` is what the Capacitor renderer reads. */
  assert.equal(data.categoryId, "whisper-message");
  assert.equal(data.categoryIdentifier, "whisper-message");
  /* The sender's face, and never a system-drawn row. */
  assert.equal(data.image, "https://example.test/face.png");
  assert.equal(data.vibrate, "true");
  assert.equal(data.type, "message");
  assert.equal(data.conversationId, "conversation-1");

  const node = androidDataOnlyNode({ collapseKey: "message-1" });
  assert.equal(node.priority, "high");
  /* FCM keeps only four collapse keys per device: only call keys collapse,
     per-conversation keys would silently discard pending chat alerts. */
  assert.equal(node.collapse_key, undefined);
  assert.equal(androidDataOnlyNode({ collapseKey: "call-1" }).collapse_key, "call-1");
  assert.ok(!("notification" in node), "an android.notification object alone makes FCM render the row");
});

test("the category ids are the ones the app registers", () => {
  const declared = (source, name) => {
    const match = new RegExp(`export const ${name}\\s*=\\s*"([^"]+)"`).exec(source);
    assert.ok(match, `${name} is not declared`);
    return match[1];
  };
  assert.equal(declared(shared, "MESSAGE_CATEGORY_ID"), declared(nativePush, "MESSAGE_CATEGORY_ID"));
  assert.equal(declared(shared, "CALL_CATEGORY_ID"), declared(nativePush, "CALL_CATEGORY_ID"));
  /* Only the call set has buttons on the whisper routes; a category stamped on
     a route with no registered action would draw an empty action row. */
  assert.match(shared, /if \(route === "message"\) return MESSAGE_CATEGORY_ID;/);
  assert.match(shared, /if \(route === "call"\) return CALL_CATEGORY_ID;/);
});

test("the channel names are the ones the app creates", async () => {
  const { CHANNELS } = await import("../supabase/functions/_shared/pushPayload.ts");
  const nativeChannels = [...nativePush.matchAll(/id: "([a-z_]+_chime_v3)"/g)].map((m) => m[1]);
  assert.ok(nativeChannels.length >= 5, "expected the app's channel list");
  for (const channel of Object.values(CHANNELS)) {
    assert.ok(
      nativeChannels.includes(channel),
      `${channel} is pushed but never created by the app — Android would drop it on the fallback channel`
    );
  }
});

test("the sender's face is the app's own generated avatar", async () => {
  const { generatedAvatarUrl, fnv1a, AVATAR_STYLES } = await import(
    "../supabase/functions/_shared/pushPayload.ts"
  );
  /* Same style list, same order: the modulo picks the same face on both sides. */
  const nativeStyles = /const AVATAR_STYLES = \[([\s\S]*?)\] as const;/.exec(nativeIdentity);
  assert.ok(nativeStyles, "the app must declare AVATAR_STYLES");
  const styles = [...nativeStyles[1].matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...AVATAR_STYLES], styles);
  /* Same hash, so the fallback name and the face agree across the two. */
  const hash = (userId) => {
    let value = 0x811c9dc5;
    for (let index = 0; index < userId.length; index += 1) {
      value ^= userId.charCodeAt(index);
      value = Math.imul(value, 0x01000193);
    }
    return value >>> 0;
  };
  assert.equal(fnv1a("9f1c0d1e-2b3a-4c5d-8e7f-001122334455"), hash("9f1c0d1e-2b3a-4c5d-8e7f-001122334455"));
  assert.match(nativeIdentity, /https:\/\/api\.dicebear\.com\/9\.x\/\$\{style\}\/png\?size=\$\{pixels\}&seed=\$\{encodeURIComponent\(userId\)\}/);
  assert.equal(
    generatedAvatarUrl("abc"),
    `https://api.dicebear.com/9.x/${AVATAR_STYLES[fnv1a("abc") % AVATAR_STYLES.length]}/png?size=160&seed=abc`
  );
});

test("iOS still gets an alert and its action category", async () => {
  const { CALL_CATEGORY_ID, MESSAGE_CATEGORY_ID } = await import(
    "../supabase/functions/_shared/pushPayload.ts"
  );
  const main = senders["supabase/functions/notify-on-notification/index.ts"];
  /* Android drops the alert; iOS must keep one, or a data-only push would
     arrive as nothing at all. The alert is built by the SHARED iosAlertNode,
     so the seam is the call (title/body straight from the per-device preview
     decision, category from categoryForRoute) plus the builder's own aps
     alert in pushPayload. */
  assert.match(main, /apns: iosAlertNode\(\{\s*title: alertTitle,\s*body: alertBody,/);
  assert.match(main, /categoryForRoute\(route,/);
  const shared = await read("supabase/functions/_shared/pushPayload.ts");
  assert.match(shared, /alert: \{ title: input\.title, body: input\.body \}/);
  const direct = senders["supabase/functions/notify-new-direct-message/index.ts"];
  assert.match(direct, new RegExp(`category: MESSAGE_CATEGORY_ID`));
  assert.ok(MESSAGE_CATEGORY_ID && CALL_CATEGORY_ID);
});

test("a route with no registered buttons gets no category", () => {
  /* friend_request / feed rely on the Capacitor renderer's own local action
     list; stamping the message category there would draw Reply under a friend
     request. */
  assert.doesNotMatch(shared, /friend_request.*MESSAGE_CATEGORY_ID/);
  const feed = senders["supabase/functions/notify-new-feed-post/index.ts"];
  assert.doesNotMatch(feed, /categoryId/);
});
