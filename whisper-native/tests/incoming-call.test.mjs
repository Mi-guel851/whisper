/**
 * INCOMING CALLS: THE PHONE'S RINGTONE, AND THE STRONGEST INTERFACE ANDROID
 * WILL ACTUALLY GRANT.
 *
 * The two halves of this file are deliberately different kinds of evidence:
 *
 *   - the CONTRACT tests apply the real config-plugin patches to the real
 *     installed expo-notifications sources, so a module upgrade that moves an
 *     anchor fails here instead of at prebuild (or, worse, in production);
 *   - the WIRING tests read the app's own source to prove that an incoming call
 *     no longer plays a bundled tone, that the notification is dismissed on
 *     every terminal path, and that the channel is re-asserted on resume.
 *
 * What none of this can prove is device behaviour. There is no Android SDK,
 * emulator or phone in this environment; `docs/INCOMING-CALLS.md` records
 * exactly which of the fourteen required scenarios were verified where.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const require = createRequire(import.meta.url);

const incoming = require("../plugins/withWhisperIncomingCall.js");
const notifications = require("../plugins/withWhisperNotifications.js");
const callService = require("../plugins/withWhisperCallService.js");

const CORE = read("../lib/calls/incomingCallChannelCore.ts");
const CHANNEL = read("../lib/calls/incomingCallChannel.ts");
const SESSION = read("../lib/calls/callSession.ts");
const RINGTONE = read("../lib/calls/ringTone.ts");
const PROVIDER = read("../components/calls/CallSessionProvider.tsx");
const SOUNDS_SCREEN = read("../app/notification-sounds.tsx");
const SOUNDS_CORE = read("../lib/notificationSoundsCore.ts");
const FOREGROUND = read("../lib/calls/callForeground.ts");
const APP_JSON = JSON.parse(read("../app.json"));

/* ------------------------------------------------------------------------- *
 * The contract: three languages, one set of values
 * ------------------------------------------------------------------------- */

test("the channel id and the ringtone sentinel agree across JS, Kotlin and the plugin", () => {
  for (const value of ["whisper_incoming_calls_v2", "default_ringtone", "whisper-call"]) {
    assert.ok(CORE.includes(`"${value}"`), `the pure core does not declare ${value}`);
  }
  assert.equal(incoming.CONTRACT.CHANNEL_ID, "whisper_incoming_calls_v2");
  assert.equal(incoming.CONTRACT.RING_WINDOW_MS, 30_000);
  assert.match(CORE, /export const RINGING_CHANNEL_ID = "whisper_incoming_calls_v2";/);
  assert.match(CORE, /export const DEFAULT_RINGTONE_SENTINEL = "default_ringtone";/);
  assert.match(CORE, /export const RINGING_CALL_CATEGORY_ID = "whisper-call";/);
  assert.match(CORE, /export const RING_WINDOW_MS = 30_000;/);

  const kotlin = incoming.WHISPER_INCOMING_CALL_KOTLIN;
  assert.match(kotlin, /const val CHANNEL_ID = "whisper_incoming_calls_v2"/);
  assert.match(kotlin, /const val RINGTONE_SENTINEL = "default_ringtone"/);
  assert.match(kotlin, /const val CALL_CATEGORY_ID = "whisper-call"/);
  assert.match(kotlin, /const val RING_WINDOW_MS = 30000L/);
});

test("a ringing call is delivered on its own channel, and nothing else is", () => {
  const trigger = read(
    "../node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/" +
      "notifications/model/triggers/FirebaseNotificationTrigger.kt"
  );
  const patched = incoming.patchTriggerSource(trigger);
  assert.match(patched, /WhisperIncomingCall\.isRingingCall\(remoteMessage\.data, remoteMessage\.notification\?\.channelId\)/);
  assert.match(patched, /return expo\.modules\.notifications\.whisper\.WhisperIncomingCall\.CHANNEL_ID/);
  assert.equal(incoming.patchTriggerSource(patched), patched, "the trigger patch must be idempotent");
  /* The branch runs BEFORE the payload's channelId: the user's chosen "Calls"
     sound must not be able to route a ringing phone. */
  assert.ok(
    patched.indexOf("WhisperIncomingCall.isRingingCall") <
      patched.indexOf('remoteMessage.data["channelId"]'),
    "the ringing branch must precede the payload channel"
  );
});

test("the ringing check is strict: invitations only, never cancels or missed calls", () => {
  /* The Kotlin is the device's copy of the rule; the TS is the one tests and
     the app can reason about. Both must reject the same shapes. */
  const kotlin = incoming.WHISPER_INCOMING_CALL_KOTLIN;
  /* Both languages reject the same shapes: a cancellation, a missed call and a
     read receipt are never invitations, whatever channel they happen to name. */
  assert.match(kotlin, /if \(kinds\.any \{ it in setOf\("missed_call", "call_cancel", "message_read"\) \} \|\|/);
  assert.match(kotlin, /categories\.contains\("whisper-missed-call"\)\) return false/);
  assert.match(kotlin, /if \(!action\.isNullOrEmpty\(\) && action != "ring"\) return false/);
  assert.match(kotlin, /return kinds\.any \{ it in setOf\(CALL_TYPE, "incoming_call", "incoming-call"\) \}/);
  assert.match(CORE, /export const RINGING_CALL_ROUTE = "call";/);
  assert.match(CORE, /kinds\.some\(kind => kind === "missed_call" \|\| kind === "call_cancel" \|\| kind === "message_read"\)/);
  assert.match(CORE, /if \(data\.action && data\.action !== "ring"\) return false;/);
  /* The server's three call-path shapes, as they exist today. */
  const payload = read("../../supabase/functions/_shared/pushPayload.ts");
  assert.match(payload, /call: "calls_chime_v3"/, "missed calls keep the ordinary calls channel");
  assert.match(payload, /missed_call: "calls_chime_v3"/);
  const edge = read("../../supabase/functions/notify-on-notification/index.ts");
  assert.match(edge, /route: "call_cancel"/, "a cancellation is its own type, so it never rings");
});

/* ------------------------------------------------------------------------- *
 * The ringtone is the phone's
 * ------------------------------------------------------------------------- */

test("the incoming-call channel names the phone's ringtone, not a bundled file", () => {
  const manager = read(
    "../node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/" +
      "notifications/channels/managers/AndroidXNotificationsChannelManager.java"
  );
  const patched = notifications.patchChannelManagerSource(manager);
  assert.match(patched, /filename\.equals\("default_ringtone"\)/);
  assert.match(patched, /return Settings\.System\.DEFAULT_RINGTONE_URI;/);
  assert.equal(notifications.patchChannelManagerSource(patched), patched, "idempotent");
  /* And the sentinel must not be reported as a missing sound. */
  assert.match(patched, /if \(filename\.equals\("default_ringtone"\).*?\) \{\s*return true;\s*\}/);
  assert.match(patched, /filename\.startsWith\("content:\/\/"\)/);
  /* No hardcoded ringtone filename anywhere in the incoming-call path. */
  const kotlin = incoming.WHISPER_INCOMING_CALL_KOTLIN;
  assert.match(kotlin, /val ringtone = Settings\.System\.DEFAULT_RINGTONE_URI/);
  assert.match(kotlin, /channel\.setSound\(ringtone, ringtoneAttributes\(\)\)/);
  assert.doesNotMatch(kotlin, /\.wav|\.mp3|\.ogg|\.m4a/);
  assert.doesNotMatch(CHANNEL, /\.wav|whisper_chime|ring_burst/);
});

test("the channel is loud, ringtone-scoped and privacy-respecting", () => {
  const kotlin = incoming.WHISPER_INCOMING_CALL_KOTLIN;
  assert.match(kotlin, /NotificationManager\.IMPORTANCE_HIGH/);
  assert.match(kotlin, /AudioAttributes\.USAGE_NOTIFICATION_RINGTONE/);
  assert.match(kotlin, /AudioAttributes\.CONTENT_TYPE_SONIFICATION/);
  assert.match(kotlin, /channel\.lockscreenVisibility = Notification\.VISIBILITY_PUBLIC/);
  /* The ringtone follows the RING stream, never the media stream. */
  assert.match(CHANNEL, /usage: Notifications\.AndroidAudioUsage\.NOTIFICATION_RINGTONE/);
  assert.match(CHANNEL, /importance: Notifications\.AndroidImportance\.MAX/);
  /* Asking for a Do Not Disturb exception is a request, and the code says so:
     it is only set when the user has granted policy access. */
  assert.match(
    kotlin,
    /if \(manager\.isNotificationPolicyAccessGranted\) \{\s*channel\.setBypassDnd\(true\)/
  );
  assert.match(CHANNEL, /bypassDnd: input\.bypassDnd/);
});

test("the ringing notification behaves like a ringing phone", () => {
  const builder = read(
    "../node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/" +
      "notifications/presentation/builders/ExpoNotificationBuilder.kt"
  );
  const patched = notifications.patchExpoNotificationBuilderSource(builder);
  assert.match(patched, /builder\.setCategory\(NotificationCompat\.CATEGORY_CALL\)/);
  assert.match(patched, /builder\.setFullScreenIntent\(defaultResponseIntent, true\)/);
  assert.match(patched, /builder\.setOngoing\(true\)/);
  assert.match(patched, /builder\.setAutoCancel\(false\)/);
  assert.match(patched, /WHISPER_CALL_REMAINING_RING_WINDOW/);
  assert.match(patched, /notification\.originDate\.time/);
  assert.match(patched, /\(windowMs - ageMs\)\.coerceIn\(1L, windowMs\)/);
  assert.match(patched, /builder\.setTimeoutAfter\(remainingMs\)/);
  assert.match(patched, /builder\.setPriority\(NotificationCompat\.PRIORITY_MAX\)/);
  assert.match(patched, /built\.flags = built\.flags or Notification\.FLAG_INSISTENT or Notification\.FLAG_NO_CLEAR/);
  assert.equal(notifications.patchExpoNotificationBuilderSource(patched), patched, "idempotent");

  /* An install patched by the previous release (full-screen intent only) is
     upgraded in place, not patched twice. The fixture is the builder skeleton
     the patcher anchors on, carrying each older block verbatim — the installed
     file has moved on since (further markers land inside the same region), so
     reconstructing an old install from it would prove nothing. */
  const skeleton = (block) => [
    "  override fun build(): Notification {",
    "    val builder = createBuilder()",
    "    applySoundsAndVibrations(content, builder)",
    "      builder.setTimeoutAfter(remainingMs)",
    block,
    "    return builder.build()",
    "  }",
  ].join("\n");
  for (const old of [notifications.CONTENT_INTENT_ANCHOR, notifications.CONTENT_INTENT_PATCHED_V1, notifications.CONTENT_INTENT_PATCHED_V2]) {
    const upgraded = notifications.patchExpoNotificationBuilderSource(skeleton(old));
    assert.equal((upgraded.match(/WHISPER_INCOMING_CALL_RING_STATE/g) ?? []).length, 1);
    assert.equal((upgraded.match(/WHISPER_CALL_REMAINING_RING_WINDOW/g) ?? []).length, 1);
    assert.match(upgraded, /WHISPER_INCOMING_CALL_INSISTENT/);
    assert.equal(notifications.patchExpoNotificationBuilderSource(upgraded), upgraded);
  }
});

test("late Android call pushes are discarded after controls and before presentation", () => {
  const source = read(
    "../node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/" +
      "service/delegates/FirebaseMessagingDelegate.kt"
  );
  const patched = notifications.patchFirebaseMessagingDelegateSource(source);
  assert.ok(patched.indexOf("control == \"cancel\"") < patched.indexOf("WHISPER_DROP_STALE_CALL_PUSH"));
  assert.ok(patched.indexOf("WHISPER_DROP_STALE_CALL_PUSH") < patched.indexOf("val notification = createNotification(remoteMessage)"));
  assert.match(patched, /WhisperIncomingCall\.isRingingCall\(remoteMessage\.data, remoteMessage\.notification\?\.channelId\)/);
  assert.match(patched, /val sentAtMs = remoteMessage\.sentTime/);
  assert.match(patched, /sentAtMs > 0L && System\.currentTimeMillis\(\) - sentAtMs >= expo\.modules\.notifications\.whisper\.WhisperIncomingCall\.RING_WINDOW_MS/);
  assert.equal(notifications.patchFirebaseMessagingDelegateSource(patched), patched);
});

test("a cold device still has the channel before the first ring", () => {
  /* The builder asks for the channel before it picks one: a channel that does
     not exist makes expo fall back to its default channel, which would ring
     with the notification sound and no full-screen intent. */
  const builder = read(
    "../node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/" +
      "notifications/presentation/builders/ExpoNotificationBuilder.kt"
  );
  const patched = notifications.patchExpoNotificationBuilderSource(builder);
  assert.ok(
    patched.indexOf("ensureChannel(context)") < patched.indexOf("val builder = createBuilder()"),
    "ensureChannel must run before the channel is chosen"
  );
  const provider = PROVIDER;
  assert.match(provider, /void ensureIncomingCallChannel\(\);/);
  assert.match(provider, /if \(state === "active"\) void ensureIncomingCallChannel\(\);/);
});

/* ------------------------------------------------------------------------- *
 * The app no longer rings with anything of its own
 * ------------------------------------------------------------------------- */

test("an incoming call no longer starts the bundled ring tone", () => {
  /* `startRingTone` is the CALLER's ringback. If it is called on the callee's
     side the phone's ringtone is replaced and doubled. */
  const calls = [...SESSION.matchAll(/^\s*startRingTone\(deadlineAt\);$/gm)];
  assert.equal(calls.length, 1, "exactly one start site: the outgoing call");
  const startCallAt = SESSION.indexOf("startCall = async");
  assert.ok(calls[0].index > startCallAt, "the only start lives in startCall");
  assert.doesNotMatch(SESSION, /setStatus\("incoming"\);\s*startRingTone\(\)/);
  assert.match(RINGTONE, /THE CALLER'S RINGBACK/);
  assert.match(RINGTONE, /AN INCOMING CALL DOES NOT USE THIS FILE/);
});

test("every terminal call state takes the ringing notification down", () => {
  /* Dismissing the notification is what stops the ringtone: Android owns the
     channel's sound. Answered, declined, cancelled and expired all funnel
     through these three call sites. */
  assert.match(SESSION, /private dismissRingingNotification\(\) \{/);
  assert.match(SESSION, /const callId = this\.incomingCallId \?\? this\.state\.callId;/);
  assert.match(SESSION, /void dismissIncomingCallNotification\(callId\);/);
  assert.match(SESSION, /private teardownMedia\(\) \{\s*stopRingTone\(\);\s*this\.dismissRingingNotification\(\);/);
  assert.match(SESSION, /this\.answering = true;\s*this\.ringDeadlineAt = null;\s*stopRingTone\(\);\s*this\.dismissRingingNotification\(\);/);
  assert.match(SESSION, /decline = \(\) => \{\s*if \(this\.state\.status !== "incoming"\) return;\s*stopRingTone\(\);\s*this\.dismissRingingNotification\(\);/);
  /* The notification's identifier is the call id — the push's tag. A
     conversation id would dismiss a message alert for the same chat. */
  const core = CORE;
  assert.match(core, /export function ringingNotificationIdentifier/);
  assert.match(CHANNEL, /Notifications\.dismissNotificationAsync\(identifier\)/);
});

test("answer and decline stay idempotent, and answer still goes through the server", () => {
  /* Two devices or two handlers can both press: the engine ignores a second
     accept while media is coming up and a decline when nothing is ringing. */
  assert.match(SESSION, /if \(this\.state\.status !== "incoming" \|\| this\.expireRingingCallIfOverdue\(\)\) return;/);
  assert.match(SESSION, /if \(this\.answering\) return;/);
  /* Answering is a server transition; the 7-day rule is enforced there, not
     bypassed by a notification button. */
  assert.match(SESSION, /reportOutcome\("answered"\)/);
  assert.match(SESSION, /A PUSH\s+NEVER AUTHORIZES THE CALL/);
  const gate = read("../../supabase/migrations/202610180002_mutual_chat_streak_call_gate.sql");
  assert.match(gate, /end_call_log/i);
  assert.match(gate, /WH100|seven|7/i);
});

/* ------------------------------------------------------------------------- *
 * Ordinary sounds stay ordinary
 * ------------------------------------------------------------------------- */

test("the incoming-call ringtone can never be replaced by a chosen sound", () => {
  /* The user's "Calls" choice maps to the ordinary calls channels only; the
     ringing channel is not derivable from a sound key at all. */
  const core = read("../lib/notificationSoundsCore.ts");
  assert.doesNotMatch(core, /whisper_incoming_calls/);
  const sounds = read("../lib/notificationSounds.ts");
  assert.doesNotMatch(sounds, /whisper_incoming_calls/);
  assert.match(sounds, /customChannelIdFor\(category\.key, state\.customVersion\)/);
  /* And the copy says which one is which. */
  assert.match(SOUNDS_CORE, /label: "Missed calls"/);
  assert.match(SOUNDS_CORE, /A ringing call always uses your phone's ringtone/);
  assert.match(SOUNDS_SCREEN, /Whisper uses the ringtone you chose in Android settings/);
  assert.match(SOUNDS_SCREEN, /they never\s+replace it/);
});

test("Android 14 full-screen intent is asked for, not assumed", () => {
  const kotlin = callService.kotlinSources("com.whisper.app").module;
  assert.match(kotlin, /fun canUseFullScreenIntent\(promise: Promise\)/);
  assert.match(kotlin, /manager\.canUseFullScreenIntent\(\)/);
  assert.match(kotlin, /fun openFullScreenIntentSettings\(\)/);
  assert.match(kotlin, /Settings\.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT/);
  /* The first EAS build proved this one the hard way: the OEM fallback named a
     constant that does not exist (Settings.ACTION_NOTIFICATION_SETTINGS), and
     :app:compileReleaseKotlin failed on the unresolved reference. The app's
     own notification page — the fallback the comment promises — is
     ACTION_APP_NOTIFICATION_SETTINGS plus the package extra (API 26+, and
     this branch only runs on SDK 34+). */
  assert.match(kotlin, /Settings\.ACTION_APP_NOTIFICATION_SETTINGS/);
  assert.match(kotlin, /Settings\.EXTRA_APP_PACKAGE/);
  assert.doesNotMatch(kotlin, /Settings\.ACTION_NOTIFICATION_SETTINGS/);
  assert.match(FOREGROUND, /export async function canUseFullScreenIntent\(\): Promise<boolean \| null>/);
  assert.match(FOREGROUND, /export function openFullScreenIntentSettings\(\): boolean/);
  /* The screen warns instead of promising: without the permission Android
     shows the heads-up call notification, which is what the copy says. */
  assert.match(SOUNDS_SCREEN, /Full-screen calls are off/);
  assert.match(SOUNDS_SCREEN, /Android will show a compact call banner with Answer and Decline/);
  assert.ok(
    APP_JSON.expo.android.permissions.includes("android.permission.USE_FULL_SCREEN_INTENT"),
    "the manifest still asks for the permission"
  );
  assert.ok(
    APP_JSON.expo.plugins.some((entry) => (Array.isArray(entry) ? entry[0] : entry) === "./plugins/withWhisperIncomingCall"),
    "the incoming-call plugin must run at prebuild"
  );
  /* Order matters: the notifications plugin owns the builder and channel
     patches this plugin's channel depends on. */
  const names = APP_JSON.expo.plugins.map((entry) => (Array.isArray(entry) ? entry[0] : entry));
  assert.ok(
    names.indexOf("./plugins/withWhisperNotifications") < names.indexOf("./plugins/withWhisperIncomingCall"),
    "withWhisperNotifications must run before withWhisperIncomingCall"
  );
});

test("a moved module fails the prebuild instead of shipping a silent call", () => {
  assert.throws(
    () => incoming.patchTriggerSource("class FirebaseNotificationTrigger"),
    /expo-notifications changed/
  );
  assert.throws(
    () => notifications.patchChannelManagerSource("class AndroidXNotificationsChannelManager"),
    /expo-notifications changed/
  );
  assert.throws(
    () => notifications.patchExpoNotificationBuilderSource("class ExpoNotificationBuilder"),
    /expo-notifications changed/
  );
});


/* ------------------------------------------------------------------------- *
 * The surfaces a ring appears on
 * ------------------------------------------------------------------------- */

test("the in-app ring is a real call screen: identity, type, Answer and Decline", () => {
  const sheet = read("../components/calls/InCallSheet.tsx");
  /* The caller's permitted display name and generated avatar, never a blank
     placeholder, and the call type stated the way the engine knows it. */
  assert.match(sheet, /<Text style=\{styles\.name\} numberOfLines=\{1\}>\{name\}<\/Text>/);
  assert.match(sheet, /<LoadingImage uri=\{avatarUrl\} style=\{styles\.avatarImage\} contentFit="cover" \/>/);
  assert.match(sheet, /<Text style=\{styles\.voiceLabelText\}>Voice Call<\/Text>/);
  /* Two separated actions, each with its own accessibility label. */
  assert.match(sheet, /accessibilityLabel="Answer call"/);
  assert.match(sheet, /accessibilityLabel="Decline call"/);
  assert.match(sheet, /styles\.incomingActions/);
  /* Answering/disconnecting is one band change, not a second overlay. */
  assert.match(sheet, /incoming: "An anonymous friend is calling…"/);
});

test("a call notification tap opens the call, not the home screen", () => {
  const root = read("../app/_layout.tsx");
  const provider = read("../components/calls/CallSessionProvider.tsx");
  /* The call branch returns before the generic navigation block: a tap on a
     ringing call must not land on the feed with no ring. */
  const callBranch = root.indexOf('if (hint.type === "call" && hint.conversationId)');
  const genericNav = root.indexOf("const navigate = () => {");
  assert.ok(callBranch > 0 && genericNav > callBranch, "the call branch precedes generic navigation");
  assert.match(root, /if \(!emitIncomingCallRing\(ring, action\)\) void stashPendingRing\(ring, action, userId\)/);
  assert.match(root, /pushing a second \/call route here/);
  /* A cold tap is replayed once the provider is up, and the ring window still
     bounds it: an invitation from ten minutes ago does not ring at launch. */
  assert.match(provider, /void takePendingRing\(\{[\s\S]*?ownerId: userId,[\s\S]*?canConsume:/);
  assert.match(provider, /remainingRingMs\(pending\.at\) === 0/);
  assert.match(provider, /if \(intent === "accept"\) acceptRef\.current\(\);/);
  assert.match(provider, /else declineRef\.current\(\);/);
});

test("one ring, one interruption: a duplicate invitation cannot open a second screen", () => {
  const session = read("../lib/calls/callSession.ts");
  /* Same call, second delivery: the engine keeps ringing and takes the id if
     it had none. A different call while busy is refused, not stacked. */
  assert.match(session, /Same call, second delivery: keep ringing, take the id if we had none/);
  assert.match(session, /current\.status === "incoming" &&\s*current\.conversationId === ring\.conversationId/);
  assert.match(session, /if \(current\.status !== "idle"\) \{/);
  /* The notification identifier is the call id, so a redelivery REPLACES the
     row instead of stacking a second one. */
  const edge = read("../../supabase/functions/notify-on-notification/index.ts");
  assert.match(edge, /A ringing call is about a CALL, not a conversation, so it keeps the call/);
  assert.match(edge, /enrichedMeta\.postId \?\? enrichedMeta\.call_id \?\? notification\.id/);
});


test("both plugins patch a real copy of the installed package, once", async () => {
  /* The pure patch functions are only half the story: the plugins also have to
     find the package, write the Kotlin next to it and stay idempotent when the
     prebuild runs twice. This runs the real code against a copy of the real
     installed package, so a path or ordering mistake fails here. */
  const { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");

  const projectRoot = mkdtempSync(path.join(os.tmpdir(), "whisper-prebuild-"));
  cpSync(new URL("../node_modules/expo-notifications", import.meta.url), path.join(projectRoot, "node_modules", "expo-notifications"), {
    recursive: true,
  });

  // Expo prebuild patches node_modules in place. Start this copy with the
  // trigger's original anchor even when the installed package is already patched.
  const triggerPath = path.join(projectRoot, "node_modules", "expo-notifications", incoming.TRIGGER_FILE);
  const trigger = readFileSync(triggerPath, "utf8").replace(
    /    \/\/ WHISPER_INCOMING_CALL_CHANNEL[\s\S]*?(?=    val channelId = remoteMessage\.notification)/,
    ""
  );
  writeFileSync(triggerPath, trigger);
  notifications.applyPatch(projectRoot);
  const first = incoming.applyIncomingCallPatch(projectRoot);
  assert.equal(first.changed, true, "the trigger must be patched on a clean tree");
  const kotlin = path.join(first.notificationsRoot, incoming.CALL_FILE);
  assert.ok(existsSync(kotlin), "WhisperIncomingCall.kt must be written next to expo-notifications");
  assert.match(read(kotlin), /object WhisperIncomingCall/);
  assert.match(read(kotlin), /Settings\.System\.DEFAULT_RINGTONE_URI/);

  const second = incoming.applyIncomingCallPatch(projectRoot);
  assert.equal(second.changed, false, "a second prebuild must not repatch the trigger");
  assert.equal(read(kotlin), incoming.WHISPER_INCOMING_CALL_KOTLIN, "the Kotlin source is stable");

  // Upgrade a partially patched older install: ring-state already exists but
  // cold-start channel creation is missing. The companion patch must run again.
  const builder = path.join(first.notificationsRoot, "android/src/main/java/expo/modules/notifications/notifications/presentation/builders/ExpoNotificationBuilder.kt");
  const oldBuilder = readFileSync(builder, "utf8").replace(
    /    \/\/ WHISPER_CALL_ENSURE_CHANNEL_BEFORE_BUILDER\n    if \(notificationContent\.categoryId == "whisper-call"\) \{\n      expo\.modules\.notifications\.whisper\.WhisperIncomingCall\.ensureChannel\(context\)\n    \}\n/,
    ""
  );
  writeFileSync(builder, oldBuilder);
  incoming.applyIncomingCallPatch(projectRoot);
  assert.match(readFileSync(builder, "utf8"), /WHISPER_CALL_ENSURE_CHANNEL_BEFORE_BUILDER/);

  // An existing v2 call builder and control-only delegate must upgrade too,
  // even when the incoming plugin happens to run before its companion.
  const delegate = path.join(first.notificationsRoot, "android/src/main/java/expo/modules/notifications/service/delegates/FirebaseMessagingDelegate.kt");
  const currentBuilder = readFileSync(builder, "utf8");
  assert.ok(currentBuilder.includes(notifications.FULL_SCREEN_CALL_MARKER));
  assert.match(currentBuilder, /builder\.setFullScreenIntent\(defaultResponseIntent, true\)/);
  writeFileSync(delegate, readFileSync(delegate, "utf8").replace(
    /    \/\/ WHISPER_DROP_STALE_CALL_PUSH[\s\S]*?(?=    DebugLogging\.logRemoteMessage)/,
    ""
  ));
  incoming.applyIncomingCallPatch(projectRoot);
  assert.match(readFileSync(builder, "utf8"), /WHISPER_CALL_REMAINING_RING_WINDOW/);
  assert.match(readFileSync(delegate, "utf8"), /WHISPER_DROP_STALE_CALL_PUSH/);
  assert.equal(notifications.applyPatch(projectRoot), false, "the upgrade is idempotent");
  rmSync(projectRoot, { recursive: true, force: true });
});
