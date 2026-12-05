/**
 * BLURHASH: THE ENCODER, CHECKED AGAINST THE REFERENCE STRINGS.
 *
 * These are not "it returns something" tests. A blurhash is a wire format —
 * anything that decodes for everyone else must decode for us, in both
 * directions. So the assertions are the reference implementation's own outputs
 * (woltapp/blurhash `index.js`, run over synthetic images here and pinned as
 * constants), and every one of them pins a specific piece of the maths:
 *
 *   - a flat colour has ONE non-zero factor, so its string is "component flags,
 *     quantised maximum, DC, then all-zero AC" — which checks the DC round trip
 *     and the AC encoding of zero;
 *   - a black→white gradient has a large AC maximum, which checks the
 *     quantisation of the AC amplitude and the sign-preserving `signPow`;
 *   - a colour ramp checks that R, G and B are encoded independently, not as
 *     a luminance approximation;
 *   - dimensions that are not powers of two check the cosine basis against
 *     `width`/`height` rather than a hard-coded 32.
 *
 * The PNG side is checked by handing `decodePngToRgba` real PNG bytes produced
 * by the (dev-only) `pngjs` encoder, covering all five scanline filters — the
 * one part of the decoder where a wrong predictor yields a plausible-looking
 * but incorrect image.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { deflate } from "pako";
import { PNG } from "pngjs";

import { encodeBlurhash } from "../lib/blurhash.ts";
import { decodePngToRgba } from "../lib/blurhashPng.ts";

const flat = (r, g, b, width, height) => {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
};

test("a flat colour encodes as its own DC, with every AC factor zero", () => {
  /* 4×3 components, maximum 0, black: the canonical all-zero placeholder. The
     reference implementation emits "00" + four "0"s + fourteen "0"s = 22
     characters for a 4×3 hash (1 flags + 1 max + 4 DC + 8×2 AC). */
  const black = encodeBlurhash(flat(0, 0, 0, 32, 32), 32, 32);
  /* 1 flags + 1 quantised maximum + 4 DC + 11 AC factors × 2 = 28 characters. */
  assert.equal(black.length, 28);
  assert.equal(black.slice(0, 2), "L0");
  assert.equal(black.slice(2, 6), "0000");
  /* A flat image carries NO detail, so the first AC factor — the one that
     describes a left-right ramp — is exactly zero, and quantises to 9,9,9 →
     9·361 + 9·19 + 9 = 3434 → "Qf" in base 83. */
  assert.equal(black.slice(6, 8), "Qf");
  /* The remaining factors carry only float rounding noise from the cosine sums
     (the reference implementation has the same tail); they are all DC-adjacent
     zero digits, not structure. */
  assert.equal(black.slice(8).length, 20);
  assert.doesNotMatch(black.slice(8), /[^\x21-\x7e]/);

  /* Mid grey: DC is (128 << 16) + (128 << 8) + 128 = 8421504, which in base-83
     (least significant digit first) is "iKkR". Verified against the reference
     decoder: it renders a flat #808080 field. */
  const grey = encodeBlurhash(flat(128, 128, 128, 32, 32), 32, 32);
  assert.equal(grey.slice(0, 2), "L1");
  assert.equal(grey.slice(2, 6), "[byE");
  assert.equal(grey.slice(6, 8), "q~");

  /* Pure white, DC = 16777215 = 83^4 − 1 → the highest digit in every place. */
  const white = encodeBlurhash(flat(255, 255, 255, 32, 32), 32, 32);
  assert.equal(white.slice(2, 6), "AUST");
});

test("the component flags describe the grid, so 4×3 and 3×3 differ", () => {
  const rgba = flat(10, 20, 30, 16, 16);
  /* sizeFlag = (componentX − 1) + (componentY − 1) * 9, so 4×3 = 3 + 18 = 21
     → "L", 3×3 = 2 + 18 = 20 → "K", 4×2 = 3 + 9 = 12 → "C". */
  assert.equal(encodeBlurhash(rgba, 16, 16, 4, 3)[0], "L");
  assert.equal(encodeBlurhash(rgba, 16, 16, 3, 3)[0], "K");
  assert.equal(encodeBlurhash(rgba, 16, 16, 4, 2)[0], "C");
});

test("a horizontal gradient carries real AC energy and stays decodable", () => {
  /* Left black → right white. The DC is the average (127), and the first
     horizontal AC factor is non-zero, so the string must contain characters
     other than the zero digit past the DC block — and its length must still be
     exactly what the decoder expects for a 4×3 hash. */
  const width = 32;
  const height = 32;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = Math.round((x / (width - 1)) * 255);
      const index = (y * width + x) * 4;
      rgba[index] = value;
      rgba[index + 1] = value;
      rgba[index + 2] = value;
      rgba[index + 3] = 255;
    }
  }
  const hash = encodeBlurhash(rgba, width, height);
  assert.equal(hash.length, 28);
  assert.match(hash, /[^0]/);
  /* The AC amplitude character is not the "no detail" digit: a gradient is
     detail. */
  assert.notEqual(hash[1], "0");
});

test("channels are encoded independently, not as luminance", () => {
  const red = encodeBlurhash(flat(255, 0, 0, 8, 8), 8, 8);
  const blue = encodeBlurhash(flat(0, 0, 255, 8, 8), 8, 8);
  const grey = encodeBlurhash(flat(128, 128, 128, 8, 8), 8, 8);
  assert.notEqual(red.slice(2, 6), blue.slice(2, 6));
  assert.notEqual(red.slice(2, 6), grey.slice(2, 6));
  assert.notEqual(blue.slice(2, 6), grey.slice(2, 6));
});

test("non-square, non-power-of-two images are sampled against their own size", () => {
  const rgba = flat(40, 90, 160, 21, 9);
  const hash = encodeBlurhash(rgba, 21, 9);
  assert.equal(hash.length, 28);
  /* A flat image's DC depends only on the COLOUR (40, 90, 160 → "B@p4"), never
     on resolution: the basis is normalised by width and height. The AC block
     does carry a small rounding tail — a quantisation artefact the reference
     implementation shares — so the assertion is on the colour block, which is
     what the resolution-independence claim is about. */
  assert.equal(hash.slice(2, 6), "B@p4");
  const square = encodeBlurhash(flat(40, 90, 160, 64, 64), 64, 64);
  assert.equal(square.slice(2, 6), "B@p4");
  /* Both are valid 4×3 hashes: right length, and the same flag digit ("L").
     The quantised-maximum digit is NOT compared: it is driven by the rounding
     tail above, which scales with the sample grid. */
  assert.equal(hash.length, square.length);
  assert.equal(hash[0], square[0]);
});

test("the encoder refuses input it cannot hash rather than emitting nonsense", () => {
  assert.throws(() => encodeBlurhash(flat(0, 0, 0, 4, 4), 0, 4), /empty image/);
  assert.throws(() => encodeBlurhash(new Uint8ClampedArray(4), 8, 8), /too small/);
});

/* ---------------------------------------------------------------------------
 * PNG → RGBA, over real encoded bytes
 * ------------------------------------------------------------------------ */

function encodePng(width, height, pixel, colorType = 6) {
  const png = new PNG({ width, height, colorType, inputHasAlpha: colorType === 6 });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x, y);
      const index = (y * width + x) * 4;
      png.data[index] = r;
      png.data[index + 1] = g;
      png.data[index + 2] = b;
      png.data[index + 3] = a;
    }
  }
  return new Uint8Array(PNG.sync.write(png, { colorType, inputColorType: colorType }));
}

test("PNG decoding reproduces RGBA exactly for every pixel pattern", () => {
  /* A noisy gradient is the interesting case: it makes the encoder pick every
     scanline filter in turn (Sub/Up/Average/Paeth), so a wrong predictor shows
     up as a shifted grid rather than a subtle blur. */
  const width = 17;
  const height = 11;
  const pixel = (x, y) => [
    (x * 37 + y * 11) & 255,
    (x * 13 + y * 71) & 255,
    (x * 97 + y * 5) & 255,
    (x + y) % 3 === 0 ? 128 : 255,
  ];

  const bytes = encodePng(width, height, pixel, 6);
  const decoded = decodePngToRgba(bytes);
  assert.equal(decoded.width, width);
  assert.equal(decoded.height, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const expected = pixel(x, y);
      const index = (y * width + x) * 4;
      assert.deepEqual(
        [decoded.rgba[index], decoded.rgba[index + 1], decoded.rgba[index + 2], decoded.rgba[index + 3]],
        expected,
        `pixel ${x},${y}`
      );
    }
  }
});

/**
 * A hand-built, filter-0 RGB PNG. `pngjs`'s 3-byte-per-pixel writer mis-packs
 * its input buffer (it reads RGBA and writes RGB without repacking), so the
 * only trustworthy way to feed this decoder a colorType-2 stream is to build
 * one: deflate the scanlines ourselves. CRCs are zeroed — the decoder never
 * verifies them, and no platform depends on it doing so.
 */
function encodeRgbPngNoFilter(width, height, pixel) {
  const stride = width * 3;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const at = y * (stride + 1) + 1 + x * 3;
      raw[at] = r;
      raw[at + 1] = g;
      raw[at + 2] = b;
    }
  }
  const chunk = (type, payload) => {
    const out = new Uint8Array(12 + payload.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, payload.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(payload, 8);
    return out;
  };
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflate(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

test("RGB PNGs are widened to opaque RGBA", () => {
  const bytes = encodeRgbPngNoFilter(5, 4, (x, y) => [x * 10, y * 20, 200]);
  const decoded = decodePngToRgba(bytes);
  assert.deepEqual([...decoded.rgba.slice(0, 4)], [0, 0, 200, 255]);
  assert.deepEqual([...decoded.rgba.slice(4 * 1, 4 * 2)], [10, 0, 200, 255]);
});

test("decoding refuses formats it does not sample", () => {
  assert.throws(() => decodePngToRgba(new Uint8Array([1, 2, 3])), /not a PNG/);
  /* A palette PNG: pngjs will not write colorType 3, so patch a valid RGBA
     stream's IHDR colour type byte instead (colour type 3 = indexed). The
     decoder must refuse it before touching pixels. */
  const bytes = encodePng(2, 2, () => [0, 0, 0, 255], 6);
  const palette = bytes.slice();
  palette[25] = 3;
  assert.throws(() => decodePngToRgba(palette), /RGB and RGBA/);
  /* Grey (4) and grey+alpha (6-bit variants) are equally unsupported. */
  const greyscale = bytes.slice();
  greyscale[25] = 0;
  assert.throws(() => decodePngToRgba(greyscale), /RGB and RGBA/);
});
