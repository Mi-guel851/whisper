const fs = require("fs");
const path = require("path");
const { withDangerousMod, createRunOncePlugin } = require("@expo/config-plugins");

// expo-sharing exposes file sharing but omits the accompanying text. Keep its
// FileProvider, URI permissions and activity lifecycle; add only the caption.
const PATCHES = {
  android: [
    ["android/src/main/java/expo/modules/sharing/SharingOptions.kt", "  @Field val dialogTitle: String?", "  @Field val dialogTitle: String?,\n  @Field val text: String? = null"],
    ["android/src/main/java/expo/modules/sharing/SharingModule.kt", "          createSharingIntent(contentUri, mimeType),", "          createSharingIntent(contentUri, mimeType).apply {\n            params.text?.takeIf { it.isNotBlank() }?.let { putExtra(Intent.EXTRA_TEXT, it) }\n          },"],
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
    return [target, patchSource(fs.readFileSync(target, "utf8"), before, after)];
  });
  for (const [target, source] of changes) fs.writeFileSync(target, source);
}
function withWhisperShareCaption(config) {
  for (const platform of ["android", "ios"]) config = withDangerousMod(config, [platform, async (cfg) => {
    const root = path.dirname(require.resolve("expo-sharing/package.json", { paths: [cfg.modRequest.projectRoot] }));
    patchSharing(root, platform);
    return cfg;
  }]);
  return config;
}
module.exports = createRunOncePlugin(withWhisperShareCaption, "whisper-share-caption", "1.0.0");
module.exports.patchSource = patchSource;
module.exports.patchSharing = patchSharing;
module.exports.PATCHES = PATCHES;
