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

const IMAGE_PATCHED = `  override suspend fun getImage(context: Context): Bitmap? {
    // ${MARKER} — a data-only push (Whisper's only Android delivery: it is what
    // makes action buttons possible) has no notification block, so the
    // sender's face travels in data["image"] instead of imageUrl. Without this
    // line every notification wears the launcher icon in the large slot.
    val uri = remoteMessage.notification?.imageUrl
      ?: remoteMessage.data["image"]?.let { Uri.parse(it) }
    return uri?.let { downloadImage(it) }
  }`;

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
 * So the imported file's channel — `<stem>_custom_v<N>`, one per import
 * because a created channel can never change its sound — is only possible
 * with this patch: a `file://` URI in the sound option is parsed directly.
 * The URI is always one the app itself constructed from
 * expo-file-system's Paths.document (lib/notificationSounds.ts), never a
 * picker URI and never remote input, so the reach of the patch is the app's
 * own private directory and nothing else.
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
const CHANNEL_SOUND_PATCHED = `    // ${CHANNEL_SOUND_MARKER} — an imported notification sound (the 20-coin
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

/* The channel module logs "sound not found in native app" for any value the raw
   resolver cannot find. The sentinel is intentional, so it must not warn. */
const CUSTOM_SOUND_EXISTS_ANCHOR = `    return mSoundResolver.resourceExists(filename);`;

const CUSTOM_SOUND_EXISTS_PATCHED = `    // ${RINGTONE_SENTINEL_MARKER} — a system ringtone is not an APK resource,
    // so its absence from the resource table is expected, not a mistake.
    if (filename.equals("default_ringtone")) {
      return true;
    }
    return mSoundResolver.resourceExists(filename);`;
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
const CATEGORY_PATCHED = `  // ${POLICY_CATEGORY_MARKER} — a friend-request push carries no categoryId, so its
  // Accept / Decline buttons are attached from the push's type. Every other
  // category id comes from the payload exactly as before.
  override val categoryId = notificationData.categoryId ?: expo.modules.notifications.whisper.WhisperNotificationPolicy.fallbackCategoryId(remoteMessage.data)`;

const BUILDER_ANCHOR = "    builder.setStyle(NotificationCompat.BigTextStyle().bigText(content.text))";
const BUILDER_PATCHED = `    // ${POLICY_BUILDER_MARKER} — message notifications take the Whisper policy: the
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

/* The sender's face is withheld only in "hidden" mode, and only for messages. */
const LARGE_ICON_GATE_ANCHOR = "    if (notificationContent.containsImage()) {";
const LARGE_ICON_GATE_PATCHED =
  "    if (notificationContent.containsImage() && !expo.modules.notifications.whisper.WhisperNotificationPolicy.hidesSender(context, content.categoryId)) {";

const SIGNED_IN_ANCHOR = `    DebugLogging.logRemoteMessage("FirebaseMessagingDelegate.onMessageReceived: message", remoteMessage)`;
const SIGNED_IN_PATCHED = `${SIGNED_IN_ANCHOR}
    // ${POLICY_SIGNED_IN_MARKER} — a device whose user has signed out shows nothing for the
    // account it no longer belongs to. Cancellations were handled above and still dismiss.
    if (!expo.modules.notifications.whisper.WhisperNotificationPolicy.isSignedIn(context)) {
      return
    }`;

/* The policy module itself. Kotlin only: no template placeholders, no `$`. The
   two strings it shares with JavaScript (file name, category ids, preview modes)
   are pinned by tests/notification-policy.test.mjs against lib/notificationPolicy.ts. */
const WHISPER_POLICY_KOTLIN = `package expo.modules.notifications.whisper

import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import java.io.File
import org.json.JSONObject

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
    if (data["type"] != FRIEND_REQUEST_TYPE) return null
    return if (data["sender_id"] != null || data["senderId"] != null) FRIEND_REQUEST_CATEGORY_ID else null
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
    builder: NotificationCompat.Builder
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
    val fullPreview = previewMode == PREVIEW_FULL
    val incoming: String =
      if (fullPreview) (text?.trim()?.takeIf { it.isNotEmpty() } ?: PLACEHOLDER_TEXT) else PLACEHOLDER_TEXT

    /* The conversation's recent lines are whatever the notification already on
       screen carries. Nothing is stored by Whisper itself, so a dismissed
       conversation starts again from zero. */
    val history = previousMessages(context, identifier)
    val burst = history.lastOrNull()?.let { now - it.timestamp < BURST_WINDOW_MS } ?: false

    val style = NotificationCompat.MessagingStyle(Person.Builder().setName(YOU_NAME).build())
    for (previous in history.takeLast(HISTORY_LIMIT - 1)) {
      /* Re-redacted on every update: a preview mode changed to "sender" must not
         keep showing text an earlier notification displayed. */
      val kept: CharSequence = if (fullPreview) (previous.text ?: PLACEHOLDER_TEXT) else PLACEHOLDER_TEXT
      style.addMessage(NotificationCompat.MessagingStyle.Message(kept, previous.timestamp, previous.person))
    }
    style.addMessage(
      NotificationCompat.MessagingStyle.Message(incoming, now, Person.Builder().setName(senderName).build())
    )

    builder.setStyle(style)
    builder.setContentTitle(senderName)
    builder.setContentText(incoming)
    builder.setCategory(NotificationCompat.CATEGORY_MESSAGE)
    builder.setNumber(style.messages.size)
    /* A burst of messages alerts once; the rest update the conversation quietly. */
    if (burst) builder.setOnlyAlertOnce(true)
    /* Android 11+: name the conversation so the shade groups it under
       Conversations, and offer it as a bubble when the user asked for that. */
    WhisperConversations.attach(context, identifier, senderName, policy.bubbles, builder)
    return true
  }

  private fun previousMessages(context: Context, identifier: String): List<NotificationCompat.MessagingStyle.Message> {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return emptyList()
    val active = try {
      manager.activeNotifications
    } catch (error: Exception) {
      return emptyList()
    }
    val match = active.firstOrNull { it.tag == identifier } ?: return emptyList()
    return NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(match.notification)?.messages ?: emptyList()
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
import androidx.core.app.BubbleMetadata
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
    val value = identifier?.trim() ?: return null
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
    builder: NotificationCompat.Builder
  ) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    val conversationId = conversationIdOf(identifier) ?: return
    val shortcutId = publish(context, conversationId, senderName) ?: return

    builder.setShortcutId(shortcutId)

    if (!bubblesEnabled) return
    try {
      builder.setBubbleMetadata(BubbleMetadata.Builder(shortcutId).build())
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
  private fun publish(context: Context, conversationId: String, senderName: String): String? {
    return try {
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
      launch.action = Intent.ACTION_VIEW
      launch.data = Uri.parse(DEEP_LINK_SCHEME + "://" + DEEP_LINK_HOST + "/" + conversationId)

      /* The app's notification mark when it has one, the launcher icon
         otherwise. Looked up by name because this file is compiled into the
         expo-notifications package and cannot import the app's R class. */
      val named = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      val icon = IconCompat.createWithResource(context, if (named != 0) named else context.applicationInfo.icon)
      val person = Person.Builder()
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

/** The Kotlin file with the fallback in place. Pure, so it can be tested. */
function patchSource(source) {
  if (source.includes(MARKER)) return source;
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
 * Patch the FCM entry point so a control packet dismisses a row instead of being
 * presented: `action=cancel` for a ringing call, `action=dismiss` for a
 * conversation read on another device.
 */
function patchFirebaseMessagingDelegateSource(source) {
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
  if (!out.includes(STALE_CALL_PUSH_MARKER)) {
    const anchor = '    DebugLogging.logRemoteMessage("FirebaseMessagingDelegate.onMessageReceived: message", remoteMessage)';
    if (!out.includes(anchor)) throw new Error("withWhisperNotifications: FCM call freshness anchor changed");
    out = out.replace(anchor, `    // ${STALE_CALL_PUSH_MARKER} — a late invitation must not start a new ring.
    // A missing sentTime cannot prove staleness; the native notification still
    // receives a bounded window. Cancellation/dismissal packets ran above.
    if (expo.modules.notifications.whisper.WhisperIncomingCall.isRingingCall(remoteMessage.data)) {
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
  return out;
}

/**
 * Patch the channel manager so an imported file, or the phone's own ringtone,
 * can be a channel's sound. Upgrades a v1 (file-only) install in place.
 */
function patchChannelManagerSource(source) {
  let out = source;
  if (!out.includes(RINGTONE_SENTINEL_MARKER)) {
    if (out.includes(CHANNEL_SOUND_PATCHED_V1)) {
      out = out.replace(CHANNEL_SOUND_PATCHED_V1, CHANNEL_SOUND_PATCHED);
    } else if (out.includes(CHANNEL_SOUND_ANCHOR)) {
      out = out.replace(CHANNEL_SOUND_ANCHOR, CHANNEL_SOUND_PATCHED);
    } else {
      throw new Error(
        "withWhisperNotifications: expo-notifications changed — the channel manager's sound resolution is not where it was. " +
          "Re-read notifications/channels/managers/AndroidXNotificationsChannelManager.java and update the patch."
      );
    }
    /* Passing the sentinel to a build without customSoundExists still works;
       the only consequence is a debug log line. Correctness never depends on
       this patch, so a missing anchor is not a prebuild failure. */
    if (!out.includes(CUSTOM_SOUND_EXISTS_PATCHED) && out.includes(CUSTOM_SOUND_EXISTS_ANCHOR)) {
      out = out.replace(CUSTOM_SOUND_EXISTS_ANCHOR, CUSTOM_SOUND_EXISTS_PATCHED);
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

/** A signed-out device presents nothing for the account it no longer has. */
function patchSignedInGateSource(source) {
  if (source.includes(POLICY_SIGNED_IN_MARKER)) return source;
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
function applyPatch(projectRoot, fs = require("fs")) {
  const moduleFile = resolveModuleFile(projectRoot);
  const delegateFile = resolveDelegateFile(projectRoot);
  const builderFile = resolveBuilderFile(projectRoot);
  const channelManagerFile = resolveChannelManagerFile(projectRoot);
  if (
    !moduleFile || !delegateFile || !builderFile || !channelManagerFile ||
    !fs.existsSync(moduleFile) || !fs.existsSync(delegateFile) || !fs.existsSync(builderFile) ||
    !fs.existsSync(channelManagerFile)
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
  /* Validate every anchor before writing any file, so prebuild cannot leave
     a half-applied native patch if Expo moves one of the entry points. */
  const patchedModule = patchRemoteContentPolicySource(patchSource(moduleSource));
  const patchedDelegate = patchSignedInGateSource(patchFirebaseMessagingDelegateSource(delegateSource));
  const patchedBuilder = patchBuilderPolicySource(patchExpoNotificationBuilderSource(builderSource));
  const patchedChannelManager = patchChannelManagerSource(channelManagerSource);
  const moduleChanged = patchedModule !== moduleSource;
  const delegateChanged = patchedDelegate !== delegateSource;
  const builderChanged = patchedBuilder !== builderSource;
  const channelManagerChanged = patchedChannelManager !== channelManagerSource;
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
    policyChanged || conversationsChanged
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
module.exports.CONVERSATIONS_FILE = CONVERSATIONS_FILE;
module.exports.WHISPER_CONVERSATIONS_KOTLIN = WHISPER_CONVERSATIONS_KOTLIN;
module.exports.MESSAGE_RECEIVED_PATCHED = MESSAGE_RECEIVED_PATCHED;
module.exports.MESSAGE_RECEIVED_PATCHED_V1 = MESSAGE_RECEIVED_PATCHED_V1;
module.exports.DISMISS_MARKER = DISMISS_MARKER;
module.exports.POLICY_CATEGORY_MARKER = POLICY_CATEGORY_MARKER;
module.exports.POLICY_BUILDER_MARKER = POLICY_BUILDER_MARKER;
module.exports.POLICY_SIGNED_IN_MARKER = POLICY_SIGNED_IN_MARKER;
