const fs = require("fs");
const path = require("path");
const { withDangerousMod, withMainApplication, createRunOncePlugin } = require("expo/config-plugins");

function kotlinSources(packageName) {
  const module = `package ${packageName}.composer

import android.net.Uri
import android.view.View
import android.view.ViewTreeObserver
import android.view.inputmethod.InputMethodManager
import androidx.core.view.ContentInfoCompat
import androidx.core.view.ViewCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.views.textinput.ReactEditText
import java.io.File
import java.lang.ref.WeakReference
import java.util.concurrent.Executors

/** Uses AppCompat's receive-content path for standard Paste and IME images.
 * No RN vendor patch, clipboard polling, per-key listener or base64 bridge. */
class WhisperComposerPaste(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context), LifecycleEventListener {
  private val worker = Executors.newSingleThreadExecutor()
  private var enabled = false
  private var busy = false
  private var root: View? = null
  private val inputs = java.util.WeakHashMap<ReactEditText, Boolean>()
  private val focusListener = ViewTreeObserver.OnGlobalFocusChangeListener { _, focused -> attach(focused) }
  init { context.addLifecycleEventListener(this) }
  override fun getName() = "WhisperComposerPaste"
  @ReactMethod fun start() { context.runOnUiQueueThread { enabled = true; observe() } }
  @ReactMethod fun stop() { context.runOnUiQueueThread { enabled = false; detach() } }
  private fun observe() {
    val decor = context.currentActivity?.window?.decorView ?: return
    if (root !== decor) { detach(); root = decor; decor.viewTreeObserver.addOnGlobalFocusChangeListener(focusListener) }
    attach(decor.findFocus())
  }
  private fun detach() {
    root?.viewTreeObserver?.takeIf { it.isAlive }?.removeOnGlobalFocusChangeListener(focusListener)
    root = null
    for (input in inputs.keys.toList()) ViewCompat.setOnReceiveContentListener(input, null, null)
    inputs.clear()
  }
  private fun attach(view: View?) {
    val input = view as? ReactEditText ?: return
    if (!enabled || input.getTag(com.facebook.react.R.id.view_tag_native_id) != "whisper-dm-composer" || inputs.containsKey(input)) return
    inputs[input] = true
    ViewCompat.setOnReceiveContentListener(input, arrayOf("image/*")) { _, payload ->
      val description = payload.clip.description
      // Gboard commits a GIF as image/gif through the same receive-content path
      // a pasted photo uses, and the photo editor then sends it view-once.
      // GIFs are not a supported send. Leave the payload unconsumed so the
      // keyboard keeps it, and do not open the editor. Photos are unchanged.
      if (description.hasMimeType("image/gif")) payload
      else if (!enabled || !description.hasMimeType("image/*")) payload
      else {
        val parts = payload.partition { item -> item.uri?.scheme == "content" || item.uri?.scheme == "file" }
        val images = parts.first
        if (images == null) payload
        else {
          if (!busy) copyImage(input, images)
          parts.second // Consume image URIs; ordinary pasted text stays native.
        }
      }
    }
    // Refresh the IME connection once so its image MIME types are advertised,
    // including on Android releases where AppCompat wraps commitContent.
    (context.getSystemService(android.content.Context.INPUT_METHOD_SERVICE) as InputMethodManager).restartInput(input)
  }
  private fun copyImage(input: ReactEditText, payload: ContentInfoCompat) {
    val uri = payload.clip.getItemAt(0).uri ?: return
    busy = true
    val source = WeakReference(input)
    worker.execute {
      var copied: File? = null
      try {
        val file = File.createTempFile("whisper-paste-", ".img", context.cacheDir)
        copied = file
        context.contentResolver.openInputStream(uri).use { stream ->
          checkNotNull(stream)
          file.outputStream().use { output ->
            val buffer = ByteArray(8192)
            var total = 0
            while (true) {
              val count = stream.read(buffer)
              if (count < 0) break
              total += count
              check(total <= 16 * 1024 * 1024)
              output.write(buffer, 0, count)
            }
            check(total > 0)
          }
        }
      } catch (_: Exception) { copied?.delete(); copied = null }
      finally {
        // Retain the receive-content permission lease through the copy, then
        // release the keyboard's URI grant. Clipboard grants need no release.
        if (payload.source == ContentInfoCompat.SOURCE_INPUT_METHOD) {
          @Suppress("DEPRECATION")
          val grant = payload.extras?.getParcelable<android.view.inputmethod.InputContentInfo>("androidx.core.view.extra.INPUT_CONTENT_INFO")
          try { grant?.releasePermission() } catch (_: Exception) {}
        }
      }
      val result = copied
      context.runOnUiQueueThread {
        busy = false
        val view = source.get()
        if (!enabled || view == null || !view.isAttachedToWindow || !view.hasFocus()) result?.delete()
        else try {
          val event = Arguments.createMap().apply {
            putString("target", "whisper-dm-composer")
            if (result != null) putString("uri", Uri.fromFile(result).toString()) else putBoolean("error", true)
          }
          context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit("WhisperComposerImagePaste", event)
        } catch (_: Exception) { result?.delete() }
      }
    }
  }
  override fun onHostResume() { if (enabled) observe() }
  override fun onHostPause() { detach() }
  override fun onHostDestroy() { detach() }
  override fun invalidate() { context.removeLifecycleEventListener(this); context.runOnUiQueueThread { enabled = false; detach() }; worker.shutdown(); super.invalidate() }
}
`;
  const pkg = `package ${packageName}.composer
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager
class WhisperComposerPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(WhisperComposerPaste(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
`;
  return { module, pkg };
}
function registerPackage(source, packageName) {
  if (source.includes("add(WhisperComposerPackage())")) return source;
  const marker = "PackageList(this).packages.apply {";
  if (!source.includes(marker)) throw new Error("Whisper composer-paste: MainApplication package anchor changed.");
  return source.replace(marker, marker + "\n              add(WhisperComposerPackage())")
    .replace(/^package\s+[.\w]+\s*$/m, line => line + "\n\nimport " + packageName + ".composer.WhisperComposerPackage");
}
function withWhisperComposerPaste(config) {
  config = withDangerousMod(config, ["android", async cfg => {
    const packageName = cfg.android?.package;
    if (!packageName) throw new Error("Whisper composer-paste: missing Android package.");
    const dir = path.join(cfg.modRequest.platformProjectRoot, "app", "src", "main", "java", ...packageName.split("."), "composer");
    fs.mkdirSync(dir, { recursive: true });
    const sources = kotlinSources(packageName);
    fs.writeFileSync(path.join(dir, "WhisperComposerPaste.kt"), sources.module);
    fs.writeFileSync(path.join(dir, "WhisperComposerPackage.kt"), sources.pkg);
    return cfg;
  }]);
  return withMainApplication(config, cfg => {
    cfg.modResults.contents = registerPackage(cfg.modResults.contents, cfg.android.package); return cfg;
  });
}
module.exports = createRunOncePlugin(withWhisperComposerPaste, "whisper-composer-paste", "1.0.0");
module.exports.kotlinSources = kotlinSources;
module.exports.registerPackage = registerPackage;
