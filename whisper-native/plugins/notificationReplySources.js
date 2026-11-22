/** A bounded foreground worker for Android RemoteInput; never starts an Activity. */
module.exports = packageName => `package ${packageName}.calls

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationCompat
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import java.util.UUID

@androidx.annotation.Keep
object WhisperNotificationReply {
  @JvmStatic fun dispatch(context: Context, response: Bundle): Boolean {
    if (response.getString("actionIdentifier") != "whisper-message-reply") return false
    val text = response.getString("userText") ?: return false
    if (text.isBlank() || text.length > 2000) return false
    return try {
      val intent = Intent(context, WhisperNotificationReplyService::class.java)
        .putExtra("response", response).putExtra("replyId", UUID.randomUUID().toString())
      if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
      true
    } catch (_: RuntimeException) { false }
  }
}

class WhisperNotificationReplyService : HeadlessJsTaskService() {
  private val deadline = Handler(Looper.getMainLooper())
  private val expire = Runnable { stopSelf() }
  override fun onCreate() {
    super.onCreate()
    deadline.postDelayed(expire, 40000L)
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(
      NotificationChannel("whisper_reply_worker", "Sending replies", NotificationManager.IMPORTANCE_LOW))
    val icon = resources.getIdentifier("notification_icon", "drawable", packageName)
    startForeground(7418, NotificationCompat.Builder(this, "whisper_reply_worker")
      .setSmallIcon(if (icon != 0) icon else android.R.drawable.ic_menu_send)
      .setContentTitle("Whisper").setContentText("Sending reply…")
      .setOngoing(true).setOnlyAlertOnce(true).setProgress(0, 0, true).build())
  }
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent == null || intent.getBundleExtra("response") == null || intent.getStringExtra("replyId") == null) {
      stopSelf(startId); return START_NOT_STICKY
    }
    return super.onStartCommand(intent, flags, startId)
  }
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
    val response = intent?.getBundleExtra("response") ?: return null
    val id = intent.getStringExtra("replyId") ?: return null
    val data = Bundle().apply { putBundle("response", response); putString("replyId", id) }
    return HeadlessJsTaskConfig("WhisperNotificationReply", Arguments.fromBundle(data), 30000L, true)
  }
  override fun onDestroy() {
    deadline.removeCallbacks(expire)
    stopForeground(STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }
}
`;
