/**
 * WHISPER'S NATIVE NOTIFICATION PATCHES — applied to expo-notifications at prebuild.
 *
 *   1. THE SENDER'S FACE, IN THE LARGE-ICON SLOT (the original patch).
 *   2. FULL-SCREEN CALL NOTIFICATIONS and FCM call cancellation (original).
 *   3. THE NOTIFICATION POLICY (preview privacy, signed-out gate, message
 *      conversations as MessagingStyle threads, friend-request buttons). See the
 *      "NOTIFICATION POLICY" section below and lib/notificationPolicy.ts.
 *
 * Every patch is idempotent on its own marker and validates its anchor before
 * anything is written, so a moved expo-notifications fails the prebuild loudly.
 *
 * WHY THIS FILE EXISTS
 *
 * Android notifications carry two images and they are not interchangeable:
 *
 *   - the SMALL icon in the status bar, which the system draws as a monochrome
 *     stencil and tints itself. A colour avatar cannot go there; that is why
 *     `assets/notification-icon.png` is a flat white ghost silhouette, and it
 *     stays that way.
 *   - the LARGE icon — the circle on the right of the row — which is ours to
 *     fill. WhatsApp puts the sender's face there.
 *
 * `expo-notifications` fills the large icon from the notification payload's
 * `imageUrl`, which is a field of the *system-rendered* FCM notification. But
 * Whisper's Android pushes are data-only on purpose: a notification block is
 * drawn by the OS, `onMessageReceived` never runs, and a system-drawn row can
 * never carry the Reply / Mark as read / Mute buttons that make a message
 * notification useful. Data-only is what gives us the buttons; the price is
 * that `remoteMessage.notification` is null, so `getImage` returns null, and
 * the launcher icon lands in the large-icon slot.
 *
 * The missing link is two lines of Kotlin in the module: fall back to
 * `data["image"]` when there is no `notification` block, and report that the
 * content has an image so the builder asks for it at all. There is no JS API
 * that reaches this: it is the module's own draw path. So this config plugin
 * applies the fallback at prebuild time, idempotently and with a hard failure
 * if the anchors it edits ever move.
 *
 * WHY NOT A HAND-WRITTEN SERVICE
 *
 * A second `FirebaseMessagingService` in the app could rebuild the notification
 * itself, but it would take over *everything* — channels, foreground handling,
 * the marshalled request that makes a tap resolve, the fallback behaviour when
 * a face cannot be downloaded. Patching the two lines the module already owns
 * keeps all of that, and the patch is small enough to audit at a glance.
 *
 * The patch is applied to `node_modules`, which is not in version control:
 * `expo prebuild` (locally and on EAS) runs this plugin *after* install, so the
 * generated Android project always sees it. `patchedSource()` is exported so
 * `tests/notification-actions.test.mjs` can prove the anchors still match the
 * installed module instead of trusting that they do.
 */
const path = require("path");
const RENDERER_VERSION = require("./notificationRendererVersion");
/* SDK 57: config-plugins is a sub-export of the expo package; a direct
   @expo/config-plugins dependency is the doctor's "should not be installed
   directly" finding and can drift from the CLI's own copy. */
const { withDangerousMod } = require("expo/config-plugins");

const MODULE_FILE = path.join(
  "android",
  "src",
  "main",
  "java",
  "expo",
  "modules",
  "notifications",
  "notifications",
  "model",
  "RemoteNotificationContent.kt"
);
const DELEGATE_FILE = path.join(
  "android",
  "src",
  "main",
  "java",
  "expo",
  "modules",
  "notifications",
  "service",
  "delegates",
  "FirebaseMessagingDelegate.kt"
);
const BUILDER_FILE = path.join(
  "android",
  "src",
  "main",
  "java",
  "expo",
  "modules",
  "notifications",
  "notifications",
  "presentation",
  "builders",
  "ExpoNotificationBuilder.kt"
);
const BASE_BUILDER_FILE = path.join(
  "android", "src", "main", "java", "expo", "modules", "notifications",
  "notifications", "presentation", "builders", "BaseNotificationBuilder.kt"
);
const SOUND_CHANNELS_FILE = path.join(
  "android", "src", "main", "java", "expo", "modules", "notifications",
  "whisper", "WhisperSoundChannels.kt"
);
const PRESENTATION_FILE = path.join(
  "android", "src", "main", "java", "expo", "modules", "notifications",
  "service", "delegates", "ExpoPresentationDelegate.kt"
);
const HANDLER_FILE = path.join(
  "android", "src", "main", "java", "expo", "modules", "notifications",
  "notifications", "handling", "NotificationsHandler.kt"
);
const SERIALIZER_FILE = path.join(
  "android", "src", "main", "java", "expo", "modules", "notifications",
  "notifications", "NotificationSerializer.java"
);
const RELIABILITY_FILE = path.join(
  "android", "src", "main", "java", "expo", "modules", "notifications",
  "whisper", "WhisperNotificationReliability.kt"
);
/* The channel manager is where a channel's sound is resolved. Stock
   expo-notifications can only name an APK raw resource there — everything
   else silently becomes the system default — which is exactly why the
   imported-sound feature needs one more patch. */
const CHANNEL_MANAGER_FILE = path.join(
  "android",
  "src",
  "main",
  "java",
  "expo",
  "modules",
  "notifications",
  "notifications",
  "channels",
  "managers",
  "AndroidXNotificationsChannelManager.java"
);

const MARKER = "WHISPER_LARGE_ICON_FROM_DATA";
const CANCEL_MARKER = "WHISPER_DISMISS_CALL_BY_FCM_TAG";
const DISMISS_MARKER = "WHISPER_DISMISS_READ_CONVERSATION_BY_FCM_TAG";
const FULL_SCREEN_CALL_MARKER = "WHISPER_FULL_SCREEN_CALL_NOTIFICATION";
const STALE_CALL_PUSH_MARKER = "WHISPER_DROP_STALE_CALL_PUSH";
const REMAINING_RING_MARKER = "WHISPER_CALL_REMAINING_RING_WINDOW";

const IMPORT_ANCHOR = "import com.google.firebase.messaging.RemoteMessage\n";
const IMPORT_PATCHED =
  "import android.net.Uri\n" + IMPORT_ANCHOR;

const IMAGE_ANCHOR = `  override suspend fun getImage(context: Context): Bitmap? {
    val uri = remoteMessage.notification?.imageUrl
    return uri?.let { downloadImage(it) }
  }`;

const IMAGE_PATCHED_V1 = `  override suspend fun getImage(context: Context): Bitmap? {
    // ${MARKER} — a data-only push (Whisper's only Android delivery: it is what
    // makes action buttons possible) has no notification block, so the
    // sender's face travels in data["image"] instead of imageUrl. Without this
    // line every notification wears the launcher icon in the large slot.
    val uri = remoteMessage.notification?.imageUrl
      ?: remoteMessage.data["image"]?.let { Uri.parse(it) }
    return uri?.let { downloadImage(it) }
  }`;

const IMAGE_PATCHED_V2 = `  override suspend fun getImage(context: Context): Bitmap? {
    // ${MARKER} — data-only pushes carry their avatar in data["image"].
    // The avatar is optional: never let slow DNS or a stalled image host hold
    // the broadcast execution window (and the actual notification) hostage.
    val uri = remoteMessage.notification?.imageUrl
      ?: remoteMessage.data["image"]?.let { Uri.parse(it) }
    return uri?.let { expo.modules.notifications.whisper.WhisperNotificationReliability.loadImage(it) }
  }`;

// Accept legacy aliases and reconstruct the same anonymous avatar when an
// older deployed sender did not include an image field.
const IMAGE_PATCHED_V3 = IMAGE_PATCHED_V2.replace(
  'remoteMessage.data["image"]?.let { Uri.parse(it) }',
  'expo.modules.notifications.whisper.WhisperNotificationReliability.avatarUri(remoteMessage.data)'
);

// FCM's notification.imageUrl can be an older SVG URL as well as data.image.
const IMAGE_PATCHED = IMAGE_PATCHED_V3.replace(
  'val uri = remoteMessage.notification?.imageUrl\n      ?: expo.modules.notifications.whisper.WhisperNotificationReliability.avatarUri(remoteMessage.data)',
  'val uri = expo.modules.notifications.whisper.WhisperNotificationReliability.avatarUri(remoteMessage.data, remoteMessage.notification?.imageUrl)'
);

const CONTAINS_ANCHOR = `  override fun containsImage(): Boolean {
    return remoteMessage.notification?.imageUrl != null
  }`;

const CONTAINS_PATCHED = `  override fun containsImage(): Boolean {
    return remoteMessage.notification?.imageUrl != null || remoteMessage.data["image"] != null
  }`;

const MESSAGE_RECEIVED_ANCHOR = `  override fun onMessageReceived(remoteMessage: RemoteMessage) {
`;

/* The old body, kept so a machine that already ran the previous version of this
   plugin upgrades in place instead of being patched twice. */
const MESSAGE_RECEIVED_PATCHED_V1 = `  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    // ${CANCEL_MARKER} — an outgoing call ended before this device answered.
    // The incoming-call push used data["tag"] as Expo's notification identifier;
    // dismiss that exact row instead of rendering a second notification.
    if (remoteMessage.data["action"] == "cancel") {
      val identifier = remoteMessage.data["tag"]
        ?: remoteMessage.data["call_id"]
        ?: remoteMessage.data["callId"]
      if (!identifier.isNullOrBlank()) {
        NotificationsService.dismiss(context, arrayOf(identifier))
      }
      return
    }
`;

const MESSAGE_RECEIVED_PATCHED = `  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    // ${CANCEL_MARKER} ${DISMISS_MARKER} — control packets are not notifications.
    // "cancel" retires a ringing call on every device of the callee; "dismiss"
    // retires a conversation's message alert when it has been read somewhere
    // else (notify-conversation-read). Both name the row in data["tag"] — the
    // same value Expo used as its notification identifier — and both return
    // without presenting anything.
    val control = remoteMessage.data["action"]
    if (control == "cancel" || control == "dismiss") {
      val identifier = remoteMessage.data["tag"]
        ?: remoteMessage.data["call_id"]
        ?: remoteMessage.data["callId"]
        ?: remoteMessage.data["conversationId"]
      if (!identifier.isNullOrBlank()) {
        // WHISPER_CALL_CANCEL_STATE — a caller cancellation is recorded in the
        // native state machine BEFORE dismissal stops the ring, so the record
        // says Cancelled (not merely Ended) and a queued duplicate invitation
        // for the same call can never restart it. Dismiss packets (a read on
        // another device) never touch call state.
        if (control == "cancel") {
          expo.modules.notifications.whisper.WhisperCallStateMachine.transition(context, identifier, expo.modules.notifications.whisper.WhisperCallStateMachine.State.CANCELLED)
        }
        NotificationsService.dismiss(context, arrayOf(identifier))
      }
      return
    }
`;

const CONTENT_INTENT_ANCHOR = `    builder.setContentIntent(
      createNotificationResponseIntent(
        context,
        notification,
        defaultAction
      )
    )`;

/* ------------------------------------------------------------------------- *
 * IMPORTED NOTIFICATION SOUNDS AS CHANNEL SOUNDS (the 20-coin unlock,
 * migration 202610180004)
 *
 * Android fixes a channel's sound when the channel is created, and a channel
 * can name anything a ContentResolver can reach — including a file in the
 * app's private storage. expo-notifications never offers that: its
 * SoundResolver maps the `sound` option to a raw resource by basename and
 * falls back to the SYSTEM DEFAULT for anything else (verified against the
 * SDK-57 source: a `file://` path contains dots, so it is treated as a
 * resource basename, resolves to nothing, and the channel silently rings the
 * default).
 *
 * New `<stem>_custom_v<N>` channels receive a FileProvider `content://` URI.
 * The manager accepts that URI rather than resolving it as an APK resource;
 * the builder grants only the specific app-owned sound to the system player
 * before a notification is posted. Legacy file URIs remain recognizable for
 * conservative migration. Playback on OEM devices must still be verified.
 * ------------------------------------------------------------------------- */
const CHANNEL_SOUND_MARKER = "WHISPER_CHANNEL_SOUND_FROM_FILE";
const RINGTONE_SENTINEL_MARKER = "WHISPER_CHANNEL_SOUND_SYSTEM_RINGTONE";

const CHANNEL_SOUND_ANCHOR = `    // Otherwise it should be a sound filename
    return mSoundResolver.resolve(filename);
  }`;

const CHANNEL_SOUND_PATCHED_V1 = `    // ${CHANNEL_SOUND_MARKER} — an imported notification sound (the 20-coin
    // unlock) is a runtime file in this app's private storage, not an APK raw
    // resource. Stock resolution would fall back to the system default for it,
    // so a file:// URI the app itself built is parsed directly. Every other
    // value keeps the stock resource resolution, unchanged.
    if (filename.startsWith("file://")) {
      return Uri.parse(filename);
    }
    // Otherwise it should be a sound filename
    return mSoundResolver.resolve(filename);
  }`;

/* THE PHONE'S OWN RINGTONE AS A CHANNEL SOUND.
 *
 * `default_ringtone` is the sentinel lib/calls/incomingCallChannelCore.ts sends
 * for the incoming-call channel. There is no APK resource with that name and
 * there must not be one: the requirement is the device's ACTUAL default phone
 * ringtone, which is a `content://settings/system/ringtone` URI that differs
 * per phone and can be changed at any time. Reading it here — at the moment the
 * channel is created or updated — is what keeps the ring the user chose.
 *
 * Stock expo-notifications resolves every non-null `sound` as a raw resource by
 * basename and silently falls back to the system notification sound for
 * anything else, which would make an incoming call sound like a text message.
 */
const CHANNEL_SOUND_PATCHED_V2 = `    // ${CHANNEL_SOUND_MARKER} — an imported notification sound (the 20-coin
    // unlock) is a runtime file in this app's private storage, not an APK raw
    // resource. Stock resolution would fall back to the system default for it,
    // so a file:// URI the app itself built is parsed directly. Every other
    // value keeps the stock resource resolution, unchanged.
    if (filename.startsWith("file://")) {
      return Uri.parse(filename);
    }
    // ${RINGTONE_SENTINEL_MARKER} — the incoming-call channel asks for the
    // device's live default ringtone, never a bundled notification sound.
    if (filename.equals("default_ringtone")) {
      return Settings.System.DEFAULT_RINGTONE_URI;
    }
    // Otherwise it should be a sound filename
    return mSoundResolver.resolve(filename);
  }`;

const CHANNEL_SOUND_PATCHED = `    // ${CHANNEL_SOUND_MARKER} — legacy file URIs are retained for channel
    // migration; new imports use the app's non-exported FileProvider URI.
    if (filename.startsWith("file://") || filename.startsWith("content://")) {
      return Uri.parse(filename);
    }
    // ${RINGTONE_SENTINEL_MARKER} — the incoming-call channel uses the phone's ringtone.
    if (filename.equals("default_ringtone")) {
      return Settings.System.DEFAULT_RINGTONE_URI;
    }
    // Otherwise it should be a sound filename
    return mSoundResolver.resolve(filename);
  }`;

/* The channel module logs "sound not found in native app" for any value the raw
   resolver cannot find. The sentinel is intentional, so it must not warn. */
const CUSTOM_SOUND_EXISTS_ANCHOR = `    return mSoundResolver.resourceExists(filename);`;

const CUSTOM_SOUND_EXISTS_PATCHED_V1 = `    // ${RINGTONE_SENTINEL_MARKER} — a system ringtone is not an APK resource,
    // so its absence from the resource table is expected, not a mistake.
    if (filename.equals("default_ringtone")) {
      return true;
    }
    return mSoundResolver.resourceExists(filename);`;
const CUSTOM_SOUND_EXISTS_PATCHED = `    // FileProvider URIs and the system ringtone are not APK resources.
    if (filename.equals("default_ringtone") || filename.startsWith("file://") || filename.startsWith("content://")) {
      return true;
    }
    return mSoundResolver.resourceExists(filename);`;

/* Resolve a channel only inside Expo's own builder, preserving the server's
   v3 IDs and the separate incoming-call trigger. */
const SOUND_ROUTE_MARKER = "WHISPER_REPAIR_SOUND_CHANNEL";
const SOUND_ROUTE_ANCHOR = `      val channelForRequestedId =
        notificationsChannelManager.getNotificationChannel(requestedChannelId)`;
const SOUND_ROUTE_PATCHED_V1 = `      // ${SOUND_ROUTE_MARKER} — repairs only untouched app-owned channels;
      // blocked and user-customized channels retain their original settings.
      val resolvedChannelId = expo.modules.notifications.whisper.WhisperSoundChannels.resolve(context, requestedChannelId)
      val channelForRequestedId =
        notificationsChannelManager.getNotificationChannel(resolvedChannelId)`;

const SOUND_ROUTE_PATCHED = SOUND_ROUTE_PATCHED_V1.replace(
  "expo.modules.notifications.whisper.WhisperSoundChannels.resolve(context, requestedChannelId)",
  `(trigger as? expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger)?.remoteMessage?.let {
        expo.modules.notifications.whisper.WhisperSoundChannels.forPush(context, it.data, requestedChannelId)
      } ?: expo.modules.notifications.whisper.WhisperSoundChannels.resolve(context, requestedChannelId)`
);

const LEGACY_SOUND_MARKER = "WHISPER_PRE_O_NOTIFICATION_SOUND";
const LEGACY_SOUND_ANCHOR = "    applySoundsAndVibrations(content, builder)";
const LEGACY_SOUND_PATCHED = `    applySoundsAndVibrations(content, builder)
    // ${LEGACY_SOUND_MARKER} — Android 7 has no channels. Use the same
    // allowlisted v3 choice on the notification itself, without changing
    // calls, the foreground handler's mute decision, or vibration.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O && shouldPlaySound()) {
      val remote = (notification.notificationRequest.trigger as?
        expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger)?.remoteMessage
      if (remote != null && !expo.modules.notifications.whisper.WhisperIncomingCall.isRingingCall(remote.data)) {
        val key = expo.modules.notifications.whisper.WhisperSoundChannels.legacySoundKey(expo.modules.notifications.whisper.WhisperSoundChannels.forPush(context, remote.data, remote.data["channelId"]))
        if (key != null) {
          val defaults = if (shouldVibrate() && content.shouldUseDefaultVibrationPattern)
            NotificationCompat.DEFAULT_VIBRATE else 0
          builder.setDefaults(defaults)
          builder.setSound(if (key == "silent") null else SoundResolver(context).resolve(key))
        }
      }
    }`;

const LEGACY_SOUND_PATCHED_V1 = LEGACY_SOUND_PATCHED.replace(
  'expo.modules.notifications.whisper.WhisperSoundChannels.forPush(context, remote.data, remote.data["channelId"])',
  'remote.data["channelId"]'
);

function patchLegacySoundSource(source) {
  if (source.includes(LEGACY_SOUND_PATCHED_V1)) return replaceOnce(source, LEGACY_SOUND_PATCHED_V1, LEGACY_SOUND_PATCHED);
  if (source.includes(LEGACY_SOUND_PATCHED)) return source;
  if (source.includes(LEGACY_SOUND_MARKER)) throw new Error("withWhisperNotifications: existing legacy sound patch changed");
  if (!source.includes(LEGACY_SOUND_ANCHOR)) {
    throw new Error("withWhisperNotifications: expo-notifications changed — sound builder moved");
  }
  return replaceOnce(source, LEGACY_SOUND_ANCHOR, LEGACY_SOUND_PATCHED);
}

function patchSoundChannelRouteSource(source) {
  if (source.includes(SOUND_ROUTE_PATCHED_V1)) return replaceOnce(source, SOUND_ROUTE_PATCHED_V1, SOUND_ROUTE_PATCHED);
  if (source.includes(SOUND_ROUTE_PATCHED)) return source;
  if (source.includes(SOUND_ROUTE_MARKER)) throw new Error("withWhisperNotifications: existing sound-channel patch changed");
  if (!source.includes(SOUND_ROUTE_ANCHOR)) {
    throw new Error("withWhisperNotifications: expo-notifications changed — channel selection moved");
  }
  return replaceOnce(source, SOUND_ROUTE_ANCHOR, SOUND_ROUTE_PATCHED);
}

/* ------------------------------------------------------------------------- *
 * THE NOTIFICATION POLICY (preview privacy, signed-in gate, message grouping)
 *
 * Whisper's Android pushes are data-only, so every message notification is
 * built by expo-notifications on the device. JavaScript owns the user's choices
 * (lib/notificationPolicy.ts) and writes them to
 * `filesDir/whisper-notification-policy.json`; the Kotlin below reads that file
 * when the notification is built, so the lock screen and the shade obey the
 * preview setting even when the app is not running. Missing or unreadable →
 * the privacy-conscious defaults (sender only, signed in).
 *
 * The policy is a SEPARATE Kotlin file, written next to expo-notifications'
 * sources, and three guarded patches route the builder, the content model and
 * the FCM entry point through it. Every anchor is checked before anything is
 * written, exactly like the patches above.
 * ------------------------------------------------------------------------- */
const POLICY_FILE = path.join(
  "android",
  "src",
  "main",
  "java",
  "expo",
  "modules",
  "notifications",
  "whisper",
  "WhisperNotificationPolicy.kt"
);
const CONVERSATIONS_FILE = path.join(
  "android",
  "src",
  "main",
  "java",
  "expo",
  "modules",
  "notifications",
  "whisper",
  "WhisperConversations.kt"
);

const POLICY_CATEGORY_MARKER = "WHISPER_NOTIFICATION_POLICY_CATEGORY";
const POLICY_BUILDER_MARKER = "WHISPER_NOTIFICATION_POLICY_BUILDER";
const POLICY_SIGNED_IN_MARKER = "WHISPER_NOTIFICATION_POLICY_SIGNED_IN";

const CATEGORY_ANCHOR = "  override val categoryId = notificationData.categoryId";
const CATEGORY_PATCHED_V1 = `  // ${POLICY_CATEGORY_MARKER} — a friend-request push carries no categoryId, so its
  // Accept / Decline buttons are attached from the push's type. Every other
  // category id comes from the payload exactly as before.
  override val categoryId = notificationData.categoryId ?: expo.modules.notifications.whisper.WhisperNotificationPolicy.fallbackCategoryId(remoteMessage.data)`;

const CATEGORY_PATCHED = CATEGORY_PATCHED_V1.replace(
  'notificationData.categoryId ?: expo.modules.notifications.whisper.WhisperNotificationPolicy.fallbackCategoryId(remoteMessage.data)',
  'if (expo.modules.notifications.whisper.WhisperIncomingCall.isRingingCall(remoteMessage.data, remoteMessage.notification?.channelId)) "whisper-call" else if (listOf(remoteMessage.data["type"], remoteMessage.data["notification_type"], remoteMessage.data["route"]).contains("missed_call")) "whisper-missed-call" else notificationData.categoryId ?: expo.modules.notifications.whisper.WhisperNotificationPolicy.fallbackCategoryId(remoteMessage.data)'
);

const BUILDER_ANCHOR = "    builder.setStyle(NotificationCompat.BigTextStyle().bigText(content.text))";
const BUILDER_PATCHED_V1 = `    // ${POLICY_BUILDER_MARKER} — message notifications take the Whisper policy: the
    // preview setting decides what is shown, and a conversation is one
    // MessagingStyle thread whose recent lines come from the notification already
    // on screen. Every other category keeps Expo's BigText presentation as before.
    if (!expo.modules.notifications.whisper.WhisperNotificationPolicy.applyContent(
        context,
        notification.notificationRequest.identifier,
        content.categoryId,
        content.title,
        content.text,
        builder
      )
    ) {
      builder.setStyle(NotificationCompat.BigTextStyle().bigText(content.text))
    }`;

const BUILDER_PATCHED_V2 = BUILDER_PATCHED_V1.replace(
  "        builder\n",
  "        builder,\n        (notification.notificationRequest.trigger as? expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger)?.remoteMessage?.data ?: emptyMap()\n"
);

const BUILDER_PATCHED = BUILDER_PATCHED_V2
  .replace(`    // ${POLICY_BUILDER_MARKER}`, `    builder.extras.putString("whisper.renderer", expo.modules.notifications.whisper.WhisperNotificationPolicy.RENDERER_VERSION)
    val whisperData = (notification.notificationRequest.trigger as? expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger)?.remoteMessage?.data ?: emptyMap<String, String>()
    val whisperAvatar = if ((content.categoryId == "whisper-message" || content.categoryId == "whisper-call") &&
        !expo.modules.notifications.whisper.WhisperNotificationPolicy.hidesSender(context, content.categoryId)) {
      content.getImage(context) ?: expo.modules.notifications.whisper.WhisperNotificationPolicy.fallbackAvatar(whisperData)
    } else null
    // ${POLICY_BUILDER_MARKER}`)
  .replace(`?.remoteMessage?.data ?: emptyMap()
      )`, `?.remoteMessage?.data ?: emptyMap(),
        whisperAvatar
      )`);

const BUILDER_PATCHED_V3 = BUILDER_PATCHED.replace('    builder.extras.putString("whisper.renderer", expo.modules.notifications.whisper.WhisperNotificationPolicy.RENDERER_VERSION)\n', '');

/* The sender's face is withheld only in "hidden" mode, and only for messages. */
const LARGE_ICON_GATE_ANCHOR = "    if (notificationContent.containsImage()) {";
const LARGE_ICON_GATE_PATCHED_V1 =
  "    if (notificationContent.containsImage() && !expo.modules.notifications.whisper.WhisperNotificationPolicy.hidesSender(context, content.categoryId)) {";
const LARGE_ICON_GATE_PATCHED =
  "    if ((whisperAvatar != null || notificationContent.containsImage()) && !expo.modules.notifications.whisper.WhisperNotificationPolicy.hidesSender(context, content.categoryId)) {";

const SIGNED_IN_ANCHOR = `    DebugLogging.logRemoteMessage("FirebaseMessagingDelegate.onMessageReceived: message", remoteMessage)`;
const SIGNED_IN_PATCHED_V1 = `${SIGNED_IN_ANCHOR}
    // ${POLICY_SIGNED_IN_MARKER} — a device whose user has signed out shows nothing for the
    // account it no longer belongs to. Cancellations were handled above and still dismiss.
    if (!expo.modules.notifications.whisper.WhisperNotificationPolicy.isSignedIn(context)) {
      return
    }`;
const SIGNED_IN_PATCHED = SIGNED_IN_PATCHED_V1.replace(
  "      return\n    }",
  "      expo.modules.notifications.whisper.WhisperNotificationReliability.signedOut(remoteMessage)\n      return\n    }"
);

/* Android may reclaim a background process as soon as the broadcast receiver's
   goAsync() result is finished. Expo 57 launches an unscoped coroutine and
   returns before notify(); its image downloader can also block for 16 seconds.
   Keep the *existing* native renderer and actions, but complete its work within
   the receiver's execution window and give optional avatars a strict deadline.
   A bounded pool means stuck DNS lookups cannot accumulate unlimited threads. */
const WHISPER_RELIABILITY_KOTLIN = `package expo.modules.notifications.whisper

import android.app.NotificationManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger
import java.net.URL
import java.util.concurrent.Callable
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

object WhisperNotificationReliability {
  private const val TAG = "WhisperPush"
  private fun remember(context: Context, name: String) {
    try {
      val safe = if (Build.VERSION.SDK_INT >= 24) context.createDeviceProtectedStorageContext() else context
      safe.getSharedPreferences("whisper-push-health", Context.MODE_PRIVATE).edit().putLong(name, System.currentTimeMillis()).apply()
    } catch (_: Exception) { /* Diagnostics cannot fail delivery. */ }
  }
  private val idCharacters = Regex("[^A-Za-z0-9:._%+-]")
  private val imageExecutor = ThreadPoolExecutor(
    0, 2, 30L, TimeUnit.SECONDS, SynchronousQueue<Runnable>(),
    { runnable -> Thread(runnable, "whisper-push-image").apply { isDaemon = true } },
    ThreadPoolExecutor.AbortPolicy()
  )

  private fun id(message: RemoteMessage): String =
    message.messageId?.take(120)?.replace(idCharacters, "_") ?: "unknown"

  // Never log the data map, content, account/conversation ids or registration token.
  fun received(message: RemoteMessage) {
    val kind = when (val type = message.data["type"]) {
      "message", "call", "call_cancel", "message_read", "missed_call",
      "friend_request", "whisper", "feed", "coins" -> type
      else -> "other"
    }
    val payload = if (message.notification == null) "data_only" else "notification_or_mixed"
    Log.i(TAG, "received id=" + id(message) + " kind=" + kind +
      " original_priority=" + message.originalPriority + " priority=" + message.priority + " payload=" + payload)
  }

  fun signedOut(message: RemoteMessage) {
    Log.i(TAG, "skipped id=" + id(message) + " reason=signed_out")
  }

  private fun remote(notification: Notification): RemoteMessage? =
    (notification.notificationRequest.trigger as? FirebaseNotificationTrigger)?.remoteMessage

  // A successful notify() call is a post request, not evidence of a visible banner.
  fun postRequested(context: Context, source: Notification, displayed: android.app.Notification) {
    val message = remote(source)
    val messageId = message?.let { id(it) } ?: source.notificationRequest.identifier
    val local = source.notificationRequest.content.body
    val callData = message?.data ?: if (source.notificationRequest.content.categoryId == "whisper-call") {
      mapOf("type" to "call", "callId" to (local?.optString("callId")?.takeIf { it.isNotBlank() } ?: local?.optString("call_id").orEmpty()))
    } else emptyMap<String, String>()
    remember(context, "postRequestedAt")
    // Diagnostics must never turn a successful post into a failure.
    val appEnabled: String
    val channelEnabled: String
    try {
      val manager = NotificationManagerCompat.from(context)
      appEnabled = manager.areNotificationsEnabled().toString()
      channelEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        manager.getNotificationChannel(displayed.channelId)?.importance?.let {
          (it != NotificationManager.IMPORTANCE_NONE).toString()
        } ?: "unknown"
      } else "not_applicable"
    } catch (_: Exception) {
      Log.i(TAG, "post_requested id=" + messageId + " app_enabled=unknown channel_enabled=unknown")
      return
    }
    Log.i(TAG, "post_requested id=" + messageId + " app_enabled=" + appEnabled +
      " channel_enabled=" + channelEnabled)
    if (WhisperIncomingCall.isRingingCall(callData, if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) displayed.channelId else null) && appEnabled == "true" &&
        channelEnabled != "false" && channelEnabled != "unknown") {
      val callId = callData["callId"] ?: callData["call_id"]
      if (!callId.isNullOrBlank()) try {
        // The library cannot depend on the app module. @Keep preserves this
        // scoped bridge in release builds; no JS runtime or account JWT needed.
        Class.forName(context.packageName + ".push.WhisperPushRecovery")
          .getMethod("acknowledgeCallPosted", Context::class.java, String::class.java)
          .invoke(null, context, callId)
      } catch (_: Exception) { /* Ring presentation succeeds even without a receipt. */ }
    }
  }

  fun postFailed(context: Context, source: Notification, error: Exception) {
    remember(context, "postFailedAt")
    val message = remote(source) ?: return
    Log.w(TAG, "post_failed id=" + id(message) + " exception=" + error.javaClass.simpleName)
  }

  /** Android bitmap decoders cannot render the SVG endpoint. DiceBear exposes
   * the identical seeded artwork as PNG; other hosts are left unchanged. */
  fun avatarUri(data: Map<String, String>, suppliedUri: Uri? = null): Uri? {
    val supplied = suppliedUri?.toString() ?: sequenceOf("image", "senderAvatar", "sender_avatar", "callerAvatar", "caller_avatar")
      .mapNotNull { data[it]?.takeIf { value -> value.isNotBlank() } }.firstOrNull()
    if (supplied != null) {
      val uri = Uri.parse(supplied)
      if (uri.host == "api.dicebear.com" && uri.path?.endsWith("/svg") == true) {
        return uri.buildUpon().path(uri.path!!.removeSuffix("/svg") + "/png").build()
      }
      return uri
    }
    val sender = data["sender_id"] ?: data["senderId"] ?: data["caller_id"] ?: data["callerId"] ?: return null
    if (sender.isBlank() || sender.length > 256) return null
    var hash = 0x811c9dc5L
    for (character in sender) hash = ((hash xor character.code.toLong()) * 0x01000193L) and 0xffffffffL
    val styles = arrayOf("adventurer", "lorelei", "notionists", "open-peeps", "personas", "micah")
    return Uri.parse("https://api.dicebear.com/9.x/" + styles[(hash % styles.size).toInt()] + "/png")
      .buildUpon().appendQueryParameter("size", "160").appendQueryParameter("seed", sender).build()
  }

  private val imageCache = LinkedHashMap<String, Bitmap>(32, 0.75f, true)
  fun loadImage(uri: Uri): Bitmap? {
    val key = uri.toString()
    synchronized(imageCache) { imageCache[key] }?.let { return it }
    if (uri.scheme != "https" && uri.scheme != "http") return null
    val task = try {
      imageExecutor.submit(Callable<Bitmap?> {
        val connection = URL(uri.toString()).openConnection()
        connection.connectTimeout = 1000
        connection.readTimeout = 1000
        connection.getInputStream().use { BitmapFactory.decodeStream(it) }
      })
    } catch (_: Exception) {
      return null
    }
    return try {
      val bitmap = task.get(1200L, TimeUnit.MILLISECONDS)
      if (bitmap != null && key.startsWith("https://api.dicebear.com/")) synchronized(imageCache) {
        imageCache[key] = bitmap
        while (imageCache.size > 32) imageCache.remove(imageCache.keys.first())
      }
      bitmap
    } catch (_: InterruptedException) {
      task.cancel(true)
      Thread.currentThread().interrupt()
      null
    } catch (_: Exception) {
      task.cancel(true)
      null
    }
  }
}
`;

/* The policy module itself. Apart from the shared renderer revision, this is
   Kotlin only: no template placeholders, no `$`. The other strings it shares
   with JavaScript (file name, category ids, preview modes) are pinned by
   tests/notification-policy.test.mjs against lib/notificationPolicy.ts. */
const WHISPER_POLICY_KOTLIN = `package expo.modules.notifications.whisper

import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import java.io.File
import org.json.JSONObject
import org.json.JSONArray

/**
 * Whisper's notification policy, read by expo-notifications' native builder.
 *
 * Generated by plugins/withWhisperNotifications.js — edit the plugin, not node_modules.
 *
 * The JavaScript app decides the preview mode and whether a user is signed in,
 * and writes that decision to filesDir/whisper-notification-policy.json. A
 * data-only push is built on this device without JavaScript running, so the file
 * is the hand-off. Anything missing or unreadable falls back to the defaults:
 * previews show the sender only, and a missing file means signed in, so a fresh
 * install is never silenced.
 */
object WhisperNotificationPolicy {
  const val RENDERER_VERSION = "${RENDERER_VERSION}"
  const val POLICY_FILE_NAME = "whisper-notification-policy.json"
  const val MESSAGE_CATEGORY_ID = "whisper-message"
  const val FRIEND_REQUEST_CATEGORY_ID = "whisper-friend-request"
  const val FRIEND_REQUEST_TYPE = "friend_request"
  const val PREVIEW_FULL = "full"
  const val PREVIEW_SENDER = "sender"
  const val PREVIEW_HIDDEN = "hidden"
  const val PLACEHOLDER_TEXT = "New message"
  const val HIDDEN_TITLE = "Whisper"
  const val YOU_NAME = "You"
  const val HISTORY_LIMIT = 5
  const val BURST_WINDOW_MS = 3000L

  class Policy(val previewMode: String, val signedIn: Boolean, val bubbles: Boolean)

  fun read(context: Context): Policy {
    val file = File(context.filesDir, POLICY_FILE_NAME)
    if (!file.exists()) return Policy(PREVIEW_SENDER, true, false)
    return try {
      val json = JSONObject(file.readText(Charsets.UTF_8))
      val mode = json.optString("previewMode", PREVIEW_SENDER)
      val safeMode = if (mode == PREVIEW_FULL || mode == PREVIEW_HIDDEN) mode else PREVIEW_SENDER
      /* Bubbles are opt-in: only an explicit true turns them on, so a policy file
         written by an older build (no such key) can never start floating windows
         over someone's screen on its own. */
      Policy(safeMode, json.optBoolean("signedIn", true), json.optBoolean("bubbles", false))
    } catch (error: Exception) {
      Policy(PREVIEW_SENDER, true, false)
    }
  }

  fun isSignedIn(context: Context): Boolean = read(context).signedIn

  fun hidesSender(context: Context, categoryId: String?): Boolean =
    categoryId == MESSAGE_CATEGORY_ID && read(context).previewMode == PREVIEW_HIDDEN

  /**
   * A friend-request push has no categoryId, so its Accept / Decline buttons are
   * chosen here. Only an incoming request names its sender; the "accepted" notice
   * names only the receiver and has nothing left to act on.
   */
  fun fallbackCategoryId(data: Map<String, String>): String? {
    return when (data["type"] ?: data["notification_type"]) {
      "message", "direct_message", "dm" -> MESSAGE_CATEGORY_ID
      "call" -> "whisper-call"
      "missed_call" -> "whisper-missed-call"
      FRIEND_REQUEST_TYPE -> if (data["sender_id"] != null || data["senderId"] != null) FRIEND_REQUEST_CATEGORY_ID else "whisper-view"
      "whisper", "feed", "public_feed", "reply", "coins", "coin_transfer", "verification", "friend_request_accepted", "default" -> "whisper-view"
      else -> data["categoryIdentifier"]?.takeIf { it in setOf(MESSAGE_CATEGORY_ID, "whisper-call", "whisper-missed-call", FRIEND_REQUEST_CATEGORY_ID, "whisper-view") }
    }
  }

  /**
   * Message notifications only. Returns false for every other category, so the
   * caller keeps Expo's presentation. Returns true once the builder carries the
   * redacted title, text and style.
   */
  fun applyContent(
    context: Context,
    identifier: String,
    categoryId: String?,
    title: String?,
    text: String?,
    builder: NotificationCompat.Builder,
    data: Map<String, String> = emptyMap(),
    avatar: android.graphics.Bitmap? = null
  ): Boolean {
    if (categoryId != MESSAGE_CATEGORY_ID) return false
    val policy = read(context)
    val previewMode = policy.previewMode
    val now = System.currentTimeMillis()
    val safeName = title?.trim()?.takeIf { it.isNotEmpty() } ?: HIDDEN_TITLE

    if (previewMode == PREVIEW_HIDDEN) {
      builder.setContentTitle(HIDDEN_TITLE)
      builder.setContentText(PLACEHOLDER_TEXT)
      builder.setStyle(NotificationCompat.BigTextStyle().bigText(PLACEHOLDER_TEXT))
      builder.setCategory(NotificationCompat.CATEGORY_MESSAGE)
      /* Still a conversation — Android's own conversation space and a bubble both
         show the chat, never the words, so a hidden-preview device keeps the
         feature without giving up the setting. */
      WhisperConversations.attach(context, identifier, HIDDEN_TITLE, policy.bubbles, builder)
      return true
    }

    val senderName = safeName
    val sender = Person.Builder().setName(senderName)
      .setKey(data["sender_id"] ?: data["senderId"] ?: identifier)
      .setIcon(androidx.core.graphics.drawable.IconCompat.createWithBitmap(avatar ?: fallbackAvatar(data))).build()
    val fullPreview = previewMode == PREVIEW_FULL
    val incoming: String =
      if (fullPreview) (text?.trim()?.takeIf { it.isNotEmpty() } ?: PLACEHOLDER_TEXT) else PLACEHOLDER_TEXT

    /* The conversation's recent lines are whatever the notification already on
       screen carries. Nothing is stored by Whisper itself, so a dismissed
       conversation starts again from zero. */
    val previous = previousNotification(context, identifier)
    val history = previous?.let { NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(it)?.messages } ?: emptyList()
    val duplicate = data["message_id"] != null && previous?.extras?.getString("whisper.last_message") == data["message_id"]
    val suppliedCount = data["unread_count"]?.toIntOrNull()?.coerceAtLeast(0)
    val unreadCount = if (suppliedCount != null) maxOf(suppliedCount, previous?.number ?: 0)
      else (previous?.number ?: history.size) + if (duplicate) 0 else 1
    val snapshot = if (fullPreview) try { JSONArray(data["unread_messages"] ?: "[]") } catch (_: Exception) { JSONArray() } else JSONArray()
    builder.extras.putString("whisper.last_message", data["message_id"])

    val burst = history.lastOrNull()?.let { now - it.timestamp < BURST_WINDOW_MS } ?: false

    val style = NotificationCompat.MessagingStyle(Person.Builder().setName(YOU_NAME).build())
      .setConversationTitle(senderName).setGroupConversation(false)
    if (snapshot.length() > 0) {
      for (index in maxOf(0, snapshot.length() - HISTORY_LIMIT) until snapshot.length()) {
        val item = snapshot.optJSONObject(index) ?: continue
        style.addMessage(NotificationCompat.MessagingStyle.Message(item.optString("text", PLACEHOLDER_TEXT).take(120), item.optLong("timestamp_ms", now), sender))
      }
    } else {
      for (prior in history.takeLast(if (duplicate) HISTORY_LIMIT else HISTORY_LIMIT - 1)) {
        val kept: CharSequence = if (fullPreview) (prior.text ?: PLACEHOLDER_TEXT) else PLACEHOLDER_TEXT
        style.addMessage(NotificationCompat.MessagingStyle.Message(kept, prior.timestamp, if (prior.person == null) null else sender))
      }
      if (!duplicate) style.addMessage(NotificationCompat.MessagingStyle.Message(incoming, now, sender))
    }

    builder.setStyle(style)
    // Set the portrait even when legacy data omitted the image field, so the
    // large-icon gate cannot leave a launcher logo in the conversation row.
    val portrait = avatar ?: fallbackAvatar(data)
    builder.setLargeIcon(badgedAvatar(context, portrait))
    builder.setContentTitle(senderName)
    builder.setContentText(if (unreadCount > 1) incoming + "  +" + (unreadCount - 1) else incoming)
    builder.setCategory(NotificationCompat.CATEGORY_MESSAGE)
    builder.setNumber(unreadCount)
    if (unreadCount > 1) builder.setSubText("+" + unreadCount.toString() + " messages")
    /* A burst of messages alerts once; the rest update the conversation quietly. */
    if (burst) builder.setOnlyAlertOnce(true)
    /* Android 11+: name the conversation so the shade groups it under
       Conversations, and offer it as a bubble when the user asked for that. */
    WhisperConversations.attach(context, identifier, senderName, policy.bubbles, builder, portrait, sender)
    return true
  }

  /** Never substitute the app logo for a missing anonymous sender portrait. */
  fun fallbackAvatar(data: Map<String, String>): android.graphics.Bitmap {
    val seed = data["sender_id"] ?: data["senderId"] ?: data["caller_id"] ?: data["callerId"] ?: "anonymous"
    val colors = intArrayOf(0xff7c3aed.toInt(), 0xff0891b2.toInt(), 0xff2563eb.toInt(), 0xffdb2777.toInt())
    val bitmap = android.graphics.Bitmap.createBitmap(160, 160, android.graphics.Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(bitmap)
    val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
    paint.color = colors[(seed.hashCode() and Int.MAX_VALUE) % colors.size]
    canvas.drawCircle(80f, 80f, 80f, paint)
    paint.color = android.graphics.Color.WHITE
    canvas.drawCircle(80f, 59f, 25f, paint)
    canvas.drawOval(36f, 91f, 124f, 155f, paint)
    return bitmap
  }

  fun badgedAvatar(context: Context, source: android.graphics.Bitmap): android.graphics.Bitmap {
    val size = 160
    val result = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(result)
    val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
    val shader = android.graphics.BitmapShader(source, android.graphics.Shader.TileMode.CLAMP, android.graphics.Shader.TileMode.CLAMP)
    val matrix = android.graphics.Matrix()
    val scale = maxOf(160f / source.width, 160f / source.height)
    matrix.setScale(scale, scale)
    matrix.postTranslate((160f-source.width*scale)/2f, (160f-source.height*scale)/2f)
    shader.setLocalMatrix(matrix); paint.shader = shader
    canvas.drawCircle(80f, 80f, 79f, paint)
    paint.shader = null; paint.color = android.graphics.Color.WHITE
    canvas.drawCircle(136f, 136f, 24f, paint)
    paint.color = android.graphics.Color.rgb(124, 58, 237)
    canvas.drawCircle(136f, 136f, 22f, paint)
    val notificationIcon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    val icon = context.getDrawable(if (notificationIcon != 0) notificationIcon else context.applicationInfo.icon)
    if (icon != null) {
      icon.setBounds(121, 121, 151, 151)
      if (notificationIcon != 0) icon.setTint(android.graphics.Color.WHITE)
      icon.draw(canvas)
    }
    return result
  }

  private fun previousNotification(context: Context, identifier: String): android.app.Notification? {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return null
    val active = try {
      manager.activeNotifications
    } catch (error: Exception) {
      return null
    }
    val match = active.firstOrNull { it.tag == identifier } ?: return null
    return match.notification
  }
}
`;

/* Android 11 put conversations in their own space in the shade: a long-lived
   shortcut with the `conversation` category, named in the notification, is what
   puts a chat there, and it is also the only thing that lets a notification
   become a bubble. Whisper's own conversation id IS the notification tag for a
   message push, so the shortcut is derived from it — no new identity, no new
   storage, and the shortcut's own intent deep-links straight to the thread.

   Everything here is best-effort and contained: a device below Android 11, a
   rate-limited ShortcutManager, an icon the platform refuses — each returns
   without touching the notification, which is exactly the behaviour before this
   patch. The bubble is attached only when the user has asked for bubbles in
   Whisper's own Settings, and Android still decides whether one is shown (the
   system bubble permission is per-app and per-user, and a user who has not
   granted it sees an ordinary notification). Kotlin only: no template
   placeholders, no `$`. */
const WHISPER_CONVERSATIONS_KOTLIN = `package expo.modules.notifications.whisper

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat

/**
 * Conversation shortcuts and bubbles, generated by
 * plugins/withWhisperNotifications.js — edit the plugin, not node_modules.
 *
 * A message notification's identifier is the conversation id (the server sends
 * it as the FCM tag). Android 11 and later group notifications that name a
 * long-lived conversation shortcut into the Conversations space, and the same
 * shortcut is what a bubble is built from. Neither is required for the
 * notification to be correct: if anything here fails, the row is posted exactly
 * as it would have been before.
 */
object WhisperConversations {
  const val SHORTCUT_ID_PREFIX = "whisper-chat-"
  const val CONVERSATION_CATEGORY = "android.shortcut.conversation"
  const val DEEP_LINK_SCHEME = "whisper"
  const val DEEP_LINK_HOST = "chat"

  /** A conversation id, exactly as the app's own IDs are shaped. */
  private val CONVERSATION_ID = Regex(
    "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
  )

  /** The conversation a notification identifier names, or null when it names none. */
  fun conversationIdOf(identifier: String?): String? {
    val value = identifier?.trim()?.removePrefix("dm-") ?: return null
    return if (CONVERSATION_ID.matches(value)) value.lowercase() else null
  }

  fun shortcutIdFor(conversationId: String?): String? {
    val id = conversationIdOf(conversationId) ?: return null
    return SHORTCUT_ID_PREFIX + id
  }

  /**
   * Names the notification's conversation and, when the user asked for bubbles,
   * offers it as one. Does nothing at all before Android 11, where neither
   * feature exists.
   */
  fun attach(
    context: Context,
    identifier: String?,
    senderName: String,
    bubblesEnabled: Boolean,
    builder: NotificationCompat.Builder,
    avatar: android.graphics.Bitmap? = null,
    sender: Person? = null
  ) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    val conversationId = conversationIdOf(identifier) ?: return
    val shortcutId = publish(context, conversationId, senderName, avatar, sender) ?: return

    builder.setShortcutId(shortcutId)
    builder.setLocusId(androidx.core.content.LocusIdCompat(shortcutId))

    if (!bubblesEnabled) return
    try {
      builder.setBubbleMetadata(NotificationCompat.BubbleMetadata.Builder(shortcutId).setDesiredHeight(640).build())
    } catch (error: Exception) {
      /* The bubble metadata is optional; the conversation notification stands. */
    }
  }

  /**
   * Publishes (or refreshes) the long-lived shortcut and returns its id, or null
   * when the platform refused. ShortcutManagerCompat.pushDynamicShortcut is the
   * call Android asks messaging apps to use for conversations: it keeps the most
   * recent ones and evicts the rest, so nothing has to be cleaned up here — and
   * it is rate limited by the platform, which is one more reason every failure
   * below is swallowed: a conversation that cannot be published is still a
   * notification that has to be posted.
   */
  private fun publish(context: Context, conversationId: String, senderName: String, avatar: android.graphics.Bitmap?, sender: Person?): String? {
    return try {
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
      launch.action = Intent.ACTION_VIEW
      launch.data = Uri.parse(DEEP_LINK_SCHEME + "://" + DEEP_LINK_HOST + "/" + conversationId)

      /* The app's notification mark when it has one, the launcher icon
         otherwise. Looked up by name because this file is compiled into the
         expo-notifications package and cannot import the app's R class. */
      val named = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      val icon = if (avatar != null) IconCompat.createWithBitmap(avatar) else IconCompat.createWithResource(context, if (named != 0) named else context.applicationInfo.icon)
      val person = sender ?: Person.Builder()
        .setName(senderName)
        .setKey(conversationId)
        .setIcon(icon)
        .setImportant(true)
        .build()

      val label = if (senderName.length > 24) senderName.substring(0, 24) else senderName
      val shortcutId = SHORTCUT_ID_PREFIX + conversationId
      val shortcut = ShortcutInfoCompat.Builder(context, shortcutId)
        .setShortLabel(label)
        .setLongLabel(label)
        .setIcon(icon)
        .setIntent(launch)
        .setCategories(setOf(CONVERSATION_CATEGORY))
        .setLongLived(true)
        .setPerson(person)
        .build()

      ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)
      shortcutId
    } catch (error: Exception) {
      null
    }
  }
}
`;

const CONTENT_INTENT_PATCHED_V1 = `    // ${FULL_SCREEN_CALL_MARKER} — incoming call pushes use the same response
    // intent for the normal banner and the Android call-screen interruption.
    val defaultResponseIntent = createNotificationResponseIntent(context, notification, defaultAction)
    builder.setContentIntent(defaultResponseIntent)
    if (notificationContent.categoryId == "whisper-call") {
      builder.setCategory(NotificationCompat.CATEGORY_CALL)
      builder.setFullScreenIntent(defaultResponseIntent, true)
    }`;

const RING_STATE_MARKER = "WHISPER_INCOMING_CALL_RING_STATE";
const INSISTENT_MARKER = "WHISPER_INCOMING_CALL_INSISTENT";

/* A RINGING CALL IS A STATE, NOT AN ALERT.
 *
 * `setFullScreenIntent` alone answers "where does the tap go when the phone is
 * locked". The rest of the call behaviour is here:
 *
 *   - ongoing and not auto-cancel: swiping the row away is not answering, and
 *     the ring must survive a stray swipe;
 *   - `setTimeoutAfter` bounds it using the remaining part of the native
 *     30-second window, measured from FCM's send time when available; the row
 *     and its ringtone can end even if JS never runs;
 *   - PRIORITY_MAX is the pre-channel fallback for the same interrupt;
 *   - FLAG_INSISTENT (below, at build time) is what makes the channel's
 *     ringtone REPEAT until the notification is dismissed — the difference
 *     between "a notification made a noise" and "a phone is ringing".
 */
const CONTENT_INTENT_PATCHED_V2 = `    // ${FULL_SCREEN_CALL_MARKER} — incoming call pushes use the same response
    // intent for the normal banner and the Android call-screen interruption.
    val defaultResponseIntent = createNotificationResponseIntent(context, notification, defaultAction)
    builder.setContentIntent(defaultResponseIntent)
    if (notificationContent.categoryId == "whisper-call") {
      // ${RING_STATE_MARKER} — a ringing call is ongoing, bounded and loud.
      // The ringtone itself belongs to the incoming-call channel
      // (whisper_incoming_calls_v2), never to a user-chosen sound.
      builder.setCategory(NotificationCompat.CATEGORY_CALL)
      builder.setFullScreenIntent(defaultResponseIntent, true)
      builder.setOngoing(true)
      builder.setAutoCancel(false)
      builder.setTimeoutAfter(expo.modules.notifications.whisper.WhisperIncomingCall.RING_WINDOW_MS)
      builder.setPriority(NotificationCompat.PRIORITY_MAX)
    }`;

// Upgrade the previous full-window timeout in place, including installs that
// ran an earlier prebuild against this same node_modules tree.
const CONTENT_INTENT_PATCHED = CONTENT_INTENT_PATCHED_V2.replace(
  "      builder.setTimeoutAfter(expo.modules.notifications.whisper.WhisperIncomingCall.RING_WINDOW_MS)",
  `      // ${REMAINING_RING_MARKER} — delayed FCM deliveries do not receive a fresh window.
      val sentAtMs = notification.originDate.time
      val ageMs = if (sentAtMs > 0L) (System.currentTimeMillis() - sentAtMs).coerceAtLeast(0L) else 0L
      val windowMs = expo.modules.notifications.whisper.WhisperIncomingCall.RING_WINDOW_MS
      // setTimeoutAfter(0) disables expiry, so stale deliveries get 1ms.
      val remainingMs = (windowMs - ageMs).coerceIn(1L, windowMs)
      builder.setTimeoutAfter(remainingMs)`
);

const BUILD_RETURN_ANCHOR = `    return builder.build()
  }`;

const BUILD_RETURN_PATCHED = `    val built = builder.build()
    // ${INSISTENT_MARKER} — a ringing call repeats its ringtone until it is
    // answered, declined, cancelled or expires. Android ends the channel's
    // sound when the notification goes away, so dismissing the row IS stopping
    // the ring; there is no second player to stop.
    if (notificationContent.categoryId == "whisper-call") {
      built.flags = built.flags or Notification.FLAG_INSISTENT or Notification.FLAG_NO_CLEAR
    }
    return built
  }`;

const PRESENTATION_MARKER = "WHISPER_PRESENT_INSIDE_BROADCAST";
const PRESENTATION_ANCHOR = `    CoroutineScope(Dispatchers.IO).launch {
      val androidNotification = createNotification(notification, behavior)

      NotificationManagerCompat.from(context).notify(
        notification.notificationRequest.identifier,
        getNotifyId(notification.notificationRequest),
        androidNotification
      )
    }`;
const PRESENTATION_PATCHED_V1 = `    // ${PRESENTATION_MARKER} — NotificationsService handles this on a
    // goAsync() worker, not the main thread. Do not finish that broadcast until
    // the system has been asked to post; an unscoped coroutine can be killed
    // after the receiver finishes and before notify(). Avatar work is bounded.
    try {
      kotlinx.coroutines.runBlocking(Dispatchers.IO) {
        val androidNotification = createNotification(notification, behavior)
        NotificationManagerCompat.from(context).notify(
          notification.notificationRequest.identifier,
          getNotifyId(notification.notificationRequest),
          androidNotification
        )
        expo.modules.notifications.whisper.WhisperNotificationReliability.postRequested(context, notification, androidNotification)
      }
    } catch (error: Exception) {
      expo.modules.notifications.whisper.WhisperNotificationReliability.postFailed(context, notification, error)
      throw error
    }`;

// A sign-out can happen while the optional image is loading. Re-check the native
// gate immediately before posting, not only when the FCM was first received.
const PRESENTATION_PATCHED_V2 = PRESENTATION_PATCHED_V1.replace(
  "        NotificationManagerCompat.from(context).notify(",
  `        // WHISPER_RECHECK_SIGNED_IN_BEFORE_POST — do not resurrect a signed-out alert.\n        val remote = notification.notificationRequest.trigger as? expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger\n        if (remote != null && !expo.modules.notifications.whisper.WhisperNotificationPolicy.isSignedIn(context)) {\n          expo.modules.notifications.whisper.WhisperNotificationReliability.signedOut(remote.remoteMessage)\n          return@runBlocking\n        }\n        NotificationManagerCompat.from(context).notify(`
);

// Local/scheduled notifications are not the direct-FCM path under audit;
// preserve Expo's original asynchronous behavior for them.
const PRESENTATION_PATCHED_LEGACY = PRESENTATION_PATCHED_V2.replace(
  "    try {\n      kotlinx.coroutines.runBlocking(Dispatchers.IO) {",
  `    // WHISPER_REMOTE_BROADCAST_ONLY — leave local notifications unchanged.\n    if (notification.notificationRequest.trigger !is expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger) {\n${PRESENTATION_ANCHOR.split("\n").map((line) => `  ${line}`).join("\n")}\n      return\n    }\n    try {\n      kotlinx.coroutines.runBlocking(Dispatchers.IO) {`
);

// Both remote and locally synthesized calls use the same native ring owner.
const PRESENTATION_NOTIFY = `        NotificationManagerCompat.from(context).notify(
          notification.notificationRequest.identifier,
          getNotifyId(notification.notificationRequest),
          androidNotification
        )`;
const PRESENTATION_PATCHED = PRESENTATION_PATCHED_LEGACY.replaceAll(PRESENTATION_NOTIFY,
  `        // WHISPER_NATIVE_RING_PRESENTATION
        if (!expo.modules.notifications.whisper.WhisperIncomingCallService.present(context, notification.notificationRequest.identifier, androidNotification)) {
${PRESENTATION_NOTIFY.split("\n").map(line => "  " + line).join("\n")}
          if (notification.notificationRequest.content.categoryId == "whisper-call") {
            expo.modules.notifications.whisper.WhisperNotificationReliability.postRequested(context, notification, androidNotification)
          }
        }`).replace(
  "        expo.modules.notifications.whisper.WhisperNotificationReliability.postRequested(context, notification, androidNotification)",
  `        if (notification.notificationRequest.content.categoryId != "whisper-call") {
          expo.modules.notifications.whisper.WhisperNotificationReliability.postRequested(context, notification, androidNotification)
        }`);

const FOREGROUND_MARKER = "WHISPER_FOREGROUND_DATA_MESSAGE";
const FOREGROUND_ANCHOR = `    if (content is RemoteNotificationContent && content.isDataOnly) {
      // We do not notify JS about data-only notifications, for consistency with iOS.
      // onDidReceiveNotification is triggered
      // and JS task will run if set up
      return
    }`;
const FOREGROUND_PATCHED = `    if (content is RemoteNotificationContent && content.isDataOnly) {
      // ${FOREGROUND_MARKER} — SDK 57 otherwise discards Whisper's visible
      // direct-FCM messages in the foreground before its JS presentation policy
      // can suppress an open conversation. Silent controls and every other
      // data-only route retain Expo's original behavior.
      val trigger = notification.notificationRequest.trigger as? expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger
      val visibleMessage = trigger?.remoteMessage?.data?.get("type") == "message" &&
        content.categoryId == "whisper-message" &&
        !(content.title.isNullOrBlank() && content.text.isNullOrBlank())
      val visibleCall = content.categoryId == "whisper-call" && trigger != null &&
        expo.modules.notifications.whisper.WhisperIncomingCall.isRingingCall(trigger.remoteMessage.data, trigger.remoteMessage.notification?.channelId)
      if (!visibleMessage && !visibleCall) return
    }`;

const RECEIVED_DIAGNOSTICS_MARKER = "WHISPER_SAFE_FCM_DIAGNOSTICS";

/** The Kotlin file with the fallback in place. Pure, so it can be tested. */
function patchSource(source) {
  if (source.includes(IMAGE_PATCHED_V3)) return source.replace(IMAGE_PATCHED_V3, IMAGE_PATCHED);
  if (source.includes(IMAGE_PATCHED_V1)) return source.replace(IMAGE_PATCHED_V1, IMAGE_PATCHED);
  if (source.includes(IMAGE_PATCHED_V2)) return source.replace(IMAGE_PATCHED_V2, IMAGE_PATCHED);
  if (source.includes(MARKER)) {
    if (!source.includes(IMAGE_PATCHED)) throw new Error("withWhisperNotifications: existing image patch changed");
    return source;
  }
  for (const [anchor, label] of [
    [IMPORT_ANCHOR, "the RemoteMessage import"],
    [IMAGE_ANCHOR, "RemoteNotificationContent.getImage"],
    [CONTAINS_ANCHOR, "RemoteNotificationContent.containsImage"],
  ]) {
    if (!source.includes(anchor)) {
      throw new Error(
        `withWhisperNotifications: expo-notifications changed — ${label} is not where it was. ` +
          "Re-read android/…/RemoteNotificationContent.kt and update the patch, then bump the module."
      );
    }
  }
  return source
    .replace(IMPORT_ANCHOR, IMPORT_PATCHED)
    .replace(IMAGE_ANCHOR, IMAGE_PATCHED)
    .replace(CONTAINS_ANCHOR, CONTAINS_PATCHED);
}

/**
 * The delegate file names its own package; only that file owns the dismissal
 * entry points the ring patch anchors on. Fixtures and eval'd excerpts do not
 * carry it, so they exercise the presentation upgrade alone.
 */
const PRESENTATION_PACKAGE = "package expo.modules.notifications.service.delegates";

/**
 * A dismissed row must also stop a ringing phone: cancellation has to precede
 * any queued or delayed invitation, or the ring outlives the notification it
 * came with. Anchored on the delegate's two dismissal entry points.
 */
function patchNativeRingDismissal(source) {
  if (source.includes("WHISPER_NATIVE_RING_DISMISS")) return source;
  const anchor = "    identifiers.forEach { identifier ->";
  if (!source.includes(anchor)) throw new Error("withWhisperNotifications: native ring dismissal anchor changed");
  let out = source.replace(anchor, anchor + `
      // WHISPER_NATIVE_RING_DISMISS: cancellation precedes queued/delayed invitations.
      expo.modules.notifications.whisper.WhisperIncomingCallService.stop(context, identifier)`);
  const all = "  override fun dismissAllNotifications() = NotificationManagerCompat.from(context).cancelAll()";
  if (!out.includes(all)) throw new Error("withWhisperNotifications: dismiss-all anchor changed");
  out = out.replace(all, `  override fun dismissAllNotifications() {
    expo.modules.notifications.whisper.WhisperIncomingCallService.stopAll(context)
    NotificationManagerCompat.from(context).cancelAll()
  }`);
  return out;
}

function patchPresentationSource(source) {
  source = source.replace('if (behavior?.shouldPresentAlert == false) {',
    'if (behavior?.shouldPresentAlert == false && notification.notificationRequest.content.categoryId != "whisper-call") {');

  /* The presentation coroutine is checked first: a source that moved upstream
     must report that, not whichever downstream anchor was reached first. */
  if (source.includes(PRESENTATION_PATCHED_LEGACY)) source = source.replace(PRESENTATION_PATCHED_LEGACY, PRESENTATION_PATCHED);
  // Upgrade already-prebuilt node_modules before comparing complete markers.
  source = source.replace(
    "WhisperNotificationReliability.postFailed(notification, error)",
    "WhisperNotificationReliability.postFailed(context, notification, error)"
  );
  if (source.includes(PRESENTATION_PATCHED_V2)) {
    source = replaceOnce(source, PRESENTATION_PATCHED_V2, PRESENTATION_PATCHED);
  } else if (source.includes(PRESENTATION_PATCHED_V1)) {
    source = replaceOnce(source, PRESENTATION_PATCHED_V1, PRESENTATION_PATCHED);
  } else if (source.includes(PRESENTATION_MARKER)) {
    if (!source.includes(PRESENTATION_PATCHED)) throw new Error("withWhisperNotifications: existing presentation patch changed");
  } else if (!source.includes(PRESENTATION_ANCHOR)) {
    throw new Error("withWhisperNotifications: expo-notifications changed — presentation coroutine is not where it was.");
  } else {
    source = source.replace(PRESENTATION_ANCHOR, PRESENTATION_PATCHED);
  }

  /* Only the real delegate can be asked for its dismissal entry points. */
  if (source.includes(PRESENTATION_PACKAGE)) source = patchNativeRingDismissal(source);
  return source;
}

function patchForegroundHandlerSource(source) {
  source = source.replace('      if (!visibleMessage) return', `      val visibleCall = content.categoryId == "whisper-call" && trigger != null &&
        expo.modules.notifications.whisper.WhisperIncomingCall.isRingingCall(trigger.remoteMessage.data, trigger.remoteMessage.notification?.channelId)
      if (!visibleMessage && !visibleCall) return`);
  if (source.includes(FOREGROUND_MARKER)) {
    if (!source.includes(FOREGROUND_PATCHED)) throw new Error("withWhisperNotifications: existing foreground patch changed");
    return source;
  }
  if (!source.includes(FOREGROUND_ANCHOR)) {
    throw new Error("withWhisperNotifications: expo-notifications changed — foreground data-only guard is not where it was.");
  }
  return source.replace(FOREGROUND_ANCHOR, FOREGROUND_PATCHED);
}

function patchDeliveryDiagnosticsSource(source) {
  if (source.includes(RECEIVED_DIAGNOSTICS_MARKER)) {
    if (!source.includes("WhisperNotificationReliability.received(remoteMessage)") ||
        !source.includes('android.util.Log.i("WhisperPush", "token_received")') ||
        !source.includes('android.util.Log.w("WhisperPush", "fcm_reported_dropped_messages")')) {
      throw new Error("withWhisperNotifications: existing FCM diagnostics patch changed");
    }
    return source;
  }
  const tokenAnchor = "  override fun onNewToken(token: String) {\n";
  const droppedAnchor = "  override fun onDeletedMessages() {\n";
  if (!source.includes(MESSAGE_RECEIVED_ANCHOR) || !source.includes(tokenAnchor) || !source.includes(droppedAnchor)) {
    throw new Error("withWhisperNotifications: expo-notifications changed — FCM diagnostic anchors are missing.");
  }
  return source
    .replace(MESSAGE_RECEIVED_ANCHOR, `${MESSAGE_RECEIVED_ANCHOR}    // ${RECEIVED_DIAGNOSTICS_MARKER}: no payload or token values are logged.\n    expo.modules.notifications.whisper.WhisperNotificationReliability.received(remoteMessage)\n`)
    .replace(tokenAnchor, `${tokenAnchor}    android.util.Log.i("WhisperPush", "token_received")\n`)
    .replace(droppedAnchor, `${droppedAnchor}    android.util.Log.w("WhisperPush", "fcm_reported_dropped_messages")\n`);
}

/**
 * Patch the FCM entry point so a control packet dismisses a row instead of being
 * presented: `action=cancel` for a ringing call, `action=dismiss` for a
 * conversation read on another device.
 */
function patchFirebaseMessagingDelegateSource(source) {
  source = source.replaceAll("isRingingCall(remoteMessage.data)", "isRingingCall(remoteMessage.data, remoteMessage.notification?.channelId)");
  let out = source;
  if (!out.includes(DISMISS_MARKER)) {
    /* Upgrade the older cancel-only control block without inserting twice. */
    if (out.includes(MESSAGE_RECEIVED_PATCHED_V1)) {
      out = out.replace(MESSAGE_RECEIVED_PATCHED_V1, MESSAGE_RECEIVED_PATCHED);
    } else if (out.includes(MESSAGE_RECEIVED_ANCHOR)) {
      out = out.replace(MESSAGE_RECEIVED_ANCHOR, MESSAGE_RECEIVED_PATCHED);
    } else {
      throw new Error(
        "withWhisperNotifications: expo-notifications changed — FirebaseMessagingDelegate.onMessageReceived is not where it was. " +
          "Re-read service/delegates/FirebaseMessagingDelegate.kt and update the patch."
      );
    }
  }
  const cancelStateMarker = "WHISPER_CALL_CANCEL_STATE";
  if (!out.includes(cancelStateMarker)) {
    /* Upgrade an already-patched delegate: record the caller cancellation in
       the native state machine before dismissal stops the ring. */
    const cancelDismissAnchor = `      if (!identifier.isNullOrBlank()) {
        NotificationsService.dismiss(context, arrayOf(identifier))
      }`;
    if (out.includes(cancelDismissAnchor)) {
      out = replaceOnce(out, cancelDismissAnchor, `      if (!identifier.isNullOrBlank()) {
        // ${cancelStateMarker} — cancellation is recorded before dismissal.
        if (control == "cancel") {
          expo.modules.notifications.whisper.WhisperCallStateMachine.transition(context, identifier, expo.modules.notifications.whisper.WhisperCallStateMachine.State.CANCELLED)
        }
        NotificationsService.dismiss(context, arrayOf(identifier))
      }`);
    }
  }
  if (!out.includes(STALE_CALL_PUSH_MARKER)) {
    const anchor = '    DebugLogging.logRemoteMessage("FirebaseMessagingDelegate.onMessageReceived: message", remoteMessage)';
    if (!out.includes(anchor)) throw new Error("withWhisperNotifications: FCM call freshness anchor changed");
    out = out.replace(anchor, `    // ${STALE_CALL_PUSH_MARKER} — a late invitation must not start a new ring.
    // A missing sentTime cannot prove staleness; the native notification still
    // receives a bounded window. Cancellation/dismissal packets ran above.
    if (expo.modules.notifications.whisper.WhisperIncomingCall.isRingingCall(remoteMessage.data, remoteMessage.notification?.channelId)) {
      val sentAtMs = remoteMessage.sentTime
      if (sentAtMs > 0L && System.currentTimeMillis() - sentAtMs >= expo.modules.notifications.whisper.WhisperIncomingCall.RING_WINDOW_MS) return
    }
${anchor}`);
  }
  return out;
}

/**
 * Patch call-category notifications to use Android's full-screen call intent,
 * and to behave like a ringing phone while they are up.
 *
 * Idempotent through two markers, and it upgrades a v1 install (full-screen
 * intent only) in place instead of inserting the block twice.
 */
function patchExpoNotificationBuilderSource(source) {
  let out = source;
  if (out.includes(CONTENT_INTENT_PATCHED_V2)) {
    out = out.replace(CONTENT_INTENT_PATCHED_V2, CONTENT_INTENT_PATCHED);
  } else if (out.includes(RING_STATE_MARKER) && !out.includes(REMAINING_RING_MARKER)) {
    throw new Error("withWhisperNotifications: existing call timeout patch changed; cannot safely upgrade it");
  }
  if (!out.includes(RING_STATE_MARKER)) {
    if (out.includes(CONTENT_INTENT_PATCHED_V1)) {
      out = out.replace(CONTENT_INTENT_PATCHED_V1, CONTENT_INTENT_PATCHED);
    } else if (out.includes(CONTENT_INTENT_ANCHOR)) {
      out = out.replace(CONTENT_INTENT_ANCHOR, CONTENT_INTENT_PATCHED);
    } else {
      throw new Error(
        "withWhisperNotifications: expo-notifications changed — ExpoNotificationBuilder content intent is not where it was. " +
          "Re-read notifications/presentation/builders/ExpoNotificationBuilder.kt and update the patch."
      );
    }
  }
  // A background FCM can arrive before the JS runtime has ever created the
  // channel. Create it BEFORE createBuilder asks Expo for the channel id;
  // otherwise Expo silently substitutes its ordinary notification channel.
  const ensureMarker = "WHISPER_CALL_ENSURE_CHANNEL_BEFORE_BUILDER";
  if (!out.includes(ensureMarker)) {
    const anchor = "    val builder = createBuilder()";
    if (!out.includes(anchor)) throw new Error("withWhisperNotifications: call builder anchor changed");
    out = out.replace(anchor, `    // ${ensureMarker}
    if (notificationContent.categoryId == "whisper-call") {
      expo.modules.notifications.whisper.WhisperIncomingCall.ensureChannel(context)
    }
    val builder = createBuilder()`);
  }
  // Android 7 has no channels. Use the ring stream and the actual system
  // ringtone explicitly instead of Expo's default notification chime.
  const legacyMarker = "WHISPER_CALL_LEGACY_RINGTONE";
  if (!out.includes(legacyMarker)) {
    const anchor = "    applySoundsAndVibrations(content, builder)";
    if (!out.includes(anchor)) throw new Error("withWhisperNotifications: call sound anchor changed");
    out = out.replace(anchor, `    applySoundsAndVibrations(content, builder)
    // ${legacyMarker}
    if (notificationContent.categoryId == "whisper-call" && Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      builder.setSound(Settings.System.DEFAULT_RINGTONE_URI, android.media.AudioManager.STREAM_RING)
      builder.setVibrate(longArrayOf(0, 1000, 1000))
    }`);
  }
  if (!out.includes(INSISTENT_MARKER)) {
    if (!out.includes(BUILD_RETURN_ANCHOR)) {
      throw new Error(
        "withWhisperNotifications: expo-notifications changed — ExpoNotificationBuilder.build() no longer ends in `return builder.build()`. " +
          "Re-read notifications/presentation/builders/ExpoNotificationBuilder.kt and update the patch."
      );
    }
    out = out.replace(BUILD_RETURN_ANCHOR, BUILD_RETURN_PATCHED);
  }
  const localDeadlineMarker = "WHISPER_LOCAL_RING_DEADLINE";
  if (!out.includes(localDeadlineMarker)) {
    const anchor = "      builder.setTimeoutAfter(remainingMs)";
    if (!out.includes(anchor)) throw new Error("withWhisperNotifications: ring timeout anchor changed");
    out = out.replace(anchor, anchor + `
      // ${localDeadlineMarker}: locally synthesized rings keep the original deadline.
      val localRing = context.getSharedPreferences("whisper-call-ring-deadline", android.content.Context.MODE_PRIVATE)
      if (localRing.getString("id", null) == notification.notificationRequest.identifier) {
        val localRemaining = (localRing.getLong("deadlineAt", 0L) - System.currentTimeMillis()).coerceAtLeast(1L)
        builder.setTimeoutAfter(minOf(remainingMs, localRemaining))
      }`);
  }

  const oldCaller = '.setImportant(true).build()\n      builder.clearActions()';
  const callerWithAvatar = '.setImportant(true)\n        .setIcon(androidx.core.graphics.drawable.IconCompat.createWithBitmap(whisperAvatar ?: expo.modules.notifications.whisper.WhisperNotificationPolicy.fallbackAvatar(whisperData))).build()\n      builder.clearActions()';
  if (out.includes("WHISPER_NATIVE_INCOMING_CALL_STYLE") && out.includes(oldCaller)) out = replaceOnce(out, oldCaller, callerWithAvatar);
  const callStyleMarker = "WHISPER_NATIVE_INCOMING_CALL_STYLE";
  if (!out.includes(callStyleMarker)) {
    const timeout = "      builder.setTimeoutAfter(remainingMs)";
    const localTimeout = "        builder.setTimeoutAfter(minOf(remainingMs, localRemaining))";
    if (!out.includes(timeout) || !out.includes(localTimeout)) throw new Error("withWhisperNotifications: call activity deadline anchors changed");
    const deadline = "expo.modules.notifications.whisper.WhisperIncomingCallActivity.DEADLINE_EXTRA";
    out = out.replace(timeout, timeout + `\n      builder.extras.putLong(${deadline}, System.currentTimeMillis() + remainingMs)`)
      .replace(localTimeout, localTimeout + `\n        builder.extras.putLong(${deadline}, System.currentTimeMillis() + minOf(remainingMs, localRemaining))`);
    const anchor = "    val built = builder.build()";
    if (!out.includes(anchor)) throw new Error("withWhisperNotifications: call style build anchor changed");
    out = out.replace(anchor, `    // ${callStyleMarker} — Android draws the compact Answer/Decline
    // call banner (and lock-screen template). These are Expo's existing
    // response intents, so cold/background actions retain the same IDs.
    // Build them natively: JS category registration need not have run yet.
    if (notificationContent.categoryId == "whisper-call") {
      val answer = createNotificationResponseIntent(context, notification,
        NotificationAction("whisper-call-accept", "Answer", true))
      val decline = createNotificationResponseIntent(context, notification,
        NotificationAction("whisper-call-decline", "Decline", false))
      val caller = androidx.core.app.Person.Builder()
        .setName(notificationContent.title?.toString()?.takeIf { it.isNotBlank() } ?: "Whisper call")
        .setImportant(true)
        .setIcon(androidx.core.graphics.drawable.IconCompat.createWithBitmap(whisperAvatar ?: expo.modules.notifications.whisper.WhisperNotificationPolicy.fallbackAvatar(whisperData))).build()
      builder.clearActions()
      builder.setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer))
      val expiresAt = builder.extras.getLong(expo.modules.notifications.whisper.WhisperIncomingCallActivity.DEADLINE_EXTRA, 0L)
      val callScreen = expo.modules.notifications.whisper.WhisperIncomingCallActivity.pendingIntent(
        context, notification.notificationRequest.identifier, caller.name.toString(), expiresAt, answer, decline,
        // Voice vs video is the server's call_type fact (stamped by the push
        // function from call_logs); unknown stays null → neutral label.
        when (whisperData["call_type"] ?: whisperData["callType"] ?: whisperData["video"]) {
          "video", "true" -> true
          "audio", "false" -> false
          else -> null
        }, whisperAvatar)
      builder.setFullScreenIntent(callScreen, true)
      // One call-id notification owns the ring; a duplicate push must not
      // restart it or emit a second beep. Android channel/DND settings apply.
      builder.setOnlyAlertOnce(true)
    }
${anchor}`);
  }

  /* Upgrade an already-built call-style block: the full-screen surface gains
     the server-decided voice/video label and the caller's avatar. */
  const fsiArgsAnchor = "caller.name.toString(), expiresAt, answer, decline)";
  if (out.includes(fsiArgsAnchor)) {
    out = replaceOnce(out, fsiArgsAnchor, `caller.name.toString(), expiresAt, answer, decline,
        when (whisperData["call_type"] ?: whisperData["callType"] ?: whisperData["video"]) {
          "video", "true" -> true
          "audio", "false" -> false
          else -> null
        }, whisperAvatar)`);
  }

  out = out.replace('NotificationAction("whisper-call-decline", "Decline", true)', 'NotificationAction("whisper-call-decline", "Decline", false)');
  const callSoundMarker = "WHISPER_CALL_CHANNEL_MAY_ALERT";
  if (!out.includes(callSoundMarker)) {
    const anchor = "    val built = builder.build()";
    if (!out.includes(anchor)) throw new Error("withWhisperNotifications: call alert build anchor changed");
    out = replaceOnce(out, anchor, `    // ${callSoundMarker}: local/legacy content must not silence a call
    // before Android applies its ringtone channel. Channel mute/DND still apply.
    if (notificationContent.categoryId == "whisper-call") builder.setSilent(false)
${anchor}`);
  }
  const channelMarker = "WHISPER_FINAL_CALL_CHANNEL";
  if (!out.includes(channelMarker)) {
    const anchor = "    val built = builder.build()";
    if (!out.includes(anchor)) throw new Error("withWhisperNotifications: final call channel anchor changed");
    out = replaceOnce(out, anchor, `    // ${channelMarker}: enforce after every Expo/default-channel fallback.
    if (notificationContent.categoryId == "whisper-call" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      builder.setChannelId(expo.modules.notifications.whisper.WhisperIncomingCall.resolveChannel(context))
    }
${anchor}`);
  }
  const portraitMarker = "WHISPER_FINAL_MESSAGE_PORTRAIT";
  if (!out.includes(portraitMarker)) {
    const anchor = "    val built = builder.build()";
    if (!out.includes(anchor)) throw new Error("withWhisperNotifications: final portrait anchor changed");
    out = replaceOnce(out, anchor, `    // ${portraitMarker}: the final message icon is the sender portrait,
    // never Expo's launcher fallback. A small Whisper badge is composed for
    // OEMs that do not render conversation shortcut badging themselves.
    if (content.categoryId == "whisper-message") {
      if (expo.modules.notifications.whisper.WhisperNotificationPolicy.hidesSender(context, content.categoryId)) {
        builder.setLargeIcon(null as android.graphics.Bitmap?)
      } else {
        val portrait = whisperAvatar ?: expo.modules.notifications.whisper.WhisperNotificationPolicy.fallbackAvatar(whisperData)
        builder.setLargeIcon(expo.modules.notifications.whisper.WhisperNotificationPolicy.badgedAvatar(context, portrait))
      }
    }
${anchor}`);
  }
  // An earlier generic alert may already own the call ID. Suppressing alerts
  // on its first corrected update would leave the user with only that ding.
  out = out.replace(
    "      builder.setOnlyAlertOnce(true)",
    "      builder.setOnlyAlertOnce(expo.modules.notifications.whisper.WhisperIncomingCall.hasPresentedRing(context, notification.notificationRequest.identifier))"
  );
  return out;
}

/**
 * Patch the channel manager so an imported file, or the phone's own ringtone,
 * can be a channel's sound. Upgrades a v1 (file-only) install in place.
 */
function patchChannelManagerSource(source) {
  let out = source;
  if (!out.includes(CHANNEL_SOUND_PATCHED)) {
    if (out.includes(CHANNEL_SOUND_PATCHED_V2)) {
      out = replaceOnce(out, CHANNEL_SOUND_PATCHED_V2, CHANNEL_SOUND_PATCHED);
    } else if (out.includes(CHANNEL_SOUND_PATCHED_V1)) {
      out = replaceOnce(out, CHANNEL_SOUND_PATCHED_V1, CHANNEL_SOUND_PATCHED);
    } else if (out.includes(CHANNEL_SOUND_MARKER)) {
      throw new Error("withWhisperNotifications: existing sound resolution patch changed");
    } else if (out.includes(CHANNEL_SOUND_ANCHOR)) {
      out = replaceOnce(out, CHANNEL_SOUND_ANCHOR, CHANNEL_SOUND_PATCHED);
    } else {
      throw new Error("withWhisperNotifications: expo-notifications changed — the channel manager's sound resolution moved");
    }
  }
  // Some older SDKs did not expose customSoundExists. When present, avoid a
  // false missing-resource error for an intentionally grantable content URI.
  if (!out.includes(CUSTOM_SOUND_EXISTS_PATCHED)) {
    if (out.includes(CUSTOM_SOUND_EXISTS_PATCHED_V1)) {
      out = replaceOnce(out, CUSTOM_SOUND_EXISTS_PATCHED_V1, CUSTOM_SOUND_EXISTS_PATCHED);
    } else if (out.includes(CUSTOM_SOUND_EXISTS_ANCHOR)) {
      out = replaceOnce(out, CUSTOM_SOUND_EXISTS_ANCHOR, CUSTOM_SOUND_EXISTS_PATCHED);
    }
  }
  return out;
}

/* Each policy patch is idempotent on its own marker and validates its anchor
   before returning. A replacer FUNCTION, not a string, is passed to `replace`:
   a string replacement would interpret any `$&`-style sequence in the Kotlin. */
function replaceOnce(source, anchor, patched) {
  return source.replace(anchor, () => patched);
}

/** Friend-request category fallback in the content model. */
function patchRemoteContentPolicySource(source) {
  source = source.replaceAll("isRingingCall(remoteMessage.data)", "isRingingCall(remoteMessage.data, remoteMessage.notification?.channelId)");
  if (source.includes(CATEGORY_PATCHED_V1)) return replaceOnce(source, CATEGORY_PATCHED_V1, CATEGORY_PATCHED);
  if (source.includes(POLICY_CATEGORY_MARKER)) return source;
  if (!source.includes(CATEGORY_ANCHOR)) {
    throw new Error(
      "withWhisperNotifications: expo-notifications changed — RemoteNotificationContent.categoryId is not where it was. " +
        "Re-read notifications/model/RemoteNotificationContent.kt and update the policy patch."
    );
  }
  return replaceOnce(source, CATEGORY_ANCHOR, CATEGORY_PATCHED);
}

/** Message notifications take the Whisper policy in the builder. */
function patchBuilderPolicySource(source) {
  source = source.replace(LARGE_ICON_GATE_PATCHED_V1, LARGE_ICON_GATE_PATCHED);
  if (source.includes(BUILDER_PATCHED)) return source;
  if (source.includes(BUILDER_PATCHED_V3)) source = replaceOnce(source, BUILDER_PATCHED_V3, BUILDER_PATCHED);
  if (source.includes(BUILDER_PATCHED_V2)) source = replaceOnce(source, BUILDER_PATCHED_V2, BUILDER_PATCHED);
  if (source.includes(BUILDER_PATCHED_V1)) source = replaceOnce(source, BUILDER_PATCHED_V1, BUILDER_PATCHED);
  if (source.includes(POLICY_BUILDER_MARKER)) return source;
  if (!source.includes(BUILDER_ANCHOR) || !source.includes(LARGE_ICON_GATE_ANCHOR)) {
    throw new Error(
      "withWhisperNotifications: expo-notifications changed — ExpoNotificationBuilder's style or large-icon block is not where it was. " +
        "Re-read notifications/presentation/builders/ExpoNotificationBuilder.kt and update the policy patch."
    );
  }
  let patched = replaceOnce(source, BUILDER_ANCHOR, BUILDER_PATCHED);
  patched = replaceOnce(patched, LARGE_ICON_GATE_ANCHOR, LARGE_ICON_GATE_PATCHED);
  return patched;
}

/* Expo infers its own transport from a JSON-looking body. A Whisper DM can
   legitimately contain JSON, but it still needs its complete FCM routing data
   for open-chat suppression, tap and actions. Leave Expo and other routes alone. */
function patchDirectMessageSerializerSource(source) {
  const requestMarker = "WHISPER_DIRECT_MESSAGE_REQUEST_DATA";
  const responseMarker = "WHISPER_DIRECT_MESSAGE_RESPONSE_DATA";
  const requestPatch = `        // ${requestMarker} — a JSON message body is not an Expo transport marker.\n        if (isValidJSONString(dataBody) &&\n            !("message".equals(data.get("type")) && "whisper-message".equals(data.get("categoryId")))) {`;
  const responsePatch = `    // ${responseMarker} — preserve routing even when the direct FCM body is JSON.\n    if (isValidJSONString(body) &&\n        !("message".equals(extras.getString("type")) && "whisper-message".equals(extras.getString("categoryId")))) {`;
  let out = source;
  if (out.includes(requestMarker)) {
    if (!out.includes(requestPatch)) throw new Error("withWhisperNotifications: existing notification request serializer patch changed");
  } else {
    const anchor = "        if (isValidJSONString(dataBody)) {";
    if (!out.includes(anchor)) throw new Error("withWhisperNotifications: notification request serializer changed");
    out = replaceOnce(out, anchor, requestPatch);
  }
  if (out.includes(responseMarker)) {
    if (!out.includes(responsePatch)) throw new Error("withWhisperNotifications: existing notification response serializer patch changed");
  } else {
    const anchor = "    if (isValidJSONString(body) ) {";
    if (!out.includes(anchor)) throw new Error("withWhisperNotifications: notification response serializer changed");
    out = replaceOnce(out, anchor, responsePatch);
  }
  return out;
}

function patchBuilderImageFallbackSource(source) {
  const marker = "WHISPER_BOUNDED_AVATAR_FALLBACK";
  const anchor = "      bitmap?.let { builder.setLargeIcon(it) }";
  const previous = `      // ${marker} — a slow or unavailable avatar must not prevent a notification.\n      if (bitmap != null) builder.setLargeIcon(bitmap) else builder.setLargeIcon(largeIcon)`;
  const previousV2 = `      // ${marker} — anonymous sender avatar with the Whisper app badge.\n      if (bitmap != null) builder.setLargeIcon(if (content.categoryId == "whisper-message") expo.modules.notifications.whisper.WhisperNotificationPolicy.badgedAvatar(context, bitmap) else bitmap) else builder.setLargeIcon(largeIcon)`;
  const patched = `      // ${marker} — Android Conversations draws the app badge over the sender shortcut.\n      if (bitmap != null) builder.setLargeIcon(if (content.categoryId == "whisper-message" && Build.VERSION.SDK_INT < 30) expo.modules.notifications.whisper.WhisperNotificationPolicy.badgedAvatar(context, bitmap) else bitmap) else builder.setLargeIcon(largeIcon)`;
  source = source.replace("      val bitmap = notificationContent.getImage(context)", "      val bitmap = whisperAvatar ?: notificationContent.getImage(context)");
  if (source.includes(previousV2)) return replaceOnce(source, previousV2, patched);
  if (source.includes(previous)) return replaceOnce(source, previous, patched);
  if (source.includes(marker)) {
    if (!source.includes(patched)) throw new Error("withWhisperNotifications: existing avatar fallback patch changed");
    return source;
  }
  if (!source.includes(anchor)) {
    throw new Error("withWhisperNotifications: expo-notifications changed — image fallback is not where it was.");
  }
  return replaceOnce(source, anchor, patched);
}

/** A signed-out device presents nothing for the account it no longer has. */
function patchSignedInGateSource(source) {
  if (source.includes(SIGNED_IN_PATCHED)) return source;
  if (source.includes(SIGNED_IN_PATCHED_V1)) return replaceOnce(source, SIGNED_IN_PATCHED_V1, SIGNED_IN_PATCHED);
  if (source.includes(POLICY_SIGNED_IN_MARKER)) throw new Error("withWhisperNotifications: existing signed-in gate changed");
  if (!source.includes(SIGNED_IN_ANCHOR)) {
    throw new Error(
      "withWhisperNotifications: expo-notifications changed — FirebaseMessagingDelegate.onMessageReceived is not where it was. " +
        "Re-read service/delegates/FirebaseMessagingDelegate.kt and update the policy patch."
    );
  }
  return replaceOnce(source, SIGNED_IN_ANCHOR, SIGNED_IN_PATCHED);
}

function resolvePackageFile(projectRoot, relativePath) {
  try {
    const pkg = require.resolve("expo-notifications/package.json", { paths: [projectRoot] });
    return path.join(path.dirname(pkg), relativePath);
  } catch {
    return null;
  }
}

function resolveModuleFile(projectRoot) {
  return resolvePackageFile(projectRoot, MODULE_FILE);
}

function resolveDelegateFile(projectRoot) {
  return resolvePackageFile(projectRoot, DELEGATE_FILE);
}

function resolveBuilderFile(projectRoot) {
  return resolvePackageFile(projectRoot, BUILDER_FILE);
}

function resolveChannelManagerFile(projectRoot) {
  return resolvePackageFile(projectRoot, CHANNEL_MANAGER_FILE);
}

/** Applies three small, audited patches on disk. Returns true when it wrote anything. */
function patchMessageIdentifierSource(source) {
  source = source.replaceAll("isRingingCall(remoteMessage.data)", "isRingingCall(remoteMessage.data, remoteMessage.notification?.channelId)");
  const marker = "WHISPER_ONE_CONVERSATION_NOTIFICATION";
  const anchor = '    return remoteMessage.data["tag"] ?: remoteMessage.messageId ?: UUID.randomUUID().toString()';
  if (!source.includes(marker)) {
    const replacement = `    // WHISPER_ONE_CONVERSATION_NOTIFICATION
    if (remoteMessage.data["type"] == "message") {
      val conversation = remoteMessage.data["conversation_id"] ?: remoteMessage.data["conversationId"]
      if (conversation != null && Regex("^[a-fA-F0-9-]{36}$").matches(conversation)) return conversation
    }
` + anchor;
    if (!source.includes(anchor)) throw new Error("withWhisperNotifications: notification identifier anchor changed");
    source = replaceOnce(source, anchor, replacement);
  }
  if (!source.includes("WHISPER_CANONICAL_CALL_IDENTIFIER")) {
    const method = "  protected fun getNotificationIdentifier(remoteMessage: RemoteMessage): String {";
    if (!source.includes(method)) throw new Error("withWhisperNotifications: call identifier method changed");
    source = replaceOnce(source, method, method + `
    // WHISPER_CANONICAL_CALL_IDENTIFIER: a live call must not inherit a
    // legacy message/conversation tag; dismissal and local fallback use its ID.
    if (expo.modules.notifications.whisper.WhisperIncomingCall.isRingingCall(remoteMessage.data, remoteMessage.notification?.channelId)) {
      val callId = remoteMessage.data["callId"] ?: remoteMessage.data["call_id"]
      if (!callId.isNullOrBlank()) return callId
    }`);
  }
  // Legacy DM aliases still need the canonical conversation shortcut ID.
  source = source.replace(
    '    if (remoteMessage.data["type"] == "message") {',
    '    if (listOf(remoteMessage.data["type"], remoteMessage.data["notification_type"]).any { it in setOf("message", "direct_message", "dm") } || listOf(remoteMessage.data["categoryId"], remoteMessage.data["categoryIdentifier"]).contains("whisper-message")) {'
  );
  return source;
}

function applyPatch(projectRoot, fs = require("fs")) {
  const moduleFile = resolveModuleFile(projectRoot);
  const delegateFile = resolveDelegateFile(projectRoot);
  const builderFile = resolveBuilderFile(projectRoot);
  const channelManagerFile = resolveChannelManagerFile(projectRoot);
  const baseBuilderFile = resolvePackageFile(projectRoot, BASE_BUILDER_FILE);
  const soundChannelsFile = resolvePackageFile(projectRoot, SOUND_CHANNELS_FILE);
  const presentationFile = resolvePackageFile(projectRoot, PRESENTATION_FILE);
  const handlerFile = resolvePackageFile(projectRoot, HANDLER_FILE);
  const serializerFile = resolvePackageFile(projectRoot, SERIALIZER_FILE);
  const reliabilityFile = resolvePackageFile(projectRoot, RELIABILITY_FILE);
  if (
    !moduleFile || !delegateFile || !builderFile || !channelManagerFile || !baseBuilderFile || !soundChannelsFile ||
    !presentationFile || !handlerFile || !serializerFile || !reliabilityFile ||
    !fs.existsSync(moduleFile) || !fs.existsSync(delegateFile) || !fs.existsSync(builderFile) ||
    !fs.existsSync(channelManagerFile) || !fs.existsSync(baseBuilderFile) || !fs.existsSync(presentationFile) || !fs.existsSync(handlerFile) ||
    !fs.existsSync(serializerFile)
  ) {
    throw new Error(
      "withWhisperNotifications: the resolved expo-notifications package is missing a required Android source file. " +
        "Check its version and update the guarded notification patches."
    );
  }

  const policyFile = resolvePackageFile(projectRoot, POLICY_FILE);
  if (!policyFile) {
    throw new Error(
      "withWhisperNotifications: the resolved expo-notifications package could not be located for the policy module."
    );
  }
  const conversationsFile = resolvePackageFile(projectRoot, CONVERSATIONS_FILE);
  if (!conversationsFile) {
    throw new Error(
      "withWhisperNotifications: the resolved expo-notifications package could not be located for the conversation module."
    );
  }

  const moduleSource = fs.readFileSync(moduleFile, "utf8");
  const delegateSource = fs.readFileSync(delegateFile, "utf8");
  const builderSource = fs.readFileSync(builderFile, "utf8");
  const channelManagerSource = fs.readFileSync(channelManagerFile, "utf8");
  const baseBuilderSource = fs.readFileSync(baseBuilderFile, "utf8");
  const soundChannelsSource = fs.readFileSync(path.join(__dirname, "android", "WhisperSoundChannels.kt"), "utf8");
  const presentationSource = fs.readFileSync(presentationFile, "utf8");
  const handlerSource = fs.readFileSync(handlerFile, "utf8");
  const serializerSource = fs.readFileSync(serializerFile, "utf8");
  /* Validate every anchor before writing any file, so prebuild cannot leave
     a half-applied native patch if Expo moves one of the entry points. */
  const patchedModule = patchRemoteContentPolicySource(patchSource(moduleSource));
  const patchedDelegate = patchDeliveryDiagnosticsSource(
    patchSignedInGateSource(patchFirebaseMessagingDelegateSource(patchMessageIdentifierSource(delegateSource)))
  );
  const patchedBuilder = patchLegacySoundSource(patchBuilderImageFallbackSource(
    patchBuilderPolicySource(patchExpoNotificationBuilderSource(builderSource))
  ));
  const patchedChannelManager = patchChannelManagerSource(channelManagerSource);
  const patchedBaseBuilder = patchSoundChannelRouteSource(baseBuilderSource).replace(
    '      val requestedChannelId = trigger.getNotificationChannel()\n        ?: return fallbackNotificationChannel!!.id',
    '      val requestedChannelId = trigger.getNotificationChannel()\n        ?: "general_chime_v3"'
  );
  if (!patchedBaseBuilder.includes('?: "general_chime_v3"')) throw new Error("withWhisperNotifications: missing native channel fallback");
  const patchedPresentation = patchPresentationSource(presentationSource);
  const patchedHandler = patchForegroundHandlerSource(handlerSource);
  const patchedSerializer = patchDirectMessageSerializerSource(serializerSource);
  const moduleChanged = patchedModule !== moduleSource;
  const delegateChanged = patchedDelegate !== delegateSource;
  const builderChanged = patchedBuilder !== builderSource;
  const channelManagerChanged = patchedChannelManager !== channelManagerSource;
  const baseBuilderChanged = patchedBaseBuilder !== baseBuilderSource;
  const existingSoundChannels = fs.existsSync(soundChannelsFile) ? fs.readFileSync(soundChannelsFile, "utf8") : null;
  const soundChannelsChanged = existingSoundChannels !== soundChannelsSource;
  const presentationChanged = patchedPresentation !== presentationSource;
  const handlerChanged = patchedHandler !== handlerSource;
  const serializerChanged = patchedSerializer !== serializerSource;
  const existingReliability = fs.existsSync(reliabilityFile) ? fs.readFileSync(reliabilityFile, "utf8") : null;
  const reliabilityChanged = existingReliability !== WHISPER_RELIABILITY_KOTLIN;
  const existingPolicy = fs.existsSync(policyFile) ? fs.readFileSync(policyFile, "utf8") : null;
  const policyChanged = existingPolicy !== WHISPER_POLICY_KOTLIN;
  const existingConversations = fs.existsSync(conversationsFile)
    ? fs.readFileSync(conversationsFile, "utf8")
    : null;
  const conversationsChanged = existingConversations !== WHISPER_CONVERSATIONS_KOTLIN;
  if (moduleChanged) fs.writeFileSync(moduleFile, patchedModule);
  if (delegateChanged) fs.writeFileSync(delegateFile, patchedDelegate);
  if (builderChanged) fs.writeFileSync(builderFile, patchedBuilder);
  if (channelManagerChanged) fs.writeFileSync(channelManagerFile, patchedChannelManager);
  if (baseBuilderChanged) fs.writeFileSync(baseBuilderFile, patchedBaseBuilder);
  if (soundChannelsChanged) {
    fs.mkdirSync(path.dirname(soundChannelsFile), { recursive: true });
    fs.writeFileSync(soundChannelsFile, soundChannelsSource);
  }
  if (presentationChanged) fs.writeFileSync(presentationFile, patchedPresentation);
  if (handlerChanged) fs.writeFileSync(handlerFile, patchedHandler);
  if (serializerChanged) fs.writeFileSync(serializerFile, patchedSerializer);
  if (reliabilityChanged) {
    fs.mkdirSync(path.dirname(reliabilityFile), { recursive: true });
    fs.writeFileSync(reliabilityFile, WHISPER_RELIABILITY_KOTLIN);
  }
  if (policyChanged) {
    fs.mkdirSync(path.dirname(policyFile), { recursive: true });
    fs.writeFileSync(policyFile, WHISPER_POLICY_KOTLIN);
  }
  if (conversationsChanged) {
    fs.mkdirSync(path.dirname(conversationsFile), { recursive: true });
    fs.writeFileSync(conversationsFile, WHISPER_CONVERSATIONS_KOTLIN);
  }
  return (
    moduleChanged || delegateChanged || builderChanged || channelManagerChanged ||
    baseBuilderChanged || soundChannelsChanged || presentationChanged || handlerChanged || serializerChanged || reliabilityChanged || policyChanged || conversationsChanged
  );
}

/** @type {import('expo/config-plugins').ConfigPlugin} */
function withWhisperNotifications(config, options = {}) {
  return withDangerousMod(config, [
    "android",
    async (cfg) => {
      const changed = applyPatch(cfg.modRequest.projectRoot);
      if (options.verbose) {
        console.log(
          changed
            ? "[withWhisperNotifications] sender avatar and FCM call cancellation patches applied"
            : "[withWhisperNotifications] native notification patches already applied"
        );
      }
      return cfg;
    },
  ]);
}

module.exports = withWhisperNotifications;
module.exports.patchSource = patchSource;
module.exports.patchFirebaseMessagingDelegateSource = patchFirebaseMessagingDelegateSource;
module.exports.patchExpoNotificationBuilderSource = patchExpoNotificationBuilderSource;
module.exports.patchChannelManagerSource = patchChannelManagerSource;
module.exports.patchPresentationSource = patchPresentationSource;
module.exports.patchForegroundHandlerSource = patchForegroundHandlerSource;
module.exports.patchDirectMessageSerializerSource = patchDirectMessageSerializerSource;
module.exports.patchDeliveryDiagnosticsSource = patchDeliveryDiagnosticsSource;
module.exports.patchBuilderImageFallbackSource = patchBuilderImageFallbackSource;
module.exports.PRESENTATION_FILE = PRESENTATION_FILE;
module.exports.PRESENTATION_ANCHOR = PRESENTATION_ANCHOR;
module.exports.PRESENTATION_PATCHED_V1 = PRESENTATION_PATCHED_V1;
module.exports.PRESENTATION_PATCHED_V2 = PRESENTATION_PATCHED_V2;
module.exports.HANDLER_FILE = HANDLER_FILE;
module.exports.SERIALIZER_FILE = SERIALIZER_FILE;
module.exports.RELIABILITY_FILE = RELIABILITY_FILE;
module.exports.WHISPER_RELIABILITY_KOTLIN = WHISPER_RELIABILITY_KOTLIN;
module.exports.CHANNEL_MANAGER_FILE = CHANNEL_MANAGER_FILE;
module.exports.CHANNEL_SOUND_MARKER = CHANNEL_SOUND_MARKER;
module.exports.applyPatch = applyPatch;
module.exports.MODULE_FILE = MODULE_FILE;
module.exports.DELEGATE_FILE = DELEGATE_FILE;
module.exports.BUILDER_FILE = BUILDER_FILE;
module.exports.MARKER = MARKER;
module.exports.CANCEL_MARKER = CANCEL_MARKER;
module.exports.FULL_SCREEN_CALL_MARKER = FULL_SCREEN_CALL_MARKER;
module.exports.STALE_CALL_PUSH_MARKER = STALE_CALL_PUSH_MARKER;
module.exports.REMAINING_RING_MARKER = REMAINING_RING_MARKER;
module.exports.CONTENT_INTENT_ANCHOR = CONTENT_INTENT_ANCHOR;
module.exports.CONTENT_INTENT_PATCHED = CONTENT_INTENT_PATCHED;
module.exports.CONTENT_INTENT_PATCHED_V1 = CONTENT_INTENT_PATCHED_V1;
module.exports.CONTENT_INTENT_PATCHED_V2 = CONTENT_INTENT_PATCHED_V2;
module.exports.patchRemoteContentPolicySource = patchRemoteContentPolicySource;
module.exports.patchBuilderPolicySource = patchBuilderPolicySource;
module.exports.patchSignedInGateSource = patchSignedInGateSource;
module.exports.POLICY_FILE = POLICY_FILE;
module.exports.WHISPER_POLICY_KOTLIN = WHISPER_POLICY_KOTLIN;
module.exports.RENDERER_VERSION = RENDERER_VERSION;
module.exports.CONVERSATIONS_FILE = CONVERSATIONS_FILE;
module.exports.WHISPER_CONVERSATIONS_KOTLIN = WHISPER_CONVERSATIONS_KOTLIN;
module.exports.MESSAGE_RECEIVED_PATCHED = MESSAGE_RECEIVED_PATCHED;
module.exports.MESSAGE_RECEIVED_PATCHED_V1 = MESSAGE_RECEIVED_PATCHED_V1;
module.exports.DISMISS_MARKER = DISMISS_MARKER;
module.exports.POLICY_CATEGORY_MARKER = POLICY_CATEGORY_MARKER;
module.exports.POLICY_BUILDER_MARKER = POLICY_BUILDER_MARKER;
module.exports.POLICY_SIGNED_IN_MARKER = POLICY_SIGNED_IN_MARKER;

module.exports.patchSoundChannelRouteSource = patchSoundChannelRouteSource;
module.exports.BASE_BUILDER_FILE = BASE_BUILDER_FILE;
module.exports.SOUND_CHANNELS_FILE = SOUND_CHANNELS_FILE;
module.exports.CHANNEL_SOUND_PATCHED_V2 = CHANNEL_SOUND_PATCHED_V2;

module.exports.patchLegacySoundSource = patchLegacySoundSource;

MARKER;

module.exports.patchSoundChannelRouteSource = patchSoundChannelRouteSource;
module.exports.BASE_BUILDER_FILE = BASE_BUILDER_FILE;
module.exports.SOUND_CHANNELS_FILE = SOUND_CHANNELS_FILE;
module.exports.CHANNEL_SOUND_PATCHED_V2 = CHANNEL_SOUND_PATCHED_V2;

module.exports.patchLegacySoundSource = patchLegacySoundSource;

