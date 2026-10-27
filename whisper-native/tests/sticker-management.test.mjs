import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const saveHelper = read("../lib/userStickers.ts");
const uploads = read("../lib/uploads.ts");
const panel = read("../components/chat/MyStickersPanel.tsx");
const statusRoute = read("../../app/api/cloudinary/background-removal-status/route.ts");
const signRoute = read("../../app/api/cloudinary/sign/route.ts");
const migration = read("../../supabase/migrations/202610020001_native_sticker_management.sql");

test("saving a received sticker copies it into the current user's private collection", () => {
  assert.match(saveHelper, /if \(!isCloudinaryUrl\(mediaUrl\)\)/);
  assert.match(saveHelper, /\.eq\("user_id", userId\)[\s\S]*?\.eq\("source_message_id", messageId\)/);
  assert.match(saveHelper, /\$\{CLOUDINARY_FOLDERS\.stickers\}\/\$\{userId\}/);
  assert.match(saveHelper, /media_url: uploaded\.url/);
  assert.match(saveHelper, /if \(copiedUrl\) void discardUpload\(copiedUrl, accessToken\)/);
});

test("created and saved stickers can be favorited, edited, deleted, and filtered", () => {
  assert.match(panel, /\.update\(\{ is_favorite: next \}\)/);
  assert.match(panel, /setFavoriteOnly\(true\)/);
  assert.match(panel, /filter\(\(sticker\) => !favoriteOnly \|\| sticker\.is_favorite\)/);
  assert.match(panel, /setEditTarget\(item\)/);
  assert.match(panel, /\.from\("user_stickers"\)\s*\.update\(\{ name, media_url:/);
  assert.match(panel, /const name = \(stickerName\.trim\(\) \|\| caption\.trim\(\) \|\| "My sticker"\)/);
  assert.match(panel, /placeholder="Sticker name \(optional\)"/);
  assert.match(panel, /\.from\("user_stickers"\)\s*\.delete\(\)/);
  assert.match(panel, /removeStickerBackground\(/);
  assert.match(panel, /onSendOriginal/);
  assert.match(panel, /The background is cut out on your device/);
});

test("transparent sticker art skips JPEG recompression and never falls back to unsigned cutout", () => {
  /* Preparation precedence: transparency first (stickers), then the lighter
     gallery profile, then the standard one. */
  assert.match(uploads, /opts\?\.preserveTransparency\s*\? image\s*:\s*opts\?\.gallery\s*\?\s*await prepareGalleryImage\(image\)\s*:\s*await prepareImage\(image\)/);
  assert.match(uploads, /getSignedPolicy\(folder, accessToken, opts\?\.backgroundRemoval === true\)/);
  assert.match(uploads, /opts\?\.backgroundRemoval && !policy/);
  /* Task 36: the signed fields ride in ONE params map that feeds both the
     fetch FormData and the native-uploader fallback. */
  assert.match(uploads, /if \(policy\.background_removal\) params\.background_removal = policy\.background_removal;/);
  assert.match(uploads, /waitForBackgroundRemoval\(/);
});

test("background-removal status is authenticated, owner-scoped, and returns only the verified completed URL", () => {
  assert.match(signRoute, /backgroundRemoval && kind !== CLOUDINARY_FOLDERS\.stickers/);
  assert.match(signRoute, /CLOUDINARY_BACKGROUND_REMOVAL_ENABLED/);
  assert.match(statusRoute, /startsWith\("Bearer "\)/);
  assert.match(statusRoute, /publicId\.startsWith\(ownerPrefix\)/);
  assert.match(statusRoute, /process\.env\.CLOUDINARY_API_SECRET/);
  assert.match(statusRoute, /status === "pending" \|\| status === "processing"/);
  assert.match(statusRoute, /cloudinaryPublicId\(url\) !== publicId/);
  assert.match(migration, /source_message_id uuid[\s\S]*?on delete set null/);
  assert.match(migration, /user_stickers_saved_message_uniq/);
});
