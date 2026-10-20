/**
 * GUARD FOR SAVING MEDIA ON NATIVE (expo-media-library 57).
 *
 * "Saving a sent anonymous message shows a deprecated Expo API error."
 *
 * `expo-media-library@57` moved to a class-based API. Every legacy free
 * function still exported from the package root is a stub that logs
 *   `Method createAssetAsync imported from "expo-media-library" is deprecated.`
 * and then THROWS. The three native save paths — the chat message card's Save,
 * the notifications Save chip, and the sticker long-press — all called
 * `MediaLibrary.createAssetAsync(uri)` from that root import, so every save
 * ended in a deprecation error instead of a photo in the library.
 *
 * `expo-file-system/legacy` is a supported subpath and is not affected;
 * `MediaLibrary.requestPermissionsAsync` is still exported and is not
 * deprecated. Only the asset creation moved.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const files = [
  "whisper-native/components/ShareMessageCard.tsx",
  "whisper-native/app/(tabs)/notifications.tsx",
  "whisper-native/app/conversation.tsx",
];

for (const file of files) {
  const source = read(file);

  /* The current API, imported by name. */
  assert.match(
    source,
    /import \{ Asset, requestPermissionsAsync \} from "expo-media-library";/,
    `${file} must import the current expo-media-library API`
  );

  /* `Asset.create` is the replacement; the throwing stubs are gone. */
  assert.match(source, /Asset\.create\(/, `${file} must create the asset with Asset.create`);
  assert.doesNotMatch(source, /createAssetAsync\(/, `${file} still calls the deprecated createAssetAsync`);
  assert.doesNotMatch(source, /saveToLibraryAsync\(/, `${file} still calls the deprecated saveToLibraryAsync`);
  assert.doesNotMatch(
    source,
    /import \* as MediaLibrary from "expo-media-library";/,
    `${file} still imports the deprecated root namespace`
  );

  /* Permission is still asked for, through the named export. */
  assert.match(source, /requestPermissionsAsync\(/, `${file} must still ask for photo permission`);
}

/* expo-file-system/legacy stays: it is not deprecated, and the download step
   writes to the cache directory before the asset is created. */
for (const file of files) {
  assert.match(read(file), /import \* as FileSystem from "expo-file-system\/legacy";/);
}

console.log("native-media-save: ok");
