/**
 * Profile cover photo preview — web + native parity.
 *
 * Both apps preview the owner's own avatar as a blurred cover backdrop,
 * decoded once from a tiny thumbnail (Cloudinary 96×96) with a static native
 * or CSS blur. No live BlurView / backdrop-filter / animated blur, so scrolling
 * and opening the profile stay cheap.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  blurredAvatarSource,
  PROFILE_COVER_BLUR_RADIUS,
  PROFILE_COVER_PHOTO_OPACITY,
} from "../shared/profileCoverBlur.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const CLOUDINARY = "https://res.cloudinary.com/whisper/image/upload/v123/avatars/me.png";

assert.equal(
  blurredAvatarSource(CLOUDINARY),
  "https://res.cloudinary.com/whisper/image/upload/f_auto,q_auto,w_96,h_96,c_fill/v123/avatars/me.png"
);
assert.equal(blurredAvatarSource("https://example.com/avatar.jpg"), "https://example.com/avatar.jpg");
assert.equal(blurredAvatarSource("data:image/png;base64,abc"), null);
assert.equal(blurredAvatarSource(null), null);
assert.equal(blurredAvatarSource(undefined), null);
assert.equal(blurredAvatarSource("   "), null);

const shared = read("shared/profileCoverBlur.ts");
assert.ok(PROFILE_COVER_BLUR_RADIUS >= 20 && PROFILE_COVER_BLUR_RADIUS <= 32);
assert.ok(PROFILE_COVER_PHOTO_OPACITY > 0 && PROFILE_COVER_PHOTO_OPACITY < 1);
assert.match(shared, /w_96,h_96,c_fill/);

/* Web: static CSS blur on one composited layer, no backdrop-filter or motion. */
const webShared = read("components/profile/ProfileShared.tsx");
const webPage = read("app/profile/page.tsx");
assert.match(webShared, /avatarUrl\?: string \| null/);
assert.match(webShared, /blurredAvatarSource\(avatarUrl\)/);
assert.match(webShared, /filter: `blur\(\$\{PROFILE_COVER_BLUR_RADIUS\}px\)`/);
assert.match(webShared, /opacity: PROFILE_COVER_PHOTO_OPACITY/);
assert.match(webShared, /transform: "translateZ\(0\)"/);
const photoLayer = webShared.slice(webShared.indexOf("backgroundImage: `url"), webShared.indexOf("profile-cover-edge"));
assert.doesNotMatch(photoLayer, /backdropFilter/);
assert.equal((webPage.match(/<ProfileCover[^\n]*avatarUrl=\{profile\.avatar_url\}/g) ?? []).length, 2);

/* Native: expo-image decode-time blurRadius on a tiny thumbnail, no BlurView. */
const artwork = read("whisper-native/components/profile/ProfileCoverArtwork.tsx");
const banner = read("whisper-native/components/profile/CoverBanner.tsx");
const screen = read("whisper-native/screens/profile/ProfileScreen.tsx");
assert.match(artwork, /from "expo-image"/);
assert.match(artwork, /blurRadius=\{PROFILE_COVER_BLUR_RADIUS\}/);
assert.match(artwork, /blurredAvatarSource\(avatarUrl\)/);
assert.match(artwork, /opacity: PROFILE_COVER_PHOTO_OPACITY/);
assert.doesNotMatch(artwork.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\*.*$/gm, ""), /BlurView|backdropFilter/);
assert.match(banner, /<ProfileCoverArtwork avatarUrl=\{avatarUrl\} \/>/);
assert.match(screen, /avatarUrl=\{profile\?\.avatar_url\}/);

console.log("PROFILE COVER BLUR PARITY PASSED");
