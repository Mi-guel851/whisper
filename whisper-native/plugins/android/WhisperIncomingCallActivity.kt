package expo.modules.notifications.whisper

import android.app.Activity
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.window.OnBackInvokedDispatcher

/** Narrow lock-screen surface: no chat, session, microphone or account data.
 * Only our immutable call PendingIntent can launch this unexported activity.
 * The bounded native service owns the ringtone and timeout. */
class WhisperIncomingCallActivity : Activity() {
  companion object {
    const val DEADLINE_EXTRA = "whisper.call.deadline"
    private const val ID = "whisper.call.id"
    private const val NAME = "whisper.call.name"
    private const val ANSWER = "whisper.call.answer"
    private const val DECLINE = "whisper.call.decline"
    /** Absent = unknown (neutral "Incoming call"); true/false = video/voice,
     *  decided server-side from call_logs.call_type, never from the payload. */
    private const val VIDEO = "whisper.call.video"
    private const val AVATAR = "whisper.call.avatar"
    private const val AVATAR_MAX_PX = 192

    fun pendingIntent(context: Context, id: String, name: String, deadlineAt: Long,
                      answer: PendingIntent, decline: PendingIntent,
                      video: Boolean? = null, avatar: Bitmap? = null): PendingIntent {
      val intent = Intent(context, WhisperIncomingCallActivity::class.java).apply {
        action = context.packageName + ".INCOMING_CALL." + id
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION
        putExtra(ID, id); putExtra(NAME, name); putExtra(DEADLINE_EXTRA, deadlineAt)
        putExtra(ANSWER, answer); putExtra(DECLINE, decline)
        if (video != null) putExtra(VIDEO, video)
        // A scaled copy keeps the intent far under the binder limit; missing
        // avatar simply renders the text-only surface.
        avatar?.let { putExtra(AVATAR, scaledAvatar(it)) }
      }
      return PendingIntent.getActivity(context, id.hashCode(), intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun scaledAvatar(source: Bitmap): Bitmap {
      val longest = maxOf(source.width, source.height)
      if (longest <= AVATAR_MAX_PX || longest == 0) return source
      val scale = AVATAR_MAX_PX.toFloat() / longest.toFloat()
      return Bitmap.createScaledBitmap(source,
        (source.width * scale).toInt().coerceAtLeast(1),
        (source.height * scale).toInt().coerceAtLeast(1), true)
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private var deadlineAt = 0L
  private var callId = ""
  private var acted = false
  private val checkRing = object : Runnable {
    override fun run() {
      if (isFinishing) return
      val present = runCatching {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.activeNotifications.any { (it.tag == callId || it.notification.extras.getString(WhisperIncomingCallService.ID_EXTRA) == callId) && it.notification.category == android.app.Notification.CATEGORY_CALL }
      }.getOrDefault(false)
      if (!present || System.currentTimeMillis() >= deadlineAt) finish()
      else handler.postDelayed(this, 500L)
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    callId = intent.getStringExtra(ID) ?: ""
    val now = System.currentTimeMillis()
    deadlineAt = minOf(intent.getLongExtra(DEADLINE_EXTRA, 0L), now + 30000L)
    if (callId.isBlank() || deadlineAt <= now) { finish(); return }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true); setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      onBackInvokedDispatcher.registerOnBackInvokedCallback(
        OnBackInvokedDispatcher.PRIORITY_DEFAULT
      ) { /* Prevent accidental dismissal while ringing. */ }
    }

    val callerName = intent.getStringExtra(NAME)?.take(120)?.takeIf { it.isNotBlank() } ?: "Whisper call"
    val initial = callerName.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "W"

    val content = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
      setBackgroundColor(Color.rgb(10, 14, 22)); setPadding(48, 48, 48, 48)
    }
    fun label(text: String, size: Float, color: Int) = TextView(this).apply {
      this.text = text; textSize = size; setTextColor(color); gravity = Gravity.CENTER
      setPadding(0, 16, 0, 16)
    }
    val density = resources.displayMetrics.density
    val avatarSize = (96 * density).toInt()
    val avatar = TextView(this).apply {
      text = initial
      textSize = 36f
      setTextColor(Color.WHITE)
      gravity = Gravity.CENTER
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.rgb(34, 62, 92))
      }
      layoutParams = LinearLayout.LayoutParams(avatarSize, avatarSize).apply {
        bottomMargin = (24 * density).toInt()
      }
    }
    content.addView(label("Whisper", 20f, Color.rgb(81, 169, 239)))
    // The caller's permitted avatar only — the photo from the push when it
    // loaded, otherwise the initial-letter circle. No photo is ever fetched
    // or invented beyond those two.
    @Suppress("DEPRECATION")
    val avatarBitmap = intent.getParcelableExtra<Bitmap>(AVATAR)
    if (avatarBitmap != null) {
      content.addView(ImageView(this).apply {
        setImageBitmap(avatarBitmap)
        contentDescription = "Caller photo"
        layoutParams = LinearLayout.LayoutParams(avatarSize, avatarSize).apply {
          gravity = Gravity.CENTER_HORIZONTAL
          bottomMargin = (24 * density).toInt()
        }
      })
    } else {
      content.addView(avatar)
    }
    content.addView(label(callerName, 30f, Color.WHITE))
    // Voice vs video is the server's call_type fact. Unknown stays neutral —
    // a guessed label on a lock screen is worse than none.
    val kindLabel = when {
      !intent.hasExtra(VIDEO) -> "Incoming call"
      intent.getBooleanExtra(VIDEO, false) -> "Incoming video call"
      else -> "Incoming voice call"
    }
    content.addView(label(kindLabel, 18f, Color.LTGRAY))
    content.addView(label("Ringing…", 14f, Color.rgb(148, 163, 184)))
    val buttons = LinearLayout(this).apply { gravity = Gravity.CENTER; setPadding(0, 64, 0, 0) }
    fun button(text: String, color: Int, key: String) = Button(this).apply {
      this.text = text; setTextColor(Color.WHITE); backgroundTintList = android.content.res.ColorStateList.valueOf(color)
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT
      ).apply {
        val margin = (16 * density).toInt()
        setMargins(margin, 0, margin, 0)
      }
      setOnClickListener { respond(key) }
    }
    buttons.addView(button("Decline", Color.rgb(220, 52, 65), DECLINE))
    buttons.addView(button("Answer", Color.rgb(20, 160, 100), ANSWER))
    content.addView(buttons)
    setContentView(content)
  }

  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {
    // Prevent accidental back-button dismissal while the call is ringing.
  }

  @Suppress("DEPRECATION")
  private fun respond(key: String) {
    if (acted || System.currentTimeMillis() >= deadlineAt) { finish(); return }
    acted = true
    // The decision is recorded in the authoritative native state BEFORE the
    // ring stops, so no dismissal path can mislabel an answered call as ended
    // or a declined call as merely dismissed. The Expo response below then
    // completes the authenticated operation (signalling / WebRTC) in JS.
    WhisperCallStateMachine.transition(this, callId,
      if (key == ANSWER) WhisperCallStateMachine.State.CONNECTING else WhisperCallStateMachine.State.DECLINED)
    WhisperIncomingCallService.stop(this, callId)
    // Expo's response retains the call ID and queues the authorized action for
    // JS. Its native response handler silences the row before loading the app.
    val response = intent.getParcelableExtra<PendingIntent>(key)
    try { response?.send() } catch (_: PendingIntent.CanceledException) { }
    finish()
  }

  override fun onStart() {
    super.onStart()
    if (deadlineAt > 0L) handler.post(checkRing)
  }
  override fun onStop() { handler.removeCallbacks(checkRing); super.onStop() }
  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    // If the deadline ran out with no answer, the native record says MISSED
    // even when this surface outlives the ringing service. retireRing only
    // ever retires a still-RINGING call, so an answered or declined call
    // (whose state already moved on) is untouched here.
    if (deadlineAt > 0L && System.currentTimeMillis() >= deadlineAt) {
      WhisperCallStateMachine.retireRing(this, callId, WhisperCallStateMachine.State.MISSED)
    }
    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    super.onDestroy()
  }
}
