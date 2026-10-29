package expo.modules.notifications.whisper

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.service.notification.NotificationListenerService
import androidx.annotation.RequiresApi
import androidx.core.content.FileProvider
import java.io.File

private val builtin = Regex("^(messages|calls|friend_requests|feed)_(whisper_chime|ring_burst|send_snap|silent)_v3$")
private val defaults = Regex("^(messages|calls|friend_requests|whispers|feed|coins|general)_chime_v3$")
private val imported = Regex("^(messages|calls|friend_requests|feed)_custom_v([1-9][0-9]{0,2})$")
private val vibration = longArrayOf(0, 250, 250, 250)
private const val SUFFIX = "_soundfix1"

/**
 * Repairs only known Whisper channels which were created with the system
 * fallback, or with an old app-private file:// sound. The sender still names
 * the v3 / custom-vN ID; Expo calls this immediately before building either a
 * remote or local notification. Unknown IDs and ringing calls are untouched.
 *
 * Android owns channel settings. A fresh ID is needed to change an immutable
 * sound, so migration is deliberately limited to API 30+ channels that still
 * have their original settings and whose sound/importance were not set by the
 * user. Modified, blocked, older, missing or unreadable channels remain on the
 * original ID. No existing channel is deleted or made louder.
 */
object WhisperSoundChannels {
  /** Built-ins for Android 7, where notification channels do not exist. */
  fun legacySoundKey(id: String?): String? {
    if (id == null) return null
    val category = builtin.matchEntire(id)
    if (category != null) return category.groupValues[2]
    return if (defaults.matches(id)) "whisper_chime" else null
  }

  fun resolve(context: Context, requestedId: String): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return requestedId
    return try {
      WhisperSoundChannelsApi26.resolve(context, requestedId)
    } catch (_: Exception) {
      // A sound repair must never prevent the notification from being posted.
      requestedId
    }
  }
}

// Keep channel API references out of the class loaded on Android 7.
@RequiresApi(Build.VERSION_CODES.O)
private object WhisperSoundChannelsApi26 {
  fun resolve(context: Context, id: String): String {
    val category = builtin.matchEntire(id)
    val defaultCategory = defaults.matchEntire(id)
    val customCategory = imported.matchEntire(id)
    if (category == null && defaultCategory == null && customCategory == null) return id

    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return id
    val old = manager.getNotificationChannel(id) ?: return id
    val oldSound = old.sound

    // Refresh the scoped grant before every post: grantUriPermission expires at
    // reboot, while channels and their content URIs survive it. Only our own
    // notification-sounds file is grantable; no provider is exported publicly.
    if (customCategory != null && oldSound?.scheme == "content") {
      grantOwnedSound(context, oldSound)
      return id
    }

    // hasUserSetSound was introduced in API 30. On older Android releases we
    // cannot safely distinguish the app's mistake from a user's system choice.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !WhisperSoundChannelsApi30.isUnmodified(old, id)) return id

    val desired: Uri? = when {
      customCategory != null && oldSound?.scheme == "file" -> fileToContentUri(context, oldSound) ?: return id
      customCategory != null -> return id
      oldSound != Settings.System.DEFAULT_NOTIFICATION_URI -> return id
      category?.groupValues?.get(2) == "silent" -> null
      else -> {
        val name = category?.groupValues?.get(2) ?: "whisper_chime"
        val resource = context.resources.getIdentifier(name, "raw", context.packageName)
        if (resource == 0) return id // never burn another ID without its asset
        Uri.Builder().scheme("android.resource").authority(context.packageName)
          .appendPath("raw").appendPath(name).build()
      }
    }

    if (desired?.scheme == "content" && !grantOwnedSound(context, desired)) return id
    val repairedId = id + SUFFIX
    if (manager.getNotificationChannel(repairedId) == null) {
      val repaired = NotificationChannel(repairedId, "${old.name} (corrected)", old.importance)
      repaired.description = old.description
      repaired.setSound(desired, old.audioAttributes)
      repaired.setShowBadge(old.canShowBadge())
      repaired.enableLights(old.shouldShowLights())
      repaired.lightColor = old.lightColor
      repaired.vibrationPattern = old.vibrationPattern
      repaired.enableVibration(old.shouldVibrate())
      manager.createNotificationChannel(repaired)
    }
    val repaired = manager.getNotificationChannel(repairedId) ?: return id
    // If this repaired channel is now user-muted, disabled, or customized, keep
    // using it as-is. Reasserting it would not change its immutable settings.
    val repairedSound = repaired.sound
    if (customCategory != null && repairedSound?.scheme == "content") {
      grantOwnedSound(context, repairedSound)
    }
    return repairedId
  }

  private fun soundFile(context: Context, name: String): File? {
    if (name.isEmpty() || name.contains('/') || name.contains('\\')) return null
    val directory = File(context.filesDir, "notification-sounds").canonicalFile
    val file = File(directory, name).canonicalFile
    return if (file.parentFile == directory && file.isFile) file else null
  }

  private fun fileToContentUri(context: Context, uri: Uri): Uri? {
    val file = uri.path?.let { File(it).canonicalFile } ?: return null
    val safe = soundFile(context, file.name) ?: return null
    if (file != safe) return null
    return FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", safe)
  }

  private fun grantOwnedSound(context: Context, uri: Uri): Boolean {
    if (uri.scheme != "content" || uri.authority != "${context.packageName}.FileSystemFileProvider") return false
    val parts = uri.pathSegments
    if (parts.size != 3 || parts[0] != "expo_files" || parts[1] != "notification-sounds") return false
    if (soundFile(context, parts[2]) == null) return false
    var granted = false
    // AOSP's ringtone player is SystemUI. The system package is included for
    // devices that play under system UID; an OEM may use a different player.
    for (target in listOf("com.android.systemui", "android")) {
      try {
        context.grantUriPermission(target, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        granted = true
      } catch (_: Exception) { /* another target or platform may still work */ }
    }
    return granted
  }
}

// The public user-set flags do not exist before Android 11.
@RequiresApi(Build.VERSION_CODES.R)
private object WhisperSoundChannelsApi30 {
  fun isUnmodified(channel: NotificationChannel, id: String): Boolean {
    val expectedImportance = when {
      id.startsWith("calls_") -> NotificationManager.IMPORTANCE_MAX
      id.startsWith("messages_") || id.startsWith("whispers_") -> NotificationManager.IMPORTANCE_HIGH
      else -> NotificationManager.IMPORTANCE_DEFAULT
    }
    val attrs = channel.audioAttributes
    // The system may refuse app-supplied lockscreen visibility; only migrate
    // when there is no channel-specific override to lose on the new ID.
    return !channel.hasUserSetSound() && !channel.hasUserSetImportance() &&
      channel.importance == expectedImportance && channel.group == null &&
      channel.lockscreenVisibility == NotificationListenerService.Ranking.VISIBILITY_NO_OVERRIDE &&
      !channel.canBypassDnd() && channel.canShowBadge() &&
      channel.shouldVibrate() && channel.vibrationPattern?.contentEquals(vibration) == true &&
      channel.shouldShowLights() &&
      (channel.lightColor == Color.parseColor("#22D3EE") || channel.lightColor == Color.parseColor("#6D3FE0")) &&
      attrs?.usage == AudioAttributes.USAGE_NOTIFICATION &&
      attrs.contentType == AudioAttributes.CONTENT_TYPE_SONIFICATION
  }
}
