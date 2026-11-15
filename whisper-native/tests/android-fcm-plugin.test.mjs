import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const plugin = require("../plugins/withWhisperNotifications.js");
const projectRoot = path.resolve(import.meta.dirname, "..");
const sdkRoot = path.dirname(require.resolve("expo-notifications/package.json"));
const source = (relative) => fs.readFileSync(path.join(sdkRoot, relative), "utf8");

test("native presentation patch is guarded and idempotent, and preserves the local-notification path", () => {
  const patched = plugin.patchPresentationSource(source(plugin.PRESENTATION_FILE));
  assert.equal(plugin.patchPresentationSource(patched), patched);
  assert.match(patched, /WHISPER_REMOTE_BROADCAST_ONLY[\s\S]*?trigger !is[\s\S]*?CoroutineScope\(Dispatchers\.IO\)\.launch/);
  const remote = patched.slice(patched.indexOf("WHISPER_REMOTE_BROADCAST_ONLY"), patched.indexOf("private fun getNotificationSoundUri"));
  assert.match(remote, /kotlinx\.coroutines\.runBlocking\(Dispatchers\.IO\)/);
  assert.ok(remote.indexOf("createNotification(notification, behavior)") < remote.lastIndexOf(".notify("));
  assert.ok(remote.indexOf("WHISPER_RECHECK_SIGNED_IN_BEFORE_POST") < remote.lastIndexOf(".notify("));
  assert.match(remote, /WhisperNotificationReliability\.postRequested/);
  assert.throws(() => plugin.patchPresentationSource("moved upstream source"), /presentation coroutine/);
  assert.throws(() => plugin.patchPresentationSource("// WHISPER_PRESENT_INSIDE_BROADCAST\nmodified"), /existing presentation patch changed/);
});

test("fresh and older presentation patches upgrade in place without duplicate posting blocks", () => {
  for (const old of [plugin.PRESENTATION_ANCHOR, plugin.PRESENTATION_PATCHED_V1, plugin.PRESENTATION_PATCHED_V2]) {
    const upgraded = plugin.patchPresentationSource(`prefix\n${old}\nsuffix`);
    assert.match(upgraded, /WHISPER_REMOTE_BROADCAST_ONLY/);
    assert.match(upgraded, /WHISPER_RECHECK_SIGNED_IN_BEFORE_POST/);
    assert.equal((upgraded.match(/runBlocking\(Dispatchers\.IO\)/g) ?? []).length, 1);
    assert.equal(plugin.patchPresentationSource(upgraded), upgraded);
  }
});

test("the native foreground exception admits only visible Whisper message data, not silent controls or calls", () => {
  const patched = plugin.patchForegroundHandlerSource(source(plugin.HANDLER_FILE));
  assert.equal(plugin.patchForegroundHandlerSource(patched), patched);
  const block = patched.slice(patched.indexOf("WHISPER_FOREGROUND_DATA_MESSAGE"), patched.indexOf("val task = SingleNotificationHandlerTask"));
  assert.match(block, /get\("type"\) == "message"/);
  assert.match(block, /categoryId == "whisper-message"/);
  assert.match(block, /content\.title\.isNullOrBlank\(\) && content\.text\.isNullOrBlank\(\)/);
  /* A ringing call is presented too — the guard admits visible message data and
     the ringing invitation, and nothing else. */
  assert.match(block, /val visibleCall = content\.categoryId == "whisper-call" && trigger != null &&[\s\S]*?isRingingCall\(/);
  assert.match(block, /if \(!visibleMessage && !visibleCall\) return/);
  assert.throws(() => plugin.patchForegroundHandlerSource("moved upstream source"), /foreground data-only guard/);
  assert.throws(() => plugin.patchForegroundHandlerSource("// WHISPER_FOREGROUND_DATA_MESSAGE\nmodified"), /existing foreground patch changed/);
});

test("both Expo request and response serializers preserve direct-message routing for JSON-looking text", () => {
  const patched = plugin.patchDirectMessageSerializerSource(source(plugin.SERIALIZER_FILE));
  assert.equal(plugin.patchDirectMessageSerializerSource(patched), patched);
  const request = patched.slice(patched.indexOf("WHISPER_DIRECT_MESSAGE_REQUEST_DATA"), patched.indexOf("serializedRequest.putBundle(\"content\""));
  const response = patched.slice(patched.indexOf("WHISPER_DIRECT_MESSAGE_RESPONSE_DATA"), patched.indexOf("Bundle serializedTrigger"));
  assert.match(request, /isValidJSONString\(dataBody\) &&/);
  assert.match(request, /!\("message"\.equals\(data\.get\("type"\)\) && "whisper-message"\.equals\(data\.get\("categoryId"\)\)\)/);
  assert.match(request, /content\.putString\("dataString", dataBody\)/, "Expo's original JSON mapping remains");
  assert.match(request, /content\.putBundle\("data", toBundle\(data\)\)/, "Whisper keeps the whole routing map");
  assert.match(response, /!\("message"\.equals\(extras\.getString\("type"\)\) && "whisper-message"\.equals\(extras\.getString\("categoryId"\)\)\)/);
  assert.match(response, /serializedContent\.putBundle\("data", filteredBundleForJSTypeConverter\(extras\)\)/);
  assert.throws(() => plugin.patchDirectMessageSerializerSource("moved upstream source"), /request serializer changed/);
  assert.throws(() => plugin.patchDirectMessageSerializerSource("// WHISPER_DIRECT_MESSAGE_REQUEST_DATA\nmodified"), /existing notification request serializer patch changed/);
});

test("old avatar patch upgrades in place to bounded loading and default-icon fallback", () => {
  const current = plugin.patchSource(source(plugin.MODULE_FILE));
  const start = current.indexOf("  override suspend fun getImage(context: Context): Bitmap? {");
  const end = current.indexOf("\n  }", start) + "\n  }".length;
  assert.ok(start >= 0 && end > start);
  const previous = `  override suspend fun getImage(context: Context): Bitmap? {
    // ${plugin.MARKER} — a data-only push (Whisper's only Android delivery: it is what
    // makes action buttons possible) has no notification block, so the
    // sender's face travels in data["image"] instead of imageUrl. Without this
    // line every notification wears the launcher icon in the large slot.
    val uri = remoteMessage.notification?.imageUrl
      ?: remoteMessage.data["image"]?.let { Uri.parse(it) }
    return uri?.let { downloadImage(it) }
  }`;
  const oldSource = current.slice(0, start) + previous + current.slice(end);
  const upgraded = plugin.patchSource(oldSource);
  assert.match(upgraded, /WhisperNotificationReliability\.loadImage\(it\)/);
  assert.equal(plugin.patchSource(upgraded), upgraded);
  assert.equal((upgraded.match(new RegExp(plugin.MARKER, "g")) ?? []).length, 1);

  const builder = plugin.patchBuilderImageFallbackSource(source(plugin.BUILDER_FILE));
  assert.equal(plugin.patchBuilderImageFallbackSource(builder), builder);
  assert.match(builder, /if \(bitmap != null\) builder\.setLargeIcon\(if \(content.categoryId == "whisper-message" && Build.VERSION.SDK_INT < 30\) expo.modules.notifications.whisper.WhisperNotificationPolicy.badgedAvatar\(context, bitmap\) else bitmap\) else builder\.setLargeIcon\(largeIcon\)/);
  assert.throws(() => plugin.patchBuilderImageFallbackSource("// WHISPER_BOUNDED_AVATAR_FALLBACK\nmodified"), /existing avatar fallback patch changed/);
  const helper = plugin.WHISPER_RELIABILITY_KOTLIN;
  assert.match(helper, /0, 2, 30L, TimeUnit\.SECONDS, SynchronousQueue<Runnable>/);
  assert.match(helper, /task\.get\(1200L, TimeUnit\.MILLISECONDS\)/);
  assert.match(helper, /task\.cancel\(true\)/);
});

test("plugin validates every source before writing any file", () => {
  const serializerPath = path.join(sdkRoot, plugin.SERIALIZER_FILE);
  const writes = [];
  const fakeFs = {
    existsSync: (file) => fs.existsSync(file),
    readFileSync: (file, encoding) => file === serializerPath ? "changed upstream serializer" : fs.readFileSync(file, encoding),
    writeFileSync: (...args) => { writes.push(args[0]); },
    mkdirSync: (...args) => { writes.push(args[0]); },
  };
  assert.throws(() => plugin.applyPatch(projectRoot, fakeFs), /request serializer changed/);
  assert.deepEqual(writes, [], "a failed anchor never leaves a partly patched SDK");
});

test("diagnostics describe events without logging tokens, content, or the FCM data map", () => {
  const patched = plugin.patchDeliveryDiagnosticsSource(source(plugin.DELEGATE_FILE));
  assert.equal(plugin.patchDeliveryDiagnosticsSource(patched), patched);
  assert.throws(() => plugin.patchDeliveryDiagnosticsSource("// WHISPER_SAFE_FCM_DIAGNOSTICS\nmodified"), /existing FCM diagnostics patch changed/);
  const token = patched.slice(patched.indexOf("override fun onNewToken"), patched.indexOf("override fun onMessageReceived"));
  assert.match(token, /Log\.i\("WhisperPush", "token_received"\)/);
  assert.doesNotMatch(token, /Log\.[iew]\([^\n]*\btoken\b/);
  const helper = plugin.WHISPER_RELIABILITY_KOTLIN;
  assert.doesNotMatch(helper, /Log\.[iew]\([^\n]*(?:message\.data|message\.notification|\.text|token)/);
  assert.match(helper, /post_requested/);
  assert.match(helper, /app_enabled=unknown channel_enabled=unknown/);
  assert.match(helper, /post_failed/);
});

test("a complete SDK overlay emits the sound helper and a second application writes nothing", () => {
  const os = require("node:os");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "whisper-sdk-overlay-"));
  try {
    const copy = path.join(root, "node_modules", "expo-notifications");
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.cpSync(sdkRoot, copy, { recursive: true });
    const changed = plugin.applyPatch(root);
    const generated = path.join(copy, plugin.SOUND_CHANNELS_FILE);
    assert.equal(fs.readFileSync(generated, "utf8"), fs.readFileSync(path.join(projectRoot, "plugins/android/WhisperSoundChannels.kt"), "utf8"));
    assert.match(fs.readFileSync(path.join(copy, plugin.BASE_BUILDER_FILE), "utf8"), /WHISPER_REPAIR_SOUND_CHANNEL/);
    assert.match(fs.readFileSync(path.join(copy, plugin.BUILDER_FILE), "utf8"), /WHISPER_PRE_O_NOTIFICATION_SOUND/);
    assert.match(fs.readFileSync(path.join(copy, plugin.CHANNEL_MANAGER_FILE), "utf8"), /filename\.startsWith\("content:\/\/"\)/);
    assert.equal(plugin.applyPatch(root), false, "an unchanged SDK overlay is idempotent");
    assert.equal(typeof changed, "boolean"); // the installed SDK may already be patched by prebuild
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
