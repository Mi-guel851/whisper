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

const MARKER = "WHISPER_LARGE_ICON_FROM_DATA";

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

function resolveModuleFile(projectRoot) {
  try {
    const pkg = require.resolve("expo-notifications/package.json", { paths: [projectRoot] });
    return path.join(path.dirname(pkg), MODULE_FILE);
  } catch {
    return null;
  }
}

/** Applies the patch on disk. Returns true when it wrote something. */
function applyPatch(projectRoot, fs = require("fs")) {
  const file = resolveModuleFile(projectRoot);
  if (!file || !fs.existsSync(file)) {
    throw new Error(
      "withWhisperNotifications: expo-notifications is not installed, so the notification " +
        "avatar patch has nowhere to go."
    );
  }
  const source = fs.readFileSync(file, "utf8");
  const patched = patchSource(source);
  if (patched === source) return false;
  fs.writeFileSync(file, patched);
  return true;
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
            ? "[withWhisperNotifications] sender avatar patched into the large-icon slot"
            : "[withWhisperNotifications] already patched"
        );
      }
      return cfg;
    },
  ]);
}

module.exports = withWhisperNotifications;
module.exports.patchSource = patchSource;
module.exports.applyPatch = applyPatch;
module.exports.MODULE_FILE = MODULE_FILE;
module.exports.MARKER = MARKER;
