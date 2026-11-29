package expo.modules.notifications.whisper

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.annotation.RequiresApi
import androidx.core.content.FileProvider
import java.io.File
import org.json.JSONObject

private val builtin = Regex("^(messages|calls|friend_requests|feed)_(whisper_chime|ring_burst|send_snap|silent)_v3$")
private val defaults = Regex("^(messages|calls|friend_requests|whispers|feed|coins|general)_chime_v3$")
private val imported = Regex("^(messages|calls|friend_requests|feed)_custom_v([1-9][0-9]{0,2})$")
private val vibration = longArrayOf(0, 250, 250, 250)
private const val SUFFIX = "_soundfix1"

/**
 * Creates missing known channels and repairs app-created system fallbacks,
 * unstable numeric resource URIs and old private file:// sounds. The sender
 * retains its v3/custom-vN IDs. Incoming rings use their own repair helper;
 * unknown IDs remain untouched. No JS runtime is needed for this path.
 *
 * Android owns channel settings. A fresh ID is needed to change an immutable
 * sound, so migration is deliberately limited to API 30+ channels that still
 * whose sound/importance were not set by the user. Other channel settings are
 * copied, including lock-screen privacy. Blocked, older or unreadable channels
 * remain on the original ID. No existing channel is deleted or made louder.
 */
object WhisperSoundChannels {
  /** Built-ins for Android 7, where notification channels do not exist. */
  fun legacySoundKey(id: String?): String? {
    if (id == null) return null
    val category = builtin.matchEntire(id)
    if (category != null) return category.groupValues[2]
    return if (defaults.matches(id)) "whisper_chime" else null
  }

  /** Local settings win during background delivery or a delayed server sync.
   * Live incoming calls are handled before this and always use the ringtone. */
  private fun preferredChannel(context: Context, requestedId: String): String {
    val stem = requestedId.substringBefore('_')
    val category = when {
      requestedId.startsWith("messages_") -> "message"
      requestedId.startsWith("friend_requests_") -> "friend_request"
      requestedId.startsWith("calls_") -> "call"
      requestedId.startsWith("feed_") -> "feed"
      else -> return requestedId
    }
    return try {
      val file = File(context.filesDir, "whisper-notification-sounds.json")
      if (!file.isFile || file.length() > 16384) return requestedId
      val state = JSONObject(file.readText())
      val choice = state.optJSONObject("prefs")?.optString(category, "") ?: return requestedId
      val channelStem = if (category == "friend_request") "friend_requests" else stem
      when (choice) {
        "whisper_chime", "ring_burst", "send_snap", "silent" -> "${channelStem}_${choice}_v3"
        "custom" -> {
          val version = state.optInt("customVersion", 0)
          if (version in 1..999) "${channelStem}_custom_v${version}" else requestedId
        }
        else -> requestedId
      }
    } catch (_: Exception) { requestedId }
  }

  /** Route from the notification kind as well as old server channel names.
   * This runs before Expo can fall back to its system-sound channel. */
  fun forPush(context: Context, data: Map<String, String>, requestedId: String?): String {
    val type = data["type"] ?: data["notification_type"]
    if (WhisperIncomingCall.isRingingCall(data, requestedId)) return WhisperIncomingCall.resolveChannel(context)
    val fallback = when (type) {
      "message", "direct_message", "dm" -> "messages_chime_v3"
      "missed_call" -> "calls_chime_v3"
      "friend_request" -> "friend_requests_chime_v3"
      "whisper" -> "messages_chime_v3"
      "feed", "public_feed", "reply", "coins", "verification" -> "feed_chime_v3"
      else -> "general_chime_v3"
    }
    val known = requestedId != null && (builtin.matches(requestedId) || defaults.matches(requestedId) || imported.matches(requestedId))
    val routeDefault = requestedId == null || requestedId.startsWith("general_") || requestedId.startsWith("whispers_") || requestedId.startsWith("coins_")
    return resolve(context, preferredChannel(context, if (known && !routeDefault) requestedId!! else fallback))
  }

  fun resolve(context: Context, requestedId: String): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return requestedId
    return try {
      if (requestedId == WhisperIncomingCall.CHANNEL_ID) return WhisperIncomingCall.resolveChannel(context)
      WhisperSoundChannelsApi26.resolve(context, preferredChannel(context, requestedId))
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
    // A cold/background delivery must not fall through to Expo's system-sound
    // fallback just because JS has not recreated this channel yet.
    val old = manager.getNotificationChannel(id) ?: run {
      if (customCategory != null) {
        val fallback = customCategory.groupValues[1] + "_chime_v3"
        return resolve(context, fallback)
      }
      val sound = category?.groupValues?.get(2) ?: "whisper_chime"
      val uri = bundledSound(context, sound) ?: if (sound == "silent") null else return id
      val created = NotificationChannel(id, id.replace('_', ' '), when {
        id.startsWith("calls_") -> NotificationManager.IMPORTANCE_MAX
        id.startsWith("messages_") || id.startsWith("whispers_") -> NotificationManager.IMPORTANCE_HIGH
        else -> NotificationManager.IMPORTANCE_DEFAULT
      })
      created.setSound(uri, notificationAttributes())
      created.enableVibration(true)
      created.vibrationPattern = vibration
      created.enableLights(true)
      created.lightColor = 0xff22d3ee.toInt()
      created.setShowBadge(true)
      created.lockscreenVisibility = android.app.Notification.VISIBILITY_PRIVATE
      manager.createNotificationChannel(created)
      manager.getNotificationChannel(id) ?: return id
    }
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
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !WhisperSoundChannelsApi30.isUnmodified(old)) return id

    val desired: Uri? = when {
      customCategory != null && oldSound?.scheme == "file" -> fileToContentUri(context, oldSound) ?: return id
      customCategory != null -> return id
      oldSound != Settings.System.DEFAULT_NOTIFICATION_URI && !isNumericAppResource(context, oldSound) -> return id
      category?.groupValues?.get(2) == "silent" -> null
      else -> {
        val name = category?.groupValues?.get(2) ?: "whisper_chime"
        bundledSound(context, name) ?: return id // never burn another ID without its asset
      }
    }

    if (desired?.scheme == "content" && !grantOwnedSound(context, desired)) return id
    val repairedId = id + SUFFIX
    if (manager.getNotificationChannel(repairedId) == null) {
      val repaired = NotificationChannel(repairedId, "${old.name} (corrected)", old.importance)
      repaired.description = old.description
      repaired.setSound(desired, notificationAttributes())
      repaired.group = old.group
      repaired.lockscreenVisibility = old.lockscreenVisibility
      repaired.setBypassDnd(old.canBypassDnd())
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

  private fun notificationAttributes(): AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()

  private fun bundledSound(context: Context, name: String): Uri? {
    if (name == "silent" || context.resources.getIdentifier(name, "raw", context.packageName) == 0) return null
    // Numeric resource IDs can change between APKs. The name survives upgrades.
    return Uri.Builder().scheme("android.resource").authority(context.packageName)
      .appendPath("raw").appendPath(name).build()
  }

  private fun isNumericAppResource(context: Context, uri: Uri?): Boolean =
    uri?.scheme == "android.resource" && uri.authority == context.packageName &&
      uri.pathSegments.size == 1 && uri.pathSegments[0].toIntOrNull() != null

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
  fun isUnmodified(channel: NotificationChannel): Boolean {
    // Sound and importance have explicit user-set flags. Other settings are
    // copied to the alias, so PRIVATE visibility or a vibration/light choice
    // must not strand an app-created channel on the system fallback forever.
    return !channel.hasUserSetSound() &&
      !channel.hasUserSetImportance() &&
      channel.importance != NotificationManager.IMPORTANCE_NONE
  }
}
