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

test("wordmark is the brand artwork as instant vector geometry on both platforms", () => {
  /* The user rejected plain system-font text: the share card signs with the
     previous blocky WHISPER brand wordmark, smaller than the old PNG's
     300-wide render. It must still paint immediately — the PNG popped in
     late (web network fetch, native async decode, twice per sheet) — so
     the artwork is one traced SVG path in shared/shareWordmark.ts, painted
     in the same frame as the card and rasterized/captured identically in
     the export. No image, no fetch, no decode, no binary asset. */
  const shared = read("shared/shareWordmark.ts");
  assert.match(shared, /SHARE_WORDMARK_WIDTH = 190;/, "smaller than the old 300-wide PNG");
  assert.match(shared, /SHARE_WORDMARK_VIEWBOX = "0 0 663 166";/);
  const path = shared.match(/SHARE_WORDMARK_PATH =\s*([\s\S]*?);/)[1];
  assert.equal((path.match(/M\d/g) || []).length, 10, "7 glyphs + i dot + P/R counters");
  const web = read("components/ShareMessageCard.tsx");
  const native = read("whisper-native/components/ShareMessageCard.tsx");
  for (const [name, src] of [["web", web], ["native", native]]) {
    assert.doesNotMatch(src, /share-wordmark-dark\.png"|`\/share-wordmark|require\([^)]*wordmark/, `${name}: no wordmark image`);
    assert.doesNotMatch(src, /WORDMARK_FONT_SIZE/, `${name}: not plain text`);
    assert.match(src, /SHARE_WORDMARK_PATH/, `${name}: brand path`);
    assert.match(src, /SHARE_WORDMARK_WIDTH/, `${name}: shared smaller size`);
    assert.match(src, /fill="#ffffff" fillRule="evenodd"/, `${name}: white fill, counters cut out (mono-safe)`);
  }
  // The profile story template signs the same way, both platforms.
  for (const src of [read("components/ProfileShareStory.tsx"), read("whisper-native/components/ProfileShareStory.tsx")]) {
    assert.match(src, /SHARE_WORDMARK_PATH/);
    assert.doesNotMatch(src, />whisper</);
  }
  assert.equal(existsSync(new URL("../public/share-wordmark-dark.png", import.meta.url)), false);
  assert.equal(existsSync(new URL("../whisper-native/assets/share-wordmark-dark.png", import.meta.url)), false);
});
