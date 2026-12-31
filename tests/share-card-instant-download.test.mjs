import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const body = (src, name, endMarker) => {
  const start = src.indexOf(`function ${name}(`) >= 0 ? src.indexOf(`function ${name}(`) : src.indexOf(`const ${name} =`);
  assert.ok(start >= 0, `missing ${name}`);
  const end = endMarker ? src.indexOf(endMarker, start) : src.indexOf("\n  }\n", start) + 4;
  return src.slice(start, end > start ? end : src.length);
};

test("web save downloads the card without waiting for a username or link", () => {
  const src = read("components/ShareMessageCard.tsx");
  const download = body(src, "handleDownload", "async function handleSaveAttachment");
  assert.match(download, /cachedBlob\(\) \?\? \(await renderBlob\(\)\)/);
  assert.doesNotMatch(download, /if \(!shareDestination\)/);
  assert.doesNotMatch(download, /link is not ready|Set a username/);

  const platform = body(src, "handlePlatformShare", "const platforms");
  assert.doesNotMatch(platform, /if \(!shareDestination\)/);
  assert.doesNotMatch(platform, /link is not ready|Set a username/);

  const sheet = body(src, "shareViaSheet", "No share sheet available");
  assert.match(sheet, /if \(!shareDestination/);
  assert.match(src, /const shareCaption = shareDestination \? cardShareCaption\(shareHeadline, shareDestination\) : shareHeadline;/);
});

test("native save captures and downloads the card without waiting for a username or link", () => {
  const src = read("whisper-native/components/ShareMessageCard.tsx");
  const frame = body(src, "cardFrame", "}, [imageUrl");
  assert.doesNotMatch(frame, /if \(!destination\)/);
  assert.doesNotMatch(frame, /link is not ready|Set a username/);
  assert.match(frame, /captureRef\(captureTarget/);

  const download = body(src, "handleDownloadCard", "const handleDownloadPhoto");
  assert.doesNotMatch(download, /if \(!destination\)/);
  assert.doesNotMatch(download, /link is not ready|Set a username/);
  assert.match(download, /saveToPhotos\(uri, "Share card saved to your photos\."\)/);

  const platform = body(src, "handlePlatformShare", "Mount-driven (parents render this conditionally)");
  assert.doesNotMatch(platform, /if \(!destination\)/);
  assert.match(src, /const caption = destination \? cardShareCaption\(shareHeadline, destination\) : shareHeadline;/);
  // The Save button must not be disabled by the link lookup either.
  const saveButton = src.match(/<Pressable onPress=\{\(\) => void handleDownloadCard\(\)}\s+disabled=\{[^}]+\}/)?.[0];
  assert.ok(saveButton && !saveButton.includes("destination"), "Save share card must stay enabled");
});

test("wordmark is instant text at the same small size on both platforms", () => {
  /* Cause of the late wordmark: a PNG (web: unpreloaded network fetch;
     native: async expo-image decode), rendered twice per sheet. Text in
     the system font paints with the card and captures identically. */
  const web = read("components/ShareMessageCard.tsx");
  const native = read("whisper-native/components/ShareMessageCard.tsx");
  for (const [name, src] of [["web", web], ["native", native]]) {
    assert.doesNotMatch(src, /share-wordmark-dark\.png"|`\/share-wordmark|require\([^)]*wordmark/, `${name}: no wordmark image`);
    assert.match(src, /const WORDMARK_FONT_SIZE = 34;/, `${name}: minimised premium size`);
    assert.match(src, />\s*Whisper\s*</, `${name}: wordmark is text`);
  }
  assert.equal(existsSync(new URL("../public/share-wordmark-dark.png", import.meta.url)), false);
  assert.equal(existsSync(new URL("../whisper-native/assets/share-wordmark-dark.png", import.meta.url)), false);
});
