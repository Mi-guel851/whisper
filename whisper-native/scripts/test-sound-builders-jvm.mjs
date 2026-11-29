#!/usr/bin/env node
/* Compile the actual patched Expo builders against narrow host-JVM stubs and
 * exercise their sound-routing branches. This is NOT an Android SDK build or
 * a real notification/audio test. Set JAVA_HOME and KOTLIN_HOME. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const plugin = require("../plugins/withWhisperNotifications.js");
const rendererVersion = require("../plugins/notificationRendererVersion.js");
const javaHome = process.env.JAVA_HOME;
const kotlinHome = process.env.KOTLIN_HOME;
if (!javaHome || !kotlinHome) {
  console.error("Set JAVA_HOME and KOTLIN_HOME for the optional stubbed JVM checks.");
  process.exit(2);
}
const java = path.join(javaHome, "bin", "java");
const kotlinc = path.join(kotlinHome, "bin", "kotlinc");
const stdlib = path.join(kotlinHome, "lib", "kotlin-stdlib.jar");
for (const required of [java, kotlinc, stdlib]) if (!fs.existsSync(required)) throw new Error(`Missing test prerequisite: ${required}`);
const sdk = path.dirname(require.resolve("expo-notifications/package.json"));
const source = (relative) => fs.readFileSync(path.join(sdk, relative), "utf8");
const base = plugin.patchSoundChannelRouteSource(source(plugin.BASE_BUILDER_FILE));
const builder = plugin.patchLegacySoundSource(plugin.patchBuilderImageFallbackSource(
  plugin.patchBuilderPolicySource(plugin.patchExpoNotificationBuilderSource(source(plugin.BUILDER_FILE)))
));

const files = {
  "IconCompat.kt": `package androidx.core.graphics.drawable
class IconCompat { companion object { fun createWithBitmap(bitmap: android.graphics.Bitmap) = IconCompat() } }
`,
  "Uri.kt": `package android.net
data class Uri(private val value: String) { override fun toString() = value; companion object { fun parse(value: String) = Uri(value) } }
`,
  "Os.kt": `package android.os
object Build { object VERSION { var SDK_INT = 35 }; object VERSION_CODES { const val N = 24; const val O = 26 } }
class Bundle {
  private val longs = mutableMapOf<String, Long>()
  fun putLong(key: String, value: Long) { longs[key] = value }
  fun getLong(key: String, fallback: Long) = longs[key] ?: fallback
  fun putString(key: String, value: String?) {} ; fun putByteArray(key: String, value: ByteArray?) {}
  fun containsKey(key: String) = false; fun getInt(key: String) = 0
}
class Parcel { fun marshall() = ByteArray(0); fun recycle() {}; companion object { fun obtain() = Parcel() } }
`,
  "App.kt": `package android.app
import android.net.Uri
class Notification {
  var channelId: String? = null; var sound: Uri? = null; var defaults = 0; var isSilent = false
  var actions = 0; var title: CharSequence? = null; var text: CharSequence? = null; var flags = 0
  var callStyle = false; var onlyAlertOnce = false
  companion object { const val FLAG_INSISTENT = 4; const val FLAG_NO_CLEAR = 32 }
}
class PendingIntent
class NotificationChannel(val id: String, val name: CharSequence, val importance: Int) { fun setShowBadge(value: Boolean) {}; fun enableVibration(value: Boolean) {} }
class NotificationManager {
  val channels = mutableMapOf<String, NotificationChannel>()
  fun getNotificationChannel(id: String) = channels[id]
  fun createNotificationChannel(channel: NotificationChannel) { channels.putIfAbsent(channel.id, channel) }
  companion object { const val IMPORTANCE_HIGH = 4 }
}
`,
  "Content.kt": `package android.content
import android.app.NotificationManager
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
class Resources { fun getColor(id: Int, theme: Any?) = 0 }
class SharedPreferences {
  fun getString(key: String, fallback: String?): String? = fallback
  fun getLong(key: String, fallback: Long): Long = fallback
}
class Context {
  var presentedRing = false
  fun getSharedPreferences(name: String, mode: Int) = SharedPreferences()
  val packageName = "com.whisper.app"; val packageManager = PackageManager(); val applicationInfo = ApplicationInfo()
  val resources = Resources(); val manager = NotificationManager()
  fun getSystemService(name: String): Any = manager
  fun getString(id: Int) = "Fallback"
  companion object { const val NOTIFICATION_SERVICE = "notification"; const val MODE_PRIVATE = 0 }
}
`,
  "PackageManager.kt": `package android.content.pm
import android.os.Bundle
class ApplicationInfo { val metaData = Bundle(); val icon = 1 }
class PackageManager { fun getApplicationInfo(name: String, flags: Int) = ApplicationInfo(); companion object { const val GET_META_DATA = 1 } }
`,
  "Graphics.kt": `package android.graphics
import android.content.Resources
class Bitmap
object BitmapFactory { fun decodeResource(resources: Resources, id: Int): Bitmap? = null }
`,
  "Settings.kt": `package android.provider
import android.net.Uri
object Settings { object System { val DEFAULT_NOTIFICATION_URI = Uri.parse("content://settings/notification"); val DEFAULT_RINGTONE_URI = Uri.parse("content://settings/ringtone") } }
`,
  "Media.kt": `package android.media
object AudioManager { const val STREAM_RING = 2 }
`,
  "Log.kt": `package android.util
object Log { fun e(tag: String, message: String, error: Throwable? = null) = 0 }
`,
  "Annotation.kt": `package androidx.annotation
annotation class RequiresApi(val value: Int = 0, val api: Int = 0)
`,
  "Compat.kt": `package androidx.core.app
import android.app.Notification
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
object NotificationCompat {
  const val DEFAULT_SOUND = 1; const val DEFAULT_VIBRATE = 2; const val DEFAULT_ALL = -1
  const val PRIORITY_DEFAULT = 0; const val PRIORITY_HIGH = 1; const val PRIORITY_MAX = 2
  const val CATEGORY_CALL = "call"
  class BigTextStyle { fun bigText(text: CharSequence?) = this }
  class CallStyle { companion object {
    fun forIncomingCall(person: Person, decline: android.app.PendingIntent, answer: android.app.PendingIntent) = CallStyle()
  } }
  class Action { class Builder(icon: Int, title: CharSequence?, intent: Any) { fun addRemoteInput(input: RemoteInput) = this; fun build() = Action() } }
  class Builder {
    val output = Notification(); val extras = Bundle(); var color = 0
    constructor(context: Context)
    constructor(context: Context, channel: String) { output.channelId = channel }
    fun setSmallIcon(value: Int) = this; fun setPriority(value: Int) = this
    fun setAutoCancel(value: Boolean) = this; fun setOngoing(value: Boolean) = this
    fun setContentTitle(value: CharSequence?): Builder { output.title = value; return this }
    fun setContentText(value: CharSequence?): Builder { output.text = value; return this }
    fun setSubText(value: CharSequence?) = this
    fun setStyle(value: Any): Builder { if (value is CallStyle) { output.callStyle = true; output.actions = 2 }; return this }
    fun clearActions(): Builder { output.actions = 0; return this }
    fun setChannelId(value: String): Builder { output.channelId = value; return this }
    fun setOnlyAlertOnce(value: Boolean): Builder { output.onlyAlertOnce = value; return this }
    fun setNumber(value: Int) = this; fun addAction(action: Action): Builder { output.actions++; return this }
    fun setExtras(value: Bundle) = this; fun addExtras(value: Bundle) = this
    fun setContentIntent(value: Any) = this; fun setCategory(value: String) = this
    fun setFullScreenIntent(value: Any, high: Boolean) = this; fun setTimeoutAfter(value: Long) = this
    fun setLargeIcon(value: Bitmap?) = this; fun setSilent(value: Boolean): Builder { output.isSilent = value; return this }
    fun setDefaults(value: Int): Builder { output.defaults = value; return this }
    fun setSound(value: Uri?): Builder { output.sound = value; return this }
    fun setSound(value: Uri?, stream: Int): Builder { output.sound = value; return this }
    fun setVibrate(value: LongArray) = this
    fun build() = output
  }
}
class Person(val name: CharSequence) { class Builder {
  private var name: CharSequence = ""
  fun setName(value: CharSequence) = apply { name = value }
  fun setImportant(value: Boolean) = this
  fun setIcon(value: androidx.core.graphics.drawable.IconCompat) = this
  fun build() = Person(name)
} }
class RemoteInput { class Builder(key: String) { fun setLabel(value: CharSequence?) = this; fun build() = RemoteInput() } }
`,
  "R.kt": `package expo.modules.notifications
object R { object string { const val expo_notifications_fallback_channel_name = 1 } }
`,
  "Interfaces.kt": `package expo.modules.notifications.notifications.interfaces
import android.content.Context
import android.graphics.Bitmap
import expo.modules.notifications.notifications.enums.NotificationPriority
import expo.modules.notifications.notifications.model.NotificationBehaviorRecord
interface NotificationBuilder { fun setAllowedBehavior(behavior: NotificationBehaviorRecord?): NotificationBuilder; suspend fun build(): android.app.Notification }
interface NotificationTrigger { fun getNotificationChannel(): String? }
interface INotificationContent {
  val title: String?; val text: String?; val subText: String?; val badgeCount: Number?
  val shouldPlayDefaultSound: Boolean; val soundName: String?; val shouldUseDefaultVibrationPattern: Boolean
  val vibrationPattern: LongArray?; val body: Any?; val priority: NotificationPriority?; val color: Number?
  val isAutoDismiss: Boolean; val categoryId: String?; val isSticky: Boolean
  fun containsImage(): Boolean; suspend fun getImage(context: Context): Bitmap?
}
`,
  "Models.kt": `package expo.modules.notifications.notifications.model
import android.os.Parcel
import expo.modules.notifications.notifications.interfaces.INotificationContent
import expo.modules.notifications.notifications.interfaces.NotificationTrigger
import expo.modules.notifications.notifications.enums.NotificationPriority
import java.util.Date
class Notification(val notificationRequest: NotificationRequest, val originDate: Date = Date())
class NotificationRequest(val identifier: String, val trigger: NotificationTrigger?, val content: INotificationContent) { fun writeToParcel(parcel: Parcel, flags: Int) {} }
class NotificationBehaviorRecord(val shouldPlaySound: Boolean = true, val priorityOverride: NotificationPriority? = null, val shouldPresentAlert: Boolean = true)
open class NotificationAction(val identifier: String, val title: CharSequence?, val opensApp: Boolean)
class TextInputNotificationAction(identifier: String, title: CharSequence?, val placeholder: String?): NotificationAction(identifier, title, true)
class NotificationCategory(val actions: List<NotificationAction>)
object NotificationResponse { const val DEFAULT_ACTION_IDENTIFIER = "default" }
`,
  "Priority.kt": `package expo.modules.notifications.notifications.enums
enum class NotificationPriority(val nativeValue: Int) { DEFAULT(0), HIGH(1) }
`,
  "Trigger.kt": `package expo.modules.notifications.notifications.model.triggers
import expo.modules.notifications.notifications.interfaces.NotificationTrigger
class RemoteMessage(val data: Map<String, String>)
class FirebaseNotificationTrigger(val remoteMessage: RemoteMessage): NotificationTrigger { override fun getNotificationChannel() = remoteMessage.data["channelId"] }
`,
  "Managers.kt": `package expo.modules.notifications.notifications.channels.managers
import android.app.NotificationChannel
import android.content.Context
interface NotificationsChannelManager { fun getNotificationChannel(id: String): NotificationChannel? }
class AndroidXNotificationsChannelGroupManager(context: Context)
class AndroidXNotificationsChannelManager(private val context: Context, group: AndroidXNotificationsChannelGroupManager): NotificationsChannelManager {
  override fun getNotificationChannel(id: String) = context.manager.getNotificationChannel(id)
}
`,
  "SoundResolver.kt": `package expo.modules.notifications.notifications
import android.content.Context
import android.net.Uri
class SoundResolver(context: Context) { fun resolve(name: String?) = Uri.parse("android.resource://com.whisper.app/raw/" + name) }
`,
  "Service.kt": `package expo.modules.notifications.service
import android.content.Context
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationAction
class NotificationsService { companion object {
  const val USER_TEXT_RESPONSE_KEY = "text"
  fun createNotificationResponseIntent(context: Context, notification: Notification, action: NotificationAction) = android.app.PendingIntent()
} }
`,
  "Store.kt": `package expo.modules.notifications.service.delegates
import expo.modules.notifications.notifications.model.NotificationCategory
class SharedPreferencesNotificationCategoriesStore(val category: NotificationCategory? = null) { fun getNotificationCategory(id: String) = category }
`,
  "WhisperHelpers.kt": `package expo.modules.notifications.whisper
import android.content.Context
import androidx.core.app.NotificationCompat
object WhisperSoundChannels {
  fun forPush(context: Context, data: Map<String,String>, requested: String?) = resolve(context, requested ?: "messages_chime_v3")
  fun resolve(context: Context, id: String): String = if (android.os.Build.VERSION.SDK_INT >= 26 && context.manager.getNotificationChannel(id + "_soundfix1") != null) id + "_soundfix1" else id
  fun legacySoundKey(id: String?): String? = when (id) {
    "messages_ring_burst_v3" -> "ring_burst"; "messages_silent_v3" -> "silent"
    "messages_chime_v3" -> "whisper_chime"; "calls_ring_burst_v3" -> "ring_burst"; else -> null
  }
}
object WhisperIncomingCall {
  const val RING_WINDOW_MS = 30000L
  fun ensureChannel(context: Context) {}
  fun hasPresentedRing(context: Context, id: String) = context.presentedRing
  fun resolveChannel(context: Context) = "whisper_incoming_calls_v2"
  fun isRingingCall(data: Map<String, String>) = data["type"] == "call" && (data["action"] == null || data["action"] == "ring")
}
object WhisperIncomingCallActivity {
  const val DEADLINE_EXTRA = "whisper.call.deadline"
  fun pendingIntent(context: Context, id: String, name: String, deadlineAt: Long,
                    answer: android.app.PendingIntent, decline: android.app.PendingIntent) = android.app.PendingIntent()
}
object WhisperNotificationPolicy {
  const val RENDERER_VERSION = "${rendererVersion}"
  fun badgedAvatar(context: Context, bitmap: android.graphics.Bitmap) = bitmap
  fun fallbackAvatar(data: Map<String,String>) = android.graphics.Bitmap()
  fun applyContent(context: Context, id: String, category: String?, title: String?, text: String?, builder: NotificationCompat.Builder, data: Map<String,String> = emptyMap(), avatar: android.graphics.Bitmap? = null) = false
  fun hidesSender(context: Context, category: String?) = false
}
`,
  "BaseNotificationBuilder.kt": base,
  "ExpoNotificationBuilder.kt": builder,
  "BuilderMain.kt": `package test
import android.content.Context
import android.app.NotificationChannel
import android.os.Build
import expo.modules.notifications.notifications.interfaces.INotificationContent
import expo.modules.notifications.notifications.enums.NotificationPriority
import expo.modules.notifications.notifications.model.*
import expo.modules.notifications.notifications.model.triggers.*
import expo.modules.notifications.notifications.presentation.builders.ExpoNotificationBuilder
import expo.modules.notifications.service.delegates.SharedPreferencesNotificationCategoriesStore
import kotlin.coroutines.*

class Content(override val categoryId: String? = "whisper-message"): INotificationContent {
  override val title = "Sender"; override val text = "Visible text"; override val subText: String? = null
  override val badgeCount: Number? = null; override val shouldPlayDefaultSound = true; override val soundName: String? = null
  override val shouldUseDefaultVibrationPattern = true; override val vibrationPattern: LongArray? = null
  override val body: Any? = null; override val priority: NotificationPriority? = null; override val color: Number? = null
  override val isAutoDismiss = true; override val isSticky = false
  override fun containsImage() = false; override suspend fun getImage(context: Context) = null
}
fun <T> run(block: suspend () -> T): T {
  var value: Result<T>? = null
  block.startCoroutine(object: Continuation<T> { override val context = EmptyCoroutineContext; override fun resumeWith(result: Result<T>) { value = result } })
  return value!!.getOrThrow()
}
fun main() {
  val context = Context()
  val category = NotificationCategory(listOf(NotificationAction("view", "View", true), TextInputNotificationAction("reply", "Reply", "Message")))
  val store = SharedPreferencesNotificationCategoriesStore(category)
  fun build(id: String, type: String = "message", behavior: NotificationBehaviorRecord? = null, categoryId: String? = "whisper-message"): android.app.Notification {
    val data = mapOf("type" to type, "channelId" to id)
    val request = NotificationRequest("id", FirebaseNotificationTrigger(RemoteMessage(data)), Content(categoryId))
    val builder = ExpoNotificationBuilder(context, Notification(request), store)
    if (behavior != null) builder.setAllowedBehavior(behavior)
    return run { builder.build() }
  }
  Build.VERSION.SDK_INT = 35
  context.manager.createNotificationChannel(NotificationChannel("messages_ring_burst_v3", "Original", 4))
  context.manager.createNotificationChannel(NotificationChannel("messages_ring_burst_v3_soundfix1", "Repaired", 4))
  val routed = build("messages_ring_burst_v3")
  check(routed.channelId == "messages_ring_burst_v3_soundfix1")
  check(routed.title == "Sender" && routed.text == "Visible text" && routed.actions == 2)
  val fallback = build("missing_channel")
  check(fallback.channelId == "expo_notifications_fallback_notification_channel" && fallback.actions == 2)

  Build.VERSION.SDK_INT = 25
  val burst = build("messages_ring_burst_v3")
  check(burst.sound.toString() == "android.resource://com.whisper.app/raw/ring_burst")
  check((burst.defaults and androidx.core.app.NotificationCompat.DEFAULT_SOUND) == 0)
  check((burst.defaults and androidx.core.app.NotificationCompat.DEFAULT_VIBRATE) != 0)
  check(burst.actions == 2 && burst.title == "Sender")
  val silent = build("messages_silent_v3")
  check(silent.sound == null && (silent.defaults and androidx.core.app.NotificationCompat.DEFAULT_SOUND) == 0)
  check((silent.defaults and androidx.core.app.NotificationCompat.DEFAULT_VIBRATE) != 0)
  val muted = build("messages_ring_burst_v3", behavior = NotificationBehaviorRecord(shouldPlaySound = false))
  check(muted.isSilent && muted.sound == null)
  val unknown = build("other")
  check(unknown.defaults == androidx.core.app.NotificationCompat.DEFAULT_ALL)
  val ringing = build("calls_ring_burst_v3", type = "call", categoryId = "whisper-call")
  check(ringing.sound.toString() == "content://settings/ringtone")
  check(ringing.flags and android.app.Notification.FLAG_INSISTENT != 0)
  check(ringing.callStyle && !ringing.onlyAlertOnce && ringing.actions == 2)
  context.presentedRing = true
  val repeated = build("calls_ring_burst_v3", type = "call", categoryId = "whisper-call")
  check(repeated.onlyAlertOnce)
  println("PASS: stubbed JVM patched Expo builders: repaired/missing channels, Android 7 sounds and vibration, foreground mute, actions and ringing")
}
`,
};
const work = fs.mkdtempSync(path.join(os.tmpdir(), "whisper-sound-builder-jvm-"));
try {
  const sources = Object.entries(files).map(([name, content]) => { const target = path.join(work, name); fs.writeFileSync(target, content); return target; });
  const classes = path.join(work, "classes");
  const compile = spawnSync(kotlinc, [...sources, "-nowarn", "-d", classes], { env: { ...process.env, JAVA_HOME: javaHome }, encoding: "utf8", timeout: 120_000 });
  if (compile.error || compile.status !== 0) { process.stderr.write(compile.stderr || String(compile.error)); process.exitCode = 1; }
  else {
    const run = spawnSync(java, ["-cp", [classes, stdlib].join(path.delimiter), "test.BuilderMainKt"], { encoding: "utf8", timeout: 20_000 });
    if (run.stdout) process.stdout.write(run.stdout); if (run.stderr) process.stderr.write(run.stderr);
    if (run.error || run.status !== 0) process.exitCode = 1;
  }
} finally { fs.rmSync(work, { recursive: true, force: true }); }

