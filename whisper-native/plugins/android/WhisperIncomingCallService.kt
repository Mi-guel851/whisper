package expo.modules.notifications.whisper

import android.app.Notification
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioFocusRequest
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/** One bounded native ring. No React runtime, microphone, socket or sticky restart. */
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
  private var focus: AudioFocusRequest? = null
  private var player: MediaPlayer? = null
  private var vibrator: Vibrator? = null
  private var audioAttempted = false
  private var vibrating = false
  private var channelId = ""
  private var finishing = false
  private val tick = object : Runnable {
    override fun run() {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val present = runCatching {
        manager.activeNotifications.any { it.id == SERVICE_ID && it.notification.extras.getString(ID_EXTRA) == callId }
      }.getOrDefault(false)
      if (stopped(this@WhisperIncomingCallService, callId) || SystemClock.elapsedRealtime() >= expiresElapsed ||
          !WhisperNotificationPolicy.isSignedIn(this@WhisperIncomingCallService) || !present) {
        finishRing(); return
      }
      runCatching { updateAudio() }.onFailure { releaseSound(); vibrator?.cancel() }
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
      // Duplicate delivery never extends the original deadline or restarts audio.
      // One incoming call at a time: another invite must not replace this owner.
      return START_NOT_STICKY
    }
    finishing = false
    audioAttempted = false
    callId = id
    channelId = supplied.channelId
    val remaining = (supplied.extras.getLong(WhisperIncomingCallActivity.DEADLINE_EXTRA) - System.currentTimeMillis())
      .coerceIn(0L, WhisperIncomingCall.RING_WINDOW_MS)
    if (remaining <= 0L || stopped(this, id) || !WhisperNotificationPolicy.isSignedIn(this)) {
      finishRing(); return START_NOT_STICKY
    }
    val quiet = NotificationCompat.Builder(this, supplied).setSilent(true).build().apply {
      this.flags = this.flags and Notification.FLAG_INSISTENT.inv()
    }
    try {
      // Promote first, before audio or networking; no while-in-use microphone permission.
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(SERVICE_ID, quiet, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL)
      else startForeground(SERVICE_ID, quiet)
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
    runCatching { updateAudio() }.onFailure { releaseSound(); vibrator?.cancel() }
    handler.postDelayed(tick, 250L)
    // This scoped receipt reports actual native presentation, not merely a queued push.
    Thread({ runCatching {
      Class.forName(packageName + ".push.WhisperPushRecovery")
        .getMethod("acknowledgeCallPosted", Context::class.java, String::class.java)
        .invoke(null, this, id)
    } }, "whisper-call-receipt").start()
    return START_NOT_STICKY
  }

  @Suppress("DEPRECATION")
  private fun updateAudio() {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val audio = getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val channel = manager.getNotificationChannel(channelId)
    // Preserve channel/app blocking and explicit channel silence. Never request DND bypass.
    val allowed = NotificationManagerCompat.from(this).areNotificationsEnabled() &&
      channel != null && channel.importance != NotificationManager.IMPORTANCE_NONE &&
      (manager.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL || channel.canBypassDnd()) &&
      audio.ringerMode != AudioManager.RINGER_MODE_SILENT &&
      audio.mode != AudioManager.MODE_IN_CALL && audio.mode != AudioManager.MODE_IN_COMMUNICATION
    val sound = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && channel?.hasUserSetSound() == true) channel.sound else Settings.System.DEFAULT_RINGTONE_URI
    if (!allowed || audio.ringerMode != AudioManager.RINGER_MODE_NORMAL || sound == null || audio.getStreamVolume(AudioManager.STREAM_RING) == 0) {
      if (player != null) { releaseSound(); audioAttempted = false }
    } else if (!audioAttempted) {
      audioAttempted = true
      run audioStart@{
      val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
      val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes).setAcceptsDelayedFocusGain(false)
        .setOnAudioFocusChangeListener { change ->
          if (change < 0) releaseSound()
        }.build()
      if (audio.requestAudioFocus(request) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return@audioStart
      focus = request
      val next = MediaPlayer()
      player = next
      try {
        next.setAudioAttributes(attributes)
        next.setDataSource(this, sound)
        next.isLooping = true
        next.setOnPreparedListener { ready ->
          if (player === ready && !finishing) runCatching { ready.start() }.onFailure {
            releaseSound(); Log.w("WhisperCall", "ringtone_start_denied")
          }
        }
        next.setOnErrorListener { failed, _, _ -> if (player === failed) releaseSound(); true }
        next.prepareAsync()
      } catch (_: Exception) { releaseSound(); Log.w("WhisperCall", "ringtone_unavailable") }
      }
    }
    val shouldVibrate = allowed && channel?.shouldVibrate() == true
    if (shouldVibrate && !vibrating) {
      vibrator = getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      val pattern = longArrayOf(0, 1000, 1000)
      runCatching { vibrator?.vibrate(VibrationEffect.createWaveform(pattern, 0)) }
      vibrating = true
    } else if (!shouldVibrate && vibrating) {
      vibrator?.cancel(); vibrating = false
    }
  }

  private fun releaseSound() {
    player?.release(); player = null
    focus?.let { request ->
      (getSystemService(Context.AUDIO_SERVICE) as AudioManager).abandonAudioFocusRequest(request)
    }
    focus = null
  }

  private fun finishRing() {
    if (finishing) return
    finishing = true
    if (callId.isNotBlank()) stop(this, callId)
    handler.removeCallbacksAndMessages(null)
    releaseSound()
    vibrator?.cancel(); vibrating = false
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    if (running === this) running = null
    handler.removeCallbacksAndMessages(null)
    releaseSound()
    vibrator?.cancel()
    super.onDestroy()
  }
}
