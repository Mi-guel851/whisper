/**
 * Guards the images `expo prebuild` has to decode itself.
 *
 * THE FAILURE THIS EXISTS FOR
 *
 * A production EAS build died like this, before Gradle ever ran:
 *
 *   $ npx expo prebuild --no-install --platform android
 *   Error: [android.dangerous]: withAndroidDangerousBaseMod: Unsupported MIME type: image/webp
 *       at Jimp.throwError (jimp-compact/dist/jimp.js)
 *       at Jimp.parseBitmap (jimp-compact/dist/jimp.js)
 *
 * The app config's splash image was a WebP. Every image app.json names — the
 * splash, the two launcher icons, the adaptive icon layers, the notification
 * icon — is re-rendered by `@expo/prebuild-config` through
 * `@expo/image-utils`, which uses sharp when it is installed and falls back to
 * `jimp-compact` otherwise. jimp-compact decodes PNG, JPEG, BMP, TIFF and GIF;
 * it has *no* WebP decoder, and a project that does not install sharp (this one
 * does not — it is not a dependency of the app) gets that fallback on EAS too.
 *
 * So the rule is not "WebP is bad" — the wireframe-free layers the app draws
 * itself (stickers, welcome art) are WebP on purpose, for size. The rule is that
 * anything in app.json must be a container prebuild can read *and* must be the
 * format its name claims, because a mass conversion or a hurried `mv x.webp
 * x.png` is exactly how this breaks again — silently, in a cloud build.
 *
 * WebP is a lossless-to-the-eye re-encode of photographs, so the guard checks the
 * bytes, not the extension: `boot-art.png` passed here only after it was really
 * re-encoded.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const appJson = JSON.parse(readFileSync(new URL("app.json", root), "utf8")).expo;

/** Formats `@expo/image-utils` decodes without sharp, and the extensions that
 *  may claim them. `expo prebuild` runs before Gradle and cannot be skipped, so
 *  a format outside this list fails the whole build. */
const PREBUILD_DECODABLE = {
  PNG: [".png"],
  JPEG: [".jpg", ".jpeg"],
};

/** Magic bytes, not the extension. PNG is a fixed 8-byte signature; JPEG starts
 *  with SOI and a marker; WebP is a RIFF container with a 'WEBP' form type. */
function format(buffer) {
  if (buffer.length >= 8 && buffer.readUInt32BE(0) === 0x89504e47 && buffer.readUInt32BE(4) === 0x0d0a1a0a) {
    return "PNG";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "JPEG";
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "WEBP";
  }
  if (buffer.length >= 6 && (buffer.toString("ascii", 0, 6) === "GIF87a" || buffer.toString("ascii", 0, 6) === "GIF89a")) {
    return "GIF";
  }
  return "UNKNOWN";
}

/** Every string in the resolved app config that is named like an image file —
 *  the splash `image`, the `icon`s, `foregroundImage`/`backgroundImage`/
 *  `monochromeImage`, a plugin's notification `icon`, light *and* dark splash
 *  entries, and anything a future plugin adds under the same names. Sounds and
 *  fonts are ignored by extension. */
function configuredImages(value, path = "app.json", found = new Map()) {
  if (typeof value === "string") {
    if (/\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(value)) found.set(value, path);
    return found;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => configuredImages(entry, `${path}[${index}]`, found));
    return found;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) configuredImages(entry, `${path}.${key}`, found);
  }
  return found;
}

const images = configuredImages(appJson);

test("app.json names a clear native splash, both launcher icons and the notification icon", () => {
  const paths = [...images.keys()];
  for (const required of [
    "./assets/icon.png",
    "./assets/adaptive-icon.png",
    "./assets/adaptive-icon-monochrome.png",
    "./assets/android-icon-background.png",
    "./assets/notification-icon.png",
    "./assets/splash-clear.png",
  ]) {
    assert.ok(paths.includes(required), `${required} must still be configured — prebuild renders it`);
  }
  assert.ok(
    !paths.some((path) => path.startsWith("./assets/boot-art.")),
    "full-screen boot art must not be used as Android's centered OS splash icon"
  );
});

test("every image expo prebuild renders is a PNG or JPEG jimp can decode", () => {
  assert.ok(images.size > 0, "no image is referenced by app.json");
  for (const [path, configuredAt] of images) {
    const file = new URL(path.replace(/^\.\//, ""), root);
    let buffer;
    try {
      buffer = readFileSync(file);
    } catch {
      assert.fail(`${configuredAt} points at ${path}, which does not exist — prebuild will fail`);
    }

    const actual = format(buffer);
    const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
    const allowed = Object.entries(PREBUILD_DECODABLE).find(([, extensions]) => extensions.includes(extension));

    if (!allowed) {
      assert.fail(
        `${configuredAt} points at ${path}. expo prebuild decodes every image the app config names with ` +
          `@expo/image-utils, which cannot read ${actual} — the build fails with "Unsupported MIME type: ` +
          `${actual === "WEBP" ? "image/webp" : actual.toLowerCase()}". Convert it to a real PNG or JPEG ` +
          `(a rename is not a conversion) before naming it in app.json.`
      );
    }
    const [expected] = allowed;
    assert.equal(
      actual,
      expected,
      `${path} is a ${actual} file with a ${extension} name. A container this pipeline cannot read fails the ` +
        `prebuild, and a mislabelled one fails later in a worse way — convert the pixels, do not rename the file.`
    );
  }
});

test("the native launch frame is transparent and hands directly into the full-screen loader", () => {
  /* Android 12 treats the configured splash image as a centered app icon, not
     full-screen artwork. Feeding it boot-art.png therefore produced the small
     boxed/gradient wordmark in the launch screenshot. Keep the OS-owned frame
     to the brand background and let BootSplash paint the full composition. */
  const clearImage = "./assets/splash-clear.png";
  assert.equal(appJson.splash?.image, clearImage, "the legacy splash config must not use the full boot art");
  assert.equal(appJson.splash?.backgroundColor, "#0B0917");

  const splash = appJson.plugins.find((entry) => Array.isArray(entry) && entry[0] === "expo-splash-screen");
  assert.ok(splash, "expo-splash-screen must be configured");
  assert.equal(splash[1].image, clearImage);
  assert.equal(splash[1].imageWidth, 1, "the native splash's invisible mark must not consume the icon area");
  assert.equal(splash[1].dark?.image, clearImage);

  const png = readFileSync(new URL(clearImage.replace(/^\.\//, ""), root));
  assert.equal(png.readUInt32BE(16), 1, "the native splash image is only one pixel wide");
  assert.equal(png.readUInt32BE(20), 1, "the native splash image is only one pixel high");
  assert.equal(png[25], 6, "the transparent splash must be RGBA");
  const chunks = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    if (type === "IDAT") chunks.push(png.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
    if (type === "IEND") break;
  }
  assert.deepEqual(inflateSync(Buffer.concat(chunks)), Buffer.from([0, 0, 0, 0, 0]), "the native splash pixel must be invisible");

  const overlay = readFileSync(new URL("components/BootSplash.tsx", root), "utf8");
  assert.match(overlay, /require\("\.\.\/assets\/boot-art\.png"\)/);
  assert.match(overlay, /SplashScreen\.hideAsync\(\)/);
  assert.match(overlay, /onLoad=\{announce\}/, "the OS splash stays up until the full-screen splash art is ready");
});
