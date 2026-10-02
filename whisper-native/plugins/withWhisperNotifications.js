/**
 * THE SENDER'S FACE, IN THE LARGE-ICON SLOT.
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

  const moduleSource = fs.readFileSync(moduleFile, "utf8");
  const delegateSource = fs.readFileSync(delegateFile, "utf8");
  const builderSource = fs.readFileSync(builderFile, "utf8");
  /* Validate every anchor before writing any file, so prebuild cannot leave
     a half-applied native patch if Expo moves one of the entry points. */
  const patchedModule = patchSource(moduleSource);
  const patchedDelegate = patchFirebaseMessagingDelegateSource(delegateSource);
  const patchedBuilder = patchExpoNotificationBuilderSource(builderSource);
  const moduleChanged = patchedModule !== moduleSource;
  const delegateChanged = patchedDelegate !== delegateSource;
  const builderChanged = patchedBuilder !== builderSource;
  if (moduleChanged) fs.writeFileSync(moduleFile, patchedModule);
  if (delegateChanged) fs.writeFileSync(delegateFile, patchedDelegate);
  if (builderChanged) fs.writeFileSync(builderFile, patchedBuilder);
  return moduleChanged || delegateChanged || builderChanged;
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
