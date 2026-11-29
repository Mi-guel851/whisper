#!/usr/bin/env node
/*
 * Optional HOST-JVM checks of the exact Kotlin emitted by the config plugin.
 * They use small Android/Firebase stubs: this is NOT an Android SDK build or a
 * substitute for device tests. Set JAVA_HOME and KOTLIN_HOME to a JRE/JDK and
 * Kotlin compiler; see docs/ANDROID-FCM-AUDIT-2026-10-29.md.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const plugin = require("../plugins/withWhisperNotifications.js");
const javaHome = process.env.JAVA_HOME;
const kotlinHome = process.env.KOTLIN_HOME;
if (!javaHome || !kotlinHome) {
  console.error("Set JAVA_HOME and KOTLIN_HOME to run the optional stubbed JVM checks.");
  process.exit(2);
}
const java = path.join(javaHome, "bin", "java");
const kotlinc = path.join(kotlinHome, "bin", "kotlinc");
const kotlinLib = path.join(kotlinHome, "lib");
const coroutines = path.join(kotlinLib, "kotlinx-coroutines-core-jvm.jar");
for (const required of [java, kotlinc, coroutines]) {
  if (!fs.existsSync(required)) throw new Error(`Missing test prerequisite: ${required}`);
}
const sdkRoot = path.dirname(require.resolve("expo-notifications/package.json"));
const sdkPresentation = fs.readFileSync(path.join(sdkRoot, plugin.PRESENTATION_FILE), "utf8");
const presentation = plugin.patchPresentationSource(sdkPresentation);
const begin = presentation.indexOf("    // WHISPER_PRESENT_INSIDE_BROADCAST");
const end = presentation.indexOf("\n  }\n\n  private fun getNotificationSoundUri", begin);
if (begin < 0 || end < begin) throw new Error("Could not locate the patched presentation block");
const presentationBlock = presentation.slice(begin, end);

const files = {
  "Context.kt": `package android.content
class SharedPreferences {
  fun edit() = Editor()
  class Editor { fun putLong(key: String, value: Long) = this; fun apply() {} }
}
class Context {
  val packageName = "com.whisper.app"
  fun createDeviceProtectedStorageContext() = this
  fun getSharedPreferences(name: String, mode: Int) = SharedPreferences()
  companion object { const val MODE_PRIVATE = 0 }
}
`,
  "AndroidNotifications.kt": `package android.app
class Notification(val channelId: String = "messages")
class NotificationManager { companion object { const val IMPORTANCE_NONE = 0 } }
`,
  "Bitmap.kt": `package android.graphics
import java.io.InputStream
class Bitmap
object BitmapFactory { fun decodeStream(input: InputStream): Bitmap? = if (input.read() < 0) null else Bitmap() }
`,
  "Uri.kt": `package android.net
class Uri private constructor(private val value: String) {
  val scheme: String? get() = java.net.URI(value).scheme
  val host: String? get() = java.net.URI(value).host
  val path: String? get() = java.net.URI(value).path
  fun buildUpon() = Builder(value)
  class Builder(private var value: String) {
    fun path(path: String): Builder {
      val uri = java.net.URI(value)
      value = java.net.URI(uri.scheme, uri.authority, path, uri.query, uri.fragment).toString()
      return this
    }
    fun appendQueryParameter(key: String, field: String): Builder {
      val encoded = java.net.URLEncoder.encode(field, "UTF-8").replace("+", "%20")
      value += (if (value.contains("?")) "&" else "?") + key + "=" + encoded
      return this
    }
    fun build() = parse(value)
  }
  override fun toString() = value
  companion object { fun parse(value: String) = Uri(value) }
}
`,
  "Build.kt": `package android.os
object Build {
  object VERSION { const val SDK_INT = 35 }
  object VERSION_CODES { const val O = 26 }
}
`,
  "Log.kt": `package android.util
import java.util.Collections
object Log {
  val messages: MutableList<String> = Collections.synchronizedList(mutableListOf())
  fun i(tag: String, message: String): Int { messages.add(tag + ":" + message); return 0 }
  fun w(tag: String, message: String): Int { messages.add(tag + ":" + message); return 0 }
}
`,
  "Manager.kt": `package androidx.core.app
import android.content.Context
import android.app.Notification
import java.util.concurrent.atomic.AtomicInteger
class NotificationManagerCompat {
  class Channel(val importance: Int)
  companion object {
    val posts = AtomicInteger(0)
    @Volatile var failStatus = false
    fun from(context: Context): NotificationManagerCompat = NotificationManagerCompat()
  }
  fun getNotificationChannel(id: String): Channel? = Channel(4)
  fun areNotificationsEnabled(): Boolean {
    if (failStatus) throw SecurityException("status unavailable")
    return true
  }
  fun notify(tag: String, id: Int, notification: Notification) { posts.incrementAndGet() }
}
`,
  "Firebase.kt": `package com.google.firebase.messaging
class RemoteMessage(
  val data: Map<String, String>,
  val messageId: String?,
  val notification: Any?,
  val priority: Int,
  val originalPriority: Int = priority
)
`,
  "ExpoNotification.kt": `package expo.modules.notifications.notifications.model
class Body { fun optString(key: String): String = "" }
class Content(val body: Body? = null, val categoryId: String? = null)
class NotificationRequest(val identifier: String, val trigger: Any?, val content: Content = Content())
class Notification(val notificationRequest: NotificationRequest)
`,
  "ExpoTrigger.kt": `package expo.modules.notifications.notifications.model.triggers
import com.google.firebase.messaging.RemoteMessage
class FirebaseNotificationTrigger(val remoteMessage: RemoteMessage)
`,
  "Policy.kt": `package expo.modules.notifications.whisper
import android.content.Context
object WhisperNotificationPolicy {
  @Volatile var signedIn = true
  fun isSignedIn(context: Context): Boolean = signedIn
}
`,
  "CallService.kt": `package expo.modules.notifications.whisper
import android.content.Context
object WhisperIncomingCall { fun isRingingCall(data: Map<String,String>, channel: String? = null) = data["type"] == "call" }
object WhisperIncomingCallService { fun present(context: Context, id: String, notification: android.app.Notification) = false }
`,
  "WhisperNotificationReliability.kt": plugin.WHISPER_RELIABILITY_KOTLIN,
  "Presentation.kt": `package test
import android.content.Context
import androidx.core.app.NotificationManagerCompat
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import java.util.concurrent.CountDownLatch
class Presentation(val context: Context) {
  @Volatile var delayMs = 0L
  @Volatile var fail = false
  @Volatile var started = CountDownLatch(1)
  suspend fun createNotification(notification: Notification, behavior: Any?): android.app.Notification {
    started.countDown()
    delay(delayMs)
    if (fail) throw IllegalStateException("do not log this body")
    return android.app.Notification()
  }
  fun getNotifyId(request: NotificationRequest) = 0
  fun presentNotification(notification: Notification, behavior: Any?) {
${presentationBlock}
  }
}
`,
  "Main.kt": `package test
import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.RemoteMessage
import com.sun.net.httpserver.HttpServer
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger
import expo.modules.notifications.whisper.WhisperNotificationPolicy
import expo.modules.notifications.whisper.WhisperNotificationReliability
import java.net.InetSocketAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

fun main() {
  val secret = "private-message-and-token"
  val message = RemoteMessage(mapOf("type" to "message", "body" to secret, "token" to secret), "id\\nunsafe", null, 1)
  val remote = Notification(NotificationRequest("chat-tag", FirebaseNotificationTrigger(message)))
  val context = Context()
  val presentation = Presentation(context)
  WhisperNotificationReliability.received(message)
  presentation.delayMs = 180
  val startedAt = System.nanoTime()
  presentation.presentNotification(remote, null)
  check(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt) >= 150) { "remote presentation returned before its post" }
  check(NotificationManagerCompat.posts.get() == 1) { "remote presentation did not post exactly once" }

  presentation.delayMs = 250
  presentation.started = CountDownLatch(1)
  val pending = thread { presentation.presentNotification(remote, null) }
  check(presentation.started.await(1, TimeUnit.SECONDS))
  WhisperNotificationPolicy.signedIn = false
  pending.join(2_000)
  check(!pending.isAlive && NotificationManagerCompat.posts.get() == 1) { "sign-out during construction still posted" }
  WhisperNotificationPolicy.signedIn = true

  presentation.delayMs = 0
  NotificationManagerCompat.failStatus = true
  presentation.presentNotification(remote, null)
  check(NotificationManagerCompat.posts.get() == 2) { "diagnostic failure changed the post" }
  check(Log.messages.any { it.contains("app_enabled=unknown channel_enabled=unknown") })
  NotificationManagerCompat.failStatus = false
  presentation.fail = true
  try { presentation.presentNotification(remote, null); error("expected builder failure") }
  catch (_: IllegalStateException) { }
  check(Log.messages.any { it.contains("post_failed") })
  check(Log.messages.none { it.contains(secret) || it.contains("do not log this body") }) { "diagnostics leaked content" }

  val arrived = CountDownLatch(2)
  val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
  val serverPool = Executors.newCachedThreadPool { runnable -> Thread(runnable).apply { isDaemon = true } }
  server.executor = serverPool
  server.createContext("/fast") { exchange ->
    val bytes = byteArrayOf(1, 2, 3)
    exchange.sendResponseHeaders(200, bytes.size.toLong())
    exchange.responseBody.use { it.write(bytes) }
  }
  server.createContext("/slow") { exchange ->
    arrived.countDown()
    Thread.sleep(2_500)
    try { exchange.sendResponseHeaders(200, 1); exchange.responseBody.use { it.write(1) } } catch (_: Exception) { }
  }
  server.start()
  val base = "http://127.0.0.1:" + server.address.port
  try {
    check(WhisperNotificationReliability.avatarUri(mapOf("senderAvatar" to "https://api.dicebear.com/9.x/micah/svg?seed=a"))?.toString() == "https://api.dicebear.com/9.x/micah/png?seed=a")
    check(WhisperNotificationReliability.avatarUri(emptyMap()) == null)
    val reconstructed = WhisperNotificationReliability.avatarUri(mapOf("sender_id" to "alice"))?.toString().orEmpty()
    check(reconstructed == "https://api.dicebear.com/9.x/micah/png?size=160&seed=alice")
    check(WhisperNotificationReliability.loadImage(Uri.parse(base + "/fast")) != null) { "fast image failed" }
    check(WhisperNotificationReliability.loadImage(Uri.parse("content://not-network")) == null)
    check(WhisperNotificationReliability.loadImage(Uri.parse(base + "/missing")) == null)
    val clients = Executors.newFixedThreadPool(2)
    val slowStart = System.nanoTime()
    val a = clients.submit<android.graphics.Bitmap?> { WhisperNotificationReliability.loadImage(Uri.parse(base + "/slow")) }
    val b = clients.submit<android.graphics.Bitmap?> { WhisperNotificationReliability.loadImage(Uri.parse(base + "/slow")) }
    check(arrived.await(2, TimeUnit.SECONDS)) { "slow image requests did not start" }
    val thirdStart = System.nanoTime()
    check(WhisperNotificationReliability.loadImage(Uri.parse(base + "/slow")) == null) { "pool accepted an unbounded third job" }
    check(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - thirdStart) < 500) { "saturated pool blocked" }
    check(a.get(3, TimeUnit.SECONDS) == null && b.get(3, TimeUnit.SECONDS) == null)
    check(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - slowStart) < 2_200) { "slow avatars held presentation too long" }
    clients.shutdownNow()
  } finally {
    server.stop(0)
    serverPool.shutdownNow()
  }
  println("PASS: stubbed JVM remote post lifetime, signed-out recheck, diagnostic privacy/failure, and bounded image fallback")
}
`,
};

const work = fs.mkdtempSync(path.join(os.tmpdir(), "whisper-push-jvm-"));
try {
  const sources = Object.entries(files).map(([name, content]) => {
    const target = path.join(work, name);
    fs.writeFileSync(target, content);
    return target;
  });
  const classes = path.join(work, "classes");
  const compile = spawnSync(kotlinc, [...sources, "-cp", coroutines, "-d", classes], {
    env: { ...process.env, JAVA_HOME: javaHome }, encoding: "utf8", timeout: 120_000,
  });
  if (compile.error || compile.status !== 0) {
    process.stderr.write(compile.stderr || String(compile.error));
    process.exitCode = 1;
  } else {
    const cp = [classes, path.join(kotlinLib, "kotlin-stdlib.jar"), coroutines].join(path.delimiter);
    const run = spawnSync(java, ["-cp", cp, "test.MainKt"], { encoding: "utf8", timeout: 20_000 });
    if (run.stdout) process.stdout.write(run.stdout);
    if (run.stderr) process.stderr.write(run.stderr);
    if (run.error || run.status !== 0) process.exitCode = 1;
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}

