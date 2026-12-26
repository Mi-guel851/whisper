package expo.modules.notifications.whisper

import android.app.Notification
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/** Keeps the alerting CallStyle notification alive. No React runtime, microphone, socket or sticky restart. */
@androidx.annotation.Keep
class WhisperIncomingCallService : Service() {
  companion object {
    const val ID_EXTRA = "whisper.call.native.id"
    const val SERVICE_ID = 7415
    private const val NOTIFICATION_EXTRA = "whisper.call.notification"
    private const val STOPPED = "whisper-call-stopped"
    private const val START = "whisper.call.RING"
    private var running: WhisperIncomingCallService? = null

    private fun stopped(context: Context, id: String): Boolean =
      context.getSharedPreferences(STOPPED, Context.MODE_PRIVATE).getLong(id, 0L) > System.currentTimeMillis()

    /** Controls win over delayed pushes/queued service starts, including process recreation. */
    @Synchronized fun stop(context: Context, id: String) {
      if (id.isBlank()) return
      val prefs = context.getSharedPreferences(STOPPED, Context.MODE_PRIVATE)
      val now = System.currentTimeMillis()
      val edit = prefs.edit()
      prefs.all.entries.sortedByDescending { (it.value as? Long) ?: 0L }.forEachIndexed { index, row ->
        if (index >= 63 || ((row.value as? Long) ?: 0L) <= now) edit.remove(row.key)
      }
      edit.putLong(id, now + 600000L).commit()
      // Ring cleanup retires only a still-ringing call (see retireRing): an
      // answered call keeps CONNECTING/connected in the native record until
      // JS reports the real ending, and a DECLINED/CANCELLED/MISSED record is
      // already terminal and untouched here.
      WhisperCallStateMachine.retireRing(context, id, WhisperCallStateMachine.State.ENDED)
      Handler(Looper.getMainLooper()).post { running?.takeIf { it.callId == id }?.finishRing() }
    }

    fun stopAll(context: Context) {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.activeNotifications.forEach { row ->
        row.notification.extras.getString(ID_EXTRA)?.let { stop(context, it) }
      }
      Handler(Looper.getMainLooper()).post { running?.let { stop(context, it.callId); it.finishRing() } }
    }

    /** Returns true when the native service owns (or intentionally drops) this call. */
    fun present(context: Context, id: String, notification: Notification): Boolean {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
      if (notification.category != Notification.CATEGORY_CALL ||
          !notification.extras.containsKey(WhisperIncomingCallActivity.DEADLINE_EXTRA)) return false
      if (stopped(context, id) || !WhisperNotificationPolicy.isSignedIn(context) ||
          notification.extras.getLong(WhisperIncomingCallActivity.DEADLINE_EXTRA) <= System.currentTimeMillis()) return true
      val manager = NotificationManagerCompat.from(context)
      if (!manager.areNotificationsEnabled() || manager.getNotificationChannel(notification.channelId)?.importance == NotificationManager.IMPORTANCE_NONE) return true
      // The native state machine is the gate: a duplicate, an already-answered
      // or an already-ended call id never starts a second ring, and the
      // earliest deadline always wins. False means "owned, intentionally
      // not ringing" — the insistent-row fallback must not be posted either.
      if (!WhisperCallStateMachine.onRingPresent(context, id, notification.extras.getLong(WhisperIncomingCallActivity.DEADLINE_EXTRA))) return true
      notification.extras.putString(ID_EXTRA, id)
      return try {
        val intent = Intent(context, WhisperIncomingCallService::class.java).setAction(START)
          .putExtra(ID_EXTRA, id).putExtra(NOTIFICATION_EXTRA, notification)
        ContextCompat.startForegroundService(context, intent)
        true
      } catch (_: Exception) {
        // Android can reject background starts. Retain the insistent channel-owned ring.
        Log.w("WhisperCall", "native_start_denied")
        false
      }
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private var callId = ""
  private var expiresElapsed = 0L
  private var finishing = false
  private val tick = object : Runnable {
    override fun run() {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val present = runCatching {
        manager.activeNotifications.any { it.id == SERVICE_ID && it.notification.extras.getString(ID_EXTRA) == callId }
      }.getOrDefault(false)
      val expired = SystemClock.elapsedRealtime() >= expiresElapsed
      if (stopped(this@WhisperIncomingCallService, callId) || expired ||
          !WhisperNotificationPolicy.isSignedIn(this@WhisperIncomingCallService) || !present) {
        // An unanswered ring that runs out its deadline is MISSED; every other
        // retirement of a ringing call is a plain end. retireRing only ever
        // retires a still-RINGING call, so an answered call (CONNECTING+) and
        // an already-terminal record (DECLINED/CANCELLED) are untouched here.
        finishRing(if (expired) WhisperCallStateMachine.State.MISSED else WhisperCallStateMachine.State.ENDED)
        return
      }
      handler.postDelayed(this, 250L)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  @Suppress("DEPRECATION")
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val id = intent?.getStringExtra(ID_EXTRA).orEmpty()
    val supplied = intent?.getParcelableExtra<Notification>(NOTIFICATION_EXTRA)
    if (id.isBlank() || supplied == null) { finishRing(); return START_NOT_STICKY }
    if (callId.isNotBlank() && !finishing) {
      // Duplicate delivery never extends the original deadline or replaces
      // the one alert this service owns.
      return START_NOT_STICKY
    }
    finishing = false
    callId = id
    val remaining = (supplied.extras.getLong(WhisperIncomingCallActivity.DEADLINE_EXTRA) - System.currentTimeMillis())
      .coerceIn(0L, WhisperIncomingCall.RING_WINDOW_MS)
    if (remaining <= 0L || stopped(this, id) || !WhisperNotificationPolicy.isSignedIn(this)) {
      finishRing(); return START_NOT_STICKY
    }
    val incoming = NotificationCompat.Builder(this, supplied)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()
    try {
      // Promote the real CallStyle alert immediately. A silent foreground copy
      // only appears in the shade and suppresses Android's heads-up call banner.
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(SERVICE_ID, incoming, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL)
      else startForeground(SERVICE_ID, incoming)
    } catch (_: Exception) {
      Log.w("WhisperCall", "native_foreground_denied")
      if (!stopped(this, id) && remaining > 0L && WhisperNotificationPolicy.isSignedIn(this)) {
        runCatching { NotificationManagerCompat.from(this).notify(id, 0, supplied) }
      }
      stopSelf(); return START_NOT_STICKY
    }
    running = this
    if (remaining <= 0L || stopped(this, id) || !WhisperNotificationPolicy.isSignedIn(this)) {
      finishRing(); return START_NOT_STICKY
    }
    expiresElapsed = SystemClock.elapsedRealtime() + remaining
    // Retire an older generic/legacy row for this same call, without cancelling this service.
    NotificationManagerCompat.from(this).cancel(id, 0)
    handler.postDelayed(tick, 250L)
    // This scoped receipt reports actual native presentation, not merely a queued push.
    Thread({ runCatching {
      Class.forName(packageName + ".push.WhisperPushRecovery")
        .getMethod("acknowledgeCallPosted", Context::class.java, String::class.java)
        .invoke(null, this, id)
    } }, "whisper-call-receipt").start()
    return START_NOT_STICKY
  }

  private fun finishRing(terminal: WhisperCallStateMachine.State = WhisperCallStateMachine.State.ENDED) {
    if (finishing) return
    finishing = true
    if (callId.isNotBlank()) {
      WhisperCallStateMachine.retireRing(this, callId, terminal)
      stop(this, callId)
    }
    handler.removeCallbacksAndMessages(null)
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    if (running === this) running = null
    handler.removeCallbacksAndMessages(null)
    super.onDestroy()
  }
}
