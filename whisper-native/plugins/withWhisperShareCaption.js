const fs = require("fs");
const path = require("path");
const { withDangerousMod, withAndroidManifest, createRunOncePlugin } = require("@expo/config-plugins");

// expo-sharing exposes file sharing but omits the accompanying text. Keep its
// FileProvider, URI permissions and activity lifecycle; add only the caption.
const PATCHES = {
  android: [
    ["android/src/main/java/expo/modules/sharing/SharingOptions.kt", "  @Field val dialogTitle: String?", "  @Field val dialogTitle: String?,\n  @Field val text: String? = null,\n  @Field val targetApp: String? = null"],
    ["android/src/main/java/expo/modules/sharing/SharingModule.kt", `        val intent = Intent.createChooser(
          createSharingIntent(contentUri, mimeType),
          params.dialogTitle
        )`, `        // WHISPER_TARGETED_IMAGE_SHARE: keep image URI permissions + caption.
        val shareIntent = createSharingIntent(contentUri, mimeType).apply {
          params.text?.takeIf { it.isNotBlank() }?.let { putExtra(Intent.EXTRA_TEXT, it) }
        }
        val packages = when (params.targetApp) {
          "instagram" -> listOf("com.instagram.android")
          "snapchat" -> listOf("com.snapchat.android")
          "whatsapp" -> listOf("com.whatsapp", "com.whatsapp.w4b")
          "x" -> listOf("com.twitter.android")
          "tiktok" -> listOf("com.zhiliaoapp.musically", "com.ss.android.ugc.trill")
          else -> emptyList()
        }
        val targetPackage = packages.firstOrNull { candidate ->
          shareIntent.setPackage(candidate).resolveActivity(context.packageManager) != null
        }
        shareIntent.setPackage(targetPackage)
        val intent = if (targetPackage != null) shareIntent else Intent.createChooser(shareIntent, params.dialogTitle)`],
  ],
  ios: [
    ["ios/SharingOptions.swift", "  @Field var dialogTitle: String?", "  @Field var dialogTitle: String?\n  @Field var text: String?"],
    ["ios/SharingModule.swift", "      let activityController = UIActivityViewController(activityItems: [url], applicationActivities: nil)", "      var activityItems: [Any] = [url]\n      if let text = options.text, !text.isEmpty { activityItems.append(text) }\n      let activityController = UIActivityViewController(activityItems: activityItems, applicationActivities: nil)"],
  ],
};
function patchSource(source, before, after) {
  if (source.includes(after)) return source;
  if (!source.includes(before)) throw new Error("Whisper share-caption patch: expo-sharing source changed; review the native integration before building.");
  return source.replace(before, after);
}
function patchSharing(root, platform) {
  const changes = PATCHES[platform].map(([file, before, after]) => {
    const target = path.join(root, file);
    let source = fs.readFileSync(target, "utf8");
    // Upgrade the previous caption-only patch as well as pristine npm sources.
    if (platform === "android" && !source.includes(after)) {
      if (file.endsWith("SharingOptions.kt")) source = source.replace("  @Field val dialogTitle: String?,\n  @Field val text: String? = null", "  @Field val dialogTitle: String?");
      else source = source.replace(`          createSharingIntent(contentUri, mimeType).apply {
            params.text?.takeIf { it.isNotBlank() }?.let { putExtra(Intent.EXTRA_TEXT, it) }
          },`, "          createSharingIntent(contentUri, mimeType),");
    }
    return [target, patchSource(source, before, after)];
  });
  for (const [target, source] of changes) fs.writeFileSync(target, source);
}
const TARGET_PACKAGES = ["com.instagram.android", "com.snapchat.android", "com.whatsapp", "com.whatsapp.w4b", "com.twitter.android", "com.zhiliaoapp.musically", "com.ss.android.ugc.trill"];
function addShareQueries(manifest) {
    if (!manifest.queries?.length) manifest.queries = [{}];
    manifest.queries[0].package ??= [];
    for (const name of TARGET_PACKAGES) {
      if (!manifest.queries.some(query => query.package?.some(pkg => pkg.$?.["android:name"] === name)))
        manifest.queries[0].package.push({ $: { "android:name": name } });
    }
    return manifest;
}
function withWhisperShareCaption(config) {
  config = withAndroidManifest(config, cfg => {
    addShareQueries(cfg.modResults.manifest);
    return cfg;
  });
  for (const platform of ["android", "ios"]) config = withDangerousMod(config, [platform, async (cfg) => {
    const root = path.dirname(require.resolve("expo-sharing/package.json", { paths: [cfg.modRequest.projectRoot] }));
    patchSharing(root, platform);
    return cfg;
  }]);
  return config;
}
module.exports = createRunOncePlugin(withWhisperShareCaption, "whisper-share-caption", "1.1.0");
module.exports.patchSource = patchSource;
module.exports.patchSharing = patchSharing;
module.exports.PATCHES = PATCHES;

module.exports.TARGET_PACKAGES = TARGET_PACKAGES;
module.exports.addShareQueries = addShareQueries;
