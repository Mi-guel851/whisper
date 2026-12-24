import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const body = (src, name, endMarker) => {
  const start = src.indexOf(`function ${name}(`) >= 0 ? src.indexOf(`function ${name}(`) : src.indexOf(`const ${name} =`);
  assert.ok(start >= 0, `missing ${name}`);
  const end = endMarker ? src.indexOf(endMarker, start) : src.indexOf("\n  }\n", start) + 4;
  return src.slice(start, end > start ? end : src.length);
};

/** Minimal 8-bit RGBA/RGB PNG decoder for pixel-level asset guards. */
function decodePng(buf) {
  assert.equal(buf.readUInt32BE(0), 0x89504e47, "PNG signature");
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const depth = buf[24];
  const colorType = buf[25];
  assert.equal(depth, 8);
  assert.ok(colorType === 6 || colorType === 2, `unexpected PNG color type ${colorType}`);
  const channels = colorType === 6 ? 4 : 3;
  const idat = [];
  let offset = 8;
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    if (type === "IDAT") idat.push(buf.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[x - channels] : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const c = y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels] : 0;
      let value = row[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += Math.floor((a + b) / 2);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[x] = value & 0xff;
    }
  }
  return { width, height, channels, pixels };
}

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

test("both platforms ship identical, unstroked solid-ink wordmarks", () => {
  for (const theme of ["dark", "light"]) {
    const web = readFileSync(new URL(`../public/share-wordmark-${theme}.png`, import.meta.url));
    const native = readFileSync(new URL(`../whisper-native/assets/share-wordmark-${theme}.png`, import.meta.url));
    assert.deepEqual(web, native, `${theme} wordmark must be byte-identical across platforms`);
    const png = decodePng(web);
    assert.equal(png.width, 708);
    assert.equal(png.height, 210);

    /* A stroked wordmark mixes two ink colours (e.g. white fill + black
       outline). An unstroked one has uniform RGB on every visible pixel. */
    const inks = new Set();
    let visible = 0;
    for (let i = 0; i < png.pixels.length; i += png.channels) {
      const alpha = png.channels === 4 ? png.pixels[i + 3] : 255;
      if (alpha < 240) continue;
      visible++;
      inks.add(`${png.pixels[i]},${png.pixels[i + 1]},${png.pixels[i + 2]}`);
    }
    assert.ok(visible > 50_000, `${theme} wordmark has visible letterforms`);
    assert.equal(inks.size, 1, `${theme} wordmark must be solid ink with no outline stroke`);
    assert.equal([...inks][0], theme === "dark" ? "255,255,255" : "0,0,0");
  }

  // Both themes share the exact same letter silhouette (only the ink differs).
  const dark = decodePng(readFileSync(new URL("../public/share-wordmark-dark.png", import.meta.url)));
  const light = decodePng(readFileSync(new URL("../public/share-wordmark-light.png", import.meta.url)));
  for (let i = 3; i < dark.pixels.length; i += 4) {
    assert.equal(dark.pixels[i], light.pixels[i], "dark and light alpha masks must match");
  }
});
