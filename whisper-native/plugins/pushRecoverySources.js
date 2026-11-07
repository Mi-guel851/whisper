const RENDERER_VERSION = require("./notificationRendererVersion");

module.exports = function pushRecoverySources(packageName) {
  return {
    WhisperPushRecovery: `package ${packageName}.push

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.UserManager
import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom
import java.util.UUID

/** Only a scoped installation lease is stored here, never Supabase auth tokens.
 * Credential-protected app storage remains inaccessible until the first unlock.
 * The device-protected store holds only an opt-in bit and numeric diagnostics. */
@androidx.annotation.Keep
object WhisperPushRecovery {
  private const val PREFS = "whisper-push-recovery"
  const val HEALTH = "whisper-push-health"
  private const val JOB_ID = 7412
  fun unlocked(context: Context): Boolean = Build.VERSION.SDK_INT < 24 ||
    (context.getSystemService(Context.USER_SERVICE) as UserManager).isUserUnlocked
  fun device(context: Context): Context = if (Build.VERSION.SDK_INT >= 24) context.createDeviceProtectedStorageContext() else context
  fun health(context: Context) = device(context).getSharedPreferences(HEALTH, Context.MODE_PRIVATE)
  fun event(context: Context, name: String) {
    health(context).edit().putLong(name, System.currentTimeMillis()).apply()
    Log.i("WhisperPush", name) // Fixed event names only; no identifiers/payloads.
  }
  fun enabledBeforeUnlock(context: Context): Boolean = health(context).getBoolean("enabled", false)
  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** Invoked by the notification module after Android accepts a call post. */
  @JvmStatic fun acknowledgeCallPosted(context: Context, callId: String) = callOperation(context, callId, false)
  @JvmStatic fun declineIncomingCall(context: Context, callId: String) = callOperation(context, callId, true)

  private fun callOperation(context: Context, callId: String, decline: Boolean) {
    if (!unlocked(context) || !runCatching { UUID.fromString(callId) }.isSuccess) return
    val prefs = prefs(context)
    val id: String; val secret: String; val endpoint: String; val key: String
    synchronized(this) {
      if (prefs.getString("state", "") != "ready") return
      id = prefs.getString("id", null) ?: return
      secret = prefs.getString("secret", null) ?: return
      endpoint = prefs.getString("endpoint", null) ?: return
      key = prefs.getString("key", null) ?: return
    }
    try {
      val connection = URL(endpoint + "/rest/v1/rpc/" + if (decline) "decline_installation_call" else "acknowledge_installation_call_ringing").openConnection() as HttpURLConnection
      try {
        connection.connectTimeout = 2000; connection.readTimeout = 2000
        connection.requestMethod = "POST"; connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json")
        connection.setRequestProperty("apikey", key)
        if (key.startsWith("eyJ")) connection.setRequestProperty("Authorization", "Bearer " + key)
        val body = JSONObject().put("p_installation_id", id).put("p_secret", secret).put("p_call_id", callId)
        synchronized(this) { if (prefs.getString("state", "") != "ready" || prefs.getString("secret", null) != secret) return }
        connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        if (connection.responseCode in 200..299 && connection.inputStream.bufferedReader().use { it.readText().trim() } == "true") event(context, if (decline) "callDeclinedAt" else "callReceiptAt")
      } finally { connection.disconnect() }
    } catch (_: Exception) { /* A receipt failure must not stop the ring. */ }
  }

  @Synchronized fun provision(context: Context, owner: String, endpoint: String, key: String): JSONObject {
    require(unlocked(context) && owner.isNotBlank() && key.isNotBlank())
    val url = URL(endpoint)
    require(url.protocol == "https" && url.userInfo == null && url.query == null && url.ref == null)
    val prefs = prefs(context)
    val reuse = prefs.getString("owner", null) == owner && prefs.getString("state", "") != "revoke" &&
      prefs.getString("endpoint", null) == endpoint && prefs.getString("secret", null) != null
    val id = if (reuse) prefs.getString("id", null) ?: UUID.randomUUID().toString() else UUID.randomUUID().toString()
    val secret = if (reuse) prefs.getString("secret", "")!! else {
      val bytes = ByteArray(32); SecureRandom().nextBytes(bytes)
      bytes.joinToString("") { "%02x".format(it.toInt() and 255) }
    }
    check(prefs.edit().putString("id", id).putString("owner", owner).putString("secret", secret)
      .putString("endpoint", endpoint.trimEnd('/')).putString("key", key)
      .putString("state", if (reuse) prefs.getString("state", "pending") else "pending").commit())
    return JSONObject().put("id", id).put("secret", secret)
  }
  @Synchronized fun activate(context: Context, owner: String, secret: String): Boolean {
    val prefs = prefs(context)
    if (prefs.getString("owner", null) != owner || prefs.getString("secret", null) != secret || prefs.getString("state", "") == "revoke") return false
    if (!prefs.edit().putString("state", "ready").putInt("failures", 0).commit()) return false
    health(context).edit().putBoolean("enabled", true).commit()
    schedule(context)
    return true
  }
  @Synchronized fun deactivate(context: Context) {
    health(context).edit().putBoolean("enabled", false).commit()
    if (!unlocked(context)) return
    prefs(context).edit().putString("state", "revoke").putInt("failures", 0).commit()
    schedule(context)
  }
  fun schedule(context: Context) {
    if (!unlocked(context)) return // USER_UNLOCKED will enqueue; no auth work in Direct Boot.
    val prefs = prefs(context)
    if (prefs.getString("state", "") !in listOf("ready", "revoke") || prefs.getString("secret", null) == null) return
    try {
      val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
      if (scheduler.getPendingJob(JOB_ID) != null) return
      val result = scheduler.schedule(JobInfo.Builder(JOB_ID, ComponentName(context, WhisperPushJob::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true)
        .setBackoffCriteria(30000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL).build())
      if (result == JobScheduler.RESULT_FAILURE) event(context, "recovery_schedule_failed")
    } catch (_: Exception) { event(context, "recovery_schedule_failed") }
  }
  /** A network job may rotate/revoke exactly this installation. It cannot read
   * messages, refresh an account session, or register another account's device. */
  fun recover(context: Context, token: () -> String): Boolean {
    if (!unlocked(context)) return false
    val prefs = prefs(context)
    val id: String; val secret: String; val state: String; val endpoint: String; val key: String
    synchronized(this) {
      id = prefs.getString("id", null) ?: return false
      secret = prefs.getString("secret", null) ?: return false
      state = prefs.getString("state", "") ?: ""
      endpoint = prefs.getString("endpoint", null) ?: return false
      key = prefs.getString("key", null) ?: return false
    }
    if (state != "ready" && state != "revoke") return false
    var retry = false
    try {
      val body = JSONObject().put("p_installation_id", id).put("p_secret", secret)
      val method = if (state == "revoke") "revoke_push_installation" else "rotate_push_installation_token"
      if (state == "ready") body.put("p_fcm_token", token())
      // Sign-out or an account switch may have won while Firebase resolved.
      synchronized(this) { if (prefs.getString("secret", null) != secret || prefs.getString("state", "") != state) return false }
      val connection = URL(endpoint + "/rest/v1/rpc/" + method).openConnection() as HttpURLConnection
      try {
        connection.connectTimeout = 7000; connection.readTimeout = 7000
        connection.requestMethod = "POST"; connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json")
        connection.setRequestProperty("apikey", key)
        // Supabase publishable keys are not JWTs. Legacy anon JWTs need both headers.
        if (key.startsWith("eyJ")) connection.setRequestProperty("Authorization", "Bearer " + key)
        connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        val code = connection.responseCode
        retry = code == 408 || code == 429 || code >= 500
        if (code in 400..499) {
          val errorCode = connection.errorStream?.bufferedReader()?.use { reader ->
            val chars = CharArray(8192)
            val length = reader.read(chars)
            if (length > 0) runCatching { JSONObject(String(chars, 0, length)).optString("code") }.getOrDefault("") else ""
          } ?: ""
          if (errorCode in setOf("55P03", "40P01", "40001", "57014")) retry = true
        }
        val accepted = code in 200..299 && connection.inputStream.bufferedReader().use { it.readText().trim() } == "true"
        if (accepted) {
          synchronized(this) {
            if (prefs.getString("secret", null) == secret && prefs.getString("state", "") == state) {
              val edit = prefs.edit().putInt("failures", 0)
              if (state == "revoke") edit.remove("secret").putString("state", "disabled")
              edit.commit()
            }
          }
          event(context, if (state == "revoke") "recovery_revoked" else "recovery_registered")
          return false
        }
        event(context, if (retry) "recovery_retry" else "recovery_rejected")
      } finally { connection.disconnect() }
    } catch (_: Exception) { retry = true; event(context, "recovery_retry") }
    synchronized(this) {
      if (prefs.getString("secret", null) != secret || prefs.getString("state", "") != state) return false
      val failures = prefs.getInt("failures", 0) + 1
      prefs.edit().putInt("failures", failures).apply()
      return retry && failures < 6
    }
  }
}
`,
    WhisperPushJob: `package ${packageName}.push
import android.app.job.JobParameters
import android.app.job.JobService
import android.os.Handler
import android.os.Looper
import com.google.android.gms.tasks.Tasks
import com.google.firebase.messaging.FirebaseMessaging
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class WhisperPushJob : JobService() {
  private val worker = Executors.newSingleThreadExecutor()
  @Volatile private var current: JobParameters? = null
  override fun onStartJob(params: JobParameters): Boolean {
    current = params
    val tokenVersion = WhisperPushRecovery.health(this).getLong("tokenVersion", 0L)
    worker.execute {
      val retry = WhisperPushRecovery.recover(this) {
        Tasks.await(FirebaseMessaging.getInstance().token, 10, TimeUnit.SECONDS)
      }
      Handler(Looper.getMainLooper()).post { if (current === params) {
        current = null
        jobFinished(params, retry || WhisperPushRecovery.health(this).getLong("tokenVersion", 0L) != tokenVersion)
      } }
    }
    return true
  }
  override fun onStopJob(params: JobParameters): Boolean { current = null; return true }
  override fun onDestroy() { worker.shutdownNow(); super.onDestroy() }
}
`,
    WhisperPushBootReceiver: `package ${packageName}.push
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class WhisperPushBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action !in setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_LOCKED_BOOT_COMPLETED, Intent.ACTION_USER_UNLOCKED, Intent.ACTION_MY_PACKAGE_REPLACED)) return
    WhisperPushRecovery.event(context, if (WhisperPushRecovery.unlocked(context)) "boot_unlocked" else "boot_locked")
    if (WhisperPushRecovery.unlocked(context)) { WhisperLockedPush.attachOpenAction(context); WhisperPushRecovery.schedule(context) }
  }
}
`,
    WhisperMessagingService: `package ${packageName}.push
import android.content.Intent
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

class WhisperMessagingService : ExpoFirebaseMessagingService() {
  /** Firebase otherwise auto-displays mixed notification+data pushes while the
   * app is backgrounded, bypassing every app sound, avatar and CallStyle patch.
   * Normalize at the SDK ingress so old backend payloads use our renderer too. */
  override fun handleIntent(intent: Intent) {
    val raw = intent.getStringExtra("type") ?: intent.getStringExtra("notification_type") ?: when (
      intent.getStringExtra("categoryId") ?: intent.getStringExtra("categoryIdentifier")) {
      "whisper-call" -> "call"; "whisper-message" -> "message"; "whisper-missed-call" -> "missed_call"; else -> null
    }
    val kind = when (raw) { "direct_message", "dm" -> "message"; "incoming_call" -> "call"; else -> raw }
    if (kind != null) intent.putExtra("type", kind)
    if (kind == "call_cancel") intent.putExtra("action", "cancel")
    if (kind == "message_read") intent.putExtra("action", "dismiss")
    if (intent.getStringExtra("gcm.n.e") == "1" || intent.getStringExtra("gcm.notification.e") == "1") {
      fun copy(target: String, vararg sources: String) {
        if (!intent.getStringExtra(target).isNullOrBlank()) return
        for (source in sources) {
          val value = intent.getStringExtra(source)
          if (!value.isNullOrBlank()) { intent.putExtra(target, value); return }
        }
      }
      copy("title", "gcm.n.title", "gcm.notification.title")
      copy("message", "body", "gcm.n.body", "gcm.notification.body")
      copy("image", "gcm.n.image", "gcm.notification.image", "senderAvatar", "sender_avatar")
      intent.removeExtra("gcm.n.e"); intent.removeExtra("gcm.notification.e")
    }
    super.handleIntent(intent)
  }
  override fun onMessageReceived(message: RemoteMessage) {
    WhisperPushRecovery.event(this, "receivedAt")
    WhisperPushRecovery.health(this).edit().putBoolean("priorityReduced", message.priority != message.originalPriority).apply()
    if (!WhisperPushRecovery.unlocked(this)) { WhisperLockedPush.present(this, message); return }
    // Expo's patched native delegate preserves privacy, actions and call cancellation.
    super.onMessageReceived(message)
  }
  override fun onNewToken(token: String) {
    WhisperPushRecovery.event(this, "tokenChangedAt")
    synchronized(WhisperPushRecovery) {
      val health = WhisperPushRecovery.health(this)
      health.edit().putLong("tokenVersion", health.getLong("tokenVersion", 0L) + 1).commit()
    }
    if (!WhisperPushRecovery.unlocked(this)) return
    WhisperPushRecovery.schedule(this)
    super.onNewToken(token)
  }
  override fun onDeletedMessages() {
    WhisperPushRecovery.event(this, "droppedAt")
    WhisperLockedPush.syncNotice(this)
    if (WhisperPushRecovery.unlocked(this)) { WhisperPushRecovery.schedule(this); super.onDeletedMessages() }
  }
}
`,
    WhisperLockedPush: `package ${packageName}.push
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.os.Build
import com.google.firebase.messaging.RemoteMessage

/** No credential-protected files, sender names, bodies, auth, or JS before unlock.
 * Calls before first unlock are generic alerts; answering requires unlocking. */
object WhisperLockedPush {
  private const val CHANNEL = "whisper_before_first_unlock_v1"
  private const val ID = 7413
  fun present(context: Context, message: RemoteMessage) {
    if (!WhisperPushRecovery.enabledBeforeUnlock(context)) return
    if (message.data["action"] in setOf("cancel", "dismiss") || message.data["type"] in setOf("call_cancel", "message_read")) return
    if (message.data["type"] !in setOf("message", "call", "missed_call", "friend_request", "whisper", "feed", "coins")) return
    // A late call must not be presented as a fresh invitation.
    if (message.data["type"] == "call" && message.sentTime > 0 && System.currentTimeMillis() - message.sentTime >= 30000) return
    notify(context, "New activity. Unlock your phone and open Whisper to view it.")
  }
  fun syncNotice(context: Context) {
    if (WhisperPushRecovery.enabledBeforeUnlock(context)) notify(context, "Some alerts need to sync. Open Whisper to refresh.")
  }
  private fun notify(context: Context, text: String) {
    try {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled()) return
      if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(NotificationChannel(CHANNEL, "Alerts before first unlock", NotificationManager.IMPORTANCE_HIGH))
      val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else Notification.Builder(context)
      val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      builder.setSmallIcon(if (icon != 0) icon else android.R.drawable.ic_dialog_email)
        .setContentTitle("Whisper").setContentText(text)
        .setVisibility(Notification.VISIBILITY_PUBLIC).setAutoCancel(true).setOnlyAlertOnce(false)
      if (WhisperPushRecovery.unlocked(context)) openIntent(context)?.let { builder.setContentIntent(it) }
      if (Build.VERSION.SDK_INT >= 26) builder.setTimeoutAfter(86400000L)
      manager.notify(ID, builder.build())
      WhisperPushRecovery.event(context, "lockedPostAt")
    } catch (_: Exception) { WhisperPushRecovery.event(context, "postFailedAt") }
  }
  private fun openIntent(context: Context): PendingIntent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    return PendingIntent.getActivity(context, ID, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }
  fun attachOpenAction(context: Context) {
    if (!WhisperPushRecovery.unlocked(context)) return
    try {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val shown = manager.activeNotifications.firstOrNull { it.id == ID }?.notification ?: return
      val intent = openIntent(context) ?: return
      val updated = Notification.Builder.recoverBuilder(context, shown).setContentIntent(intent).setOnlyAlertOnce(true).build()
      manager.notify(ID, updated)
    } catch (_: Exception) { /* The generic row can still be dismissed. */ }
  }
  fun dismiss(context: Context) { (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(ID) }
}
`,
    WhisperPushPackage: `package ${packageName}.push
import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationManagerCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager

private const val WHISPER_NOTIFICATION_RENDERER_VERSION = "${RENDERER_VERSION}"

class WhisperPushModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "WhisperPushRecovery"
  @ReactMethod fun provision(owner: String, endpoint: String, key: String, promise: Promise) {
    try {
      val lease = WhisperPushRecovery.provision(context, owner, endpoint, key)
      val result = Arguments.createMap(); result.putString("id", lease.getString("id")); result.putString("secret", lease.getString("secret"))
      promise.resolve(result)
    } catch (_: Exception) { promise.reject("push_recovery_unavailable", "Background registration is unavailable") }
  }
  @ReactMethod fun activate(owner: String, secret: String, promise: Promise) { promise.resolve(WhisperPushRecovery.activate(context, owner, secret)) }
  @ReactMethod fun deactivate() { WhisperPushRecovery.deactivate(context); WhisperLockedPush.dismiss(context) }
  @ReactMethod fun dismissLockedAlert() { WhisperLockedPush.dismiss(context) }
  @ReactMethod fun status(promise: Promise) {
    try {
      val result = Arguments.createMap()
      val health = WhisperPushRecovery.health(context)
      result.putString("rendererVersion", WHISPER_NOTIFICATION_RENDERER_VERSION)
      result.putBoolean("notificationsEnabled", NotificationManagerCompat.from(context).areNotificationsEnabled())
      result.putBoolean("backgroundRestricted", Build.VERSION.SDK_INT >= 28 && (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).isBackgroundRestricted)
      result.putBoolean("batteryExempt", (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(context.packageName))
      result.putBoolean("recoveryReady", health.getBoolean("enabled", false))
      result.putBoolean("priorityReduced", health.getBoolean("priorityReduced", false))
      for (name in listOf("receivedAt", "postRequestedAt", "postFailedAt", "tokenChangedAt", "boot_locked", "boot_unlocked", "recovery_registered", "recovery_rejected", "droppedAt")) result.putDouble(name, health.getLong(name, 0L).toDouble())
      promise.resolve(result)
    } catch (_: Exception) { promise.resolve(null) }
  }
}
class WhisperPushPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(WhisperPushModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
`,
  };
};

