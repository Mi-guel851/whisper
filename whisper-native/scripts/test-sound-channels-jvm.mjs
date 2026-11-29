#!/usr/bin/env node
/* Optional host-JVM test of the actual Android sound-channel helper against
 * small platform stubs. This is not an Android build or a device playback test.
 * Set JAVA_HOME and KOTLIN_HOME, as for npm run test:push-jvm. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const incomingModule = { exports: {} };
vm.runInNewContext(fs.readFileSync(new URL("../plugins/withWhisperIncomingCall.js", import.meta.url), "utf8"), {
  module: incomingModule, exports: incomingModule.exports,
  require: name => name === "expo/config-plugins" ? { createRunOncePlugin: fn => fn } : require(name),
});

const javaHome = process.env.JAVA_HOME;
const kotlinHome = process.env.KOTLIN_HOME;
if (!javaHome || !kotlinHome) {
  console.error("Set JAVA_HOME and KOTLIN_HOME for the optional stubbed JVM checks.");
  process.exit(2);
}
const java = path.join(javaHome, "bin", "java");
const kotlinc = path.join(kotlinHome, "bin", "kotlinc");
const stdlib = path.join(kotlinHome, "lib", "kotlin-stdlib.jar");
// Android ships org.json; a plain host JVM needs its compatible JSON library.
const androidJson = process.env.ANDROID_JSON_JAR;
if (!androidJson || !fs.existsSync(androidJson)) throw new Error("Set ANDROID_JSON_JAR to an org.json JSON-java jar for the host-JVM checks.");
for (const required of [java, kotlinc, stdlib]) {
  if (!fs.existsSync(required)) throw new Error(`Missing test prerequisite: ${required}`);
}

const files = {
  "CallService.kt": `package expo.modules.notifications.whisper
object WhisperIncomingCallService { const val RING_NOTIFICATION_ID = 61423; const val ID_EXTRA = "call_id" }
`,
  "Uri.kt": `package android.net
import java.net.URI
class Uri(private val value: String) {
  val scheme: String? get() = URI(value).scheme
  val authority: String? get() = URI(value).authority
  val path: String? get() = URI(value).path
  val pathSegments: List<String> get() = path?.split("/")?.filter { it.isNotEmpty() } ?: emptyList()
  override fun equals(other: Any?) = other is Uri && value == other.value
  override fun hashCode() = value.hashCode()
  override fun toString() = value
  class Builder {
    private var scheme = ""
    private var authority = ""
    private val parts = mutableListOf<String>()
    fun scheme(value: String) = apply { scheme = value }
    fun authority(value: String) = apply { authority = value }
    fun appendPath(value: String) = apply { parts.add(value) }
    fun build() = Uri(scheme + "://" + authority + "/" + parts.joinToString("/"))
  }
  companion object { fun parse(value: String) = Uri(value) }
}
`,
  "Context.kt": `package android.content
import android.app.NotificationManager
import android.net.Uri
import java.io.File
class Resources {
  var available = true
  fun getIdentifier(name: String, type: String, pkg: String) = if (available && name in setOf("whisper_chime", "ring_burst", "send_snap") && type == "raw") 123 else 0
}
class Context(val filesDir: File) {
  val packageName = "com.whisper.app"
  val resources = Resources()
  val manager = NotificationManager()
  val grants = mutableListOf<Pair<String, Uri>>()
  var failGrant = false
  fun getSystemService(name: String): Any? = if (name == NOTIFICATION_SERVICE) manager else null
  fun grantUriPermission(target: String, uri: Uri, flags: Int) {
    if (failGrant) throw SecurityException("no grant")
    check(flags == Intent.FLAG_GRANT_READ_URI_PERMISSION)
    grants.add(target to uri)
  }
  companion object { const val NOTIFICATION_SERVICE = "notification" }
}
object Intent { const val FLAG_GRANT_READ_URI_PERMISSION = 1 }
`,
  "Channel.kt": `package android.app
import android.media.AudioAttributes
import android.net.Uri
class NotificationChannel(val id: String, val name: CharSequence, val importance: Int) {
  var description: String? = null
  var sound: Uri? = null
  var audioAttributes: AudioAttributes? = AudioAttributes()
  var group: String? = null
  var lockscreenVisibility = -1000
  var lightColor = 0xff22d3ee.toInt()
  var vibrationPattern: LongArray? = longArrayOf(0, 250, 250, 250)
  var userSetSound = false
  var userSetImportance = false
  var bypass = false
  var badge = true
  var vibrate = true
  var lights = true
  fun setSound(value: Uri?, attrs: AudioAttributes?) { sound = value; audioAttributes = attrs }
  fun setShowBadge(value: Boolean) { badge = value }
  fun enableLights(value: Boolean) { lights = value }
  fun enableVibration(value: Boolean) { vibrate = value }
  fun hasUserSetSound() = userSetSound
  fun hasUserSetImportance() = userSetImportance
  fun canBypassDnd() = bypass
  fun canShowBadge() = badge
  fun shouldVibrate() = vibrate
  fun shouldShowLights() = lights
  fun setBypassDnd(value: Boolean) { bypass = value }
  fun copy(): NotificationChannel = NotificationChannel(id, name, importance).also {
    it.description = description; it.sound = sound; it.audioAttributes = audioAttributes
    it.group = group; it.lockscreenVisibility = lockscreenVisibility; it.lightColor = lightColor
    it.vibrationPattern = vibrationPattern; it.userSetSound = userSetSound; it.userSetImportance = userSetImportance
    it.bypass = bypass; it.badge = badge; it.vibrate = vibrate; it.lights = lights
  }
}
object Notification { const val VISIBILITY_PRIVATE = 0; const val VISIBILITY_PUBLIC = 1; const val CATEGORY_CALL = "call" }
class Extras { fun getString(key: String): String? = null }
class NotificationInfo(val category: String? = null, val channelId: String? = null, val extras: Extras = Extras())
class ActiveNotification(val tag: String? = null, val id: Int = 0, val notification: NotificationInfo = NotificationInfo())
class NotificationManager {
  val activeNotifications: Array<ActiveNotification> = emptyArray()
  val channels = mutableMapOf<String, NotificationChannel>()
  val isNotificationPolicyAccessGranted = false
  fun getNotificationChannel(id: String): NotificationChannel? = channels[id]?.copy()
  fun createNotificationChannel(channel: NotificationChannel) { channels.putIfAbsent(channel.id, channel.copy()) }
  companion object {
    const val IMPORTANCE_NONE = 0
    const val IMPORTANCE_DEFAULT = 3
    const val IMPORTANCE_HIGH = 4
    const val IMPORTANCE_MAX = 5
  }
}
`,
  "Audio.kt": `package android.media
class AudioAttributes(val usage: Int = USAGE_NOTIFICATION, val contentType: Int = CONTENT_TYPE_SONIFICATION) {
  class Builder {
    private var usage = USAGE_NOTIFICATION; private var type = CONTENT_TYPE_SONIFICATION
    fun setUsage(value: Int) = apply { usage = value }
    fun setContentType(value: Int) = apply { type = value }
    fun build() = AudioAttributes(usage, type)
  }
  companion object { const val USAGE_NOTIFICATION = 5; const val USAGE_NOTIFICATION_RINGTONE = 6; const val CONTENT_TYPE_SONIFICATION = 4 }
}
`,
  "Color.kt": `package android.graphics
object Color { fun parseColor(value: String): Int = (0xff000000L or value.removePrefix("#").toLong(16)).toInt() }
`,
  "Build.kt": `package android.os
object Build {
  object VERSION { var SDK_INT = 35 }
  object VERSION_CODES { const val O = 26; const val R = 30 }
}
`,
  "Settings.kt": `package android.provider
import android.net.Uri
object Settings { object System {
  val DEFAULT_NOTIFICATION_URI = Uri.parse("content://settings/system/notification_sound")
  val DEFAULT_RINGTONE_URI = Uri.parse("content://settings/system/ringtone")
} }
`,
  "Listener.kt": `package android.service.notification
class NotificationListenerService { object Ranking { const val VISIBILITY_NO_OVERRIDE = -1000 } }
`,
  "Annotation.kt": `package androidx.annotation
annotation class RequiresApi(val value: Int)
`,
  "Provider.kt": `package androidx.core.content
import android.content.Context
import android.net.Uri
import java.io.File
object FileProvider {
  fun getUriForFile(context: Context, authority: String, file: File) =
    Uri.parse("content://" + authority + "/expo_files/notification-sounds/" + file.name)
}
`,
  "WhisperSoundChannels.kt": fs.readFileSync(new URL("../plugins/android/WhisperSoundChannels.kt", import.meta.url), "utf8"),
  "WhisperIncomingCall.kt": incomingModule.exports.WHISPER_INCOMING_CALL_KOTLIN,
  "LegacyOnly.kt": `package test
import android.content.Context
import android.os.Build
import expo.modules.notifications.whisper.WhisperSoundChannels as Sounds
import java.io.File
fun main(args: Array<String>) {
  Build.VERSION.SDK_INT = 25
  check(Sounds.legacySoundKey("messages_ring_burst_v3") == "ring_burst")
  check(Sounds.legacySoundKey("messages_silent_v3") == "silent")
  check(Sounds.resolve(Context(File(args[0])), "messages_silent_v3") == "messages_silent_v3")
  println("PASS: pre-O helper loads without the Android 8 NotificationChannel class (host JVM)")
}
`,
  "Main.kt": `package test
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.notifications.whisper.WhisperSoundChannels as Sounds
import java.io.File

fun main(args: Array<String>) {
  val context = Context(File(args[0]))
  val manager = context.manager
  fun channel(id: String, sound: Uri?, importance: Int = NotificationManager.IMPORTANCE_HIGH): NotificationChannel {
    val channel = NotificationChannel(id, id, importance)
    channel.sound = sound
    manager.channels[id] = channel
    return channel
  }
  val default = Settings.System.DEFAULT_NOTIFICATION_URI
  val id = "messages_ring_burst_v3"
  val old = channel(id, default)
  val fixed = Sounds.resolve(context, id)
  check(fixed == id + "_soundfix1") { "default fallback was not repaired" }
  check(manager.channels[fixed]?.sound.toString() == "android.resource://com.whisper.app/raw/ring_burst")
  check(old.sound == default && old.importance == NotificationManager.IMPORTANCE_HIGH)
  check(manager.channels[fixed]?.vibrationPattern?.contentEquals(old.vibrationPattern!!) == true)
  manager.channels[fixed]!!.sound = Uri.parse("content://user/chosen")
  check(Sounds.resolve(context, id) == fixed && manager.channels[fixed]!!.sound.toString() == "content://user/chosen")
  old.userSetSound = true
  check(Sounds.resolve(context, id) == id) { "a user-set original sound must win" }
  old.userSetSound = false
  old.userSetImportance = true
  check(Sounds.resolve(context, id) == id)
  old.userSetImportance = false
  old.vibrate = false
  check(Sounds.resolve(context, id) == fixed)
  old.vibrate = true
  old.lockscreenVisibility = -1
  check(Sounds.resolve(context, id) == fixed)
  old.lockscreenVisibility = -1000
  old.bypass = true
  check(Sounds.resolve(context, id) == fixed)
  old.bypass = false
  val blocked = channel("messages_send_snap_v3", default, NotificationManager.IMPORTANCE_NONE)
  check(Sounds.resolve(context, blocked.id) == blocked.id)
  check(!manager.channels.containsKey(blocked.id + "_soundfix1"))
  Build.VERSION.SDK_INT = 29
  check(Sounds.resolve(context, id) == id) { "older Android cannot prove sound is not user-set" }
  Build.VERSION.SDK_INT = 35
  val silent = channel("messages_silent_v3", default)
  val silentFixed = Sounds.resolve(context, silent.id)
  check(silentFixed == silent.id + "_soundfix1" && manager.channels[silentFixed]?.sound == null)
  check(manager.channels[silentFixed]?.shouldVibrate() == true)
  val alreadyCorrect = channel("feed_silent_v3", null, NotificationManager.IMPORTANCE_DEFAULT)
  check(Sounds.resolve(context, alreadyCorrect.id) == alreadyCorrect.id)
  val resourceChannel = channel("messages_whisper_chime_v3", Uri.parse("android.resource://com.whisper.app/raw/whisper_chime"))
  check(Sounds.resolve(context, resourceChannel.id) == resourceChannel.id)
  context.resources.available = false
  val missing = channel("friend_requests_send_snap_v3", default, NotificationManager.IMPORTANCE_DEFAULT)
  check(Sounds.resolve(context, missing.id) == missing.id)
  context.resources.available = true
  val privateChannel = channel("feed_send_snap_v3", default, NotificationManager.IMPORTANCE_DEFAULT)
  privateChannel.lockscreenVisibility = 0; privateChannel.vibrate = false; privateChannel.badge = false
  privateChannel.group = "activity"; privateChannel.bypass = true
  val privateFixed = Sounds.resolve(context, privateChannel.id)
  check(privateFixed == privateChannel.id + "_soundfix1")
  check(manager.channels[privateFixed]?.lockscreenVisibility == 0 && manager.channels[privateFixed]?.shouldVibrate() == false)
  check(manager.channels[privateFixed]?.group == "activity" && manager.channels[privateFixed]?.canBypassDnd() == true)
  check(manager.channels[privateFixed]?.canShowBadge() == false)
  check(Sounds.resolve(context, "messages_send_snap_v3") == blocked.id) // blocked remains blocked
  check(Sounds.resolve(context, "whispers_chime_v3") == "whispers_chime_v3")
  check(manager.channels["whispers_chime_v3"]?.sound.toString() == "android.resource://com.whisper.app/raw/whisper_chime")
  val numeric = channel("feed_ring_burst_v3", Uri.parse("android.resource://com.whisper.app/123"), NotificationManager.IMPORTANCE_DEFAULT)
  check(Sounds.resolve(context, numeric.id) == numeric.id + "_soundfix1")
  check(manager.channels[numeric.id + "_soundfix1"]?.sound.toString() == "android.resource://com.whisper.app/raw/ring_burst")
  check(Sounds.resolve(context, "whisper_incoming_calls_v2") == "whisper_incoming_calls_v2")
  // Simulate a previously poisoned channel. The manager returns copies and
  // ignores same-ID sound updates, like Android, so ensureChannel cannot heal it.
  val ring = channel("whisper_incoming_calls_v2", default)
  val ringFixed = Sounds.resolve(context, ring.id)
  check(ringFixed == "whisper_incoming_calls_v3")
  check(manager.channels[ringFixed]?.sound == Settings.System.DEFAULT_RINGTONE_URI)
  check(manager.channels[ringFixed]?.audioAttributes?.usage == android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
  ring.userSetSound = true; check(Sounds.resolve(context, ring.id) == ring.id)
  ring.userSetSound = false; ring.userSetImportance = true; check(Sounds.resolve(context, ring.id) == ring.id)
  check(Sounds.resolve(context, "unknown_silent_v3") == "unknown_silent_v3")
  check(Sounds.legacySoundKey("messages_silent_v3") == "silent")
  check(Sounds.legacySoundKey("calls_chime_v3") == "whisper_chime")
  check(Sounds.legacySoundKey("whisper_incoming_calls_v2") == null)

  val directory = File(context.filesDir, "notification-sounds")
  directory.mkdirs()
  val file = File(directory, "snd_test.wav")
  file.writeText("sound")
  val imported = channel("messages_custom_v3", Uri.parse("file://" + file.absolutePath))
  context.grants.clear()
  val customFixed = Sounds.resolve(context, imported.id)
  check(customFixed == imported.id + "_soundfix1")
  val uri = manager.channels[customFixed]?.sound
  check(uri.toString() == "content://com.whisper.app.FileSystemFileProvider/expo_files/notification-sounds/snd_test.wav")
  check(context.grants.map { it.first }.containsAll(listOf("android", "com.android.systemui")))
  context.grants.clear()
  check(Sounds.resolve(context, imported.id) == customFixed && context.grants.isNotEmpty()) { "grant not refreshed" }
  val fresh = channel("messages_custom_v4", uri)
  context.grants.clear()
  check(Sounds.resolve(context, fresh.id) == fresh.id && context.grants.isNotEmpty())
  val outside = File(context.filesDir, "private.wav").apply { writeText("private") }
  val bad = channel("messages_custom_v5", Uri.parse("file://" + outside.absolutePath))
  context.grants.clear()
  check(Sounds.resolve(context, bad.id) == bad.id && context.grants.isEmpty())
  val foreign = channel("messages_custom_v6", Uri.parse("content://evil/expo_files/notification-sounds/snd_test.wav"))
  check(Sounds.resolve(context, foreign.id) == foreign.id && context.grants.isEmpty())
  val noGrant = channel("messages_custom_v7", Uri.parse("file://" + file.absolutePath))
  context.failGrant = true
  check(Sounds.resolve(context, noGrant.id) == noGrant.id)
  check(!manager.channels.containsKey(noGrant.id + "_soundfix1"))
  println("PASS: stubbed JVM channel repair, silence, user settings, legacy mapping, scoped URI grants and fallback")
}
`,
};

const work = fs.mkdtempSync(path.join(os.tmpdir(), "whisper-sound-jvm-"));
try {
  const sources = Object.entries(files).map(([name, content]) => {
    const target = path.join(work, name);
    fs.writeFileSync(target, content);
    return target;
  });
  const classes = path.join(work, "classes");
  const compile = spawnSync(kotlinc, [...sources, "-cp", androidJson, "-d", classes], {
    env: { ...process.env, JAVA_HOME: javaHome }, encoding: "utf8", timeout: 120_000,
  });
  if (compile.error || compile.status !== 0) {
    process.stderr.write(compile.stderr || String(compile.error));
    process.exitCode = 1;
  } else {
    const cp = [classes, stdlib, androidJson].join(path.delimiter);
    const run = spawnSync(java, ["-cp", cp, "test.MainKt", work], { encoding: "utf8", timeout: 20_000 });
    if (run.stdout) process.stdout.write(run.stdout);
    if (run.stderr) process.stderr.write(run.stderr);
    if (run.error || run.status !== 0) process.exitCode = 1;
    // Model the missing Android 8 channel class on a pre-O runtime. This only
    // tests host-JVM class loading; Android ART still needs a real device test.
    const legacyClasses = path.join(work, "pre-o-classes");
    fs.cpSync(classes, legacyClasses, { recursive: true });
    fs.rmSync(path.join(legacyClasses, "android/app/NotificationChannel.class"));
    const legacy = spawnSync(java, ["-cp", [legacyClasses, stdlib, androidJson].join(path.delimiter), "test.LegacyOnlyKt", work], { encoding: "utf8", timeout: 20_000 });
    if (legacy.stdout) process.stdout.write(legacy.stdout);
    if (legacy.stderr) process.stderr.write(legacy.stderr);
    if (legacy.error || legacy.status !== 0) process.exitCode = 1;
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
