/**
 * iOS PARITY, AND WHAT A SENDER MAY WRITE DOWN.
 *
 * Android's presentation is a Kotlin patch, so every Android behaviour has a
 * place to live and a test that reads it. iOS has no such seam: whatever the
 * sender puts in `apns` IS the notification, and three things were missing there
 * while Android had them —
 *
 *   - a thread, so a chat stacks instead of becoming one row per message;
 *   - the device's sound choice, so Silence is silent on an iPhone too;
 *   - time-sensitivity for a call, and a collapse id, so a ringing call is not
 *     buried under a Focus mode and a cancelled call replaces its own row.
 *
 * The second half of this file is about the log. `notify-on-notification` used
 * to print the first 200 characters of its payload, which for a direct message
 * is the message. Identity is loggable; content is not, and that is asserted
 * rather than promised.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
/* Comments name the mistake that was fixed; only code can repeat it. */
const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const exists = (rel) => existsSync(new URL(rel, import.meta.url));

const { IOS_DEFAULT_SOUND, actorIdFrom, categoryForRoute, iosAlertNode, iosSoundFor } = await import(
  "../../supabase/functions/_shared/pushPayload.ts"
);
const { describeIncoming, incomingLogLine } = await import(
  "../../supabase/functions/_shared/logSafety.ts"
);

const sender = read("../../supabase/functions/notify-on-notification/index.ts");
const legacyDm = read("../../supabase/functions/notify-new-direct-message/index.ts");
const legacyFriend = read("../../supabase/functions/notify-friend-request/index.ts");
const legacyFeed = read("../../supabase/functions/notify-new-feed-post/index.ts");

/* --------------------------------------------------- the alert itself --- */

test("a message names its conversation as the thread, so one chat is one stack", () => {
  const apns = iosAlertNode({
    title: "Night Owl",
    body: "are you up?",
    category: "whisper-message",
    sound: "whisper_chime",
    threadId: "3f2c1a9e-0000-4000-8000-1234567890ab",
  });
  const aps = apns.payload.aps;
  assert.equal(aps["thread-id"], "3f2c1a9e-0000-4000-8000-1234567890ab");
  assert.equal(aps.category, "whisper-message");
  assert.equal(aps["interruption-level"], undefined, "a chat may not break a Focus mode");
  assert.equal(apns.headers["apns-priority"], "10");
  assert.equal(apns.headers["apns-collapse-id"], undefined, "stacking, not replacing");
});

test("a call is time-sensitive and replaces its own row, not the conversation's", () => {
  const apns = iosAlertNode({
    title: "Night Owl",
    body: "Missed call",
    category: "whisper-missed-call",
    sound: "ring_burst",
    threadId: "3f2c1a9e-0000-4000-8000-1234567890ab",
    interruptionLevel: "time-sensitive",
    collapseId: "call-9a1b2c3d",
  });
  assert.equal(apns.payload.aps["interruption-level"], "time-sensitive");
  assert.equal(apns.payload.aps.sound, "ring_burst.wav");
  assert.equal(apns.headers["apns-collapse-id"], "call-9a1b2c3d");
  assert.equal(apns.headers["apns-priority"], "10");
});

test("the device's sound choice reaches iOS: Silence is silent, not the default", () => {
  assert.equal(iosSoundFor("silent"), null);
  const aps = iosAlertNode({ title: "t", body: "b", sound: "silent" }).payload.aps;
  assert.equal(Object.prototype.hasOwnProperty.call(aps, "sound"), false, "no sound key at all");

  assert.equal(iosSoundFor("ring_burst"), "ring_burst.wav");
  assert.equal(iosSoundFor("send_snap"), "send_snap.wav");
  assert.equal(iosSoundFor("whisper_chime"), IOS_DEFAULT_SOUND);
});

test("an unknown or Android-only choice falls back to the default chime, never to silence", () => {
  /* `custom` is an imported file in the APK's private storage; APNs cannot reach
     it. An old client value, a channel id or an empty string is a typo. All of
     them must still make a sound — a missed call nobody hears is the failure
     this rule exists to prevent. */
  for (const value of ["custom", "messages_chime_v3", "", null, undefined, 42, "SILENT "]) {
    const sound = iosSoundFor(value);
    assert.equal(sound, value === "SILENT " ? null : IOS_DEFAULT_SOUND);
  }
});

test("the sound names iOS is given are files the app actually bundles", () => {
  const appJson = read("../app.json");
  for (const file of ["whisper_chime.wav", "ring_burst.wav", "send_snap.wav"]) {
    assert.ok(exists(`../assets/sounds/${file}`), `${file} must exist`);
    assert.match(appJson, new RegExp(`assets/sounds/${file.replace(".", "\\.")}`), `${file} must be bundled`);
  }
});

/* ------------------------------------------------------- the senders --- */

test("every sender builds its iOS alert through the one rule", () => {
  for (const [name, source] of [
    ["notify-on-notification", sender],
    ["notify-new-direct-message", legacyDm],
    ["notify-friend-request", legacyFriend],
    ["notify-new-feed-post", legacyFeed],
  ]) {
    assert.match(source, /iosAlertNode\(/, `${name} must not hand-build apns`);
    assert.doesNotMatch(source, /payload: \{\s*aps: \{/, `${name} must not build aps inline`);
  }
});

test("the unified sender passes the device's sound, the chat's thread, and the call's identity", () => {
  assert.match(sender, /apns: iosAlertNode\(\{/);
  assert.match(sender, /sound: soundChoice/);
  assert.match(sender, /threadId:\s*\n?\s*\(route === "message" \|\| isMissedCall\)/);
  assert.match(sender, /interruptionLevel: isCall \|\| isMissedCall \? "time-sensitive" : undefined/);
  assert.match(sender, /collapseId: isCall \? collapse : null/);
});

test("a friend request's iOS buttons come from the request, not from the route alone", () => {
  /* `categoryForRoute` attaches Accept/Decline only when the requester is known;
     passing the route on its own produced an iOS alert with no buttons. */
  assert.match(sender, /const category = categoryForRoute\(route, enrichedMeta\)/);
  assert.doesNotMatch(sender, /categoryForRoute\(route\)/);
});

test("an accepted request routes to friends with View / Mark as read, not Accept or Decline again", () => {
  assert.equal(
    categoryForRoute("friend_request", { sender_id: "requester-id", event: "requested" }),
    "whisper-friend-request"
  );
  /* No conversation id rides the acceptance, so no Message pill either:
     the generic View / Mark as read set is the honest offer. */
  assert.equal(
    categoryForRoute("friend_request", { receiver_id: "accepter-id", event: "accepted" }),
    "whisper-view"
  );
  assert.equal(actorIdFrom({ receiver_id: "accepter-id" }, "requester-id"), "accepter-id");
  const source = read("../../supabase/functions/notify-on-notification/index.ts");
  assert.match(source, /if \(meta\.event === "accepted"\) return null;/);
});

test("the legacy message sender gives iOS the same thread and the same sound", () => {
  assert.match(legacyDm, /sound: soundForRoute\("message", parseSoundPrefs\(t\.notification_sounds\)\)/);
  assert.match(legacyDm, /threadId: conversationId \? String\(conversationId\) : null/);
});

test("public activity respects the device's sound too, and never logs the post", () => {
  assert.match(legacyFeed, /soundForRoute\("feed", parseSoundPrefs\(row\.notification_sounds\)\)/);
  assert.match(legacyFeed, /apns: iosAlertNode\(\{ title, body: preview, sound, category: categoryForRoute\(\"feed\"\) \}\)/);
  assert.match(legacyFeed, /incomingLogLine\("\[notify-new-feed-post\]", payload\)/);
  assert.doesNotMatch(code(legacyFeed), /JSON\.stringify\(payload\)/);
});

test("a friend request respects the device's sound and is not time-sensitive", () => {
  assert.match(legacyFriend, /sound: soundForRoute\("friend_request", parseSoundPrefs\(t\.notification_sounds\)\)/);
  assert.doesNotMatch(legacyFriend, /interruptionLevel/, "a request may wait for a Focus mode to end");
});

/* ------------------------------------------------- the duplicate guard-- */

test("a legacy sender stays silent when the unified path already recorded the alert", () => {
  /* The Dashboard webhooks these functions were written for live outside the
     repo, so they cannot be deleted by a migration. The row in
     `public.notifications` is the arbiter: if it exists, this delivery already
     happened. */
  for (const [name, source, type, idField] of [
    ["notify-new-direct-message", legacyDm, "message", "message.id"],
    ["notify-friend-request", legacyFriend, "friend_request", "event.id"],
  ]) {
    assert.match(
      source,
      /from\("notifications"\)\s*\n?\s*\.select\("id"\)\s*\n?\s*\.eq\("user_id", receiverId\)/,
      `${name} must scope the lookup to the recipient`
    );
    if (name === "notify-friend-request") {
      assert.match(source, /\.eq\("type", accepted \? "friend_request_accepted" : "friend_request"\)/,
        "the fallback must distinguish request and acceptance events");
    } else {
      assert.match(source, new RegExp(`\\.eq\\("type", "${type}"\\)`), `${name} must ask for its own type`);
    }
    assert.match(source, new RegExp(`\\.eq\\("source_id", ${idField.replace(".", "\\.")}\\)`), `${name} must ask for this event`);
    assert.match(source, /already delivered by notify-on-notification/);
  }
});

test("the guard is placed before the send, not after it", () => {
  for (const source of [legacyDm, legacyFriend]) {
    assert.ok(
      source.indexOf("already delivered by notify-on-notification") < source.indexOf("sendFcm("),
      "a guard that runs after the push prevents nothing"
    );
  }
});

/* ------------------------------------------------------------ the log -- */

test("the log of an invocation carries identity and nothing that was said", () => {
  const described = describeIncoming({
    type: "INSERT",
    table: "notifications",
    record: {
      id: "8f1d0a5e-1111-4000-8000-abcdefabcdef",
      type: "message",
      title: "Night Owl",
      body: "the secret words",
      metadata: { conversation_id: "c1" },
    },
  });
  assert.deepEqual(described, {
    event: "INSERT",
    table: "notifications",
    type: "message",
    id: "8f1d0a5e-1111-4000-8000-abcdefabcdef",
    hasRecord: true,
  });

  const line = incomingLogLine("[notify-on-notification]", {
    type: "INSERT",
    table: "notifications",
    record: { id: "abc", type: "message", title: "Night Owl", body: "the secret words" },
  });
  assert.doesNotMatch(line, /Night Owl|secret words/);
  assert.match(line, /id:abc/);
});

test("an unparseable payload logs its shape, not its values", () => {
  assert.deepEqual(describeIncoming(null), { hasRecord: false });
  assert.deepEqual(describeIncoming("a string"), { hasRecord: false });
  assert.equal(describeIncoming({ record: "not an object" }).hasRecord, false);
});

test("no sender prints the payload it was given", () => {
  for (const source of [sender, legacyFeed]) {
    assert.doesNotMatch(code(source), /JSON\.stringify\(payload\)/);
  }
  assert.match(sender, /logIncoming\(payload\)/);
  assert.match(sender, /from "\.\.\/_shared\/logSafety\.ts"/);
});

test("the log helper has no field that could carry a message", () => {
  const source = code(read("../../supabase/functions/_shared/logSafety.ts"));
  /* The description type names the four identifiers it may return, and the
     builder reads exactly those — no `title`, `body` or `metadata`. */
  assert.match(source, /IncomingDescription/);
  assert.doesNotMatch(source, /record\.title|record\.body|record\.metadata/);
  /* Nothing here re-serialises the input: a `JSON.stringify` of the payload is
     how the content escaped in the first place. */
  assert.doesNotMatch(source, /JSON\.stringify/);
});
