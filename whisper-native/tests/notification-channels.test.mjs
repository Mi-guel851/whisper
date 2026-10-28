/**
 * THE ANDROID ALERT, AS THE SYSTEM WILL ACTUALLY DRAW IT.
 *
 * A push on Android is not "sent" until a CHANNEL exists with the right id, and
 * the channel decides most of the experience: whether it pops over the screen,
 * whether it makes a sound, whether it survives Do Not Disturb, how it reads on
 * the lock screen, and whether it follows the phone's notification volume or
 * blasts through the media stream. A channel's importance and sound are fixed at
 * creation, so this file is the contract — if it changes here, it changes for
 * every install that is only created once.
 *
 * `lib/push.ts` imports react-native and expo-notifications, so the shape is read
 * from source; the decisions it encodes (which categories exist, what a call
 * may ask for) are asserted by name. There is no Android device in this
 * environment: nothing here claims a measured popup.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const push = read("../lib/push.ts");
const payload = read("../../supabase/functions/_shared/pushPayload.ts");
const appJson = read("../app.json");
const plugin = read("../plugins/withWhisperNotifications.js");

/** The categories the app creates a legacy channel for, with its importance. */
const CATEGORIES = ["messages", "calls", "friend_requests", "whispers", "feed", "coins", "general"];

test("every category the server can send has a channel, and the ids agree", () => {
  for (const category of CATEGORIES) {
    assert.match(push, new RegExp(`id: "${category}_chime_v3"`), `no channel for ${category}`);
  }
  /* The server names the channel in the payload: an id that exists on one side
     only is a push Android drops on the floor. */
  assert.match(payload, /export const CHANNELS: Record<string, string> = \{/);
  /* `general_chime_v3` is the app's fallback channel, not a server route: the
     sender resolves an unknown route to it defensively, and the app must still
     have created it or that fallback dies silently. The missed-call route maps
     to the CALLS channel on purpose (202610140001). */
  for (const category of ["message", "call", "friend_request", "whisper", "feed", "coins", "missed_call"]) {
    const line = payload.match(new RegExp(`\\b${category}\\b\\s*:\\s*"([a-z_0-9]+)"`));
    assert.ok(line, `the server has no channel for ${category}`);
    assert.match(push, new RegExp(`id: "${line[1]}"`), `the app never creates ${line[1]}`);
  }
});

test("messages and calls are popup-grade; nothing else shouts", () => {
  /* A heads-up popup (the alert that slides over whatever is on screen) needs
     IMPORTANCE_HIGH or above. Messages and calls are the two that deserve it. */
  assert.match(push, /id: "messages_chime_v3",\s*\n\s*name: "Messages",\s*\n\s*importance: Notifications\.AndroidImportance\.HIGH,/);
  assert.match(push, /id: "calls_chime_v3",\s*\n\s*name: "Calls",\s*\n\s*importance: Notifications\.AndroidImportance\.MAX,/);
  assert.match(push, /id: "whispers_chime_v3",\s*\n\s*name: "Whispers",\s*\n\s*importance: Notifications\.AndroidImportance\.HIGH,/);
  /* Everything else is DEFAULT — present in the shade, never in the way. */
  for (const quiet of ["friend_requests", "feed", "coins", "general"]) {
    assert.match(
      push,
      new RegExp(`id: "${quiet}_chime_v3",[\\s\\S]{0,120}?importance: Notifications\\.AndroidImportance\\.DEFAULT,`),
      `${quiet} must not interrupt`
    );
  }
  /* And the per-sound channels keep their category's importance, so choosing a
     sound never changes how loud the category is. */
  assert.match(push, /if \(category === "call"\) return Notifications\.AndroidImportance\.MAX;/);
  assert.match(push, /if \(category === "message"\) return Notifications\.AndroidImportance\.HIGH;/);
  assert.match(push, /return Notifications\.AndroidImportance\.DEFAULT;/);
});

test("the sound follows the noticiation stream, not the media player", () => {
  /* `NOTIFICATION`/`SONIFICATION` is what makes the alert obey notification
     volume and Do Not Disturb, and stops Android skipping it when media is
     muted. Without it a "premium" alert behaves like a music track. */
  assert.match(push, /function channelShape\(/);
  assert.match(push, /usage: Notifications\.AndroidAudioUsage\.NOTIFICATION,/);
  assert.match(push, /contentType: Notifications\.AndroidAudioContentType\.SONIFICATION,/);
  assert.match(push, /enableLights: true,/);
  assert.match(push, /enableVibrate: true,/);
  assert.match(push, /vibrationPattern: \[0, 250, 250, 250\],/);
  assert.match(push, /lightColor: COLORS\.cyan,/);
  assert.match(push, /showBadge: true,/);
  /* The private lock-screen mode: the shade shows the alert, the lock screen
     shows what the message-preview setting allows and no more. */
  assert.match(push, /lockscreenVisibility: Notifications\.AndroidNotificationVisibility\.PRIVATE,/);
  /* Both creation blocks go through the one shape, so a new category cannot be
     added with half a channel. */
  assert.equal((push.match(/\.\.\.channelShape\(/g) ?? []).length, 2, "both channel blocks share the shape");
});

test("only the call channel asks to bypass Do Not Disturb", () => {
  assert.match(push, /const DND_EXEMPT_PREFIX = "calls_";/);
  assert.match(push, /id\.startsWith\(DND_EXEMPT_PREFIX\)/);
  assert.match(push, /category === "call"/);
  /* A ringing phone is the one alert worth asking for; a feed like is not, and
     Android makes the user grant DND access on the channel anyway. */
  assert.ok(!/bypassDnd: true[,}]/.test(push), "bypassDnd must be conditional, never hard-coded on");
});

test("an incoming call can reach the screen, and the app can still ring", () => {
  /* The manifest asks for the permission… */
  assert.match(appJson, /"android\.permission\.USE_FULL_SCREEN_INTENT"/);
  assert.match(appJson, /"android\.permission\.POST_NOTIFICATIONS"/);
  assert.match(appJson, /"android\.permission\.VIBRATE"/);
  /* …the Kotlin patch builds the call notification as CATEGORY_CALL with the
     full-screen intent, on the call category only. */
  assert.match(plugin, /builder\.setCategory\(NotificationCompat\.CATEGORY_CALL\)/);
  assert.match(plugin, /builder\.setFullScreenIntent\(defaultResponseIntent, true\)/);
  assert.match(plugin, /notificationContent\.categoryId == "whisper-call"/);
  /* And Android 14+ may refuse that intent (it is a user-granted permission for
     non-calling apps), so the in-app ring must not depend on it: the call
     surface opens from the push, the realtime insert and the cold-start query
     alike. See components/calls/CallSessionProvider.tsx. */
  const provider = read("../components/calls/CallSessionProvider.tsx");
  assert.match(provider, /RING_WINDOW_MS/);
  assert.match(provider, /postgres_changes/);
});

test("the notification icon and sounds ship with the build", () => {
  assert.match(appJson, /"icon": "\.\/assets\/notification-icon\.png"/);
  for (const sound of ["whisper_chime.wav", "ring_burst.wav", "send_snap.wav"]) {
    assert.match(appJson, new RegExp(sound.replace(".", "\\.")), `${sound} must be in app.json's sound list`);
  }
});

test("the v3 generation migration: poisoned ids are retired, not reused", () => {
  /* 2026-10-28 field report: pushes rang with the SYSTEM sound instead of the
     saved Whisper sound. A channel's sound is fixed at creation, and Android
     restores a deleted channel's settings when the SAME id is recreated — so
     a channel that baked in the system fallback (APK could not resolve the
     raw resource) can never be healed under its own id. Schema 3 therefore
     deletes the whole retired v1/v2 generation and creates everything under
     fresh _v3 ids, which the server targets in lockstep. */
  assert.match(push, /const CHANNEL_SCHEMA = 3;/);
  assert.match(push, /id\.replace\(\/_chime_v3\$\/, "_chime_v1"\)/, "legacy v1 ids are retired");
  assert.match(push, /id\.replace\(\/_v3\$\/, "_v2"\)/, "per-sound v2 ids are retired");
  assert.match(push, /retiredChannelIds\.map\(\(id\) => Notifications\.deleteNotificationChannelAsync\(id\)/);
  /* The ringing-call channel (system ringtone by design) must survive the
     purge; so must the per-device imported-sound channels, which are rebuilt
     from this device's file by restoreCustomChannelsOnLaunch. */
  assert.doesNotMatch(push, /deleteNotificationChannelAsync\("whisper_incoming_calls/);
  assert.doesNotMatch(push, /deleteNotificationChannelAsync\(`[a-z_]+_custom/);
  /* An OTA can deliver this JS BEFORE a native build that carries res/raw —
     OTA cannot add native resources — and would burn the fresh v3 ids with
     the same system-sound fallback. The guard reads every created channel
     back and deletes it when the resolved sound does not name the expected
     resource, so a later native update (version bump re-runs this path)
     recreates it correctly instead of inheriting a poisoned id forever. */
  assert.match(push, /getNotificationChannelAsync\(id\)/);
  assert.match(push, /channel\?\.sound && !channel\.sound\.includes\(resource\)/);
  /* Server and app must name the same generation: no v1/v2 id may reappear
     as a target on either side. */
  assert.doesNotMatch(payload, /_chime_v1"|_v2";/, "the server never targets a retired generation");
  assert.match(payload, /return `\$\{stem\}_\$\{sound\}_v3`;/);
  assert.doesNotMatch(push, /id: "[a-z_]+_chime_v[12]"/, "the app never recreates a retired id");
});
