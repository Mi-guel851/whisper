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
const { withDangerousMod } = require("@expo/config-plugins");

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

const MARKER = "WHISPER_LARGE_ICON_FROM_DATA";
const CANCEL_MARKER = "WHISPER_DISMISS_CALL_BY_FCM_TAG";
const FULL_SCREEN_CALL_MARKER = "WHISPER_FULL_SCREEN_CALL_NOTIFICATION";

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
const MESSAGE_RECEIVED_PATCHED = `  override fun onMessageReceived(remoteMessage: RemoteMessage) {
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

const CONTENT_INTENT_ANCHOR = `    builder.setContentIntent(
      createNotificationResponseIntent(
        context,
        notification,
        defaultAction
      )
    )`;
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

  class Policy(val previewMode: String, val signedIn: Boolean)

  fun read(context: Context): Policy {
    val file = File(context.filesDir, POLICY_FILE_NAME)
    if (!file.exists()) return Policy(PREVIEW_SENDER, true)
    return try {
      val json = JSONObject(file.readText(Charsets.UTF_8))
      val mode = json.optString("previewMode", PREVIEW_SENDER)
      val safeMode = if (mode == PREVIEW_FULL || mode == PREVIEW_HIDDEN) mode else PREVIEW_SENDER
      Policy(safeMode, json.optBoolean("signedIn", true))
    } catch (error: Exception) {
      Policy(PREVIEW_SENDER, true)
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
    val previewMode = read(context).previewMode
    val now = System.currentTimeMillis()

    if (previewMode == PREVIEW_HIDDEN) {
      builder.setContentTitle(HIDDEN_TITLE)
      builder.setContentText(PLACEHOLDER_TEXT)
      builder.setStyle(NotificationCompat.BigTextStyle().bigText(PLACEHOLDER_TEXT))
      builder.setCategory(NotificationCompat.CATEGORY_MESSAGE)
      return true
    }

    val senderName = title?.trim()?.takeIf { it.isNotEmpty() } ?: HIDDEN_TITLE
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

const CONTENT_INTENT_PATCHED = `    // ${FULL_SCREEN_CALL_MARKER} — incoming call pushes use the same response
    // intent for the normal banner and the Android call-screen interruption.
    val defaultResponseIntent = createNotificationResponseIntent(context, notification, defaultAction)
    builder.setContentIntent(defaultResponseIntent)
    if (notificationContent.categoryId == "whisper-call") {
      builder.setCategory(NotificationCompat.CATEGORY_CALL)
      builder.setFullScreenIntent(defaultResponseIntent, true)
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

/** Patch the FCM entry point to dismiss a call row sent with action=cancel. */
function patchFirebaseMessagingDelegateSource(source) {
  if (source.includes(CANCEL_MARKER)) return source;
  if (!source.includes(MESSAGE_RECEIVED_ANCHOR)) {
    throw new Error(
      "withWhisperNotifications: expo-notifications changed — FirebaseMessagingDelegate.onMessageReceived is not where it was. " +
        "Re-read service/delegates/FirebaseMessagingDelegate.kt and update the patch."
    );
  }
  return source.replace(MESSAGE_RECEIVED_ANCHOR, MESSAGE_RECEIVED_PATCHED);
}

/** Patch call-category notifications to use Android's full-screen call intent. */
function patchExpoNotificationBuilderSource(source) {
  if (source.includes(FULL_SCREEN_CALL_MARKER)) return source;
  if (!source.includes(CONTENT_INTENT_ANCHOR)) {
    throw new Error(
      "withWhisperNotifications: expo-notifications changed — ExpoNotificationBuilder content intent is not where it was. " +
        "Re-read notifications/presentation/builders/ExpoNotificationBuilder.kt and update the patch."
    );
  }
  return source.replace(CONTENT_INTENT_ANCHOR, CONTENT_INTENT_PATCHED);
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

/** Applies three small, audited patches on disk. Returns true when it wrote anything. */
function applyPatch(projectRoot, fs = require("fs")) {
  const moduleFile = resolveModuleFile(projectRoot);
  const delegateFile = resolveDelegateFile(projectRoot);
  const builderFile = resolveBuilderFile(projectRoot);
  if (
    !moduleFile || !delegateFile || !builderFile ||
    !fs.existsSync(moduleFile) || !fs.existsSync(delegateFile) || !fs.existsSync(builderFile)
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

  const moduleSource = fs.readFileSync(moduleFile, "utf8");
  const delegateSource = fs.readFileSync(delegateFile, "utf8");
  const builderSource = fs.readFileSync(builderFile, "utf8");
  /* Validate every anchor before writing any file, so prebuild cannot leave
     a half-applied native patch if Expo moves one of the entry points. */
  const patchedModule = patchRemoteContentPolicySource(patchSource(moduleSource));
  const patchedDelegate = patchSignedInGateSource(patchFirebaseMessagingDelegateSource(delegateSource));
  const patchedBuilder = patchBuilderPolicySource(patchExpoNotificationBuilderSource(builderSource));
  const moduleChanged = patchedModule !== moduleSource;
  const delegateChanged = patchedDelegate !== delegateSource;
  const builderChanged = patchedBuilder !== builderSource;
  const existingPolicy = fs.existsSync(policyFile) ? fs.readFileSync(policyFile, "utf8") : null;
  const policyChanged = existingPolicy !== WHISPER_POLICY_KOTLIN;
  if (moduleChanged) fs.writeFileSync(moduleFile, patchedModule);
  if (delegateChanged) fs.writeFileSync(delegateFile, patchedDelegate);
  if (builderChanged) fs.writeFileSync(builderFile, patchedBuilder);
  if (policyChanged) {
    fs.mkdirSync(path.dirname(policyFile), { recursive: true });
    fs.writeFileSync(policyFile, WHISPER_POLICY_KOTLIN);
  }
  return moduleChanged || delegateChanged || builderChanged || policyChanged;
}

/** @type {import('@expo/config-plugins').ConfigPlugin} */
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
module.exports.applyPatch = applyPatch;
module.exports.MODULE_FILE = MODULE_FILE;
module.exports.DELEGATE_FILE = DELEGATE_FILE;
module.exports.BUILDER_FILE = BUILDER_FILE;
module.exports.MARKER = MARKER;
module.exports.CANCEL_MARKER = CANCEL_MARKER;
module.exports.FULL_SCREEN_CALL_MARKER = FULL_SCREEN_CALL_MARKER;
module.exports.patchRemoteContentPolicySource = patchRemoteContentPolicySource;
module.exports.patchBuilderPolicySource = patchBuilderPolicySource;
module.exports.patchSignedInGateSource = patchSignedInGateSource;
module.exports.POLICY_FILE = POLICY_FILE;
module.exports.WHISPER_POLICY_KOTLIN = WHISPER_POLICY_KOTLIN;
module.exports.POLICY_CATEGORY_MARKER = POLICY_CATEGORY_MARKER;
module.exports.POLICY_BUILDER_MARKER = POLICY_BUILDER_MARKER;
module.exports.POLICY_SIGNED_IN_MARKER = POLICY_SIGNED_IN_MARKER;
